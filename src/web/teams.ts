/**
 * Operation teams: one-off ops and longer campaigns. CRUD, visibility, the target board (one card per target town,
 * landings in order with conflict flags), member activity, campaign focus areas with a conquest tally, in-tab alerts,
 * expiry/archive cleanup and end-of-op summaries.
 *
 * Board data is only what the bot already has: GrepoData live commands sent by the team's members (matched by their
 * linked player) to the team's targets, plus members' client-sync ops to those targets, plus public conquest data.
 * Nothing else lands on a team board (everything else is in the Live tab).
 */
import type { Store, OpTeamMemberRow, OpTeamRow, OpTeamTargetRow } from '../db.js';
import type { AdminSettings, Viewer } from '../admin/settings.js';
import { DEFAULT_SETTINGS } from '../admin/settings.js';
import type { WorldSnapshot } from '../data/snapshot.js';
import type { LiveCommand } from './types.js';
import type { IncomingCmd, SyncOp } from './syncFeeds.js';
import { commandIsVisible } from './cmdKind.js';
import {
  TEAM_LIMITS, asTeamKind, buildSummary, canCreateTeam, canManageTeam, canViewTeam, conquestTally,
  detectConflicts, inRegion, isTargetRole, landingKindFromLive, landingKindFromOp,
  normalizeRegion, parseEndsAt, parseFocus, parseSummary, parseTeamColor, parseWindow, windowError, sanitizeMemberRole, sanitizeNotes, sanitizeTeamName,
  shouldExpire, shouldPurge, sortLandings, type Conflict, type Landing, type TallyItem, type TeamFocus, type TeamKind, type TeamRegion,
  type TeamStatus, type TeamSummary, type TargetRole,
} from './teamsCore.js';

const TICK_MS = 30_000;

export interface TeamFlags { admin?: boolean; owner?: boolean; captain?: boolean; createTeams?: boolean }

export interface TeamPerson { userId: string; name: string; playerId: number | null; playerName: string }
export interface TeamListItem {
  id: number; kind: TeamKind; name: string; color: string; status: TeamStatus; endsAt: number; createdAt: number;
  landFrom: number | null; landTo: number | null; parentId: number | null;
  createdBy: string; createdByName: string; memberCount: number; targetCount: number;
  isMember: boolean; canManage: boolean;
}
export interface TeamTargetView {
  id: number; townId: number; townName: string; islandX: number | null; islandY: number | null;
  /** Current owner from the public world data. */
  owner: string; ownerAlliance: string; points: number | null;
  role?: TargetRole; assignees: string[]; notes: string; landings: Landing[]; conflicts: Conflict[];
}
/** A campaign focus island (or the optional region): landings on any town there that is not a target card already. */
export interface TeamAreaView { key: string; kind: 'island' | 'region'; label: string; x: number; y: number; towns: number; landings: (Landing & { townName: string })[] }
export interface TeamMemberView extends OpTeamMemberRow { landings: number; sent: number; failed: number; nextAt: number | null; lastAt: number | null }
export interface TimelineItem {
  id: string; at: number; kind: string; source: 'live' | 'op'; status?: string;
  townId: number; townName?: string; player?: string; memberUserId?: string; label: string;
}
export interface TeamAlert {
  id: string; kind: 'send_failed' | 'incoming' | 'conflict'; at: number; text: string; townId?: number;
}
export interface TeamTally { taken: number; lost: number; other: number; recent: (TallyItem & { townName: string; from: string; to: string })[] }
export interface TeamChild { id: number; name: string; color: string; status: TeamStatus; landFrom: number | null; landTo: number | null; endsAt: number; memberCount: number; targetCount: number }
export interface TeamDetail {
  id: number; kind: TeamKind; name: string; color: string; status: TeamStatus; endsAt: number; createdAt: number; closedAt: number | null;
  landFrom: number | null; landTo: number | null;
  createdBy: string; createdByName: string; region: TeamRegion | null; focus: TeamFocus;
  parent: { id: number; name: string } | null; children: TeamChild[];
  members: TeamMemberView[]; targets: TeamTargetView[]; areas: TeamAreaView[]; tally: TeamTally | null;
  timeline: TimelineItem[]; alerts: TeamAlert[]; summary: TeamSummary | null;
  canManage: boolean; canEdit: boolean; conflictGap: number; serverNow: number;
}

export interface TeamsListView {
  teams: TeamListItem[];
  canCreate: boolean;
  people: TeamPerson[];
  settings: { archiveDays: number; conflictGap: number; timezone: string };
  serverNow: number;
}

export interface TownHit { id: number; name: string; player: string; alliance: string; islandX: number; islandY: number; points: number }

export type TeamsResult = { status: number; body: unknown } | { status: number; error: string };

export interface TeamsDeps {
  now?: () => number;
  commands?: (guildId: string) => LiveCommand[] | Promise<LiveCommand[]>;
  snap?: (world: string) => WorldSnapshot | undefined | Promise<WorldSnapshot | undefined>;
  settings?: (guildId: string) => AdminSettings;
  /** Our side's alliances (own + pacts, the map's lists) for the campaign tally; members' alliances when absent. */
  friendly?: (guildId: string, snap: WorldSnapshot) => number[];
}

function asStatus(s: string): TeamStatus {
  return s === 'closed' || s === 'expired' ? s : 'open';
}

/** Older teams stored a target job (clear/take/support/fake); new targets have none. */
function asRole(s: string): TargetRole | undefined {
  return isTargetRole(s) ? s : undefined;
}

type Flags3 = { admin?: boolean; owner?: boolean; captainCreate?: boolean };
const flags3 = (v: TeamFlags): Flags3 => ({ admin: v.admin, owner: v.owner, captainCreate: !!(v.captain && v.createTeams) });

export class TeamsService {
  private timer: NodeJS.Timeout | null = null;
  private now: () => number;
  constructor(private store: Store, private deps: TeamsDeps = {}) {
    this.now = deps.now ?? Date.now;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { try { this.tick(); } catch { /* never throw from the timer */ } }, TICK_MS);
    this.timer.unref?.();
    this.tick();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  nowSec(): number { return Math.floor(this.now() / 1000); }

  private settings(guildId: string): AdminSettings {
    return this.deps.settings?.(guildId) ?? DEFAULT_SETTINGS;
  }
  archiveDays(guildId: string): number {
    const n = (this.settings(guildId) as AdminSettings & { teamsArchiveDays?: number }).teamsArchiveDays;
    return typeof n === 'number' ? Math.min(TEAM_LIMITS.archiveDaysMax, Math.max(TEAM_LIMITS.archiveDaysMin, Math.round(n))) : TEAM_LIMITS.archiveDaysDefault;
  }
  conflictGap(guildId: string): number {
    const n = (this.settings(guildId) as AdminSettings & { teamsConflictGap?: number }).teamsConflictGap;
    return typeof n === 'number' ? Math.min(TEAM_LIMITS.gapSecMax, Math.max(TEAM_LIMITS.gapSecMin, Math.round(n))) : TEAM_LIMITS.gapSecDefault;
  }

  flagsOf(v: Pick<Viewer, 'admin' | 'owner' | 'captain'>, guildId: string): TeamFlags {
    return { admin: v.admin, owner: v.owner, captain: v.captain, createTeams: !!this.settings(guildId).captainPerms.createTeams };
  }

  tick(): { expired: number; purged: number } {
    const now = this.nowSec();
    let expired = 0, purged = 0;
    for (const row of this.store.listOpenOpTeamsPastEnd(now)) {
      if (this.finalize(row, 'expired', now)) expired++;
    }
    for (const row of this.store.listArchivedOpTeams()) {
      const days = this.archiveDays(row.guildId);
      if (shouldPurge(asStatus(row.status), row.closedAt, now, days)) { this.store.deleteOpTeam(row.id); purged++; }
    }
    return { expired, purged };
  }

  /** Close or expire an open team, persist the summary, and freeze it read-only. */
  finalize(row: OpTeamRow, reason: 'closed' | 'expired', at: number, extra?: { commands?: LiveCommand[] }): boolean {
    if (reason === 'expired' && !shouldExpire('open', row.endsAt, at)) return false;
    const summary = this.computeSummary(row, reason, at, extra?.commands);
    return this.store.closeOpTeam(row.id, reason, at, JSON.stringify(summary));
  }

  computeSummary(row: OpTeamRow, reason: 'closed' | 'expired', at: number, commands?: LiveCommand[]): TeamSummary {
    const members = this.store.listOpTeamMembers(row.id);
    const targets = this.store.listOpTeamTargets(row.id);
    const landings = this.collectLandings(row, members, targets, commands ?? []);
    const conflicts = detectConflicts(landings, this.conflictGap(row.guildId));
    const ops = this.memberOps(row, members).filter((o) => this.scopeOf(row, targets).has(o.op.target_town_id));
    const cached = this.cachedSnap(row.world);
    const conquests = cached ? cached.conquers.map((c) => ({
      townId: c.townId, time: c.time, newPlayerId: c.newPlayerId, oldPlayerId: c.oldPlayerId,
      newAllianceId: c.newAllianceId, oldAllianceId: c.oldAllianceId,
    })) : [];
    const playerIds = new Set(members.map((m) => m.playerId).filter((x): x is number => x != null));
    const allianceIds = new Set<number>(this.friendlyOf(row, members));
    return buildSummary({
      reason, closedAt: at, createdAt: row.createdAt,
      targets: targets.map((t) => ({ townId: t.townId, name: t.townName, role: asRole(t.role) })),
      members: members.map((m) => ({ userId: m.userId, name: m.userName || m.playerName || m.userId, role: m.role || undefined, landings: landings.filter((l) => l.memberUserId === m.userId).length })),
      ops: ops.map((o) => ({ userId: o.userId, status: o.op.status })),
      conflicts, conquests, memberPlayerIds: playerIds, memberAllianceIds: allianceIds,
    });
  }

  private cachedSnap(world: string): WorldSnapshot | undefined {
    const s = this.deps.snap?.(world);
    if (s && typeof (s as Promise<WorldSnapshot>).then !== 'function') return s as WorldSnapshot;
    return undefined;
  }

  private async snapOf(world: string): Promise<WorldSnapshot | undefined> {
    const s = this.deps.snap?.(world);
    if (!s) return undefined;
    return await s;
  }

  private async commandsOf(guildId: string): Promise<LiveCommand[]> {
    const c = this.deps.commands?.(guildId);
    if (!c) return [];
    return await c;
  }

  /** Our side for the tally: the guild's own + pact alliances when known, else the members' alliances. */
  private friendlyOf(row: OpTeamRow, members: OpTeamMemberRow[]): number[] {
    const snap = this.cachedSnap(row.world);
    if (!snap) return [];
    const fromDeps = this.deps.friendly?.(row.guildId, snap) ?? [];
    if (fromDeps.length) return fromDeps;
    const out = new Set<number>();
    for (const m of members) { const a = m.playerId ? snap.players.get(m.playerId)?.allianceId : null; if (a) out.add(a); }
    return [...out];
  }

  people(guildId: string, world: string): TeamPerson[] {
    const links = this.store.linksForGuild(guildId).filter((l) => l.world === world);
    const byUser = new Map(links.map((l) => [l.userId, l] as const));
    const seen = this.store.seenMembers(guildId);
    const out: TeamPerson[] = [];
    const used = new Set<string>();
    for (const m of seen) {
      const l = byUser.get(m.userId);
      out.push({ userId: m.userId, name: m.name, playerId: l?.playerId ?? null, playerName: '' });
      used.add(m.userId);
    }
    for (const l of links) if (!used.has(l.userId)) out.push({ userId: l.userId, name: l.userId, playerId: l.playerId, playerName: '' });
    const snap = this.cachedSnap(world);
    if (snap) for (const p of out) {
      if (p.playerId && snap.players.has(p.playerId)) p.playerName = snap.players.get(p.playerId)!.name;
    }
    // Linked players first (they are the ones whose commands show up on the board).
    out.sort((a, b) => Number(!!b.playerId) - Number(!!a.playerId) || a.name.localeCompare(b.name));
    return out.slice(0, 400);
  }

  flags(v: TeamFlags): TeamFlags { return v; }

  list(guildId: string, world: string, userId: string, v: TeamFlags): TeamsListView {
    this.tick();
    const flags = flags3(v);
    const teams: TeamListItem[] = [];
    for (const row of this.store.listOpTeams(guildId, world)) {
      const members = this.store.listOpTeamMembers(row.id);
      if (!canViewTeam(userId, members.map((m) => m.userId), flags)) continue;
      teams.push({
        id: row.id, kind: row.kind, name: row.name, color: row.color, status: asStatus(row.status), endsAt: row.endsAt, createdAt: row.createdAt,
        landFrom: row.landFrom, landTo: row.landTo, parentId: row.parentId,
        createdBy: row.createdBy, createdByName: row.createdByName, memberCount: members.length,
        targetCount: this.store.listOpTeamTargets(row.id).length,
        isMember: members.some((m) => m.userId === userId),
        canManage: canManageTeam(userId, row.createdBy, flags),
      });
    }
    return {
      teams, canCreate: canCreateTeam(v), people: this.people(guildId, world),
      settings: { archiveDays: this.archiveDays(guildId), conflictGap: this.conflictGap(guildId), timezone: this.settings(guildId).planner.timezone },
      serverNow: this.nowSec(),
    };
  }

  async detail(guildId: string, id: number, userId: string, v: TeamFlags): Promise<TeamDetail | null> {
    this.tick();
    const row = this.store.getOpTeam(id);
    if (!row || row.guildId !== guildId) return null;
    const flags = flags3(v);
    const members = this.store.listOpTeamMembers(row.id);
    if (!canViewTeam(userId, members.map((m) => m.userId), flags)) return null;
    const targets = this.store.listOpTeamTargets(row.id);
    const commands = await this.commandsOf(guildId);
    const snap = await this.snapOf(row.world);
    const landings = this.collectLandings(row, members, targets, commands);
    const gap = this.conflictGap(guildId);
    const conflicts = detectConflicts(landings, gap);
    const byTown = new Map<number, Landing[]>();
    for (const l of landings) {
      const arr = byTown.get(l.townId) ?? [];
      arr.push(l);
      byTown.set(l.townId, arr);
    }
    const targetIds = new Set(targets.map((t) => t.townId));
    const targetViews: TeamTargetView[] = targets.map((t) => {
      const tw = snap?.towns.get(t.townId);
      const pl = tw?.playerId ? snap?.players.get(tw.playerId) : undefined;
      const al = pl?.allianceId ? snap?.alliances.get(pl.allianceId) : undefined;
      return {
        id: t.id, townId: t.townId, townName: tw?.name || t.townName, islandX: tw?.islandX ?? t.islandX, islandY: tw?.islandY ?? t.islandY,
        owner: tw ? (pl?.name ?? '') : '', ownerAlliance: al?.name ?? '', points: tw?.points ?? null,
        role: asRole(t.role), assignees: t.assignees, notes: t.notes,
        landings: sortLandings(byTown.get(t.townId) ?? []), conflicts: conflicts.filter((c) => c.townId === t.townId),
      };
    });
    const focus = parseFocus(row.focus);
    const region = row.region ? normalizeRegion(safeJson(row.region)) : null;
    const areas: TeamAreaView[] = [];
    const nameOf = (townId: number) => snap?.towns.get(townId)?.name ?? `#${townId}`;
    const areaLandings = (pred: (townId: number) => boolean) => sortLandings(landings.filter((l) => !targetIds.has(l.townId) && pred(l.townId))).map((l) => ({ ...l, townName: nameOf(l.townId) }));
    for (const i of focus.islands) {
      const towns = snap ? [...snap.towns.values()].filter((tw) => tw.islandX === i.x && tw.islandY === i.y).length : 0;
      areas.push({ key: `i:${i.x}|${i.y}`, kind: 'island', label: `${i.x}|${i.y}`, x: i.x, y: i.y, towns, landings: areaLandings((tid) => { const tw = snap?.towns.get(tid); return !!tw && tw.islandX === i.x && tw.islandY === i.y; }) });
    }
    if (region) {
      const towns = snap ? [...snap.towns.values()].filter((tw) => inRegion(tw.islandX, tw.islandY, region)).length : 0;
      areas.push({ key: 'region', kind: 'region', label: `${region.x0}|${region.y0} – ${region.x1}|${region.y1}`, x: region.x0, y: region.y0, towns, landings: areaLandings((tid) => { const tw = snap?.towns.get(tid); return !!tw && inRegion(tw.islandX, tw.islandY, region); }) });
    }
    const scope = this.scopeOf(row, targets);
    const ops = this.memberOps(row, members).filter((o) => scope.has(o.op.target_town_id));
    const nowS = this.nowSec();
    const memberViews: TeamMemberView[] = members.map((m) => {
      const mine = landings.filter((l) => l.memberUserId === m.userId);
      const future = mine.filter((l) => l.at >= nowS).map((l) => l.at).sort((a, b) => a - b);
      const past = mine.filter((l) => l.at < nowS).map((l) => l.at).sort((a, b) => b - a);
      const myOps = ops.filter((o) => o.userId === m.userId);
      return {
        ...m, landings: mine.filter((l) => l.status !== 'failed').length,
        sent: mine.filter((l) => l.source === 'live').length + myOps.filter((o) => o.op.status === 'sent').length,
        failed: myOps.filter((o) => o.op.status === 'failed').length, nextAt: future[0] ?? null, lastAt: past[0] ?? null,
      };
    });
    let tally: TeamTally | null = null;
    if (row.kind === 'campaign' && snap) {
      const friendly = new Set(this.friendlyOf(row, members));
      const memberPlayers = new Set(members.map((m) => m.playerId).filter((x): x is number => x != null));
      const t = conquestTally(snap.conquers, (tid) => scope.has(tid), row.createdAt,
        (p, a) => !!(p && memberPlayers.has(p)) || !!(a && friendly.has(a)));
      const pn = (pid: number | null) => (pid ? snap.players.get(pid)?.name ?? `#${pid}` : '');
      tally = { ...t, recent: t.recent.map((r) => {
        const c = snap.conquers.find((x) => x.townId === r.townId && x.time === r.time);
        return { ...r, townName: nameOf(r.townId), from: pn(c?.oldPlayerId ?? null), to: pn(c?.newPlayerId ?? null) };
      }) };
    }
    const children: TeamChild[] = row.kind === 'campaign' ? this.store.listOpTeams(guildId, row.world).filter((c) => c.parentId === row.id).filter((c) => {
      const ms = this.store.listOpTeamMembers(c.id);
      return canViewTeam(userId, ms.map((m) => m.userId), flags);
    }).map((c) => ({ id: c.id, name: c.name, color: c.color, status: asStatus(c.status), landFrom: c.landFrom, landTo: c.landTo, endsAt: c.endsAt,
      memberCount: this.store.listOpTeamMembers(c.id).length, targetCount: this.store.listOpTeamTargets(c.id).length })) : [];
    const parentRow = row.parentId ? this.store.getOpTeam(row.parentId) : null;
    const parent = parentRow && parentRow.guildId === guildId ? { id: parentRow.id, name: parentRow.name } : null;
    const timeline = this.timeline(targets, landings);
    const alerts = this.alerts(row, members, targets, conflicts, landings);
    const canManage = canManageTeam(userId, row.createdBy, flags);
    const open = asStatus(row.status) === 'open';
    return {
      id: row.id, kind: row.kind, name: row.name, color: row.color, status: asStatus(row.status), endsAt: row.endsAt, createdAt: row.createdAt,
      closedAt: row.closedAt, landFrom: row.landFrom, landTo: row.landTo, createdBy: row.createdBy, createdByName: row.createdByName,
      region, focus, parent, children,
      members: memberViews, targets: targetViews, areas, tally, timeline, alerts,
      summary: open ? null : (parseSummary(row.summaryJson) ?? this.computeSummary(row, asStatus(row.status) === 'expired' ? 'expired' : 'closed', row.closedAt ?? this.nowSec(), commands)),
      canManage, canEdit: canManage && open, conflictGap: gap, serverNow: this.nowSec(),
    };
  }

  create(guildId: string, world: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    if (!canCreateTeam(v)) return { status: 403, error: 'denied' };
    const kind = asTeamKind(body.kind);
    const name = sanitizeTeamName(body.name);
    if (!name) return { status: 400, error: 'name' };
    const now = this.nowSec();
    let endsAt = 0;
    if (kind === 'op' || (body.endsAt != null && body.endsAt !== '')) {
      const e = parseEndsAt(body.endsAt);
      if (!e || e <= now) return { status: 400, error: 'endsAt' };
      endsAt = e;
    }
    const win = kind === 'op' ? parseWindow(body.landFrom ?? body.landAt, body.landTo) : { from: null, to: null };
    if (!win) return { status: 400, error: windowError(body.landFrom ?? body.landAt, body.landTo) };
    if (win.to != null && endsAt && win.to > endsAt) return { status: 400, error: 'windowEnd' };
    let parentId: number | null = null;
    if (kind === 'op' && body.parentId != null && body.parentId !== '') {
      const p = this.store.getOpTeam(Number(body.parentId));
      if (!p || p.guildId !== guildId || p.kind !== 'campaign' || asStatus(p.status) !== 'open') return { status: 400, error: 'parent' };
      if (!canViewTeam(userId, this.store.listOpTeamMembers(p.id).map((m) => m.userId), flags3(v))) return { status: 403, error: 'denied' };
      parentId = p.id;
    }
    const color = parseTeamColor(body.color);
    const region = normalizeRegion(body.region);
    const focus = kind === 'campaign' ? parseFocus(body.focus) : { islands: [] };
    const id = this.store.createOpTeam({
      guildId, world, name, color, createdBy: userId, createdByName: (userName || userId).slice(0, 64),
      createdAt: now, endsAt, region: region ? JSON.stringify(region) : null,
      kind, landFrom: win.from, landTo: win.to, parentId, focus: focus.islands.length ? JSON.stringify(focus) : null,
    });
    const extra = Array.isArray(body.members) ? body.members : [];
    const creatorRole = extra.find((m) => (m as { userId?: unknown })?.userId === userId) as { role?: unknown } | undefined;
    this.store.addOpTeamMember({ teamId: id, userId, userName: (userName || userId).slice(0, 64), playerId: this.playerOf(guildId, world, userId), playerName: '', addedAt: now, role: sanitizeMemberRole(creatorRole?.role) });
    for (const raw of extra.slice(0, TEAM_LIMITS.members)) {
      const m = this.resolveMember(guildId, world, raw);
      if (m && m.userId !== userId) this.store.addOpTeamMember({ teamId: id, ...m, addedAt: now, role: sanitizeMemberRole((raw as { role?: unknown }).role) });
    }
    const tg = Array.isArray(body.targets) ? body.targets : [];
    for (const raw of tg.slice(0, TEAM_LIMITS.targets)) this.insertTarget(this.store.getOpTeam(id)!, userId, (raw ?? {}) as Record<string, unknown>);
    this.store.audit(guildId, userId, userName, 'teams.create', JSON.stringify({ id, kind, name, endsAt }), this.now());
    return { status: 200, body: { ok: true, id } };
  }

  /** Manager check for an open team. */
  private managed(guildId: string, userId: string, v: TeamFlags, id: unknown): { row: OpTeamRow } | TeamsResult {
    const row = this.openTeam(guildId, Number(id));
    if (!row) return { status: 404, error: 'missing' };
    if (!canManageTeam(userId, row.createdBy, flags3(v))) return { status: 403, error: 'denied' };
    return { row };
  }

  updateMeta(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    const patch: { name?: string; color?: string; endsAt?: number; region?: string | null; landFrom?: number | null; landTo?: number | null; focus?: string | null } = {};
    if (body.name !== undefined) {
      const name = sanitizeTeamName(body.name);
      if (!name) return { status: 400, error: 'name' };
      patch.name = name;
    }
    if (body.color !== undefined) patch.color = parseTeamColor(body.color, row.color);
    if (body.endsAt !== undefined) {
      if ((body.endsAt === null || body.endsAt === '') && row.kind === 'campaign') patch.endsAt = 0;
      else {
        const endsAt = parseEndsAt(body.endsAt);
        if (!endsAt || endsAt <= this.nowSec()) return { status: 400, error: 'endsAt' };
        patch.endsAt = endsAt;
      }
    }
    if (row.kind === 'op' && (body.landFrom !== undefined || body.landTo !== undefined)) {
      const win = parseWindow(body.landFrom, body.landTo);
      if (!win) return { status: 400, error: windowError(body.landFrom, body.landTo) };
      const endsFor = patch.endsAt ?? row.endsAt;
      if (win.to != null && endsFor && win.to > endsFor) return { status: 400, error: 'windowEnd' };
      patch.landFrom = win.from; patch.landTo = win.to;
    }
    if (body.region !== undefined) {
      if (body.region === null) patch.region = null;
      else {
        const region = normalizeRegion(body.region);
        if (!region) return { status: 400, error: 'region' };
        patch.region = JSON.stringify(region);
      }
    }
    if (row.kind === 'campaign' && body.focus !== undefined) {
      const f = parseFocus(body.focus);
      patch.focus = f.islands.length ? JSON.stringify(f) : null;
    }
    this.store.updateOpTeam(row.id, patch);
    if (Array.isArray(body.members)) {
      const want = new Set<string>();
      want.add(row.createdBy);
      const now = this.nowSec();
      for (const raw of body.members.slice(0, TEAM_LIMITS.members)) {
        const m = this.resolveMember(guildId, row.world, raw);
        if (!m) continue;
        want.add(m.userId);
        const r = (raw as { role?: unknown }).role;
        this.store.addOpTeamMember({ teamId: row.id, ...m, addedAt: now, ...(r !== undefined ? { role: sanitizeMemberRole(r) } : {}) });
      }
      for (const cur of this.store.listOpTeamMembers(row.id)) {
        if (!want.has(cur.userId) && cur.userId !== row.createdBy) this.store.removeOpTeamMember(row.id, cur.userId);
      }
    }
    this.store.audit(guildId, userId, userName, 'teams.update', JSON.stringify({ id: row.id, ...patch }), this.now());
    return { status: 200, body: { ok: true, id: row.id } };
  }

  extend(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    const endsAt = parseEndsAt(body.endsAt);
    if (!endsAt || endsAt <= this.nowSec()) return { status: 400, error: 'endsAt' };
    this.store.updateOpTeam(row.id, { endsAt });
    this.store.audit(guildId, userId, userName, 'teams.update', JSON.stringify({ id: row.id, endsAt, extend: true }), this.now());
    return { status: 200, body: { ok: true, id: row.id, endsAt } };
  }

  close(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    const at = this.nowSec();
    if (!this.finalize(row, 'closed', at)) return { status: 409, error: 'closed' };
    this.store.audit(guildId, userId, userName, 'teams.close', JSON.stringify({ id: row.id }), this.now());
    return { status: 200, body: { ok: true, id: row.id } };
  }

  addMember(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    if (this.store.listOpTeamMembers(row.id).length >= TEAM_LIMITS.members) return { status: 409, error: 'full' };
    const m = this.resolveMember(guildId, row.world, body);
    if (!m) return { status: 400, error: 'member' };
    this.store.addOpTeamMember({ teamId: row.id, ...m, addedAt: this.nowSec(), ...(body.role !== undefined ? { role: sanitizeMemberRole(body.role) } : {}) });
    this.store.audit(guildId, userId, userName, 'teams.update', JSON.stringify({ id: row.id, addMember: m.userId }), this.now());
    return { status: 200, body: { ok: true } };
  }

  setMemberRole(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const target = String(body.userId ?? '');
    const role = sanitizeMemberRole(body.role);
    if (!target || !this.store.setOpTeamMemberRole(acc.row.id, target, role)) return { status: 404, error: 'member' };
    this.store.audit(guildId, userId, userName, 'teams.update', JSON.stringify({ id: acc.row.id, memberRole: target, role }), this.now());
    return { status: 200, body: { ok: true } };
  }

  removeMember(guildId: string, userId: string, userName: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    const target = String(body.userId ?? '');
    if (!target || target === row.createdBy) return { status: 400, error: 'member' };
    this.store.removeOpTeamMember(row.id, target);
    this.store.audit(guildId, userId, userName, 'teams.update', JSON.stringify({ id: row.id, removeMember: target }), this.now());
    return { status: 200, body: { ok: true } };
  }

  private insertTarget(row: OpTeamRow, userId: string, body: Record<string, unknown>): TeamsResult {
    if (this.store.listOpTeamTargets(row.id).length >= TEAM_LIMITS.targets) return { status: 409, error: 'full' };
    const townId = Number(body.townId);
    if (!Number.isInteger(townId) || townId <= 0) return { status: 400, error: 'town' };
    const role = isTargetRole(body.role) ? body.role : '';
    const notes = sanitizeNotes(body.notes);
    const assignees = Array.isArray(body.assignees) ? body.assignees.map((x) => String(x)).filter(Boolean).slice(0, TEAM_LIMITS.members) : [];
    let townName = typeof body.townName === 'string' ? body.townName.replace(/[\u0000-\u001f<>]/g, '').slice(0, 80) : '';
    let islandX: number | null = typeof body.islandX === 'number' ? body.islandX : null;
    let islandY: number | null = typeof body.islandY === 'number' ? body.islandY : null;
    const snap = this.cachedSnap(row.world);
    const town = snap?.towns.get(townId);
    if (town) { townName = town.name; islandX = town.islandX; islandY = town.islandY; }
    if (!townName) townName = `#${townId}`;
    const id = this.store.addOpTeamTarget({ teamId: row.id, townId, townName, islandX, islandY, role, assignees, notes, addedBy: userId, addedAt: this.nowSec() });
    if (id == null) return { status: 409, error: 'duplicate' };
    return { status: 200, body: { ok: true, id } };
  }

  addTarget(guildId: string, userId: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    return this.insertTarget(acc.row, userId, body);
  }

  updateTarget(guildId: string, userId: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const targetId = Number(body.targetId);
    if (!Number.isInteger(targetId) || targetId <= 0) return { status: 400, error: 'target' };
    const patch: { role?: string; assignees?: string[]; notes?: string } = {};
    if (body.role !== undefined) {
      if (body.role !== '' && body.role !== null && !isTargetRole(body.role)) return { status: 400, error: 'role' };
      patch.role = isTargetRole(body.role) ? body.role : '';
    }
    if (body.notes !== undefined) patch.notes = sanitizeNotes(body.notes);
    if (Array.isArray(body.assignees)) patch.assignees = body.assignees.map((x) => String(x)).filter(Boolean).slice(0, TEAM_LIMITS.members);
    if (!this.store.updateOpTeamTarget(targetId, acc.row.id, patch)) return { status: 404, error: 'missing' };
    return { status: 200, body: { ok: true } };
  }

  removeTarget(guildId: string, userId: string, v: TeamFlags, body: Record<string, unknown>): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const targetId = Number(body.targetId);
    if (!this.store.removeOpTeamTarget(targetId, acc.row.id)) return { status: 404, error: 'missing' };
    return { status: 200, body: { ok: true } };
  }

  /** Campaign focus islands: add or remove one island (grid x|y). */
  setIsland(guildId: string, userId: string, v: TeamFlags, body: Record<string, unknown>, add: boolean): TeamsResult {
    const acc = this.managed(guildId, userId, v, body.id);
    if (!('row' in acc)) return acc;
    const { row } = acc;
    if (row.kind !== 'campaign') return { status: 400, error: 'kind' };
    const x = Number(body.x), y = Number(body.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 1000 || y > 1000) return { status: 400, error: 'island' };
    const f = parseFocus(row.focus);
    const rest = f.islands.filter((i) => i.x !== x || i.y !== y);
    if (add) {
      if (rest.length !== f.islands.length) return { status: 409, error: 'duplicate' };
      if (rest.length >= TEAM_LIMITS.islands) return { status: 409, error: 'full' };
      rest.push({ x, y });
    } else if (rest.length === f.islands.length) return { status: 404, error: 'missing' };
    this.store.updateOpTeam(row.id, { focus: rest.length ? JSON.stringify({ islands: rest }) : null });
    return { status: 200, body: { ok: true } };
  }

  /** Town search by town name, player name or town id (prefix matches first). */
  async searchTowns(world: string, q: string, limit = 20): Promise<TownHit[]> {
    const snap = await this.snapOf(world);
    if (!snap) return [];
    const s = q.trim().toLowerCase();
    if (s.length < 1) return [];
    const hits: { h: TownHit; score: number }[] = [];
    for (const t of snap.towns.values()) {
      const p = t.playerId ? snap.players.get(t.playerId) : undefined;
      const tn = t.name.toLowerCase(), pn = (p?.name ?? '').toLowerCase();
      let score = -1;
      if (String(t.id) === s) score = 0;
      else if (tn.startsWith(s)) score = 1;
      else if (pn && pn === s) score = 2;
      else if (tn.includes(s)) score = 3;
      else if (pn && pn.startsWith(s)) score = 4;
      else if (pn && pn.includes(s)) score = 5;
      if (score < 0) continue;
      const a = p?.allianceId ? snap.alliances.get(p.allianceId) : undefined;
      hits.push({ score, h: { id: t.id, name: t.name, player: p?.name ?? '', alliance: a?.name ?? '', islandX: t.islandX, islandY: t.islandY, points: t.points } });
    }
    hits.sort((a, b) => a.score - b.score || b.h.points - a.h.points || a.h.name.localeCompare(b.h.name));
    return hits.slice(0, limit).map((x) => x.h);
  }

  /** May this user read a team (and therefore its map layer)? */
  canAccess(guildId: string, teamId: number, userId: string, v: TeamFlags): OpTeamRow | null {
    const row = this.store.getOpTeam(teamId);
    if (!row || row.guildId !== guildId) return null;
    const members = this.store.listOpTeamMembers(row.id);
    return canViewTeam(userId, members.map((m) => m.userId), flags3(v)) ? row : null;
  }

  openTeamIds(guildId: string, world: string, userId: string, v: TeamFlags): { id: number; name: string; color: string }[] {
    const flags = flags3(v);
    const out: { id: number; name: string; color: string }[] = [];
    for (const row of this.store.listOpTeams(guildId, world)) {
      if (asStatus(row.status) !== 'open') continue;
      const members = this.store.listOpTeamMembers(row.id);
      if (!canViewTeam(userId, members.map((m) => m.userId), flags)) continue;
      out.push({ id: row.id, name: row.name, color: row.color });
    }
    return out;
  }

  private openTeam(guildId: string, id: number): OpTeamRow | null {
    this.tick();
    if (!Number.isInteger(id) || id <= 0) return null;
    const row = this.store.getOpTeam(id);
    if (!row || row.guildId !== guildId || asStatus(row.status) !== 'open') return null;
    return row;
  }

  private playerOf(guildId: string, world: string, userId: string): number | null {
    const l = this.store.getLink(guildId, userId);
    return l && l.world === world ? l.playerId : null;
  }

  private resolveMember(guildId: string, world: string, raw: unknown): { userId: string; userName: string; playerId: number | null; playerName: string } | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const userId = typeof o.userId === 'string' ? o.userId.trim() : '';
    if (!/^\d{5,25}$/.test(userId) && !userId.startsWith('guest:')) {
      if (!/^[A-Za-z0-9_:-]{2,40}$/.test(userId)) return null;
    }
    if (!userId) return null;
    const seen = this.store.seenMembers(guildId).find((m) => m.userId === userId);
    const link = this.store.getLink(guildId, userId);
    const userName = (typeof o.userName === 'string' && o.userName.trim() ? o.userName : seen?.name || userId).slice(0, 64);
    const playerId = link && link.world === world ? link.playerId : (typeof o.playerId === 'number' && Number.isInteger(o.playerId) ? o.playerId : null);
    let playerName = '';
    const snap = this.cachedSnap(world);
    if (playerId && snap?.players.has(playerId)) playerName = snap.players.get(playerId)!.name;
    return { userId, userName, playerId, playerName };
  }

  private memberOps(row: OpTeamRow, members: OpTeamMemberRow[]): { userId: string; op: SyncOp }[] {
    const users = new Set(members.map((m) => m.userId));
    const players = new Set(members.map((m) => m.playerId).filter((x): x is number => x != null));
    const out: { userId: string; op: SyncOp }[] = [];
    for (const f of this.store.listFeeds(row.guildId, row.world, 'ops')) {
      if (!users.has(f.userId) && !players.has(f.playerId)) continue;
      let items: SyncOp[] = [];
      try { const x = JSON.parse(f.itemsJson); if (Array.isArray(x)) items = x as SyncOp[]; } catch { items = []; }
      const uid = users.has(f.userId) ? f.userId : members.find((m) => m.playerId === f.playerId)?.userId ?? f.userId;
      for (const op of items) out.push({ userId: uid, op });
    }
    return out;
  }

  private memberIncoming(row: OpTeamRow, members: OpTeamMemberRow[]): { userId: string; playerId: number; playerName: string; cmd: IncomingCmd }[] {
    const users = new Set(members.map((m) => m.userId));
    const players = new Set(members.map((m) => m.playerId).filter((x): x is number => x != null));
    const out: { userId: string; playerId: number; playerName: string; cmd: IncomingCmd }[] = [];
    for (const f of this.store.listFeeds(row.guildId, row.world, 'incoming')) {
      if (!users.has(f.userId) && !players.has(f.playerId)) continue;
      let items: IncomingCmd[] = [];
      try { const x = JSON.parse(f.itemsJson); if (Array.isArray(x)) items = x as IncomingCmd[]; } catch { items = []; }
      for (const cmd of items) out.push({ userId: f.userId, playerId: f.playerId, playerName: f.playerName, cmd });
    }
    return out;
  }

  /** Town ids the board watches: targets, plus (campaign) towns on focus islands, plus towns in the optional region. */
  scopeOf(row: OpTeamRow, targets: OpTeamTargetRow[]): Set<number> {
    const ids = new Set(targets.map((t) => t.townId));
    const snap = this.cachedSnap(row.world);
    const region = row.region ? normalizeRegion(safeJson(row.region)) : null;
    const islands = row.kind === 'campaign' ? parseFocus(row.focus).islands : [];
    if (snap && (region || islands.length)) {
      const isl = new Set(islands.map((i) => `${i.x}|${i.y}`));
      for (const tw of snap.towns.values()) {
        if (isl.has(`${tw.islandX}|${tw.islandY}`) || (region && inRegion(tw.islandX, tw.islandY, region))) ids.add(tw.id);
      }
    }
    return ids;
  }

  /**
   * Landings on the board: GrepoData live commands SENT BY a member (linked player id, or the player name when the
   * share has no id) TO a town in scope, plus members' client-sync ops to towns in scope. Nothing else.
   */
  collectLandings(row: OpTeamRow, members: OpTeamMemberRow[], targets: OpTeamTargetRow[], commands: LiveCommand[]): Landing[] {
    const memberByPlayer = new Map<number, string>();
    const memberByName = new Map<string, string>();
    const snap = this.cachedSnap(row.world);
    for (const m of members) {
      if (m.playerId == null) continue;
      memberByPlayer.set(m.playerId, m.userId);
      const n = (m.playerName || snap?.players.get(m.playerId)?.name || '').toLowerCase();
      if (n) memberByName.set(n, m.userId);
    }
    const roleByTown = new Map(targets.map((t) => [t.townId, asRole(t.role)] as const));
    const scope = this.scopeOf(row, targets);
    const out: Landing[] = [];
    const nowSec = this.nowSec();
    for (const c of commands) {
      if (!commandIsVisible(c, nowSec)) continue;
      const townId = c.trg.townId || 0;
      if (!townId || !scope.has(townId)) continue;
      const uid = (c.src.playerId ? memberByPlayer.get(c.src.playerId) : undefined) ?? (c.src.player ? memberByName.get(c.src.player.toLowerCase()) : undefined);
      if (!uid) continue;
      out.push({
        id: `live:${c.id}`, at: c.arrival, kind: landingKindFromLive(c.type, c.sub),
        role: roleByTown.get(townId), townId, fromTownId: c.src.townId || undefined,
        player: c.src.player || c.by, playerId: c.src.playerId || undefined, memberUserId: uid,
        source: 'live', label: `${c.src.town || c.src.player || '?'} → ${c.trg.town || townId}`,
      });
    }
    for (const { userId, op } of this.memberOps(row, members)) {
      const townId = op.target_town_id;
      if (!townId || !scope.has(townId)) continue;
      const role = roleByTown.get(townId);
      out.push({
        id: `op:${op.id}`, at: op.arrive_at || op.arrival || 0, kind: landingKindFromOp(op.kind, role),
        role, townId, fromTownId: op.from_town_id, player: undefined, memberUserId: userId,
        source: 'op', status: op.status, label: `${op.from_town_n} → ${op.target_town_n}`,
      });
    }
    return out;
  }

  private timeline(targets: OpTeamTargetRow[], landings: Landing[]): TimelineItem[] {
    const towns = new Map(targets.map((t) => [t.townId, t.townName] as const));
    return landings.map((l) => ({
      id: l.id, at: l.at, kind: l.kind, source: l.source, status: l.status,
      townId: l.townId, townName: towns.get(l.townId), player: l.player, memberUserId: l.memberUserId,
      label: l.label || `#${l.townId}`,
    })).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  }

  /** In-tab alerts, about the board's towns only: failed sends, hostile incoming on them (members' sync), conflicts. */
  private alerts(row: OpTeamRow, members: OpTeamMemberRow[], targets: OpTeamTargetRow[], conflicts: Conflict[], landings: Landing[]): TeamAlert[] {
    const alerts: TeamAlert[] = [];
    const scope = this.scopeOf(row, targets);
    const names = new Map(members.map((m) => [m.userId, m.userName || m.playerName || m.userId] as const));
    const townName = (id: number) => targets.find((t) => t.townId === id)?.townName || this.cachedSnap(row.world)?.towns.get(id)?.name || `#${id}`;
    for (const { userId, op } of this.memberOps(row, members)) {
      if (op.status !== 'failed' || !scope.has(op.target_town_id)) continue;
      alerts.push({
        id: `fail:${op.id}`, kind: 'send_failed', at: op.sent_at || op.send_at || 0,
        text: `${names.get(userId) ?? userId}: ${op.from_town_n} → ${op.target_town_n}`,
        townId: op.target_town_id,
      });
    }
    const nowS = this.nowSec();
    for (const { cmd } of this.memberIncoming(row, members)) {
      if (cmd.type === 'support' || cmd.type === 'other' || cmd.arrival < nowS - 60) continue;
      if (!scope.has(cmd.town_id)) continue;
      const from = cmd.from_player || cmd.from_town_n || '?';
      alerts.push({
        id: `in:${cmd.id}`, kind: 'incoming', at: cmd.arrival,
        text: `${from} → ${cmd.town_n || townName(cmd.town_id)}`,
        townId: cmd.town_id,
      });
    }
    const landingLabel = (id: string) => landings.find((l) => l.id === id)?.label || id;
    for (const c of conflicts) {
      alerts.push({
        id: `cf:${c.kind}:${c.townId}:${c.a}:${c.b}`, kind: 'conflict', at: c.at,
        text: `${townName(c.townId)}: ${landingLabel(c.a)} / ${landingLabel(c.b)}`,
        townId: c.townId,
      });
    }
    alerts.sort((a, b) => a.at - b.at);
    return alerts;
  }
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}
