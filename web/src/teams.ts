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

function personLabel(p: { userName?: string; name?: string; userId: string; playerName: string }): string {
  const n = p.userName || p.name || p.userId;
  return p.playerName ? `${n} (${p.playerName})` : n;
}

export class TeamsScreen {
  private list: TeamsListView | null = null;
  private detail: TeamDetail | null = null;
  private selected: number | null = null;
  private creating = false;
  private draftMembers = new Set<string>();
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
    this.creating = false;
    this.skew = d.serverNow * 1000 - Date.now();
    for (const a of d.alerts) this.seenAlerts.add(a.id);
    this.render();
  }
  showLoading() { this.el.innerHTML = `<div class="sx"><div class="sx-empty muted">${this.o.esc(this.o.L('loading'))}</div></div>`; }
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
    const { L, esc } = this.o;
    const d = this.list;
    if (!d) return;
    const tz = d.settings.timezone;
    const open = d.teams.filter((t) => t.status === 'open');
    const arch = d.teams.filter((t) => t.status !== 'open');
    const createBtn = d.canCreate ? `<button class="btn" data-a="new">${esc(L('teamCreate'))}</button>` : '';

    let stage = '';
    if (this.creating && d.canCreate) stage = this.createForm(d);
    else if (this.detail && this.selected === this.detail.id) stage = this.detailHtml(this.detail, d, tz);
    else if (!d.teams.length) stage = this.emptyState(d);
    else stage = `<div class="sx-empty tm-empty"><p>${esc(L('teamSelectHint'))}</p>${createBtn}</div>`;

    const rail = (d.teams.length || this.creating)
      ? `<aside class="tm-rail">${this.teamCards(open, arch)}</aside>`
      : '';

    this.el.innerHTML = `<div class="sx tm">
      <div class="sx-head"><div><h2>🚩 ${esc(L('tabTeams'))}</h2><p class="muted small">${esc(L('teamHint'))}</p></div>
        <div class="sx-tools">${this.creating || !d.teams.length ? '' : createBtn}</div></div>
      <div class="tm-layout${rail ? '' : ' solo'}">${rail}<section class="tm-stage">${stage}</section></div>
    </div>`;
    this.tick();
    this.bind();
  }

  private emptyState(d: TeamsListView): string {
    const { L, esc } = this.o;
    const btn = d.canCreate
      ? `<button class="btn" data-a="new">${esc(L('teamCreate'))}</button>`
      : `<p class="muted small">${esc(L('teamNeedPerm'))}</p>`;
    return `<div class="sx-empty tm-empty"><h3>${esc(L('teamEmptyTitle'))}</h3><p>${esc(d.canCreate ? L('teamEmpty') : L('teamNoneVisible'))}</p>${btn}</div>`;
  }

  private teamCards(open: TeamListItem[], arch: TeamListItem[]): string {
    const { L, esc } = this.o;
    const card = (t: TeamListItem) => {
      const left = t.endsAt - this.now();
      const when = t.status === 'open'
        ? (left >= 0 ? L('teamEta', { t: fmtCd(left) }) : L('teamExpired'))
        : L(t.status === 'expired' ? 'teamExpired' : 'teamArchived');
      const st = t.status === 'open' ? 'ok' : 'stale';
      return `<button type="button" class="tm-card${this.selected === t.id ? ' on' : ''}${t.status !== 'open' ? ' arch' : ''}" data-id="${t.id}">
        <i class="tm-swatch" style="background:${esc(t.color)}"></i>
        <span class="tm-card-m"><span class="tm-card-top"><b class="tm-nm">${esc(t.name)}</b>
          <span class="sx-badge ${st}">${esc(L(t.status === 'open' ? 'teamOpen' : t.status === 'expired' ? 'teamExpired' : 'teamArchived'))}</span></span>
          <span class="tm-card-meta"><span class="sx-cd" data-end="${t.endsAt}">${esc(when)}</span>
          <span class="muted small">${esc(L('teamMembersN', { n: t.memberCount }))} · ${esc(L('teamTargetsN', { n: t.targetCount }))}</span></span></span>
      </button>`;
    };
    return `${open.length ? `<div class="tm-group">${open.map(card).join('')}</div>` : ''}
      ${arch.length ? `<h3 class="tm-rail-h">${esc(L('teamArchived'))}</h3><div class="tm-group">${arch.map(card).join('')}</div>` : ''}`;
  }

  private createForm(d: TeamsListView): string {
    const { L, esc } = this.o;
    const end = localInput(this.now() + 24 * 3600);
    return `<form class="tm-form tm-sec" data-a="create">
      <h3>${esc(L('teamCreate'))}</h3>
      ${this.o.world ? '' : `<p class="err">${esc(L('teamNeedWorld'))}</p>`}
      <div class="tm-fields">
        <label>${esc(L('teamName'))}<input name="name" required maxlength="60" autocomplete="off"></label>
        <label>${esc(L('teamColor'))}<input name="color" type="color" value="#5865f2"></label>
        <label>${esc(L('teamEnds'))}<input name="ends" type="datetime-local" value="${end}" required></label>
      </div>
      <fieldset class="tm-fieldset"><legend>${esc(L('teamMembers'))}</legend>
        ${this.pickerHtml(d.people, this.draftMembers, 'create')}
      </fieldset>
      <fieldset class="tm-fieldset"><legend>${esc(L('teamRegion'))}</legend>
        <p class="muted small">${esc(L('teamRegionHint'))}</p>
        <div class="tm-region"><label>${esc(L('teamX0'))}<input name="x0" type="number" step="1"></label>
        <label>${esc(L('teamY0'))}<input name="y0" type="number" step="1"></label>
        <label>${esc(L('teamX1'))}<input name="x1" type="number" step="1"></label>
        <label>${esc(L('teamY1'))}<input name="y1" type="number" step="1"></label></div>
      </fieldset>
      <div class="tm-act"><button class="btn" type="submit">${esc(L('teamCreate'))}</button>
        <button class="btn ghost" type="button" data-a="cancel">${esc(L('teamCancel'))}</button></div>
    </form>`;
  }

  private pickerHtml(people: TeamPerson[], selected: Set<string>, mode: 'create' | 'add', exclude: Set<string> = new Set()): string {
    const { L, esc } = this.o;
    const chips = people.filter((p) => selected.has(p.userId)).map((p) =>
      `<span class="sx-chip tm-chip" data-chip="${esc(p.userId)}">${esc(personLabel(p))} <button type="button" class="tm-x" data-rem="${esc(p.userId)}" aria-label="${esc(L('teamRemove'))}">×</button></span>`).join('');
    const rows = people.filter((p) => !selected.has(p.userId) && !exclude.has(p.userId)).map((p) => {
      const label = personLabel(p);
      const hay = `${p.name} ${p.playerName} ${p.userId}`.toLowerCase();
      return `<li data-uid="${esc(p.userId)}" data-hay="${esc(hay)}"><b>${esc(p.name)}</b>${p.playerName ? ` <span class="muted">${esc(p.playerName)}</span>` : ''}</li>`;
    }).join('');
    const empty = people.length && !rows && !chips ? '' : (!people.length || (!rows && mode === 'add') ? `<li class="muted tm-pick-empty">${esc(L('teamNoPeople'))}</li>` : '');
    return `<div class="tm-picker" data-mode="${mode}">
      <p class="muted small">${esc(L('teamPickHint'))}</p>
      <input type="search" class="tm-pick-q" id="tm-pq" placeholder="${esc(L('teamSearchPeople'))}" autocomplete="off">
      <div class="tm-pick-sel" id="tm-chips">${chips || (mode === 'create' ? `<span class="muted small">${esc(L('teamNone'))}</span>` : '')}</div>
      <ul class="tm-pick-list" id="tm-plist">${rows}${empty}</ul>
    </div>`;
  }

  private detailHtml(t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const left = t.endsAt - this.now();
    const eta = t.status === 'open'
      ? (left >= 0 ? `<span class="sx-cd" data-end="${t.endsAt}">${esc(L('teamEta', { t: fmtCd(left) }))}</span>` : esc(L('teamExpired')))
      : esc(L(t.status === 'expired' ? 'teamExpired' : 'teamArchived'));
    const stKey = t.status === 'open' ? 'teamOpen' : t.status === 'expired' ? 'teamExpired' : 'teamArchived';
    const stCls = t.status === 'open' ? 'ok' : 'stale';
    const manage = t.canManage && t.status === 'open' ? `<div class="tm-manage">
        <label class="muted small">${esc(L('teamExtendTo'))}<input id="tm-ext" type="datetime-local" value="${localInput(Math.max(t.endsAt, this.now()) + 3600)}"></label>
        <button class="btn small" type="button" data-a="extend">${esc(L('teamExtend'))}</button>
        <button class="btn small danger" type="button" data-a="close">${esc(L('teamClose'))}</button></div>` : '';
    const alerts = `<section class="tm-sec"><h3>${esc(L('teamAlerts'))}${t.alerts.length ? ` <span class="sx-count">${t.alerts.length}</span>` : ''}</h3>
      ${t.alerts.length
        ? `<div class="tm-alerts">${t.alerts.map((a) => `<div class="tm-alert tm-alert-${a.kind}"><b>${esc(L(ALERT_KEY[a.kind]))}</b> <span>${esc(a.text)}</span>
            <span class="muted small" data-end="${a.at}">${esc(fmtAt(a.at, lang, tz, this.now()))}</span></div>`).join('')}</div>`
        : `<p class="muted small sx-none">${esc(L('teamNone'))}</p>`}</section>`;
    const members = t.members.map((m) => {
      const label = personLabel(m);
      const rm = t.canEdit && m.userId !== t.createdBy ? `<button class="btn ghost small" type="button" data-a="mem-del" data-u="${esc(m.userId)}">${esc(L('teamRemove'))}</button>` : '';
      return `<li class="tm-mem-row"><span>${esc(label)}</span>${rm}</li>`;
    }).join('');
    const have = new Set(t.members.map((m) => m.userId));
    const addMem = t.canEdit ? this.pickerHtml(list.people, new Set(), 'add', have) : '';
    const timelineItems = t.timeline.filter((i) => i.source !== 'live' || i.at + ARRIVAL_GRACE_SEC >= this.now());
    const timeline = `<section class="tm-sec"><h3>${esc(L('teamTimeline'))}</h3>
      ${timelineItems.length
        ? `<ol class="tm-tl">${timelineItems.map((i) => {
            const leftI = i.at - this.now();
            const cd = leftI >= 0 ? L('teamEta', { t: fmtCd(leftI) }) : L('teamAgo', { t: fmtCd(-leftI) });
            const st = i.status ? ` · ${esc(i.status)}` : '';
            return `<li data-src="${esc(i.source)}"><span class="tm-dot tm-dot-${esc(i.kind)}"></span><span class="sx-cd" data-end="${i.at}">${esc(cd)}</span>
              <span class="tm-tl-lab">${esc(i.label)}</span><span class="muted small">${esc(i.kind)}${st} · ${esc(fmtAt(i.at, lang, tz, this.now()))}</span></li>`;
          }).join('')}</ol>`
        : `<p class="muted small sx-none">${esc(L('teamNone'))}</p>`}</section>`;
    const targets = t.targets.map((x) => this.targetHtml(x, t, list, tz)).join('') || `<p class="muted small sx-none">${esc(L('teamNone'))}</p>`;
    const addT = t.canEdit ? `<div class="tm-add-t">
        <input id="tm-tq" type="search" placeholder="${esc(L('teamSearchTown'))}" autocomplete="off">
        <select id="tm-role">${['clear', 'take', 'support', 'fake'].map((r) => `<option value="${r}">${esc(L(ROLE_KEY[r]))}</option>`).join('')}</select>
        <button class="btn small ghost" type="button" data-a="pick">${esc(L('teamPickTown'))}</button>
        <ul class="tm-sugg" id="tm-sugg" hidden></ul></div>` : '';
    const region = t.region ? `<p class="muted small">${esc(L('teamRegion'))}: ${t.region.x0},${t.region.y0} – ${t.region.x1},${t.region.y1}</p>` : '';
    const ro = t.status !== 'open' ? `<p class="muted small">${esc(L('teamReadonly'))}</p>` : '';
    const summary = t.summary ? this.summaryHtml(t.summary, tz) : '';
    return `<header class="tm-sec tm-hero" style="border-top:3px solid ${esc(t.color)}">
        <div class="tm-hero-h"><i class="tm-swatch lg" style="background:${esc(t.color)}"></i>
          <div class="tm-hero-t"><h2>${esc(t.name)}</h2>
            <p class="tm-hero-meta"><span class="sx-badge ${stCls}">${esc(L(stKey))}</span> ${eta}
              <span class="muted small">${esc(fmtAt(t.endsAt, lang, tz, this.now()))} · ${esc(t.createdByName)}</span></p>
            ${region}${ro}</div></div>
        ${manage}</header>
      ${summary}
      ${alerts}
      ${timeline}
      <section class="tm-sec"><h3>${esc(L('teamTargets'))}</h3>${addT}<div class="tm-targets">${targets}</div></section>
      <section class="tm-sec"><h3>${esc(L('teamMembers'))} <span class="sx-count">${t.members.length}</span></h3>
        <ul class="tm-mem">${members}</ul>${addMem}</section>`;
  }

  private targetHtml(x: TeamTargetView, t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const who = x.assignees.map((id) => {
      const m = t.members.find((mm) => mm.userId === id) || list.people.find((p) => p.userId === id);
      return m ? personLabel(m) : id;
    }).join(', ');
    const boardLandings = x.landings.filter((l) => l.source !== 'live' || l.at + ARRIVAL_GRACE_SEC >= this.now());
    const board = boardLandings.length
      ? `<ol class="tm-board">${boardLandings.map((l) => {
          const cf = x.conflicts.filter((c) => c.a === l.id || c.b === l.id);
          const flag = cf.length ? ` <em class="tm-cf">${esc(cf.map((c) => L(CF_KEY[c.kind] ?? 'teamAlertConflict')).join(' · '))}</em>` : '';
          const leftI = l.at - this.now();
          const cd = leftI >= 0 ? L('teamEta', { t: fmtCd(leftI) }) : L('teamAgo', { t: fmtCd(-leftI) });
          return `<li class="${cf.length ? 'bad' : ''}" data-src="${esc(l.source)}"><span class="sx-cd" data-end="${l.at}">${esc(cd)}</span> <span>${esc(l.label || l.kind)}</span> <span class="muted small">${esc(fmtAt(l.at, lang, tz, this.now()))}</span>${flag}</li>`;
        }).join('')}</ol>`
      : `<p class="muted small">${esc(L('teamNone'))}</p>`;
    const assign = t.canEdit ? `<div class="tm-assign" data-tid="${x.id}"><span class="muted small">${esc(L('teamAssignees'))}</span>${t.members.map((m) => {
      const on = x.assignees.includes(m.userId) ? ' checked' : '';
      return `<label class="tm-chk"><input type="checkbox" data-a="assignee" data-tid="${x.id}" value="${esc(m.userId)}"${on}> ${esc(personLabel(m))}</label>`;
    }).join('')}</div>` : '';
    const edit = t.canEdit ? `<div class="tm-t-edit">
        <select data-a="role" data-tid="${x.id}">${['clear', 'take', 'support', 'fake'].map((r) => `<option value="${r}"${r === x.role ? ' selected' : ''}>${esc(L(ROLE_KEY[r]))}</option>`).join('')}</select>
        <input data-a="notes" data-tid="${x.id}" value="${esc(x.notes)}" placeholder="${esc(L('teamNotes'))}">
        <button class="btn ghost small" type="button" data-a="tgt-del" data-tid="${x.id}">${esc(L('teamRemove'))}</button></div>${assign}` : '';
    return `<article class="tm-tgt"><header><b>${esc(x.townName)}</b> <span class="sx-badge">${esc(L(ROLE_KEY[x.role] ?? 'teamRoleTake'))}</span>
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
    return `<section class="tm-sec tm-sum"><h3>${esc(L('teamSummary'))}</h3>
      <p class="muted small">${esc(L('teamClosedAt', { t: fmtAt(s.closedAt, lang, tz, this.now()) }))} · ${esc(L(s.reason === 'expired' ? 'teamExpired' : 'teamArchived'))}</p>
      <h4>${esc(L('teamTargets'))}</h4><ul>${tg || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul>
      <h4>${esc(L('teamSends'))}</h4><ul>${mem || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul>
      <h4>${esc(L('teamConflicts'))}</h4><ul>${cf}</ul></section>`;
  }

  private bind() {
    this.el.querySelectorAll<HTMLElement>('.tm-card[data-id]').forEach((b) => b.addEventListener('click', () => {
      const id = Number(b.dataset.id);
      if (id) { this.creating = false; this.selected = id; this.el.dispatchEvent(new CustomEvent('tm-select', { detail: { id } })); }
    }));
    this.el.querySelectorAll('[data-a=new]').forEach((b) => b.addEventListener('click', () => {
      this.creating = true; this.selected = null; this.detail = null; this.draftMembers = new Set(); this.render();
    }));
    this.el.querySelector('[data-a=cancel]')?.addEventListener('click', () => { this.creating = false; this.render(); });
    this.el.querySelector<HTMLFormElement>('[data-a=create]')?.addEventListener('submit', (e) => { e.preventDefault(); void this.onCreate(e.currentTarget as HTMLFormElement); });
    this.el.querySelector('[data-a=extend]')?.addEventListener('click', () => void this.act({ action: 'extend', id: this.selected, endsAt: this.extVal() }));
    this.el.querySelector('[data-a=close]')?.addEventListener('click', () => {
      if (!confirm(this.o.L('teamConfirmClose'))) return;
      void this.act({ action: 'close', id: this.selected });
    });
    this.bindPicker();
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

  private bindPicker() {
    const root = this.el.querySelector('.tm-picker');
    if (!root) return;
    const mode = root.getAttribute('data-mode');
    const q = root.querySelector<HTMLInputElement>('.tm-pick-q');
    const list = root.querySelector<HTMLElement>('.tm-pick-list');
    const chips = root.querySelector<HTMLElement>('.tm-pick-sel');
    q?.addEventListener('input', () => {
      const s = q.value.trim().toLowerCase();
      let visible = 0;
      list?.querySelectorAll<HTMLElement>('[data-uid]').forEach((li) => {
        const hide = !!s && !(li.dataset.hay || '').includes(s);
        li.hidden = hide;
        if (!hide) visible++;
      });
      const empty = list?.querySelector('.tm-pick-empty');
      if (empty) empty.toggleAttribute('hidden', visible > 0 && !s);
    });
    list?.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-uid]');
      if (!li) return;
      const userId = li.dataset.uid!;
      if (mode === 'add') {
        void this.act({ action: 'member.add', id: this.selected, userId });
        return;
      }
      this.draftMembers.add(userId);
      li.remove();
      const p = this.list?.people.find((x) => x.userId === userId);
      if (chips && p) {
        const none = chips.querySelector('.muted');
        if (none) none.remove();
        const { L, esc } = this.o;
        chips.insertAdjacentHTML('beforeend', `<span class="sx-chip tm-chip" data-chip="${esc(userId)}">${esc(personLabel(p))} <button type="button" class="tm-x" data-rem="${esc(userId)}" aria-label="${esc(L('teamRemove'))}">×</button></span>`);
      }
    });
    chips?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-rem]');
      if (!btn) return;
      const userId = btn.dataset.rem!;
      this.draftMembers.delete(userId);
      chips.querySelector(`[data-chip="${CSS.escape(userId)}"]`)?.remove();
      if (!chips.querySelector('[data-chip]')) {
        const span = document.createElement('span');
        span.className = 'muted small';
        span.textContent = this.o.L('teamNone');
        chips.append(span);
      }
      const p = this.list?.people.find((x) => x.userId === userId);
      if (p && list) {
        const { esc } = this.o;
        const hay = `${p.name} ${p.playerName} ${p.userId}`.toLowerCase();
        list.insertAdjacentHTML('afterbegin', `<li data-uid="${esc(p.userId)}" data-hay="${esc(hay)}"><b>${esc(p.name)}</b>${p.playerName ? ` <span class="muted">${esc(p.playerName)}</span>` : ''}</li>`);
      }
    });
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
    const color = String(fd.get('color') ?? '#5865f2');
    const ends = Date.parse(String(fd.get('ends') ?? ''));
    if (!name || !Number.isFinite(ends)) return;
    const members = [...this.draftMembers].map((userId) => ({ userId }));
    const x0 = num(fd.get('x0')), y0 = num(fd.get('y0')), x1 = num(fd.get('x1')), y1 = num(fd.get('y1'));
    const region = x0 != null && y0 != null && x1 != null && y1 != null ? { x0, y0, x1, y1 } : null;
    const r = await this.o.post('/api/teams', { action: 'create', name, color, endsAt: Math.round(ends / 1000), members, region });
    if (r.ok && r.body.id) {
      this.creating = false;
      this.draftMembers = new Set();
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
    const { esc } = this.o;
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
    if (!n) { n = document.createElement('div'); n.className = 'tm-flash err'; this.el.querySelector('.tm-stage')?.prepend(n); }
    n.textContent = msg;
  }
}

function num(v: FormDataEntryValue | null): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
