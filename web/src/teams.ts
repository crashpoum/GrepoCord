/**
 * Operation Teams tab: list, create/edit, members and targets, a shared timeline, landing boards, in-tab alerts
 * and the archived end-of-op summary. Display only — nothing is posted to Discord.
 */
import { fmtAt, fmtCd, type ScreenOpts } from './ui.js';
import { ARRIVAL_GRACE_SEC } from '../../src/web/cmdKind.js';
import type { WebKey } from '../../src/web/strings.js';

export interface TeamPerson { userId: string; name: string; playerId: number | null; playerName: string }
export interface TeamListItem {
  id: number; name: string; color: string; status: 'open' | 'closed' | 'expired';
  endsAt: number; createdAt: number; createdBy: string; createdByName: string;
  memberCount: number; targetCount: number; isMember: boolean; canManage: boolean;
}
export interface TeamLanding {
  id: string; at: number; kind: string; role?: string; townId: number; player?: string;
  memberUserId?: string; source: 'live' | 'op'; status?: string; label?: string;
}
export interface TeamConflict { kind: string; townId: number; a: string; b: string; at: number; gap?: number }
export interface TeamTargetView {
  id: number; townId: number; townName: string; islandX: number | null; islandY: number | null;
  role: string; assignees: string[]; notes: string; landings: TeamLanding[]; conflicts: TeamConflict[];
}
export interface TeamMember { userId: string; userName: string; playerId: number | null; playerName: string; addedAt: number }
export interface TimelineItem {
  id: string; at: number; kind: string; source: 'live' | 'op'; status?: string;
  townId: number; townName?: string; player?: string; memberUserId?: string; label: string;
}
export interface TeamAlert { id: string; kind: 'send_failed' | 'incoming' | 'conflict'; at: number; text: string; townId?: number }
export interface TeamSummary {
  closedAt: number; reason: 'closed' | 'expired';
  targets: { townId: number; name: string; role: string; outcome: 'taken' | 'lost' | 'unknown' }[];
  members: { userId: string; name: string; sent: number; failed: number }[];
  conflicts: TeamConflict[];
}
export interface TeamDetail {
  id: number; name: string; color: string; status: 'open' | 'closed' | 'expired'; endsAt: number;
  createdAt: number; closedAt: number | null; createdBy: string; createdByName: string;
  region: { x0: number; y0: number; x1: number; y1: number } | null;
  members: TeamMember[]; targets: TeamTargetView[]; timeline: TimelineItem[]; alerts: TeamAlert[];
  summary: TeamSummary | null; canManage: boolean; canEdit: boolean; conflictGap: number; serverNow: number;
}
export interface TeamsListView {
  teams: TeamListItem[]; canCreate: boolean; people: TeamPerson[];
  settings: { archiveDays: number; conflictGap: number; timezone: string }; serverNow: number;
}

interface Opts extends ScreenOpts {
  post: (path: string, body: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  get: (path: string) => Promise<Response>;
  onPickTown: (teamId: number) => void;
  world: string | null;
}

const ROLE_KEY: Record<string, WebKey> = { clear: 'teamRoleClear', take: 'teamRoleTake', support: 'teamRoleSupport', fake: 'teamRoleFake' };
const CF_KEY: Record<string, WebKey> = { take_before_clear: 'teamConflictTakeBefore', too_close: 'teamConflictClose', support_after_attack: 'teamConflictSupport' };
const ALERT_KEY: Record<TeamAlert['kind'], WebKey> = { send_failed: 'teamAlertFailed', incoming: 'teamAlertIncoming', conflict: 'teamAlertConflict' };
const OUT_KEY: Record<string, WebKey> = { taken: 'teamTaken', lost: 'teamLost', unknown: 'teamUnknown' };

function localInput(sec: number): string {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export class TeamsScreen {
  private list: TeamsListView | null = null;
  private detail: TeamDetail | null = null;
  private selected: number | null = null;
  private creating = false;
  private townHits: { id: number; name: string; player: string; islandX: number; islandY: number }[] = [];
  private skew = 0;
  private seenAlerts = new Set<string>();
  private timer: number | null = null;
  constructor(private el: HTMLElement, private o: Opts) {
    el.classList.add('tm-root');
    this.timer = window.setInterval(() => this.tick(), 1000);
  }
  destroy() { if (this.timer != null) clearInterval(this.timer); this.el.classList.remove('tm-root'); this.el.innerHTML = ''; }
  setList(d: TeamsListView) {
    this.list = d;
    this.skew = d.serverNow * 1000 - Date.now();
    if (this.selected && !d.teams.some((t) => t.id === this.selected)) { this.selected = null; this.detail = null; }
    this.render();
  }
  setDetail(d: TeamDetail) {
    this.detail = d;
    this.selected = d.id;
    this.skew = d.serverNow * 1000 - Date.now();
    for (const a of d.alerts) this.seenAlerts.add(a.id);
    this.render();
  }
  showLoading() { this.el.innerHTML = `<div class="sx-empty muted">${this.o.esc(this.o.L('loading'))}</div>`; }
  selectedId(): number | null { return this.selected; }
  now() { return (Date.now() + this.skew) / 1000; }
  private tick() {
    const { L } = this.o;
    const now = this.now();
    this.el.querySelectorAll<HTMLElement>('[data-end]').forEach((e) => {
      const at = Number(e.dataset.end);
      if (!Number.isFinite(at)) return;
      const left = at - now;
      e.textContent = left >= 0 ? L('teamEta', { t: fmtCd(left) }) : L('teamAgo', { t: fmtCd(-left) });
      e.classList.toggle('soon', left > 0 && left < 300);
      e.classList.toggle('past', left <= 0);
    });
    this.el.querySelectorAll<HTMLElement>('li[data-src="live"]').forEach((li) => {
      const at = Number(li.querySelector<HTMLElement>('[data-end]')?.dataset.end);
      if (Number.isFinite(at) && at + ARRIVAL_GRACE_SEC < now) li.hidden = true;
    });
  }

  private render() {
    const { L, esc, lang } = this.o;
    const d = this.list;
    if (!d) return;
    const tz = d.settings.timezone;
    const open = d.teams.filter((t) => t.status === 'open');
    const arch = d.teams.filter((t) => t.status !== 'open');
    const item = (t: TeamListItem) => {
      const left = t.endsAt - this.now();
      const when = t.status === 'open'
        ? (left >= 0 ? L('teamEta', { t: fmtCd(left) }) : L('teamExpired'))
        : L(t.status === 'expired' ? 'teamExpired' : 'teamArchived');
      return `<button class="tm-item${this.selected === t.id ? ' on' : ''}${t.status !== 'open' ? ' arch' : ''}" data-id="${t.id}">
        <i class="tm-swatch" style="background:${esc(t.color)}"></i>
        <span class="tm-nm">${esc(t.name)}</span>
        <span class="muted small">${esc(when)} · ${t.memberCount} · ${t.targetCount}</span></button>`;
    };
    const createBtn = d.canCreate ? `<button class="btn small" data-a="new">${esc(L('teamCreate'))}</button>` : '';
    let main = '';
    if (this.creating && d.canCreate) main = this.createForm(d);
    else if (this.detail && this.selected === this.detail.id) main = this.detailHtml(this.detail, d, tz);
    else if (!d.teams.length) main = `<div class="sx-empty muted">${esc(d.canCreate ? L('teamEmpty') : L('teamNoneVisible'))}</div>`;
    else main = `<div class="sx-empty muted">${esc(L('teamNoneVisible'))}</div>`;

    this.el.innerHTML = `<div class="tm-wrap"><aside class="tm-list"><div class="tm-list-h"><h2>${esc(L('tabTeams'))}</h2>${createBtn}</div>
      ${open.length ? `<div class="tm-group">${open.map(item).join('')}</div>` : ''}
      ${arch.length ? `<h3 class="muted small">${esc(L('teamArchived'))}</h3><div class="tm-group">${arch.map(item).join('')}</div>` : ''}
      </aside><section class="tm-main">${main}</section></div>`;
    this.tick();
    this.bind();
  }

  private createForm(d: TeamsListView): string {
    const { L, esc } = this.o;
    const end = localInput(this.now() + 24 * 3600);
    const people = d.people.map((p) => {
      const label = p.playerName ? `${p.name} (${p.playerName})` : p.name;
      return `<label class="tm-chk"><input type="checkbox" name="mem" value="${esc(p.userId)}"> ${esc(label)}</label>`;
    }).join('');
    return `<form class="tm-form" data-a="create">
      <h3>${esc(L('teamCreate'))}</h3>
      ${this.o.world ? '' : `<p class="err">${esc(L('teamNeedWorld'))}</p>`}
      <label>${esc(L('teamName'))}<input name="name" required maxlength="60"></label>
      <label>${esc(L('teamColor'))}<input name="color" type="color" value="#c45c26"></label>
      <label>${esc(L('teamEnds'))}<input name="ends" type="datetime-local" value="${end}" required></label>
      <fieldset><legend>${esc(L('teamMembers'))}</legend><div class="tm-people">${people || `<span class="muted">${esc(L('teamNone'))}</span>`}</div></fieldset>
      <fieldset><legend>${esc(L('teamRegion'))}</legend><p class="muted small">${esc(L('teamRegionHint'))}</p>
        <div class="tm-region"><label>${esc(L('teamX0'))}<input name="x0" type="number" step="1"></label>
        <label>${esc(L('teamY0'))}<input name="y0" type="number" step="1"></label>
        <label>${esc(L('teamX1'))}<input name="x1" type="number" step="1"></label>
        <label>${esc(L('teamY1'))}<input name="y1" type="number" step="1"></label></div></fieldset>
      <div class="tm-act"><button class="btn" type="submit">${esc(L('teamCreate'))}</button>
        <button class="btn ghost" type="button" data-a="cancel">${esc(L('teamCancel'))}</button></div>
    </form>`;
  }

  private detailHtml(t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const left = t.endsAt - this.now();
    const eta = t.status === 'open'
      ? (left >= 0 ? `<span data-end="${t.endsAt}">${esc(L('teamEta', { t: fmtCd(left) }))}</span>` : esc(L('teamExpired')))
      : esc(L(t.status === 'expired' ? 'teamExpired' : 'teamArchived'));
    const status = `<span class="tm-st tm-st-${t.status}">${esc(L(t.status === 'open' ? 'teamOpen' : t.status === 'expired' ? 'teamExpired' : 'teamArchived'))}</span>`;
    const manage = t.canManage && t.status === 'open' ? `<div class="tm-act">
        <label>${esc(L('teamExtendTo'))}<input id="tm-ext" type="datetime-local" value="${localInput(Math.max(t.endsAt, this.now()) + 3600)}"></label>
        <button class="btn small" data-a="extend">${esc(L('teamExtend'))}</button>
        <button class="btn small danger" data-a="close">${esc(L('teamClose'))}</button></div>` : '';
    const alerts = t.alerts.length
      ? `<div class="tm-alerts">${t.alerts.map((a) => `<div class="tm-alert tm-alert-${a.kind}"><b>${esc(L(ALERT_KEY[a.kind]))}</b> ${esc(a.text)}
          <span class="muted small" data-end="${a.at}">${esc(fmtAt(a.at, lang, tz, this.now()))}</span></div>`).join('')}</div>`
      : '';
    const members = t.members.map((m) => {
      const label = m.playerName ? `${m.userName} (${m.playerName})` : (m.userName || m.userId);
      const rm = t.canEdit && m.userId !== t.createdBy ? `<button class="gbtn tiny" data-a="mem-del" data-u="${esc(m.userId)}">${esc(L('teamRemove'))}</button>` : '';
      return `<li>${esc(label)} ${rm}</li>`;
    }).join('');
    const addMem = t.canEdit ? `<div class="tm-add">${this.peopleSelect(list, t)} <button class="btn small" data-a="mem-add">${esc(L('teamAddMember'))}</button></div>` : '';
    const targets = t.targets.map((x) => this.targetHtml(x, t, list, tz)).join('') || `<p class="muted">${esc(L('teamNone'))}</p>`;
    const addT = t.canEdit ? `<div class="tm-add-t">
        <input id="tm-tq" type="search" placeholder="${esc(L('teamSearchTown'))}" autocomplete="off">
        <select id="tm-role">${['clear', 'take', 'support', 'fake'].map((r) => `<option value="${r}">${esc(L(ROLE_KEY[r]))}</option>`).join('')}</select>
        <button class="btn small" data-a="pick">${esc(L('teamPickTown'))}</button>
        <ul class="tm-sugg" id="tm-sugg" hidden></ul></div>` : '';
    const timelineItems = t.timeline.filter((i) => i.source !== 'live' || i.at + ARRIVAL_GRACE_SEC >= this.now());
    const timeline = timelineItems.length
      ? `<ol class="tm-tl">${timelineItems.map((i) => {
          const leftI = i.at - this.now();
          const cd = leftI >= 0 ? L('teamEta', { t: fmtCd(leftI) }) : L('teamAgo', { t: fmtCd(-leftI) });
          const st = i.status ? ` · ${esc(i.status)}` : '';
          return `<li data-src="${esc(i.source)}"><span class="tm-dot tm-dot-${esc(i.kind)}"></span><span data-end="${i.at}">${esc(cd)}</span>
            <span>${esc(i.label)}</span><span class="muted small">${esc(i.kind)}${st} · ${esc(fmtAt(i.at, lang, tz, this.now()))}</span></li>`;
        }).join('')}</ol>`
      : `<p class="muted">${esc(L('teamNone'))}</p>`;
    const summary = t.summary ? this.summaryHtml(t.summary, tz) : '';
    const region = t.region ? `<p class="muted small">${esc(L('teamRegion'))}: ${t.region.x0},${t.region.y0} – ${t.region.x1},${t.region.y1}</p>` : '';
    const ro = t.status !== 'open' ? `<p class="muted">${esc(L('teamReadonly'))}</p>` : '';
    return `<header class="tm-head"><i class="tm-swatch lg" style="background:${esc(t.color)}"></i>
      <div><h2>${esc(t.name)}</h2><p class="muted small">${status} · ${eta} · ${esc(fmtAt(t.endsAt, lang, tz, this.now()))} · ${esc(t.createdByName)}</p>${region}${ro}</div></header>
      ${manage}${alerts}
      ${summary}
      <section><h3>${esc(L('teamAlerts'))}</h3>${alerts || `<p class="muted">${esc(L('teamNone'))}</p>`}</section>
      <section><h3>${esc(L('teamMembers'))}</h3><ul class="tm-mem">${members}</ul>${addMem}</section>
      <section><h3>${esc(L('teamTargets'))}</h3>${addT}<div class="tm-targets">${targets}</div></section>
      <section><h3>${esc(L('teamTimeline'))}</h3>${timeline}</section>`;
  }

  private targetHtml(x: TeamTargetView, t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const who = x.assignees.map((id) => {
      const m = t.members.find((mm) => mm.userId === id) || list.people.find((p) => p.userId === id);
      return m ? ( 'userName' in m ? (m as TeamMember).userName : (m as TeamPerson).name ) : id;
    }).join(', ');
    const boardLandings = x.landings.filter((l) => l.source !== 'live' || l.at + ARRIVAL_GRACE_SEC >= this.now());
    const board = boardLandings.length
      ? `<ol class="tm-board">${boardLandings.map((l) => {
          const cf = x.conflicts.filter((c) => c.a === l.id || c.b === l.id);
          const flag = cf.length ? ` <em class="tm-cf">${esc(cf.map((c) => L(CF_KEY[c.kind] ?? 'teamAlertConflict')).join(' · '))}</em>` : '';
          const leftI = l.at - this.now();
          const cd = leftI >= 0 ? L('teamEta', { t: fmtCd(leftI) }) : L('teamAgo', { t: fmtCd(-leftI) });
          return `<li class="${cf.length ? 'bad' : ''}" data-src="${esc(l.source)}"><span data-end="${l.at}">${esc(cd)}</span> ${esc(l.label || l.kind)} <span class="muted small">${esc(fmtAt(l.at, lang, tz, this.now()))}</span>${flag}</li>`;
        }).join('')}</ol>`
      : `<p class="muted small">${esc(L('teamNone'))}</p>`;
    const assign = t.canEdit ? `<div class="tm-assign" data-tid="${x.id}"><span class="muted small">${esc(L('teamAssignees'))}</span>${t.members.map((m) => {
      const label = m.playerName ? `${m.userName} (${m.playerName})` : (m.userName || m.userId);
      const on = x.assignees.includes(m.userId) ? ' checked' : '';
      return `<label class="tm-chk"><input type="checkbox" data-a="assignee" data-tid="${x.id}" value="${esc(m.userId)}"${on}> ${esc(label)}</label>`;
    }).join('')}</div>` : '';
    const edit = t.canEdit ? `<div class="tm-t-edit">
        <select data-a="role" data-tid="${x.id}">${['clear', 'take', 'support', 'fake'].map((r) => `<option value="${r}"${r === x.role ? ' selected' : ''}>${esc(L(ROLE_KEY[r]))}</option>`).join('')}</select>
        <input data-a="notes" data-tid="${x.id}" value="${esc(x.notes)}" placeholder="${esc(L('teamNotes'))}">
        <button class="gbtn tiny" data-a="tgt-del" data-tid="${x.id}">${esc(L('teamRemove'))}</button></div>${assign}` : '';
    return `<article class="tm-tgt"><header><b>${esc(x.townName)}</b> <span class="pill">${esc(L(ROLE_KEY[x.role] ?? 'teamRoleTake'))}</span>
      ${x.islandX != null ? `<span class="muted small">${x.islandX},${x.islandY}</span>` : ''}
      ${who ? `<span class="muted small">${esc(L('teamAssignees'))}: ${esc(who)}</span>` : ''}</header>
      ${x.notes && !t.canEdit ? `<p class="muted small">${esc(x.notes)}</p>` : ''}
      ${edit}
      <h4>${esc(L('teamBoard'))}</h4>${board}</article>`;
  }

  private summaryHtml(s: TeamSummary, tz: string): string {
    const { L, esc, lang } = this.o;
    const tg = s.targets.map((t) => `<li>${esc(t.name)} · ${esc(L(ROLE_KEY[t.role] ?? 'teamRoleTake'))} · <b class="out-${t.outcome}">${esc(L(OUT_KEY[t.outcome] ?? 'teamUnknown'))}</b></li>`).join('');
    const mem = s.members.map((m) => `<li>${esc(m.name)} · ${esc(L('teamSent'))} ${m.sent} · ${esc(L('teamFailed'))} ${m.failed}</li>`).join('');
    const cf = s.conflicts.map((c) => `<li>${esc(L(CF_KEY[c.kind] ?? 'teamAlertConflict'))} · #${c.townId}</li>`).join('') || `<li class="muted">${esc(L('teamNone'))}</li>`;
    return `<section class="tm-sum"><h3>${esc(L('teamSummary'))}</h3>
      <p class="muted small">${esc(L('teamClosedAt', { t: fmtAt(s.closedAt, lang, tz, this.now()) }))} · ${esc(L(s.reason === 'expired' ? 'teamExpired' : 'teamArchived'))}</p>
      <h4>${esc(L('teamTargets'))}</h4><ul>${tg || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul>
      <h4>${esc(L('teamSends'))}</h4><ul>${mem || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul>
      <h4>${esc(L('teamConflicts'))}</h4><ul>${cf}</ul></section>`;
  }

  private peopleSelect(list: TeamsListView, t: TeamDetail): string {
    const { L, esc } = this.o;
    const have = new Set(t.members.map((m) => m.userId));
    const opts = list.people.filter((p) => !have.has(p.userId)).map((p) => {
      const label = p.playerName ? `${p.name} (${p.playerName})` : p.name;
      return `<option value="${esc(p.userId)}">${esc(label)}</option>`;
    }).join('');
    return `<select id="tm-mem">${opts || `<option value="">${esc(L('teamNone'))}</option>`}</select>`;
  }

  private bind() {
    this.el.querySelectorAll<HTMLElement>('[data-id]').forEach((b) => b.addEventListener('click', () => {
      const id = Number(b.dataset.id);
      if (id) { this.creating = false; this.selected = id; this.el.dispatchEvent(new CustomEvent('tm-select', { detail: { id } })); }
    }));
    this.el.querySelector('[data-a=new]')?.addEventListener('click', () => { this.creating = true; this.selected = null; this.detail = null; this.render(); });
    this.el.querySelector('[data-a=cancel]')?.addEventListener('click', () => { this.creating = false; this.render(); });
    this.el.querySelector<HTMLFormElement>('[data-a=create]')?.addEventListener('submit', (e) => { e.preventDefault(); void this.onCreate(e.currentTarget as HTMLFormElement); });
    this.el.querySelector('[data-a=extend]')?.addEventListener('click', () => void this.act({ action: 'extend', id: this.selected, endsAt: this.extVal() }));
    this.el.querySelector('[data-a=close]')?.addEventListener('click', () => {
      if (!confirm(this.o.L('teamConfirmClose'))) return;
      void this.act({ action: 'close', id: this.selected });
    });
    this.el.querySelector('[data-a=mem-add]')?.addEventListener('click', () => {
      const userId = this.el.querySelector<HTMLSelectElement>('#tm-mem')?.value;
      if (userId) void this.act({ action: 'member.add', id: this.selected, userId });
    });
    this.el.querySelectorAll<HTMLElement>('[data-a=mem-del]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'member.remove', id: this.selected, userId: b.dataset.u })));
    this.el.querySelectorAll<HTMLSelectElement>('[data-a=role]').forEach((s) => s.addEventListener('change', () => void this.act({ action: 'target.update', id: this.selected, targetId: Number(s.dataset.tid), role: s.value })));
    this.el.querySelectorAll<HTMLInputElement>('[data-a=notes]').forEach((s) => s.addEventListener('change', () => void this.act({ action: 'target.update', id: this.selected, targetId: Number(s.dataset.tid), notes: s.value })));
    this.el.querySelectorAll<HTMLInputElement>('[data-a=assignee]').forEach((s) => s.addEventListener('change', () => {
      const tid = Number(s.dataset.tid);
      const assignees = [...this.el.querySelectorAll<HTMLInputElement>(`[data-a=assignee][data-tid="${tid}"]:checked`)].map((i) => i.value);
      void this.act({ action: 'target.update', id: this.selected, targetId: tid, assignees });
    }));
    this.el.querySelectorAll<HTMLElement>('[data-a=tgt-del]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'target.remove', id: this.selected, targetId: Number(b.dataset.tid) })));
    this.el.querySelector('[data-a=pick]')?.addEventListener('click', () => { if (this.selected) this.o.onPickTown(this.selected); });
    const q = this.el.querySelector<HTMLInputElement>('#tm-tq');
    const sugg = this.el.querySelector<HTMLElement>('#tm-sugg');
    if (q && sugg) {
      let t: number | undefined;
      q.addEventListener('input', () => {
        clearTimeout(t);
        t = window.setTimeout(() => void this.searchTowns(q.value, sugg), 200);
      });
    }
  }

  private extVal(): string | number | null {
    const v = this.el.querySelector<HTMLInputElement>('#tm-ext')?.value;
    if (!v) return null;
    const t = Date.parse(v);
    return Number.isFinite(t) ? Math.round(t / 1000) : null;
  }

  private async onCreate(form: HTMLFormElement) {
    const fd = new FormData(form);
    const name = String(fd.get('name') ?? '');
    const color = String(fd.get('color') ?? '#c45c26');
    const ends = Date.parse(String(fd.get('ends') ?? ''));
    if (!name || !Number.isFinite(ends)) return;
    const members = [...form.querySelectorAll<HTMLInputElement>('input[name=mem]:checked')].map((i) => ({ userId: i.value }));
    const x0 = num(fd.get('x0')), y0 = num(fd.get('y0')), x1 = num(fd.get('x1')), y1 = num(fd.get('y1'));
    const region = x0 != null && y0 != null && x1 != null && y1 != null ? { x0, y0, x1, y1 } : null;
    const r = await this.o.post('/api/teams', { action: 'create', name, color, endsAt: Math.round(ends / 1000), members, region });
    if (r.ok && r.body.id) {
      this.creating = false;
      this.selected = Number(r.body.id);
      this.el.dispatchEvent(new CustomEvent('tm-saved', { detail: { id: this.selected } }));
    } else this.flash(String(r.body.error ?? r.status));
  }

  private async act(body: Record<string, unknown>) {
    const r = await this.o.post('/api/teams', body);
    if (r.ok) this.el.dispatchEvent(new CustomEvent('tm-saved', { detail: { id: this.selected } }));
    else this.flash(String(r.body.error ?? r.status));
  }

  private async searchTowns(q: string, box: HTMLElement) {
    const { esc, L } = this.o;
    if (q.trim().length < 1) { box.hidden = true; box.innerHTML = ''; return; }
    const r = await this.o.get(`/api/teams?towns=1&q=${encodeURIComponent(q)}`);
    if (!r.ok) return;
    const data = await r.json() as { towns?: { id: number; name: string; player: string; islandX: number; islandY: number }[] };
    const towns = data.towns ?? [];
    if (!towns.length) { box.hidden = true; return; }
    const role = this.el.querySelector<HTMLSelectElement>('#tm-role')?.value || 'take';
    box.hidden = false;
    box.innerHTML = towns.map((t) => `<li data-town="${t.id}" data-name="${esc(t.name)}" data-ix="${t.islandX}" data-iy="${t.islandY}">${esc(t.name)}${t.player ? ` <span class="muted">${esc(t.player)}</span>` : ''} <span class="muted small">${t.islandX},${t.islandY}</span></li>`).join('');
    box.querySelectorAll<HTMLElement>('[data-town]').forEach((li) => li.addEventListener('click', () => {
      void this.act({
        action: 'target.add', id: this.selected, townId: Number(li.dataset.town), townName: li.dataset.name,
        islandX: Number(li.dataset.ix), islandY: Number(li.dataset.iy), role,
      });
      box.hidden = true;
    }));
  }

  private flash(msg: string) {
    let n = this.el.querySelector('.tm-flash');
    if (!n) { n = document.createElement('div'); n.className = 'tm-flash err'; this.el.querySelector('.tm-main')?.prepend(n); }
    n.textContent = msg;
  }
}

function num(v: FormDataEntryValue | null): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

