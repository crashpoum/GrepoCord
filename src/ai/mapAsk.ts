/**
 * Plain-language map questions (pure). The AI only turns the question into a STRUCTURED filter (validated here, every
 * value clamped, unknown values dropped); the bot applies the filter to its own world data. No number in an answer
 * comes from the AI.
 */
import type { WorldSnapshot } from '../data/snapshot.js';
import type { Town } from '../data/parse.js';
import { distance, oceanOf } from '../geo.js';
import { fmt, t, type Lang } from '../i18n.js';

export const MAP_SIDES = ['any', 'ours', 'allies', 'friendly', 'enemies', 'neutral', 'ghost'] as const;
export type MapSide = typeof MAP_SIDES[number];
export const MAP_SORTS = ['auto', 'distance', 'points_desc', 'points_asc', 'recent'] as const;
export type MapSort = typeof MAP_SORTS[number];
export const CONQUEST_KINDS = ['any', 'taken_by_us', 'lost_by_us', 'taken_by_enemies'] as const;
export type ConquestKind = typeof CONQUEST_KINDS[number];

export interface MapFilter {
  /** false when the question is not about the map (the bot then explains what it can answer). */
  understood: boolean;
  side: MapSide; player: string | null; alliance: string | null;
  minPoints: number | null; maxPoints: number | null;
  near: 'none' | 'our_towns' | 'town'; nearTown: string | null; maxDistance: number | null;
  ocean: number | null; islandX: number | null; islandY: number | null;
  conqueredWithinDays: number | null; conquest: ConquestKind;
  sort: MapSort; limit: number;
}
export const MAX_RESULTS = 25;

const S = (type: string, extra: Record<string, unknown> = {}) => ({ type, ...extra });
const NS = (type: string, description: string, extra: Record<string, unknown> = {}) => S(type, { nullable: true, description, ...extra });
/** Gemini responseSchema (OpenAPI subset). */
export const MAP_FILTER_SCHEMA = S('OBJECT', {
  properties: {
    understood: S('BOOLEAN', { description: 'false if the question is not a search over towns on the world map' }),
    side: S('STRING', { enum: [...MAP_SIDES], description: 'Owner side of the towns. friendly = ours + allies. ghost = towns without owner.' }),
    player: NS('STRING', 'Owner player name exactly as written by the user'),
    alliance: NS('STRING', 'Owner alliance name exactly as written by the user'),
    min_points: NS('INTEGER', 'Minimum town points'),
    max_points: NS('INTEGER', 'Maximum town points'),
    near: S('STRING', { enum: ['none', 'our_towns', 'town'], description: 'Distance reference: our towns, or one named town' }),
    near_town: NS('STRING', 'Town name used as the distance reference when near = town'),
    max_distance: NS('NUMBER', 'Maximum distance in map fields (islands), e.g. 10'),
    ocean: NS('INTEGER', 'Ocean number 0-99, e.g. 45'),
    island_x: NS('INTEGER', 'Island x coordinate (from "x|y")'),
    island_y: NS('INTEGER', 'Island y coordinate (from "x|y")'),
    conquered_within_days: NS('INTEGER', 'Only towns conquered in the last N days'),
    conquest: S('STRING', { enum: [...CONQUEST_KINDS], description: 'Which recent conquests (with conquered_within_days)' }),
    sort: S('STRING', { enum: [...MAP_SORTS] }),
    limit: NS('INTEGER', `How many results to list, at most ${MAX_RESULTS}`),
  },
  required: ['understood', 'side', 'near', 'conquest', 'sort'],
});

export function mapAskPrompt(lang: Lang): string {
  return [
    'You convert a Grepolis player\'s question about the world map into a JSON search filter. Never answer the question yourself and never invent numbers or names.',
    'Only fill a field when the question asks for it; leave the others null (or "any" / "none" / "auto").',
    '"our" / "my alliance" = ours, "allies" / "pacts" = allies, "enemy" = enemies, "ghost towns" / "abandoned" / "no owner" = ghost, "not in an alliance" / "neutral" = neutral.',
    '"near us" / "close to our towns" = near our_towns. "near <town>" = near town with near_town. "within 10" = max_distance 10. "in ocean 45" / "o45" = ocean 45. "island 452|533" = island_x 452, island_y 533.',
    '"recently conquered" without a number = conquered_within_days 7. "towns we lost" = conquest lost_by_us, "we took" = taken_by_us, "enemies took" = taken_by_enemies.',
    'Questions may be in Greek or English; keep player, alliance and town names exactly as the user wrote them.',
    `If the question is not a search over towns on the map, set understood=false. The user's language is ${lang === 'el' ? 'Greek' : 'English'}.`,
  ].join('\n');
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const clampN = (v: unknown, min: number, max: number, int = true): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  const c = Math.min(max, Math.max(min, n));
  return int ? Math.round(c) : Math.round(c * 10) / 10;
};
const name = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
  return s || null;
};

/** Validate the AI's JSON: every field typed and clamped; anything unexpected falls back to "no filter". */
export function validateMapFilter(raw: unknown): MapFilter {
  const r = isObj(raw) ? raw : {};
  let side = oneOf(r.side, MAP_SIDES, 'any');
  const player = name(r.player), alliance = name(r.alliance);
  let minPoints = clampN(r.min_points, 0, 200_000), maxPoints = clampN(r.max_points, 0, 200_000);
  if (minPoints !== null && maxPoints !== null && minPoints > maxPoints) [minPoints, maxPoints] = [maxPoints, minPoints];
  let near = oneOf(r.near, ['none', 'our_towns', 'town'] as const, 'none');
  const nearTown = name(r.near_town);
  if (near === 'town' && !nearTown) near = 'none';
  const islandX = clampN(r.island_x, 0, 999), islandY = clampN(r.island_y, 0, 999);
  const days = clampN(r.conquered_within_days, 1, 90);
  const conquest = oneOf(r.conquest, CONQUEST_KINDS, 'any');
  if (player || alliance) { if (side === 'ghost') side = 'any'; }
  return {
    understood: r.understood !== false,
    side, player, alliance, minPoints, maxPoints,
    near, nearTown: near === 'town' ? nearTown : null, maxDistance: clampN(r.max_distance, 0, 1000, false),
    ocean: clampN(r.ocean, 0, 99), islandX: islandX !== null && islandY !== null ? islandX : null, islandY: islandX !== null && islandY !== null ? islandY : null,
    conqueredWithinDays: days ?? (conquest !== 'any' ? 7 : null), conquest,
    sort: oneOf(r.sort, MAP_SORTS, 'auto'), limit: clampN(r.limit, 1, MAX_RESULTS) ?? 15,
  };
}

export interface MapSidesIn { ours: number[]; allies: number[]; enemies: number[] }
export interface AskRow { townId: number; name: string; player: string | null; alliance: string | null; points: number; ix: number; iy: number; ocean: number; dist: number | null; conqueredAt: number | null; side: 'ours' | 'allies' | 'enemies' | 'neutral' | 'ghost' }
export interface MapAnswer {
  rows: AskRow[]; total: number;
  /** Names the filter resolved to in the world data (shown to the user, so a wrong guess is visible). */
  resolved: { player?: string; alliance?: string; town?: string };
  /** A name in the filter that matches nothing: the answer says so instead of guessing. */
  missing: { kind: 'player' | 'alliance' | 'town'; q: string } | null;
}

const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Exact (accent/case-insensitive) name first, then prefix, then substring; ties go to the biggest. */
export function findByName<T extends { name: string; points: number }>(items: Iterable<T>, q: string): T | null {
  const k = norm(q);
  if (!k) return null;
  let exact: T | null = null, prefix: T | null = null, sub: T | null = null;
  for (const x of items) {
    const n = norm(x.name);
    if (n === k) { if (!exact || x.points > exact.points) exact = x; }
    else if (n.startsWith(k)) { if (!prefix || x.points > prefix.points) prefix = x; }
    else if (k.length >= 3 && n.includes(k)) { if (!sub || x.points > sub.points) sub = x; }
  }
  return exact ?? prefix ?? sub;
}

/** Apply a validated filter to the world snapshot (pure). */
export function applyMapFilter(snap: WorldSnapshot, sides: MapSidesIn, f: MapFilter, nowSec: number): MapAnswer {
  const ours = new Set(sides.ours), allies = new Set(sides.allies.filter((a) => !ours.has(a))), enemies = new Set(sides.enemies);
  const resolved: MapAnswer['resolved'] = {};
  const sideOf = (tw: Town): AskRow['side'] => {
    if (!tw.playerId) return 'ghost';
    const a = snap.players.get(tw.playerId)?.allianceId ?? null;
    return a === null ? 'neutral' : ours.has(a) ? 'ours' : allies.has(a) ? 'allies' : enemies.has(a) ? 'enemies' : 'neutral';
  };
  const empty = (missing: MapAnswer['missing']): MapAnswer => ({ rows: [], total: 0, resolved, missing });
  let playerId: number | null = null, allianceId: number | null = null;
  if (f.player) {
    const p = findByName(snap.players.values(), f.player);
    if (!p) return empty({ kind: 'player', q: f.player });
    playerId = p.id; resolved.player = p.name;
  }
  if (f.alliance) {
    const a = findByName(snap.alliances.values(), f.alliance);
    if (!a) return empty({ kind: 'alliance', q: f.alliance });
    allianceId = a.id; resolved.alliance = a.name;
  }
  // Distance reference: our (+ allied) islands, or one town.
  let refs: { x: number; y: number }[] = [];
  if (f.near === 'town' && f.nearTown) {
    const tw = findByName(snap.towns.values(), f.nearTown);
    if (!tw) return empty({ kind: 'town', q: f.nearTown });
    refs = [{ x: tw.islandX, y: tw.islandY }]; resolved.town = tw.name;
  } else if (f.near === 'our_towns') {
    const seen = new Set<string>();
    for (const tw of snap.towns.values()) {
      const s = sideOf(tw);
      if (s !== 'ours' && s !== 'allies') continue;
      const k = `${tw.islandX}|${tw.islandY}`;
      if (!seen.has(k)) { seen.add(k); refs.push({ x: tw.islandX, y: tw.islandY }); }
    }
  }
  const lastConq = new Map<number, (typeof snap.conquers)[number]>();
  if (f.conqueredWithinDays !== null) {
    const from = nowSec - f.conqueredWithinDays * 86400;
    for (const c of snap.conquers) {
      if (c.time < from) continue;
      const prev = lastConq.get(c.townId);
      if (!prev || c.time > prev.time) lastConq.set(c.townId, c);
    }
  }
  const friendly = (a: number | null) => a !== null && (ours.has(a) || allies.has(a));
  const out: AskRow[] = [];
  for (const tw of snap.towns.values()) {
    const side = sideOf(tw);
    if (f.side !== 'any') {
      if (f.side === 'friendly' ? side !== 'ours' && side !== 'allies' : side !== f.side) continue;
    }
    if (playerId !== null && tw.playerId !== playerId) continue;
    const owner = tw.playerId ? snap.players.get(tw.playerId) : undefined;
    const aId = owner?.allianceId ?? null;
    if (allianceId !== null && aId !== allianceId) continue;
    if (f.minPoints !== null && tw.points < f.minPoints) continue;
    if (f.maxPoints !== null && tw.points > f.maxPoints) continue;
    if (f.ocean !== null && oceanOf(tw.islandX, tw.islandY) !== f.ocean) continue;
    if (f.islandX !== null && (tw.islandX !== f.islandX || tw.islandY !== f.islandY)) continue;
    let conqueredAt: number | null = null;
    if (f.conqueredWithinDays !== null) {
      const c = lastConq.get(tw.id);
      if (!c) continue;
      if (f.conquest === 'taken_by_us' && !(friendly(c.newAllianceId) && !friendly(c.oldAllianceId))) continue;
      if (f.conquest === 'lost_by_us' && !(friendly(c.oldAllianceId) && !friendly(c.newAllianceId))) continue;
      if (f.conquest === 'taken_by_enemies' && !(c.newAllianceId !== null && enemies.has(c.newAllianceId))) continue;
      conqueredAt = c.time;
    }
    let dist: number | null = null;
    if (refs.length) {
      let best = Infinity;
      for (const r of refs) { const d = distance(tw.islandX, tw.islandY, r.x, r.y); if (d < best) best = d; if (best === 0) break; }
      dist = Math.round(best * 10) / 10;
      // A town of our own side is never "near our towns" in a useful sense: skip distance 0 matches of our own side.
      if (f.near === 'our_towns' && (side === 'ours' || side === 'allies') && f.side === 'any') continue;
    } else if (f.near !== 'none') continue;
    if (f.maxDistance !== null && dist !== null && dist > f.maxDistance) continue;
    out.push({ townId: tw.id, name: tw.name, player: owner?.name ?? null, alliance: aId !== null ? snap.alliances.get(aId)?.name ?? null : null, points: tw.points, ix: tw.islandX, iy: tw.islandY, ocean: oceanOf(tw.islandX, tw.islandY), dist, conqueredAt, side });
  }
  const sort = f.sort !== 'auto' ? f.sort : refs.length ? 'distance' : f.conqueredWithinDays !== null ? 'recent' : 'points_desc';
  out.sort((a, b) => sort === 'distance' ? (a.dist ?? 0) - (b.dist ?? 0) || b.points - a.points
    : sort === 'points_asc' ? a.points - b.points
    : sort === 'recent' ? (b.conqueredAt ?? 0) - (a.conqueredAt ?? 0)
    : b.points - a.points);
  return { rows: out.slice(0, f.limit), total: out.length, resolved, missing: null };
}

/** What the bot searched for, in words (from the validated filter and the resolved names, never from AI text). */
export function describeFilter(f: MapFilter, a: MapAnswer, lang: Lang): string {
  const bits: string[] = [];
  if (f.side !== 'any') bits.push(t(lang, `ask.side.${f.side}` as never));
  if (a.resolved.player) bits.push(t(lang, 'ask.f.player', { n: a.resolved.player }));
  if (a.resolved.alliance) bits.push(t(lang, 'ask.f.alliance', { n: a.resolved.alliance }));
  if (f.minPoints !== null || f.maxPoints !== null) bits.push(t(lang, 'ask.f.points', { a: f.minPoints !== null ? fmt(f.minPoints, lang) : '0', b: f.maxPoints !== null ? fmt(f.maxPoints, lang) : '∞' }));
  if (f.near === 'our_towns') bits.push(f.maxDistance !== null ? t(lang, 'ask.f.nearOursMax', { d: f.maxDistance }) : t(lang, 'ask.f.nearOurs'));
  if (f.near === 'town' && a.resolved.town) bits.push(f.maxDistance !== null ? t(lang, 'ask.f.nearTownMax', { n: a.resolved.town, d: f.maxDistance }) : t(lang, 'ask.f.nearTown', { n: a.resolved.town }));
  if (f.ocean !== null) bits.push(t(lang, 'ask.f.ocean', { o: String(f.ocean).padStart(2, '0') }));
  if (f.islandX !== null) bits.push(t(lang, 'ask.f.island', { x: f.islandX, y: f.islandY ?? 0 }));
  if (f.conqueredWithinDays !== null) bits.push(t(lang, `ask.cq.${f.conquest}` as never, { d: f.conqueredWithinDays }));
  return bits.length ? bits.join(' · ') : t(lang, 'ask.f.all');
}

/** One answer line (Discord markdown; names escaped by the caller's md()). */
export function askRowText(r: AskRow, lang: Lang, md: (s: string) => string): string {
  const owner = r.player ? `${md(r.player)}${r.alliance ? ` [${md(r.alliance)}]` : ''}` : t(lang, 'ask.ghost');
  const extra = [r.dist !== null ? t(lang, 'ask.dist', { d: r.dist }) : '', r.conqueredAt ? `<t:${r.conqueredAt}:R>` : ''].filter(Boolean).join(' · ');
  return `**${md(r.name)}** (${fmt(r.points, lang)}) · ${owner} · ${r.ix}|${r.iy} O${String(r.ocean).padStart(2, '0')}${extra ? ` · ${extra}` : ''}`;
}
