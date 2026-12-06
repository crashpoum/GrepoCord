/**
 * Teams tab: one-off ops and campaigns. Rail (campaigns with their ops, standalone ops, archive), a create form, and a
 * detail board: one card per target town with our members' landings in order (countdowns, conflict flags), member
 * activity with optional roles, campaign focus islands with a taken/lost tally, in-tab alerts and the end summary.
 * Display only: nothing is posted to Discord, nothing is sent in game.
 *
 * Refresh safety: polls never wipe what someone is typing. Drafts live in this object (not only in the DOM), a render
 * happens only when the data changed, and while a field has focus the render waits until it loses focus.
 */
import { fmtAt, fmtCd, type ScreenOpts } from './ui.js';
import { ARRIVAL_GRACE_SEC } from '../../src/web/cmdKind.js';
import type { WebKey } from '../../src/web/strings.js';

type Kind = 'op' | 'campaign';
type Status = 'open' | 'closed' | 'expired';
export interface TeamPerson { userId: string; name: string; playerId: number | null; playerName: string }
export interface TeamListItem {
  id: number; kind: Kind; name: string; color: string; status: Status;
  endsAt: number; createdAt: number; landFrom: number | null; landTo: number | null; parentId: number | null;
  createdBy: string; createdByName: string; memberCount: number; targetCount: number; isMember: boolean; canManage: boolean;
}
export interface TeamLanding {
  id: string; at: number; kind: string; role?: string; townId: number; player?: string;
  memberUserId?: string; source: 'live' | 'op'; status?: string; label?: string; townName?: string;
}
export interface TeamConflict { kind: string; townId: number; a: string; b: string; at: number; gap?: number }
export interface TeamTargetView {
  id: number; townId: number; townName: string; islandX: number | null; islandY: number | null;
  owner: string; ownerAlliance: string; points: number | null;
  role?: string; assignees: string[]; notes: string; landings: TeamLanding[]; conflicts: TeamConflict[];
}
export interface TeamAreaView { key: string; kind: 'island' | 'region'; label: string; x: number; y: number; towns: number; landings: TeamLanding[] }
export interface TeamMember { userId: string; userName: string; playerId: number | null; playerName: string; addedAt: number; role: string; landings: number; sent: number; failed: number; nextAt: number | null; lastAt: number | null }
export interface TeamAlert { id: string; kind: 'send_failed' | 'incoming' | 'conflict'; at: number; text: string; townId?: number }
export interface TeamSummary {
  closedAt: number; reason: 'closed' | 'expired';
  targets: { townId: number; name: string; role?: string; outcome: 'taken' | 'lost' | 'unknown' }[];
  members: { userId: string; name: string; sent: number; failed: number; role?: string; landings?: number }[];
  conflicts: TeamConflict[];
}
export interface TeamTally { taken: number; lost: number; other: number; recent: { townId: number; time: number; outcome: 'taken' | 'lost' | 'other'; townName: string; from: string; to: string }[] }
export interface TeamChild { id: number; name: string; color: string; status: Status; landFrom: number | null; landTo: number | null; endsAt: number; memberCount: number; targetCount: number }
export interface TeamDetail {
  id: number; kind: Kind; name: string; color: string; status: Status; endsAt: number;
  createdAt: number; closedAt: number | null; landFrom: number | null; landTo: number | null; createdBy: string; createdByName: string;
  region: { x0: number; y0: number; x1: number; y1: number } | null; focus: { islands: { x: number; y: number }[] };
  parent: { id: number; name: string } | null; children: TeamChild[];
  members: TeamMember[]; targets: TeamTargetView[]; areas: TeamAreaView[]; tally: TeamTally | null; alerts: TeamAlert[];
  summary: TeamSummary | null; canManage: boolean; canEdit: boolean; conflictGap: number; serverNow: number;
}
export interface TeamsListView {
  teams: TeamListItem[]; canCreate: boolean; people: TeamPerson[];
  settings: { archiveDays: number; conflictGap: number; timezone: string }; serverNow: number;
}
interface TownHit { id: number; name: string; player: string; alliance: string; islandX: number; islandY: number; points: number }

interface Opts extends ScreenOpts {
  post: (path: string, body: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
  get: (path: string) => Promise<Response>;
  onPickTown: (teamId: number) => void;
  world: string | null;
}

export const MEMBER_ROLE_KEYS: Record<string, WebKey> = {
  ground_attack: 'teamMRoleGroundAttack', ground_defence: 'teamMRoleGroundDefence', mix: 'teamMRoleMix',
  ship_attack: 'teamMRoleShipAttack', ship_defence: 'teamMRoleShipDefence', flying: 'teamMRoleFlying',
};
const ROLE_ICON: Record<string, string> = { ground_attack: '⚔️', ground_defence: '🛡️', mix: '⚖️', ship_attack: '⛵', ship_defence: '⚓', flying: '🦅' };
const JOB_KEY: Record<string, WebKey> = { clear: 'teamRoleClear', take: 'teamRoleTake', support: 'teamRoleSupport', fake: 'teamRoleFake' };
const CF_KEY: Record<string, WebKey> = { take_before_clear: 'teamConflictTakeBefore', too_close: 'teamConflictClose', support_after_attack: 'teamConflictSupport' };
const ALERT_KEY: Record<TeamAlert['kind'], WebKey> = { send_failed: 'teamAlertFailed', incoming: 'teamAlertIncoming', conflict: 'teamAlertConflict' };
const OUT_KEY: Record<string, WebKey> = { taken: 'teamTaken', lost: 'teamLost', unknown: 'teamUnknown', other: 'teamTallyOther' };
const LAND_ICON: Record<string, string> = { attack: '⚔️', takeover: '👑', support: '🛡️' };
const KIND_ICON: Record<Kind, string> = { op: '🎯', campaign: '🧭' };

function localInput(sec: number): string {
  const d = new Date(sec * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const ERR_KEY: Record<string, WebKey> = {
  denied: 'teamErrDenied', name: 'teamErrName', endsAt: 'teamErrEndsAt', window: 'teamErrWindow', windowOrder: 'teamErrWindowOrder', windowEnd: 'teamErrWindowEnd',
  parent: 'teamErrParent', missing: 'teamErrMissing', region: 'teamErrRegion', closed: 'teamErrClosed', full: 'teamErrFull', member: 'teamErrMember',
  town: 'teamErrTown', duplicate: 'teamErrDuplicate', target: 'teamErrTarget', role: 'teamErrRole', kind: 'teamErrKind', island: 'teamErrIsland',
};
/** Landing window sanity (seconds; null = empty): until before from, or until after the team's end. */
export function windowIssue(from: number | null, to: number | null, ends: number | null): 'teamWarnWindowOrder' | 'teamWarnWindowEnd' | null {
  if (from != null && to != null && to < from) return 'teamWarnWindowOrder';
  if (to != null && ends != null && ends > 0 && to > ends) return 'teamWarnWindowEnd';
  return null;
}
function parseLocal(v: string): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.round(t / 1000) : null;
}
function personLabel(p: { userName?: string; name?: string; userId: string; playerName: string }): string {
  const n = p.userName || p.name || p.userId;
  return p.playerName && p.playerName !== n ? `${n} (${p.playerName})` : n;
}
/** Data signature without the clock, so an unchanged poll does not re-render. */
const sig = (o: unknown) => JSON.stringify(o, (k, v) => (k === 'serverNow' ? 0 : v));

interface Draft {
  kind: Kind; name: string; color: string; landFrom: string; landTo: string; ends: string; parentId: string;
  members: Map<string, string>; targets: Map<number, TownHit>; islands: Map<string, { x: number; y: number }>;
  x0: string; y0: string; x1: string; y1: string;
}

export class TeamsScreen {
  private list: TeamsListView | null = null;
  private detail: TeamDetail | null = null;
  private selected: number | null = null;
  private draft: Draft | null = null;
  private skew = 0;
  private timer: number | null = null;
  private listSig = '';
  private detailSig = '';
  private pending = false;
  private busy = false;
  private flashMsg = '';
  constructor(private el: HTMLElement, private o: Opts) {
    el.classList.add('tm-root');
    this.timer = window.setInterval(() => this.tick(), 1000);
    // A render that was held back while someone typed runs once focus leaves the form fields.
    el.addEventListener('focusout', () => window.setTimeout(() => { if (this.pending && !this.typing()) this.render(); }, 120));
  }
  destroy() { if (this.timer != null) clearInterval(this.timer); this.el.classList.remove('tm-root'); this.el.innerHTML = ''; }
  setList(d: TeamsListView) {
    this.skew = d.serverNow * 1000 - Date.now();
    const s = sig(d);
    this.list = d;
    if (this.selected && !d.teams.some((t) => t.id === this.selected)) { this.selected = null; this.detail = null; this.detailSig = ''; }
    if (s === this.listSig) return;
    this.listSig = s;
    this.requestRender();
  }
  setDetail(d: TeamDetail) {
    this.skew = d.serverNow * 1000 - Date.now();
    if (this.draft) return; // creating: keep the form as it is
    const s = sig(d);
    const same = s === this.detailSig && this.selected === d.id;
    this.detail = d;
    this.selected = d.id;
    if (same) return;
    this.detailSig = s;
    this.requestRender();
  }
  showLoading() { this.el.innerHTML = `<div class="sx"><div class="sx-empty muted">${this.o.esc(this.o.L('loading'))}</div></div>`; }
  selectedId(): number | null { return this.draft ? null : this.selected; }
  now() { return (Date.now() + this.skew) / 1000; }

  /** Is the user typing in or picking from a field of this tab right now? */
  private typing(): boolean {
    const a = document.activeElement as HTMLElement | null;
    if (!a || !this.el.contains(a)) return false;
    return a.matches('input, select, textarea') || !!this.el.querySelector('.tm-sugg:not([hidden])');
  }
  private requestRender() {
    if (this.typing()) { this.pending = true; return; }
    this.render();
  }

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

  // ------------------------------------------------------------------ render
  private render() {
    this.pending = false;
    const { L, esc } = this.o;
    const d = this.list;
    if (!d) return;
    // Keep scroll position and any value typed into a [data-keep] field across the rebuild.
    const keep = new Map<string, string>();
    this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-keep]').forEach((i) => keep.set(i.dataset.keep!, i.value));
    const scroller = this.el.closest<HTMLElement>('#view') ?? this.el;
    const top = scroller.scrollTop;
    const tz = d.settings.timezone;
    const newBtns = d.canCreate ? `<button class="btn" data-a="new" data-kind="op">${KIND_ICON.op} ${esc(L('teamNewOp'))}</button>
      <button class="btn ghost" data-a="new" data-kind="campaign">${KIND_ICON.campaign} ${esc(L('teamNewCampaign'))}</button>` : '';
    let stage = '';
    if (this.draft && d.canCreate) stage = this.createForm(d, this.draft);
    else if (this.detail && this.selected === this.detail.id) stage = this.detailHtml(this.detail, d, tz);
    else if (!d.teams.length) stage = this.emptyState(d);
    else stage = `<div class="sx-empty tm-empty"><p>${esc(L('teamSelectHint'))}</p><div class="tm-act tm-center">${newBtns}</div></div>`;
    const rail = (d.teams.length || this.draft) ? `<aside class="tm-rail">${this.rail(d.teams)}</aside>` : '';
    this.el.innerHTML = `<div class="sx tm">
      <div class="sx-head"><div><h2>🚩 ${esc(L('tabTeams'))}</h2><p class="muted small">${esc(L('teamHint'))}</p></div>
        <div class="sx-tools">${this.draft || !d.teams.length ? '' : newBtns}</div></div>
      <div class="tm-layout${rail ? '' : ' solo'}">${rail}<section class="tm-stage">${this.flashMsg ? `<div class="tm-flash err">${esc(this.flashMsg)}</div>` : ''}${stage}</section></div>
    </div>`;
    this.el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-keep]').forEach((i) => { const v = keep.get(i.dataset.keep!); if (v !== undefined && i.type !== 'checkbox') i.value = v; });
    scroller.scrollTop = top;
    this.tick();
    this.bind();
  }

  private emptyState(d: TeamsListView): string {
    const { L, esc } = this.o;
    const btn = d.canCreate
      ? `<div class="tm-kinds">${this.kindCard('op')}${this.kindCard('campaign')}</div>`
      : `<p class="muted small">${esc(L('teamNeedPerm'))}</p>`;
    return `<div class="sx-empty tm-empty"><h3>${esc(L('teamEmptyTitle'))}</h3><p>${esc(d.canCreate ? L('teamEmpty') : L('teamNoneVisible'))}</p>${btn}</div>`;
  }
  private kindCard(k: Kind): string {
    const { L, esc } = this.o;
    return `<button type="button" class="tm-kind" data-a="new" data-kind="${k}"><span class="tm-kind-i">${KIND_ICON[k]}</span>
      <b>${esc(L(k === 'op' ? 'teamKindOp' : 'teamKindCampaign'))}</b><span class="muted small">${esc(L(k === 'op' ? 'teamKindOpHint' : 'teamKindCampaignHint'))}</span></button>`;
  }

  private rail(all: TeamListItem[]): string {
    const { L, esc } = this.o;
    const now = this.now();
    const card = (t: TeamListItem, child = false) => {
      const st = t.status === 'open' ? 'ok' : 'stale';
      let when = '';
      if (t.status !== 'open') when = L(t.status === 'expired' ? 'teamExpired' : 'teamArchived');
      else if (t.kind === 'op' && t.landFrom) when = t.landFrom >= now ? L('teamLandsIn', { t: fmtCd(t.landFrom - now) }) : (t.endsAt ? L('teamEta', { t: fmtCd(Math.max(0, t.endsAt - now)) }) : '');
      else if (t.endsAt) when = L('teamEta', { t: fmtCd(Math.max(0, t.endsAt - now)) });
      else when = L('teamNoEnd');
      return `<button type="button" class="tm-card${child ? ' child' : ''}${this.selected === t.id && !this.draft ? ' on' : ''}${t.status !== 'open' ? ' arch' : ''}" data-id="${t.id}">
        <i class="tm-swatch" style="background:${esc(t.color)}"></i>
        <span class="tm-card-m"><span class="tm-card-top"><span class="tm-ki" title="${esc(L(t.kind === 'op' ? 'teamKindOp' : 'teamKindCampaign'))}">${KIND_ICON[t.kind]}</span><b class="tm-nm">${esc(t.name)}</b>
          ${t.status !== 'open' ? `<span class="sx-badge ${st}">${esc(L(t.status === 'expired' ? 'teamExpired' : 'teamArchived'))}</span>` : ''}</span>
          <span class="tm-card-meta"><span class="muted small">${esc(when)}</span>
          <span class="muted small">${esc(L('teamMembersN', { n: t.memberCount }))} · ${esc(L('teamTargetsN', { n: t.targetCount }))}</span></span></span>
      </button>`;
    };
    const open = all.filter((t) => t.status === 'open');
    const camps = open.filter((t) => t.kind === 'campaign');
    const campIds = new Set(camps.map((c) => c.id));
    const ops = open.filter((t) => t.kind === 'op' && !(t.parentId && campIds.has(t.parentId)))
      .sort((a, b) => (a.landFrom ?? a.endsAt) - (b.landFrom ?? b.endsAt));
    const arch = all.filter((t) => t.status !== 'open').sort((a, b) => b.endsAt - a.endsAt);
    const campHtml = camps.map((c) => {
      const kids = open.filter((t) => t.kind === 'op' && t.parentId === c.id).sort((a, b) => (a.landFrom ?? a.endsAt) - (b.landFrom ?? b.endsAt));
      return `<div class="tm-camp">${card(c)}${kids.length ? `<div class="tm-kids">${kids.map((k) => card(k, true)).join('')}</div>` : ''}</div>`;
    }).join('');
    return `${camps.length ? `<h3 class="tm-rail-h">${KIND_ICON.campaign} ${esc(L('teamCampaigns'))}</h3><div class="tm-group">${campHtml}</div>` : ''}
      ${ops.length ? `<h3 class="tm-rail-h">${KIND_ICON.op} ${esc(L('teamOpsList'))}</h3><div class="tm-group">${ops.map((t) => card(t)).join('')}</div>` : ''}
      ${arch.length ? `<h3 class="tm-rail-h">${esc(L('teamArchived'))}</h3><div class="tm-group">${arch.map((t) => card(t)).join('')}</div>` : ''}`;
  }

  private roleSelect(value: string, attrs: string): string {
    const { L, esc } = this.o;
    const custom = !!value && !MEMBER_ROLE_KEYS[value];
    const opts = [`<option value="">${esc(L('teamRoleNone'))}</option>`,
      ...Object.entries(MEMBER_ROLE_KEYS).map(([k, key]) => `<option value="${k}"${k === value ? ' selected' : ''}>${ROLE_ICON[k]} ${esc(L(key))}</option>`),
      `<option value="__custom"${custom ? ' selected' : ''}>${esc(custom ? value : L('teamRoleCustom'))}</option>`];
    return `<select class="tm-role-sel" ${attrs}>${opts.join('')}</select>`;
  }
  private roleBadge(role: string): string {
    const { L, esc } = this.o;
    if (!role) return '';
    const key = MEMBER_ROLE_KEYS[role];
    return `<span class="tm-role r-${esc(key ? role : 'custom')}">${key ? `${ROLE_ICON[role]} ${esc(L(key))}` : `🏷️ ${esc(role)}`}</span>`;
  }
  /** Ask for a custom role text when "Custom…" is picked; returns null when cancelled. */
  private customRole(sel: HTMLSelectElement, current: string): string | null {
    if (sel.value !== '__custom') return sel.value;
    const v = prompt(this.o.L('teamCustomRole'), current && !MEMBER_ROLE_KEYS[current] ? current : '');
    return v == null ? null : v.trim().slice(0, 30);
  }

  // ------------------------------------------------------------------ create form
  private newDraft(kind: Kind, parentId = ''): Draft {
    const start = this.now() + 3 * 3600;
    return {
      kind, name: '', color: kind === 'op' ? '#c45c26' : '#5865f2', parentId,
      landFrom: kind === 'op' ? localInput(start) : '', landTo: '', ends: kind === 'op' ? localInput(start + 3 * 3600) : '',
      members: new Map(), targets: new Map(), islands: new Map(), x0: '', y0: '', x1: '', y1: '',
    };
  }

  private createForm(d: TeamsListView, f: Draft): string {
    const { L, esc } = this.o;
    const camps = d.teams.filter((t) => t.kind === 'campaign' && t.status === 'open');
    const seg = (['op', 'campaign'] as Kind[]).map((k) => `<button type="button" class="tm-seg${f.kind === k ? ' on' : ''}" data-a="kind" data-kind="${k}">${KIND_ICON[k]} ${esc(L(k === 'op' ? 'teamKindOp' : 'teamKindCampaign'))}</button>`).join('');
    const timing = f.kind === 'op'
      ? `<label>${esc(L('teamLandFrom'))}<input data-f="landFrom" type="datetime-local" value="${esc(f.landFrom)}"></label>
         <label>${esc(L('teamLandTo'))}<input data-f="landTo" type="datetime-local" value="${esc(f.landTo)}"></label>
         <label>${esc(L('teamEnds'))}<input data-f="ends" type="datetime-local" value="${esc(f.ends)}" required></label>
         <p class="tm-warn err small" data-warn hidden></p>
         ${camps.length ? `<label>${esc(L('teamParent'))}<select data-f="parentId"><option value="">${esc(L('teamParentNone'))}</option>${camps.map((c) => `<option value="${c.id}"${String(c.id) === f.parentId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>` : ''}`
      : `<label>${esc(L('teamEndsOptional'))}<input data-f="ends" type="datetime-local" value="${esc(f.ends)}"></label>`;
    const tchips = [...f.targets.values()].map((t) => `<span class="sx-chip tm-chip">🏛️ ${esc(t.name)}${t.player ? ` <span class="muted">${esc(t.player)}</span>` : ''} <button type="button" class="tm-x" data-a="d-tgt-del" data-town="${t.id}" aria-label="${esc(L('teamRemove'))}">×</button></span>`).join('');
    const ichips = [...f.islands.keys()].map((k) => `<span class="sx-chip tm-chip">🏝️ ${esc(L('teamIsland', { xy: k }))} <button type="button" class="tm-x" data-a="d-isl-del" data-k="${esc(k)}" aria-label="${esc(L('teamRemove'))}">×</button></span>`).join('');
    const memberRows = [...f.members.entries()].map(([uid, role]) => {
      const p = d.people.find((x) => x.userId === uid);
      return `<li class="tm-dmem"><span class="tm-av">${esc((p?.name || '?').slice(0, 1).toUpperCase())}</span><span class="tm-dmem-n">${esc(p ? personLabel(p) : uid)}${p && !p.playerId ? ` <span class="muted small">· ${esc(L('teamNotLinked'))}</span>` : ''}</span>
        ${this.roleSelect(role, `data-a="d-role" data-u="${esc(uid)}"`)}<button type="button" class="tm-x" data-a="d-mem-del" data-u="${esc(uid)}" aria-label="${esc(L('teamRemove'))}">×</button></li>`;
    }).join('');
    return `<form class="tm-form tm-sec" data-a="create" autocomplete="off">
      <div class="tm-segs">${seg}</div>
      <p class="muted small">${esc(L(f.kind === 'op' ? 'teamKindOpHint' : 'teamKindCampaignHint'))}</p>
      ${this.o.world ? '' : `<p class="err">${esc(L('teamNeedWorld'))}</p>`}
      <div class="tm-fields">
        <label class="tm-f-name">${esc(L('teamName'))}<input data-f="name" required maxlength="60" value="${esc(f.name)}"></label>
        <label class="tm-f-col">${esc(L('teamColor'))}<input data-f="color" type="color" value="${esc(f.color)}"></label>
      </div>
      <div class="tm-fields tm-fields-t">${timing}</div>
      <fieldset class="tm-fieldset"><legend>${esc(L(f.kind === 'op' ? 'teamTargets' : 'teamFocus'))}</legend>
        <p class="muted small">${esc(L(f.kind === 'op' ? 'teamTargetsHint' : 'teamFocusHint'))}</p>
        <div class="tm-add-t"><input id="tm-tq" data-keep="cq" type="search" placeholder="${esc(L('teamSearchTown'))}"><ul class="tm-sugg" id="tm-sugg" hidden></ul></div>
        <div class="tm-pick-sel">${tchips}${ichips}${tchips || ichips ? '' : `<span class="muted small">${esc(L('teamNone'))}</span>`}</div>
      </fieldset>
      <fieldset class="tm-fieldset"><legend>${esc(L('teamMembers'))} <span class="sx-count">${f.members.size}</span></legend>
        <ul class="tm-dmems">${memberRows}</ul>
        ${this.pickerHtml(d.people, new Set(f.members.keys()))}
      </fieldset>
      <details class="tm-adv"><summary>${esc(L('teamAdvanced'))}: ${esc(L('teamRegion'))}</summary>
        <p class="muted small">${esc(L('teamRegionHint'))}</p>
        <div class="tm-region"><label>${esc(L('teamX0'))}<input data-f="x0" type="number" step="1" value="${esc(f.x0)}"></label>
        <label>${esc(L('teamY0'))}<input data-f="y0" type="number" step="1" value="${esc(f.y0)}"></label>
        <label>${esc(L('teamX1'))}<input data-f="x1" type="number" step="1" value="${esc(f.x1)}"></label>
        <label>${esc(L('teamY1'))}<input data-f="y1" type="number" step="1" value="${esc(f.y1)}"></label></div>
      </details>
      <div class="tm-act"><button class="btn" type="submit">${KIND_ICON[f.kind]} ${esc(L('teamCreate'))}</button>
        <button class="btn ghost" type="button" data-a="cancel">${esc(L('teamCancel'))}</button></div>
    </form>`;
  }

  private pickerHtml(people: TeamPerson[], exclude: Set<string>): string {
    const { L, esc } = this.o;
    const rows = people.filter((p) => !exclude.has(p.userId)).map((p) => {
      const hay = `${p.name} ${p.playerName} ${p.userId}`.toLowerCase();
      return `<li data-uid="${esc(p.userId)}" data-hay="${esc(hay)}"><b>${esc(p.name)}</b>${p.playerName ? ` <span class="muted">${esc(p.playerName)}</span>` : ` <span class="muted small">· ${esc(L('teamNotLinked'))}</span>`}</li>`;
    }).join('');
    return `<div class="tm-picker">
      <input type="search" class="tm-pick-q" data-keep="pq" placeholder="${esc(L('teamSearchPeople'))}">
      <ul class="tm-pick-list">${rows || `<li class="muted tm-pick-empty">${esc(L('teamNoPeople'))}</li>`}</ul>
      <p class="muted small">${esc(L('teamPickHint'))}</p>
    </div>`;
  }

  // ------------------------------------------------------------------ detail
  private detailHtml(t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const now = this.now();
    const at = (s: number) => esc(fmtAt(s, lang, tz, now));
    const stKey = t.status === 'open' ? 'teamOpen' : t.status === 'expired' ? 'teamExpired' : 'teamArchived';
    const win = t.landFrom ? (t.landTo && t.landTo !== t.landFrom ? `${at(t.landFrom)} – ${at(t.landTo)}` : at(t.landFrom)) : '';
    const meta: string[] = [];
    if (t.kind === 'op' && t.landFrom) meta.push(`<span class="tm-meta-i">🕒 ${esc(L('teamLandWindow'))}: <b>${win}</b>${t.status === 'open' && t.landFrom > now ? ` · <span class="sx-cd" data-end="${t.landFrom}"></span>` : ''}</span>`);
    meta.push(`<span class="tm-meta-i">⏳ ${esc(L('teamEnds'))}: ${t.endsAt ? `<b>${at(t.endsAt)}</b>${t.status === 'open' ? ` · <span class="sx-cd" data-end="${t.endsAt}"></span>` : ''}` : esc(L('teamNoEnd'))}</span>`);
    meta.push(`<span class="tm-meta-i muted">👤 ${esc(t.createdByName)}</span>`);
    const parent = t.parent ? `<button type="button" class="tm-link" data-a="goto" data-id="${t.parent.id}">${KIND_ICON.campaign} ${esc(L('teamInCampaign', { name: t.parent.name }))}</button>` : '';
    const manage = t.canEdit ? `<div class="tm-manage">
        ${t.kind === 'op' ? `<label>${esc(L('teamLandFrom'))}<input id="tm-lf" data-keep="lf" type="datetime-local" value="${t.landFrom ? localInput(t.landFrom) : ''}"></label>
        <label>${esc(L('teamLandTo'))}<input id="tm-lt" data-keep="lt" type="datetime-local" value="${t.landTo && t.landTo !== t.landFrom ? localInput(t.landTo) : ''}"></label>
        <p class="tm-warn err small" data-warn-d hidden></p>
        <button class="btn small ghost" type="button" data-a="window">${esc(L('teamSaveWindow'))}</button>` : ''}
        <label>${esc(L('teamExtendTo'))}<input id="tm-ext" data-keep="ext" type="datetime-local" value="${localInput(Math.max(t.endsAt || now, now) + (t.kind === 'op' ? 3600 : 7 * 86400))}"></label>
        <button class="btn small" type="button" data-a="extend">${esc(L('teamExtend'))}</button>
        <button class="btn small danger" type="button" data-a="close">${esc(L('teamClose'))}</button></div>` : '';
    const landings = t.targets.reduce((n, x) => n + x.landings.length, 0) + t.areas.reduce((n, a) => n + a.landings.length, 0);
    const conflicts = t.targets.reduce((n, x) => n + x.conflicts.length, 0);
    const stat = (k: WebKey, v: number | string, cls = '') => `<div class="tm-stat${cls}"><b>${esc(String(v))}</b><span>${esc(L(k))}</span></div>`;
    const stats = `<div class="tm-stats">${stat('teamStatTargets', t.targets.length + t.focus.islands.length)}${stat('teamStatMembers', t.members.length)}${stat('teamStatLandings', landings)}${stat('teamStatConflicts', conflicts, conflicts ? ' bad' : '')}
      ${t.tally ? `${stat('teamTallyTaken', t.tally.taken, ' good')}${stat('teamTallyLost', t.tally.lost, t.tally.lost ? ' bad' : '')}` : ''}</div>`;
    const hero = `<header class="tm-sec tm-hero" style="--tc:${esc(t.color)}">
        <div class="tm-hero-h"><span class="tm-hero-ic">${KIND_ICON[t.kind]}</span>
          <div class="tm-hero-t"><div class="tm-hero-k"><span class="tm-kind-b">${esc(L(t.kind === 'op' ? 'teamKindOp' : 'teamKindCampaign'))}</span><span class="sx-badge ${t.status === 'open' ? 'ok' : 'stale'}">${esc(L(stKey))}</span>${parent}</div>
            <h2>${esc(t.name)}</h2>
            <p class="tm-hero-meta">${meta.join('')}</p>
            ${t.status !== 'open' ? `<p class="muted small">${esc(L('teamReadonly'))}</p>` : ''}</div></div>
        ${stats}${manage}</header>`;
    const summary = t.summary ? this.summaryHtml(t.summary, tz) : '';
    const alerts = t.alerts.length ? `<section class="tm-sec"><h3>⚠️ ${esc(L('teamAlerts'))} <span class="sx-count">${t.alerts.length}</span></h3>
      <div class="tm-alerts">${t.alerts.map((a) => `<div class="tm-alert tm-alert-${a.kind}"><b>${esc(L(ALERT_KEY[a.kind]))}</b> <span>${esc(a.text)}</span>
        <span class="muted small">${at(a.at)}</span></div>`).join('')}</div></section>` : '';
    const addT = t.canEdit ? `<div class="tm-add-t"><input id="tm-tq" data-keep="tq" type="search" placeholder="${esc(L('teamSearchTown'))}">
        <button class="btn small ghost" type="button" data-a="pick">🗺️ ${esc(L('teamPickTown'))}</button><ul class="tm-sugg" id="tm-sugg" hidden></ul></div>` : '';
    const cards = t.targets.map((x) => this.targetCard(x, t, tz)).join('');
    const areaCards = t.areas.map((a) => this.areaCard(a, t, tz)).join('');
    const board = `<section class="tm-sec"><h3>${t.kind === 'op' ? '🎯' : '🧭'} ${esc(L(t.kind === 'op' ? 'teamTargets' : 'teamFocus'))}</h3>
      ${t.canEdit ? `<p class="muted small">${esc(L(t.kind === 'op' ? 'teamTargetsHint' : 'teamFocusHint'))}</p>` : ''}${addT}
      ${cards || areaCards ? `<div class="tm-grid">${cards}${areaCards}</div>` : `<p class="muted small sx-none">${esc(L('teamNoTargetsYet'))}</p>`}</section>`;
    const tally = t.tally ? `<section class="tm-sec"><h3>📊 ${esc(L('teamTally'))}</h3>
      <div class="tm-tally"><span class="tm-tl-n good">${esc(L('teamTallyTaken'))} <b>${t.tally.taken}</b></span><span class="tm-tl-n bad">${esc(L('teamTallyLost'))} <b>${t.tally.lost}</b></span><span class="tm-tl-n">${esc(L('teamTallyOther'))} <b>${t.tally.other}</b></span></div>
      ${t.tally.recent.length ? `<ol class="tm-board">${t.tally.recent.map((r) => `<li><span class="tm-out out-${r.outcome}">${esc(L(OUT_KEY[r.outcome]))}</span> <b>${esc(r.townName)}</b> <span class="muted small">${esc(r.from || L('teamGhostOwner'))} → ${esc(r.to || '?')} · ${at(r.time)}</span></li>`).join('')}</ol>` : `<p class="muted small sx-none">${esc(L('teamNone'))}</p>`}</section>` : '';
    const children = t.kind === 'campaign' ? `<section class="tm-sec"><h3>${KIND_ICON.op} ${esc(L('teamOpsInCampaign'))} <span class="sx-count">${t.children.length}</span></h3>
      ${t.children.length ? `<div class="tm-kidlist">${t.children.map((c) => `<button type="button" class="tm-kid" data-a="goto" data-id="${c.id}"><i class="tm-swatch" style="background:${esc(c.color)}"></i><b>${esc(c.name)}</b>
        <span class="muted small">${c.landFrom ? at(c.landFrom) : ''}${c.status !== 'open' ? ` · ${esc(L(c.status === 'expired' ? 'teamExpired' : 'teamArchived'))}` : ''} · ${esc(L('teamMembersN', { n: c.memberCount }))} · ${esc(L('teamTargetsN', { n: c.targetCount }))}</span></button>`).join('')}</div>` : `<p class="muted small sx-none">${esc(L('teamNone'))}</p>`}
      ${list.canCreate && t.status === 'open' ? `<div class="tm-act"><button class="btn small" type="button" data-a="new-child">${KIND_ICON.op} ${esc(L('teamNewOpHere'))}</button></div>` : ''}</section>` : '';
    return `${hero}${summary}${alerts}${board}${tally}${children}${this.membersHtml(t, list, tz)}`;
  }

  private landingRow(l: TeamLanding, t: TeamDetail, tz: string, cf: TeamConflict[], withTown = false): string {
    const { L, esc, lang } = this.o;
    const now = this.now();
    const m = t.members.find((x) => x.userId === l.memberUserId);
    const who = m ? (m.userName || m.playerName) : (l.player || '?');
    const flag = cf.length ? `<em class="tm-cf">⚠ ${esc(cf.map((c) => L(CF_KEY[c.kind] ?? 'teamAlertConflict')).join(' · '))}</em>` : '';
    const inWin = t.kind === 'op' && t.landFrom ? (l.at >= t.landFrom - 1 && l.at <= (t.landTo ?? t.landFrom) + 1) : null;
    const from = l.label ? l.label.split(' → ')[0] : '';
    const st = l.status && l.status !== 'sent' ? ` <span class="sx-badge ${l.status === 'failed' ? 'bad' : ''}">${esc(l.status)}</span>` : '';
    return `<li class="tm-land${cf.length ? ' bad' : ''}${inWin === false ? ' outwin' : ''}" data-src="${esc(l.source)}">
      <span class="tm-lk k-${esc(l.kind)}" title="${esc(l.kind)}">${LAND_ICON[l.kind] ?? '•'}</span>
      <span class="tm-lm"><b>${esc(who)}</b>${withTown && l.townName ? ` → ${esc(l.townName)}` : ''}${from ? ` <span class="muted small">${esc(from)}</span>` : ''}${st}${m?.role ? ` ${this.roleBadge(m.role)}` : ''}${flag}</span>
      <span class="tm-lt"><span class="sx-cd" data-end="${l.at}">${esc(l.at - now >= 0 ? L('teamEta', { t: fmtCd(l.at - now) }) : L('teamAgo', { t: fmtCd(now - l.at) }))}</span>
        <span class="muted small">${esc(fmtAt(l.at, lang, tz, now))}${inWin === false ? ` · ${esc(L('teamOutWindow'))}` : ''}</span></span></li>`;
  }

  private targetCard(x: TeamTargetView, t: TeamDetail, tz: string): string {
    const { L, esc } = this.o;
    const now = this.now();
    const ls = x.landings.filter((l) => l.source !== 'live' || l.at + ARRIVAL_GRACE_SEC >= now);
    const state = x.conflicts.length ? 'bad' : ls.length ? 'ok' : 'wait';
    const owner = x.owner ? `${esc(x.owner)}${x.ownerAlliance ? ` <span class="sx-al">[${esc(x.ownerAlliance)}]</span>` : ''}` : `<i>${esc(L('teamGhostOwner'))}</i>`;
    const job = x.role && JOB_KEY[x.role] ? `<span class="sx-badge">${esc(L(JOB_KEY[x.role]))}</span>` : '';
    return `<article class="tm-tc st-${state}">
      <header><div class="tm-tc-h"><b class="tm-tc-n">🏛️ ${esc(x.townName)}</b>${job}
        <span class="muted small">${owner}${x.points != null ? ` · ${esc(L('teamPts', { n: x.points.toLocaleString() }))}` : ''}${x.islandX != null ? ` · ${x.islandX}|${x.islandY}` : ''}</span></div>
        <span class="tm-st st-${state}">${esc(L(state === 'bad' ? 'teamCardBad' : state === 'ok' ? 'teamCardOk' : 'teamCardWait'))}</span>
        ${t.canEdit ? `<button class="tm-x" type="button" data-a="tgt-del" data-tid="${x.id}" title="${esc(L('teamRemove'))}">×</button>` : ''}</header>
      ${ls.length ? `<ol class="tm-lands">${ls.map((l) => this.landingRow(l, t, tz, x.conflicts.filter((c) => c.a === l.id || c.b === l.id))).join('')}</ol>` : `<p class="muted small tm-none">${esc(L('teamNoActivity'))}</p>`}
    </article>`;
  }

  private areaCard(a: TeamAreaView, t: TeamDetail, tz: string): string {
    const { L, esc } = this.o;
    const now = this.now();
    const ls = a.landings.filter((l) => l.source !== 'live' || l.at + ARRIVAL_GRACE_SEC >= now);
    const title = a.kind === 'island' ? `🏝️ ${esc(L('teamIsland', { xy: a.label }))}` : `▭ ${esc(L('teamAreaRegion', { r: a.label }))}`;
    return `<article class="tm-tc tm-area st-${ls.length ? 'ok' : 'wait'}">
      <header><div class="tm-tc-h"><b class="tm-tc-n">${title}</b><span class="muted small">${esc(L('teamTownsOnIsland', { n: a.towns }))} · ${esc(L('teamAreaOther'))}</span></div>
        ${t.canEdit && a.kind === 'island' ? `<button class="tm-x" type="button" data-a="isl-del" data-x="${a.x}" data-y="${a.y}" title="${esc(L('teamRemove'))}">×</button>` : ''}</header>
      ${ls.length ? `<ol class="tm-lands">${ls.map((l) => this.landingRow(l, t, tz, [], true)).join('')}</ol>` : `<p class="muted small tm-none">${esc(L('teamNoActivity'))}</p>`}
    </article>`;
  }

  private membersHtml(t: TeamDetail, list: TeamsListView, tz: string): string {
    const { L, esc, lang } = this.o;
    const now = this.now();
    const rows = [...t.members].sort((a, b) => b.landings - a.landings || (a.userName || '').localeCompare(b.userName || '')).map((m) => {
      const act = m.landings || m.failed
        ? `<span class="tm-ma"><b>${esc(L('teamLandingsN', { n: m.landings }))}</b>${m.failed ? ` · <span class="bad">${esc(L('teamFailed'))} ${m.failed}</span>` : ''}${m.nextAt ? ` · ${esc(L('teamNextAt', { t: fmtAt(m.nextAt, lang, tz, now) }))}` : m.lastAt ? ` · ${esc(L('teamLastAt', { t: fmtAt(m.lastAt, lang, tz, now) }))}` : ''}</span>`
        : `<span class="tm-noact">${esc(L('teamNoActivity'))}</span>`;
      const role = t.canEdit ? this.roleSelect(m.role, `data-a="mem-role" data-u="${esc(m.userId)}" data-keep="role-${esc(m.userId)}"`) : this.roleBadge(m.role);
      const rm = t.canEdit && m.userId !== t.createdBy ? `<button class="tm-x" type="button" data-a="mem-del" data-u="${esc(m.userId)}" title="${esc(L('teamRemove'))}">×</button>` : '';
      return `<li class="tm-mrow${m.landings ? ' active' : ''}"><span class="tm-av">${esc((m.userName || m.playerName || '?').slice(0, 1).toUpperCase())}</span>
        <span class="tm-mn"><b>${esc(m.userName || m.userId)}</b>${m.playerName ? `<span class="muted small">${esc(m.playerName)}</span>` : `<span class="muted small">${esc(L('teamNotLinked'))}</span>`}</span>
        <span class="tm-mr">${role}</span>${act}${rm}</li>`;
    }).join('');
    const have = new Set(t.members.map((m) => m.userId));
    return `<section class="tm-sec"><h3>👥 ${esc(L('teamMembers'))} <span class="sx-count">${t.members.length}</span></h3>
      <ul class="tm-mlist">${rows}</ul>${t.canEdit ? this.pickerHtml(list.people, have) : ''}</section>`;
  }

  private summaryHtml(s: TeamSummary, tz: string): string {
    const { L, esc, lang } = this.o;
    const tg = s.targets.map((t) => `<li>${esc(t.name)}${t.role && JOB_KEY[t.role] ? ` · ${esc(L(JOB_KEY[t.role]))}` : ''} · <b class="out-${t.outcome}">${esc(L(OUT_KEY[t.outcome] ?? 'teamUnknown'))}</b></li>`).join('');
    const mem = s.members.map((m) => `<li>${esc(m.name)}${m.role ? ` ${this.roleBadge(m.role)}` : ''} · ${m.landings != null ? `${esc(L('teamLandingsN', { n: m.landings }))} · ` : ''}${esc(L('teamSent'))} ${m.sent} · ${esc(L('teamFailed'))} ${m.failed}</li>`).join('');
    const cf = s.conflicts.map((c) => `<li>${esc(L(CF_KEY[c.kind] ?? 'teamAlertConflict'))} · #${c.townId}</li>`).join('') || `<li class="muted">${esc(L('teamNone'))}</li>`;
    return `<section class="tm-sec tm-sum"><h3>📜 ${esc(L('teamSummary'))}</h3>
      <p class="muted small">${esc(L('teamClosedAt', { t: fmtAt(s.closedAt, lang, tz, this.now()) }))} · ${esc(L(s.reason === 'expired' ? 'teamExpired' : 'teamArchived'))}</p>
      <div class="tm-sum-g"><div><h4>${esc(L('teamTargets'))}</h4><ul>${tg || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul></div>
      <div><h4>${esc(L('teamSends'))}</h4><ul>${mem || `<li class="muted">${esc(L('teamNone'))}</li>`}</ul></div>
      <div><h4>${esc(L('teamConflicts'))}</h4><ul>${cf}</ul></div></div></section>`;
  }

  // ------------------------------------------------------------------ events
  private bind() {
    const $ = <T extends HTMLElement = HTMLElement>(sel: string) => [...this.el.querySelectorAll<T>(sel)];
    $('.tm-card[data-id], [data-a=goto]').forEach((b) => b.addEventListener('click', () => this.select(Number(b.dataset.id))));
    $('[data-a=new]').forEach((b) => b.addEventListener('click', () => { this.draft = this.newDraft((b.dataset.kind as Kind) || 'op'); this.flashMsg = ''; this.render(); }));
    $('[data-a=new-child]').forEach((b) => b.addEventListener('click', () => { this.draft = this.newDraft('op', String(this.detail?.id ?? '')); this.flashMsg = ''; this.render(); }));
    $('[data-a=cancel]').forEach((b) => b.addEventListener('click', () => { this.draft = null; this.render(); }));
    const form = this.el.querySelector<HTMLFormElement>('[data-a=create]');
    if (form && this.draft) this.bindForm(form, this.draft);
    $('[data-a=extend]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'extend', id: this.selected, endsAt: parseLocal(this.val('#tm-ext')) })));
    const winCheck = () => {
      const issue = windowIssue(parseLocal(this.val('#tm-lf')), parseLocal(this.val('#tm-lt')), this.detail?.endsAt ?? null);
      const w = this.el.querySelector<HTMLElement>('[data-warn-d]');
      if (w) { w.hidden = !issue; w.textContent = issue ? this.o.L(issue) : ''; }
      $('[data-a=window]').forEach((b) => { (b as HTMLButtonElement).disabled = !!issue; });
      return !issue;
    };
    this.el.querySelectorAll('#tm-lf, #tm-lt').forEach((i) => { i.addEventListener('input', winCheck); i.addEventListener('change', winCheck); });
    winCheck();
    $('[data-a=window]').forEach((b) => b.addEventListener('click', () => { if (winCheck()) void this.act({ action: 'update', id: this.selected, landFrom: parseLocal(this.val('#tm-lf')), landTo: parseLocal(this.val('#tm-lt')) }); }));
    $('[data-a=close]').forEach((b) => b.addEventListener('click', () => { if (confirm(this.o.L('teamConfirmClose'))) void this.act({ action: 'close', id: this.selected }); }));
    $('[data-a=mem-del]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'member.remove', id: this.selected, userId: b.dataset.u })));
    $<HTMLSelectElement>('[data-a=mem-role]').forEach((s) => s.addEventListener('change', () => {
      const cur = this.detail?.members.find((m) => m.userId === s.dataset.u)?.role ?? '';
      const role = this.customRole(s, cur);
      s.blur();
      if (role == null) { this.render(); return; }
      void this.act({ action: 'member.role', id: this.selected, userId: s.dataset.u, role });
    }));
    $('[data-a=tgt-del]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'target.remove', id: this.selected, targetId: Number(b.dataset.tid) })));
    $('[data-a=isl-del]').forEach((b) => b.addEventListener('click', () => void this.act({ action: 'island.remove', id: this.selected, x: Number(b.dataset.x), y: Number(b.dataset.y) })));
    $('[data-a=pick]').forEach((b) => b.addEventListener('click', () => { if (this.selected) this.o.onPickTown(this.selected); }));
    this.bindPicker();
    this.bindTownSearch();
  }

  private val(sel: string): string { return this.el.querySelector<HTMLInputElement>(sel)?.value ?? ''; }

  private select(id: number) {
    if (!id) return;
    this.draft = null; this.selected = id; this.flashMsg = '';
    if (this.detail?.id !== id) { this.detail = null; this.detailSig = ''; }
    this.render();
    this.el.dispatchEvent(new CustomEvent('tm-select', { detail: { id } }));
  }

  /** Inline warning under the landing inputs; the create button is disabled while the window is wrong. */
  private checkDraftWindow(form: HTMLFormElement, f: Draft): boolean {
    if (f.kind !== 'op') return true;
    const issue = windowIssue(parseLocal(f.landFrom), parseLocal(f.landTo), parseLocal(f.ends));
    const w = form.querySelector<HTMLElement>('[data-warn]');
    if (w) { w.hidden = !issue; w.textContent = issue ? this.o.L(issue) : ''; }
    const b = form.querySelector<HTMLButtonElement>('button[type=submit]');
    if (b) b.disabled = !!issue;
    return !issue;
  }
  private bindForm(form: HTMLFormElement, f: Draft) {
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-f]').forEach((i) => {
      const upd = () => { (f as unknown as Record<string, string>)[i.dataset.f!] = i.value; this.checkDraftWindow(form, f); };
      i.addEventListener('input', upd); i.addEventListener('change', upd);
    });
    this.checkDraftWindow(form, f);
    form.querySelectorAll<HTMLElement>('[data-a=kind]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.kind as Kind;
      if (k === f.kind) return;
      const next = this.newDraft(k);
      next.name = f.name; next.members = f.members; next.targets = f.targets; next.islands = k === 'campaign' ? f.islands : new Map();
      this.draft = next; this.render();
    }));
    form.querySelectorAll<HTMLElement>('[data-a=d-tgt-del]').forEach((b) => b.addEventListener('click', () => { f.targets.delete(Number(b.dataset.town)); this.render(); }));
    form.querySelectorAll<HTMLElement>('[data-a=d-isl-del]').forEach((b) => b.addEventListener('click', () => { f.islands.delete(b.dataset.k!); this.render(); }));
    form.querySelectorAll<HTMLElement>('[data-a=d-mem-del]').forEach((b) => b.addEventListener('click', () => { f.members.delete(b.dataset.u!); this.render(); }));
    form.querySelectorAll<HTMLSelectElement>('[data-a=d-role]').forEach((s) => s.addEventListener('change', () => {
      const role = this.customRole(s, f.members.get(s.dataset.u!) ?? '');
      if (role != null) f.members.set(s.dataset.u!, role);
      this.render();
    }));
    form.addEventListener('submit', (e) => { e.preventDefault(); void this.onCreate(f); });
  }

  private bindPicker() {
    const root = this.el.querySelector('.tm-picker');
    if (!root) return;
    const q = root.querySelector<HTMLInputElement>('.tm-pick-q');
    const list = root.querySelector<HTMLElement>('.tm-pick-list');
    const filter = () => {
      const s = (q?.value ?? '').trim().toLowerCase();
      list?.querySelectorAll<HTMLElement>('[data-uid]').forEach((li) => { li.hidden = !!s && !(li.dataset.hay || '').includes(s); });
    };
    q?.addEventListener('input', filter);
    filter();
    list?.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-uid]');
      if (!li) return;
      const userId = li.dataset.uid!;
      if (this.draft) { this.draft.members.set(userId, ''); this.render(); return; }
      void this.act({ action: 'member.add', id: this.selected, userId });
    });
  }

  private bindTownSearch() {
    const q = this.el.querySelector<HTMLInputElement>('#tm-tq');
    const box = this.el.querySelector<HTMLElement>('#tm-sugg');
    if (!q || !box) return;
    let timer: number | undefined;
    q.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => void this.searchTowns(q.value, box), 200); });
    q.addEventListener('keydown', (e) => { if (e.key === 'Escape') { box.hidden = true; } });
    if (q.value.trim()) void this.searchTowns(q.value, box);
  }

  private async searchTowns(q: string, box: HTMLElement) {
    const { esc, L } = this.o;
    if (q.trim().length < 1) { box.hidden = true; box.innerHTML = ''; return; }
    const r = await this.o.get(`/api/teams?towns=1&q=${encodeURIComponent(q)}`);
    if (!r.ok) return;
    const towns = ((await r.json()) as { towns?: TownHit[] }).towns ?? [];
    if (!towns.length) { box.hidden = true; return; }
    const campaign = this.draft ? this.draft.kind === 'campaign' : this.detail?.kind === 'campaign';
    box.hidden = false;
    box.innerHTML = towns.map((t) => `<li data-town="${t.id}"><span class="tm-sg-m"><b>${esc(t.name)}</b> <span class="muted small">${t.player ? esc(t.player) : esc(L('teamGhostOwner'))}${t.alliance ? ` [${esc(t.alliance)}]` : ''} · ${t.islandX}|${t.islandY} · ${esc(L('teamPts', { n: t.points.toLocaleString() }))}</span></span>
      <span class="tm-sg-a"><button type="button" class="btn small" data-add="town">${esc(L('teamAddTown'))}</button>${campaign ? `<button type="button" class="btn small ghost" data-add="island">${esc(L('teamAddIsland'))}</button>` : ''}</span></li>`).join('');
    box.querySelectorAll<HTMLElement>('[data-town]').forEach((li) => {
      const t = towns.find((x) => x.id === Number(li.dataset.town))!;
      const add = (what: string) => {
        box.hidden = true;
        const input = this.el.querySelector<HTMLInputElement>('#tm-tq');
        if (input) input.value = '';
        if (this.draft) {
          if (what === 'island') this.draft.islands.set(`${t.islandX}|${t.islandY}`, { x: t.islandX, y: t.islandY });
          else this.draft.targets.set(t.id, t);
          this.render();
          return;
        }
        if (what === 'island') void this.act({ action: 'island.add', id: this.selected, x: t.islandX, y: t.islandY });
        else void this.act({ action: 'target.add', id: this.selected, townId: t.id, townName: t.name, islandX: t.islandX, islandY: t.islandY });
      };
      li.querySelectorAll<HTMLElement>('[data-add]').forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); add(b.dataset.add!); }));
      li.addEventListener('mousedown', (e) => { if (!(e.target as HTMLElement).closest('[data-add]')) { e.preventDefault(); add('town'); } });
    });
  }

  private async onCreate(f: Draft) {
    if (this.busy) return;
    const name = f.name.trim();
    if (!name) { this.flash(this.o.L('teamName')); return; }
    if (f.kind === 'op') {
      const issue = windowIssue(parseLocal(f.landFrom), parseLocal(f.landTo), parseLocal(f.ends));
      if (issue) { this.flash(this.o.L(issue)); return; }
    }
    const n = (v: string) => (v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    const x0 = n(f.x0), y0 = n(f.y0), x1 = n(f.x1), y1 = n(f.y1);
    const region = x0 != null && y0 != null && x1 != null && y1 != null ? { x0, y0, x1, y1 } : null;
    const body: Record<string, unknown> = {
      action: 'create', kind: f.kind, name, color: f.color, endsAt: parseLocal(f.ends), region,
      members: [...f.members.entries()].map(([userId, role]) => ({ userId, role })),
      targets: [...f.targets.values()].map((t) => ({ townId: t.id, townName: t.name, islandX: t.islandX, islandY: t.islandY })),
    };
    if (f.kind === 'op') { body.landFrom = parseLocal(f.landFrom); body.landTo = parseLocal(f.landTo); if (f.parentId) body.parentId = Number(f.parentId); }
    else body.focus = { islands: [...f.islands.values()] };
    this.busy = true;
    try {
      const r = await this.o.post('/api/teams', body);
      if (r.ok && r.body.id) {
        this.draft = null; this.flashMsg = '';
        this.selected = Number(r.body.id); this.detail = null; this.detailSig = '';
        this.render();
        this.el.dispatchEvent(new CustomEvent('tm-saved', { detail: { id: this.selected } }));
      } else this.flash(this.errText(r.body.error ?? r.status));
    } finally { this.busy = false; }
  }

  private async act(body: Record<string, unknown>) {
    const r = await this.o.post('/api/teams', body);
    if (r.ok) { this.flashMsg = ''; this.el.dispatchEvent(new CustomEvent('tm-saved', { detail: { id: this.selected } })); }
    else this.flash(this.errText(r.body.error ?? r.status));
  }

  /** Server error code → a translated sentence (never the raw code). */
  private errText(code: unknown): string {
    const c = String(code);
    const k = ERR_KEY[c];
    return k ? this.o.L(k) : this.o.L('teamErrGeneric', { code: c });
  }

  private flash(msg: string) {
    this.flashMsg = msg;
    let n = this.el.querySelector('.tm-flash');
    if (!n) { n = document.createElement('div'); n.className = 'tm-flash err'; this.el.querySelector('.tm-stage')?.prepend(n); }
    n.textContent = msg;
  }
}
