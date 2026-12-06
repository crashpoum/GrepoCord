/**
 * Pure helpers for operation teams: validation, visibility, conflict detection, expiry and end-of-op summaries.
 * Shared by the service, the web tab, and tests. No I/O.
 */

export type TeamStatus = 'open' | 'closed' | 'expired';
export type TargetRole = 'clear' | 'take' | 'support' | 'fake';
export const TARGET_ROLES: readonly TargetRole[] = ['clear', 'take', 'support', 'fake'];
export const TEAM_STATUSES: readonly TeamStatus[] = ['open', 'closed', 'expired'];

export type TeamRegion = { x0: number; y0: number; x1: number; y1: number };

/** A one-off op (landing window + end) or a campaign (longer plan, optional end, focus islands/towns/region). */
export type TeamKind = 'op' | 'campaign';
export const TEAM_KINDS: readonly TeamKind[] = ['op', 'campaign'];
export const asTeamKind = (v: unknown): TeamKind => (v === 'campaign' ? 'campaign' : 'op');

/** Optional coordination labels for members (no unit checks). A custom text is allowed too. */
export const MEMBER_ROLES = ['ground_attack', 'ground_defence', 'mix', 'ship_attack', 'ship_defence', 'flying'] as const;
export type MemberRole = typeof MEMBER_ROLES[number];
export const MEMBER_ROLE_MAX = 30;
export function sanitizeMemberRole(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim();
  if ((MEMBER_ROLES as readonly string[]).includes(s)) return s;
  return s.slice(0, MEMBER_ROLE_MAX);
}
export const isPresetRole = (s: string): s is MemberRole => (MEMBER_ROLES as readonly string[]).includes(s);

/** Campaign focus: islands (grid x|y). Towns are team targets; an optional region stays in `region`. */
export interface TeamFocus { islands: { x: number; y: number }[] }
export function parseFocus(v: unknown): TeamFocus {
  const o = (typeof v === 'string' ? safeParse(v) : v) as { islands?: unknown } | null;
  const out: TeamFocus = { islands: [] };
  if (!o || !Array.isArray(o.islands)) return out;
  const seen = new Set<string>();
  for (const i of o.islands) {
    const x = Number((i as { x?: unknown })?.x), y = Number((i as { y?: unknown })?.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 1000 || y > 1000) continue;
    const k = `${x}|${y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.islands.push({ x, y });
    if (out.islands.length >= TEAM_LIMITS.islands) break;
  }
  return out;
}
function safeParse(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }

/** Landing window of an op: both ends optional; a single time is a window of one second. */
export function parseWindow(from: unknown, to: unknown): { from: number | null; to: number | null } | null {
  const f = from == null || from === '' ? null : parseEndsAt(from);
  const t = to == null || to === '' ? null : parseEndsAt(to);
  if ((from != null && from !== '' && f == null) || (to != null && to !== '' && t == null)) return null;
  if (f != null && t != null && t < f) return null;
  return { from: f ?? t, to: t ?? f };
}

/** Why parseWindow refused: the end is before the start ('windowOrder'), or a time is not valid ('window'). */
export function windowError(from: unknown, to: unknown): 'window' | 'windowOrder' {
  const f = from == null || from === '' ? null : parseEndsAt(from), t = to == null || to === '' ? null : parseEndsAt(to);
  return f != null && t != null && t < f ? 'windowOrder' : 'window';
}

/** Running tally of conquests in a focus area since a time (public conquest data). */
export interface TallyItem { townId: number; time: number; outcome: 'taken' | 'lost' | 'other' }
export function conquestTally(
  conquests: { townId: number; time: number; newPlayerId: number | null; oldPlayerId: number | null; newAllianceId: number | null; oldAllianceId: number | null }[],
  inFocus: (townId: number) => boolean, since: number,
  ours: (playerId: number | null, allianceId: number | null) => boolean,
  limit = 25,
): { taken: number; lost: number; other: number; recent: TallyItem[] } {
  let taken = 0, lost = 0, other = 0;
  const items: TallyItem[] = [];
  for (const c of conquests) {
    if (c.time < since || !inFocus(c.townId)) continue;
    const n = ours(c.newPlayerId, c.newAllianceId), o = ours(c.oldPlayerId, c.oldAllianceId);
    const outcome: TallyItem['outcome'] = n && !o ? 'taken' : o && !n ? 'lost' : 'other';
    if (outcome === 'taken') taken++; else if (outcome === 'lost') lost++; else other++;
    items.push({ townId: c.townId, time: c.time, outcome });
  }
  items.sort((a, b) => b.time - a.time);
  return { taken, lost, other, recent: items.slice(0, limit) };
}

export type LandingKind = 'attack' | 'support' | 'takeover' | 'spy' | 'other';

export interface Landing {
  id: string;
  at: number;
  kind: LandingKind;
  /** Planned role when this landing comes from a team target or a tagged op. */
  role?: TargetRole;
  townId: number;
  fromTownId?: number;
  player?: string;
  playerId?: number;
  memberUserId?: string;
  source: 'live' | 'op';
  status?: 'scheduled' | 'sent' | 'failed';
  label?: string;
}

export type ConflictKind = 'take_before_clear' | 'too_close' | 'support_after_attack';

export interface Conflict {
  kind: ConflictKind;
  townId: number;
  a: string;
  b: string;
  at: number;
  gap?: number;
}

export interface TeamSummaryTarget {
  townId: number;
  name: string;
  role?: TargetRole;
  outcome: 'taken' | 'lost' | 'unknown';
}
export interface TeamSummaryMember { userId: string; name: string; sent: number; failed: number; role?: string; landings?: number }
export interface TeamSummary {
  closedAt: number;
  reason: 'closed' | 'expired';
  targets: TeamSummaryTarget[];
  members: TeamSummaryMember[];
  conflicts: Conflict[];
}

export const TEAM_LIMITS = {
  name: 60,
  members: 50,
  targets: 80,
  islands: 40,
  notes: 400,
  archiveDaysMin: 1,
  archiveDaysMax: 365,
  archiveDaysDefault: 30,
  gapSecMin: 0,
  gapSecMax: 600,
  gapSecDefault: 10,
} as const;

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isTargetRole(s: unknown): s is TargetRole {
  return typeof s === 'string' && (TARGET_ROLES as readonly string[]).includes(s);
}

export function parseTeamColor(v: unknown, fallback = '#c45c26'): string {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback;
}

export function sanitizeTeamName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, TEAM_LIMITS.name);
  return s.length ? s : null;
}

export function sanitizeNotes(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TEAM_LIMITS.notes);
}

export function normalizeRegion(v: unknown): TeamRegion | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const nums = [o.x0, o.y0, o.x1, o.y1].map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [x0, y0, x1, y1] = nums;
  const a = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
  if (a.x1 - a.x0 < 0.5 && a.y1 - a.y0 < 0.5) return null;
  return a;
}

export function inRegion(x: number, y: number, r: TeamRegion): boolean {
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
}

export function parseEndsAt(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const n = v > 1e12 ? Math.round(v / 1000) : Math.round(v);
    return n > 0 ? n : null;
  }
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v);
    if (Number.isFinite(t)) return Math.round(t / 1000);
  }
  return null;
}

/** Owner, admin, or a captain with create-teams may see every team; otherwise only members. */
export function canViewTeam(
  userId: string,
  memberIds: Iterable<string>,
  flags: { admin?: boolean; owner?: boolean; captainCreate?: boolean },
): boolean {
  if (flags.owner || flags.admin || flags.captainCreate) return true;
  for (const id of memberIds) if (id === userId) return true;
  return false;
}

/**
 * Edit, extend or close a team, and manage its members and targets: the creator, bot admins and the owner.
 * Captains with the create-teams permission manage only the teams they created (they can still see all teams).
 */
export function canManageTeam(
  userId: string,
  createdBy: string,
  flags: { admin?: boolean; owner?: boolean; captainCreate?: boolean },
): boolean {
  if (flags.owner || flags.admin) return true;
  return userId === createdBy;
}

export function canCreateTeam(flags: { admin?: boolean; owner?: boolean; captain?: boolean; createTeams?: boolean }): boolean {
  return !!(flags.owner || flags.admin || (flags.captain && flags.createTeams));
}

/** `endsAt` 0 = no end (campaigns). */
export function shouldExpire(status: TeamStatus, endsAt: number, nowSec: number): boolean {
  return status === 'open' && endsAt > 0 && endsAt <= nowSec;
}

export function shouldPurge(status: TeamStatus, closedAt: number | null, nowSec: number, archiveDays: number): boolean {
  if (status === 'open' || closedAt == null) return false;
  const days = Math.min(TEAM_LIMITS.archiveDaysMax, Math.max(TEAM_LIMITS.archiveDaysMin, Math.round(archiveDays)));
  return closedAt <= nowSec - days * 86400;
}

export function landingKindFromLive(type: string, sub = ''): LandingKind {
  const t = (type || '').toLowerCase();
  const s = (sub || '').toLowerCase();
  if (t.includes('support') || t === 'support') return 'support';
  if (t.includes('spy') || t === 'attack_spy') return 'spy';
  if (t.includes('revolt') || t.includes('conquer') || t.includes('takeover') || s.includes('takeover') || t === 'conquest') return 'takeover';
  if (t.includes('attack')) return 'attack';
  return 'other';
}

export function landingKindFromOp(kind: 'attack' | 'support', role?: TargetRole): LandingKind {
  if (kind === 'support' || role === 'support') return 'support';
  if (role === 'take') return 'takeover';
  return 'attack';
}

/** Landings that count on the board (failed sends never arrive). */
export function isBoardLanding(l: Landing): boolean {
  if (l.status === 'failed') return false;
  return l.kind === 'attack' || l.kind === 'support' || l.kind === 'takeover';
}

export function isClearLanding(l: Landing): boolean {
  if (!isBoardLanding(l) || l.kind === 'support' || l.kind === 'takeover') return false;
  if (l.role === 'fake' || l.role === 'take' || l.role === 'support') return false;
  return l.role === 'clear' || l.kind === 'attack';
}

export function isTakeLanding(l: Landing): boolean {
  return isBoardLanding(l) && (l.kind === 'takeover' || l.role === 'take');
}

/**
 * Conflicts on one or many towns:
 * - a takeover landing before a clear on the same town
 * - two landings closer together than `gapSec` (strictly less)
 * - a support landing after an attack or takeover on the same town
 */
export function detectConflicts(landings: Landing[], gapSec: number): Conflict[] {
  const gap = Number.isFinite(gapSec) ? Math.max(0, gapSec) : TEAM_LIMITS.gapSecDefault;
  const byTown = new Map<number, Landing[]>();
  for (const l of landings) {
    if (!isBoardLanding(l) || !l.townId) continue;
    const arr = byTown.get(l.townId) ?? [];
    arr.push(l);
    byTown.set(l.townId, arr);
  }
  const out: Conflict[] = [];
  const seen = new Set<string>();
  const push = (c: Conflict) => {
    const key = `${c.kind}:${c.townId}:${[c.a, c.b].sort().join(':')}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };
  for (const [townId, all] of byTown) {
    const list = [...all].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const clears = list.filter(isClearLanding);
    const takes = list.filter(isTakeLanding);
    if (clears.length && takes.length) {
      const firstClear = clears[0]!;
      for (const take of takes) {
        if (take.at < firstClear.at) push({ kind: 'take_before_clear', townId, a: take.id, b: firstClear.id, at: take.at });
      }
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!, b = list[j]!;
        const d = b.at - a.at;
        if (d < gap) push({ kind: 'too_close', townId, a: a.id, b: b.id, at: a.at, gap: d });
        else break;
      }
    }
    const attacks = list.filter((l) => l.kind === 'attack' || l.kind === 'takeover');
    const supports = list.filter((l) => l.kind === 'support');
    for (const s of supports) {
      for (const a of attacks) {
        if (s.at > a.at) push({ kind: 'support_after_attack', townId, a: s.id, b: a.id, at: s.at });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at || a.kind.localeCompare(b.kind));
}

export function sortLandings(landings: Landing[]): Landing[] {
  return [...landings].filter(isBoardLanding).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export interface SummaryInput {
  reason: 'closed' | 'expired';
  closedAt: number;
  createdAt: number;
  targets: { townId: number; name: string; role?: TargetRole }[];
  members: { userId: string; name: string; role?: string; landings?: number }[];
  ops: { userId: string; status: string }[];
  conflicts: Conflict[];
  conquests: {
    townId: number;
    time: number;
    newPlayerId: number | null;
    oldPlayerId: number | null;
    newAllianceId: number | null;
    oldAllianceId: number | null;
  }[];
  memberPlayerIds: Iterable<number>;
  memberAllianceIds?: Iterable<number>;
}

export function buildSummary(input: SummaryInput): TeamSummary {
  const players = new Set(input.memberPlayerIds);
  const alliances = new Set(input.memberAllianceIds ?? []);
  const ours = (playerId: number | null, allianceId: number | null) =>
    !!(playerId && players.has(playerId)) || !!(allianceId && alliances.has(allianceId));
  const targets: TeamSummaryTarget[] = input.targets.map((t) => {
    const cs = input.conquests
      .filter((c) => c.townId === t.townId && c.time >= input.createdAt && c.time <= input.closedAt)
      .sort((a, b) => a.time - b.time);
    const last = cs[cs.length - 1];
    let outcome: TeamSummaryTarget['outcome'] = 'unknown';
    if (last) {
      if (ours(last.newPlayerId, last.newAllianceId)) outcome = 'taken';
      else if (ours(last.oldPlayerId, last.oldAllianceId)) outcome = 'lost';
    }
    return { townId: t.townId, name: t.name, ...(t.role ? { role: t.role } : {}), outcome };
  });
  const members: TeamSummaryMember[] = input.members.map((m) => ({
    userId: m.userId,
    name: m.name,
    ...(m.role ? { role: m.role } : {}),
    ...(m.landings != null ? { landings: m.landings } : {}),
    sent: input.ops.filter((o) => o.userId === m.userId && o.status === 'sent').length,
    failed: input.ops.filter((o) => o.userId === m.userId && o.status === 'failed').length,
  }));
  return { closedAt: input.closedAt, reason: input.reason, targets, members, conflicts: input.conflicts };
}

export function parseSummary(raw: string | null | undefined): TeamSummary | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as TeamSummary;
    if (!o || typeof o !== 'object' || (o.reason !== 'closed' && o.reason !== 'expired')) return null;
    if (!Array.isArray(o.targets) || !Array.isArray(o.members) || !Array.isArray(o.conflicts)) return null;
    return o;
  } catch {
    return null;
  }
}
