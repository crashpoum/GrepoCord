/**
 * Admin panel settings (one JSON document per guild in guild_settings 'admin.settings') and the permission rules.
 * Pure functions only: sanitizing input, defaults, and "may this member see/do X" — shared by the server and tests.
 */
import type { IncomingType } from '../web/syncFeeds.js';

/** Every tab and map tool the admin can show or hide per member kind and Discord role. */
export const FEATURES = ['live', 'map', 'mini', 'troops', 'alerts', 'ops', 'teams', 'help', 'draw', 'pins', 'ruler', 'range', 'heatmap', 'movements', 'refresh', 'ask'] as const;
export type FeatureId = typeof FEATURES[number];
export const isFeature = (s: string): s is FeatureId => (FEATURES as readonly string[]).includes(s);
/** @deprecated Use FeatureId; kept so older grant/tab typings still compile. */
export type TabId = FeatureId;
export type Who = 'all' | 'linked' | 'roles' | 'admins';
export interface Visibility { members: boolean; unlinked: boolean; unconfirmed: boolean; captains: boolean; roles: string[] }
export interface Tracker { on: boolean; channelId: string | null }
export interface AdminSettings {
  alerts: { channelId: string | null; roleId: string | null; minSize: number; types: IncomingType[] };
  visibility: Record<FeatureId, Visibility>;
  colors: { own: string | null; ally: string | null; enemy: string | null };
  /** Alliances that are "us" (overrides the automatic guess); pacts/enemies live in war_sides. */
  ownAlliances: number[];
  live: { pollSeconds: number | null; teams: string[] };
  drawing: { who: Who; roles: string[]; defaultHours: number };
  sync: { requireLink: boolean };
  trackers: { board: Tracker; conquests: Tracker; ghosts: Tracker & { radius: number }; ghostList: Tracker & { radius: number; minPoints: number } };
  linking: { adminChannelId: string | null; unconfirmed: 'full' | 'basic'; allowAnyAlliance: boolean };
  planner: { windowMin: number; timezone: string };
  /** Days to keep a closed or expired team before it is deleted. */
  teamsArchiveDays: number;
  /** Minimum seconds between two landings on the same target before they are flagged as too close. */
  teamsConflictGap: number;
  /** What a listed captain may do. Owner and bot admins ignore this (they can do everything except owner-only actions). */
  captainPerms: CaptainPerms;
  /** AI helpers: the weekly alliance health check (admins only) and the admin-written rules/FAQ text for /ask help. */
  ai: { health: HealthSettings; rules: string };
}
export interface HealthSettings {
  on: boolean;
  /** Optional admin-only channel for the weekly report (the bot never checks who can read it: pick a private one). */
  channelId: string | null;
  /** Also send it as a direct message to the bot admins and the owner. */
  dm: boolean;
  /** Days without any change before a member counts as inactive. */
  inactiveDays: number;
  /** Day of the week (0 = Sunday) and hour in world time. */
  weekday: number; hour: number;
}
export const RULES_MAX_CHARS = 8000;

export const CAPTAIN_PERMS = ['approveLinks', 'announce', 'moderateDraw', 'alertSettings', 'opsGrants', 'createTeams'] as const;
export type CaptainPerm = typeof CAPTAIN_PERMS[number];
export type CaptainPerms = Record<CaptainPerm, boolean>;
export const DEFAULT_CAPTAIN_PERMS: CaptainPerms = { approveLinks: false, announce: false, moderateDraw: false, alertSettings: false, opsGrants: false, createTeams: false };
export const visOpen = (): Visibility => ({ members: true, unlinked: true, unconfirmed: true, captains: true, roles: [] });
export const visAdmins = (): Visibility => ({ members: false, unlinked: false, unconfirmed: false, captains: false, roles: [] });
export const visLinked = (): Visibility => ({ members: true, unlinked: false, unconfirmed: true, captains: true, roles: [] });

export const DEFAULT_SETTINGS: AdminSettings = {
  alerts: { channelId: null, roleId: null, minSize: 0, types: ['attack', 'conquest', 'revolt'] },
  visibility: {
    live: visOpen(), map: visOpen(), mini: visOpen(), refresh: visOpen(),
    ruler: visOpen(), range: visOpen(), heatmap: visOpen(), movements: visOpen(), draw: visOpen(), pins: visOpen(),
    troops: visOpen(), alerts: visOpen(), ops: visAdmins(), teams: visLinked(), help: visOpen(), ask: visLinked(),
  },
  colors: { own: null, ally: null, enemy: null },
  ownAlliances: [],
  live: { pollSeconds: null, teams: [] },
  drawing: { who: 'all', roles: [], defaultHours: 24 },
  sync: { requireLink: false },
  trackers: { board: { on: false, channelId: null }, conquests: { on: false, channelId: null }, ghosts: { on: false, channelId: null, radius: 15 }, ghostList: { on: false, channelId: null, radius: 0, minPoints: 0 } },
  linking: { adminChannelId: null, unconfirmed: 'full', allowAnyAlliance: false },
  planner: { windowMin: 5, timezone: 'Europe/Athens' },
  teamsArchiveDays: 30,
  teamsConflictGap: 10,
  captainPerms: { ...DEFAULT_CAPTAIN_PERMS },
  ai: { health: { on: false, channelId: null, dm: false, inactiveDays: 3, weekday: 1, hour: 10 }, rules: '' },
};

const SNOW = /^\d{5,25}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const snow = (v: unknown): string | null => (typeof v === 'string' && SNOW.test(v) ? v : null);
const snows = (v: unknown, max = 25): string[] => (Array.isArray(v) ? [...new Set(v.map(snow).filter((x): x is string => !!x))].slice(0, max) : []);
const int = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);
const who = (v: unknown, d: Who): Who => (v === 'all' || v === 'linked' || v === 'roles' || v === 'admins' ? v : d);

/** Turn a (possibly old {who,roles} or new matrix) row into the current Visibility shape. */
export function migrateVisibility(raw: unknown, fallback: Visibility, unconfirmedAll = true): Visibility {
  if (!isObj(raw)) return { ...fallback, roles: [...fallback.roles] };
  if ('members' in raw || 'unlinked' in raw || 'unconfirmed' in raw || 'captains' in raw) {
    const members = raw.members === true, unlinked = raw.unlinked === true;
    return {
      members, unlinked,
      unconfirmed: raw.unconfirmed === true,
      captains: 'captains' in raw ? raw.captains === true : members || unlinked,
      roles: 'roles' in raw ? snows(raw.roles) : [...fallback.roles],
    };
  }
  const w = who(raw.who, 'all');
  const roles = 'roles' in raw ? snows(raw.roles) : [...fallback.roles];
  if (w === 'admins') return visAdmins();
  if (w === 'roles') return { members: false, unlinked: false, unconfirmed: false, captains: false, roles };
  if (w === 'linked') return { members: true, unlinked: false, unconfirmed: unconfirmedAll, captains: true, roles: [] };
  return { members: true, unlinked: true, unconfirmed: unconfirmedAll, captains: true, roles: [] };
}

const color = (v: unknown): string | null => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const TYPES: IncomingType[] = ['attack', 'support', 'revolt', 'conquest', 'spy', 'other'];

export function validTimezone(tz: unknown): string | null {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz; } catch { return null; }
}
const tracker = (v: unknown, d: Tracker): Tracker => (isObj(v) ? { on: v.on === true, channelId: snow(v.channelId) } : { ...d });

/** Merge a (partial, untrusted) object over `base`, keeping only known, valid fields. */
export function sanitizeSettings(raw: unknown, base: AdminSettings = DEFAULT_SETTINGS): AdminSettings {
  const r = isObj(raw) ? raw : {};
  const o = structuredClone(base);
  if (isObj(r.alerts)) {
    const a = r.alerts;
    if ('channelId' in a) o.alerts.channelId = snow(a.channelId);
    if ('roleId' in a) o.alerts.roleId = snow(a.roleId);
    if ('minSize' in a) o.alerts.minSize = int(a.minSize, 0, 1_000_000, 0);
    if (Array.isArray(a.types)) o.alerts.types = TYPES.filter((t) => (a.types as unknown[]).includes(t));
  }
  const uncFull = isObj(r.linking) && 'unconfirmed' in r.linking ? r.linking.unconfirmed !== 'basic' : o.linking.unconfirmed !== 'basic';
  if (isObj(r.linking) && 'unconfirmed' in r.linking) {
    for (const t of ['troops', 'alerts', 'ops'] as FeatureId[]) o.visibility[t].unconfirmed = uncFull;
  }
  if (isObj(r.visibility)) for (const t of FEATURES) {
    const v = r.visibility[t];
    if (v !== undefined) o.visibility[t] = migrateVisibility(v, o.visibility[t], uncFull);
  }
  if (isObj(r.colors)) for (const k of ['own', 'ally', 'enemy'] as const) if (k in r.colors) o.colors[k] = color(r.colors[k]);
  if (Array.isArray(r.ownAlliances)) o.ownAlliances = [...new Set(r.ownAlliances.filter((x): x is number => Number.isInteger(x) && (x as number) > 0))].slice(0, 10);
  if (isObj(r.live)) {
    if ('pollSeconds' in r.live) o.live.pollSeconds = r.live.pollSeconds === null ? null : int(r.live.pollSeconds, 3, 120, 5);
    if (Array.isArray(r.live.teams)) o.live.teams = r.live.teams.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,32}$/.test(x)).slice(0, 3);
  }
  if (isObj(r.drawing)) {
    o.drawing.who = who(r.drawing.who, o.drawing.who);
    if ('roles' in r.drawing) o.drawing.roles = snows(r.drawing.roles);
    if ('defaultHours' in r.drawing) o.drawing.defaultHours = [1, 6, 24, 168].includes(Number(r.drawing.defaultHours)) ? Number(r.drawing.defaultHours) : 24;
    // Older settings stored "who may draw" here; copy into the matrix unless the matrix already set it.
    if (!isObj(r.visibility) || !('draw' in r.visibility)) o.visibility.draw = migrateVisibility({ who: o.drawing.who, roles: o.drawing.roles }, o.visibility.draw);
  }
  // Keep drawing.who in sync with the matrix so older readers stay correct.
  const d = o.visibility.draw;
  o.drawing.who = d.members || d.unlinked ? 'all' : d.roles.length ? 'roles' : 'admins';
  o.drawing.roles = d.roles;
  if (isObj(r.sync) && 'requireLink' in r.sync) o.sync.requireLink = r.sync.requireLink === true;
  if (isObj(r.trackers)) {
    if ('board' in r.trackers) o.trackers.board = tracker(r.trackers.board, o.trackers.board);
    if ('conquests' in r.trackers) o.trackers.conquests = tracker(r.trackers.conquests, o.trackers.conquests);
    if ('ghostList' in r.trackers) { const g = r.trackers.ghostList; o.trackers.ghostList = { ...tracker(g, o.trackers.ghostList), radius: int(isObj(g) ? g.radius : undefined, 0, 200, o.trackers.ghostList.radius), minPoints: int(isObj(g) ? g.minPoints : undefined, 0, 50000, o.trackers.ghostList.minPoints) }; }
    if ('ghosts' in r.trackers) { const g = r.trackers.ghosts; o.trackers.ghosts = { ...tracker(g, o.trackers.ghosts), radius: int(isObj(g) ? g.radius : undefined, 1, 100, o.trackers.ghosts.radius) }; }
  }
  if (isObj(r.linking)) {
    if ('adminChannelId' in r.linking) o.linking.adminChannelId = snow(r.linking.adminChannelId);
    if ('unconfirmed' in r.linking) o.linking.unconfirmed = r.linking.unconfirmed === 'basic' ? 'basic' : 'full';
    if ('allowAnyAlliance' in r.linking) o.linking.allowAnyAlliance = r.linking.allowAnyAlliance === true;
  }
  if (isObj(r.planner)) {
    if ('windowMin' in r.planner) o.planner.windowMin = int(r.planner.windowMin, 0, 120, 5);
    if ('timezone' in r.planner) o.planner.timezone = validTimezone(r.planner.timezone) ?? o.planner.timezone;
  }
  if ('teamsArchiveDays' in r) o.teamsArchiveDays = int(r.teamsArchiveDays, 1, 365, o.teamsArchiveDays);
  if ('teamsConflictGap' in r) o.teamsConflictGap = int(r.teamsConflictGap, 0, 600, o.teamsConflictGap);
  if (isObj(r.ai)) {
    const a = r.ai;
    if (isObj(a.health)) {
      const h = a.health, d = o.ai.health;
      o.ai.health = {
        on: 'on' in h ? h.on === true : d.on, channelId: 'channelId' in h ? snow(h.channelId) : d.channelId, dm: 'dm' in h ? h.dm === true : d.dm,
        inactiveDays: int(h.inactiveDays, 1, 30, d.inactiveDays), weekday: int(h.weekday, 0, 6, d.weekday), hour: int(h.hour, 0, 23, d.hour),
      };
    }
    if (typeof a.rules === 'string') o.ai.rules = a.rules.replace(/\r/g, '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, RULES_MAX_CHARS);
  }
  if (isObj(r.captainPerms)) {
    const p = r.captainPerms;
    for (const k of CAPTAIN_PERMS) if (k in p) o.captainPerms[k] = p[k] === true;
  }
  return o;
}

// ---------------------------------------------------------------- permissions
export interface Grant { id: number; kind: 'user' | 'role'; targetId: string; scope: TabId; expiresAt: number | null; createdBy: string; createdAt: number }
export interface Viewer {
  userId: string;
  roles: string[] | null; // null = unknown (Discord not reachable): role rules then deny
  owner: boolean; admin: boolean; captain: boolean;
  /** 'confirmed' link, 'pending' /iam claim, or none. */
  link: 'confirmed' | 'pending' | 'none';
  guest: boolean;
}
export const isActive = (g: Grant, now: number) => g.expiresAt === null || g.expiresAt > now;
/** Temporary grant presets (ms); "custom" passes an explicit date. */
export const GRANT_PRESETS = { '1h': 3600_000, '1d': 86400_000, '1w': 7 * 86400_000 } as const;
export function grantExpiry(preset: unknown, custom: unknown, now: number): number | null | 'bad' {
  if (preset === 'perm') return null;
  if (typeof preset === 'string' && preset in GRANT_PRESETS) return now + GRANT_PRESETS[preset as keyof typeof GRANT_PRESETS];
  if (preset === 'custom') {
    const t = typeof custom === 'number' ? custom : typeof custom === 'string' ? Date.parse(custom) : NaN;
    return Number.isFinite(t) && t > now + 60_000 && t < now + 366 * 86400_000 ? t : 'bad';
  }
  return 'bad';
}

/** May this member see a tab or map tool? Owner and bot admins always; guests never (guest links are handled in the server). Then the matrix row, then an explicit grant. */
export function canSee(tab: FeatureId, v: Viewer, s: AdminSettings, grants: Grant[], now: number): boolean {
  if (v.guest) return false;
  if (v.owner || v.admin) return true;
  const rule = s.visibility[tab] ?? visAdmins();
  if (v.captain && rule.captains) return true;
  if (v.roles && rule.roles.some((r) => v.roles!.includes(r))) return true;
  if (v.link === 'confirmed' && rule.members) return true;
  if (v.link === 'none' && rule.unlinked) return true;
  if (v.link === 'pending' && rule.unconfirmed) return true;
  return grants.some((g) => g.scope === tab && isActive(g, now) && ((g.kind === 'user' && g.targetId === v.userId) || (g.kind === 'role' && !!v.roles?.includes(g.targetId))));
}
/** Drawing uses the same matrix (`draw` row). */
export function canDraw(v: Viewer, s: AdminSettings, grants: Grant[] = [], now = 0): boolean {
  return canSee('draw', v, s, grants, now);
}

/** Admin actions and who may run them: admin-list changes and restore are owner-only. */
export const OWNER_ONLY = new Set(['admins.add', 'admins.remove', 'backup.restore']);
/** Captain-panel actions and the captainPerms tick that unlocks them. */
export const CAPTAIN_ACTIONS: Record<string, CaptainPerm> = {
  'claims.approve': 'approveLinks', 'claims.reject': 'approveLinks', 'claims.assign': 'approveLinks', 'claims.bulk': 'approveLinks',
  'announce.post': 'announce', 'announce.cancel': 'announce',
  'marks.clear': 'moderateDraw',
  'settings.save': 'alertSettings',
  'teams.create': 'createTeams', 'teams.update': 'createTeams', 'teams.close': 'createTeams', 'teams.extend': 'createTeams',
  'grants.add': 'opsGrants', 'grants.remove': 'opsGrants',
};
export function mayRun(action: string, v: Pick<Viewer, 'owner' | 'admin'> & { captain?: boolean }, s?: AdminSettings, body?: Record<string, unknown>): boolean {
  if (v.owner) return true;
  if (v.admin && !OWNER_ONLY.has(action)) return true;
  if (!v.captain || !s) return false;
  const perm = CAPTAIN_ACTIONS[action];
  if (!perm || !s.captainPerms[perm]) return false;
  if (action === 'settings.save') {
    const st = body && typeof body === 'object' ? (body as { settings?: unknown }).settings : undefined;
    const keys = st && typeof st === 'object' && !Array.isArray(st) ? Object.keys(st as object) : [];
    return keys.length > 0 && keys.every((k) => k === 'alerts');
  }
  if (action === 'grants.add') return !body || body.scope === 'ops' || body.scope == null;
  return true;
}
export function parseOwners(env: string | undefined): Set<string> {
  return new Set((env ?? '').split(/[\s,]+/).filter((x) => SNOW.test(x)));
}

// ---------------------------------------------------------------- nickname suggestions
const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Members whose display name matches a player name (exact after normalizing, or the player name inside "[TAG] Name"). */
export function suggestLinks(members: { userId: string; name: string }[], players: { id: number; name: string }[], taken: Set<number>, linkedUsers: Set<string>): { userId: string; member: string; playerId: number; player: string }[] {
  const byNorm = new Map<string, { id: number; name: string }[]>();
  for (const p of players) { const k = norm(p.name); if (k.length >= 3) byNorm.set(k, [...(byNorm.get(k) ?? []), p]); }
  const out: { userId: string; member: string; playerId: number; player: string }[] = [];
  const used = new Set<number>();
  for (const m of members) {
    if (linkedUsers.has(m.userId)) continue;
    const cands = [m.name, ...m.name.split(/[\s|/\[\]()·\-–]+/)].map(norm).filter((k) => k.length >= 3);
    for (const k of cands) {
      const hit = byNorm.get(k);
      if (hit && hit.length === 1 && !taken.has(hit[0].id) && !used.has(hit[0].id)) { out.push({ userId: m.userId, member: m.name, playerId: hit[0].id, player: hit[0].name }); used.add(hit[0].id); break; }
    }
  }
  return out;
}
