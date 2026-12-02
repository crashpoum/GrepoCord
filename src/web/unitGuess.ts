/**
 * Travel-time unit guess for an incoming command (pure, no I/O; shared with tests). Used only when the client did not
 * send its own prediction. Inputs are data the bot already has: the command's start and arrival times (from client
 * sync), both towns' islands (public world data) and the world's unit speeds (official units.json, already cached for
 * the map). Town positions inside an island are not public, so every estimate carries a ± and the result is labelled
 * as a guess.
 */
import { mapTownTravel, type MapSpeeds, type TravelMods } from './travel.js';
import type { IncomingCmd, PredGroup, Prediction } from './syncFeeds.js';

const NAVAL_MODS: TravelMods[] = [{}, { cartography: true }, { lighthouse: true }, { cartography: true, lighthouse: true }];
const LAND_MODS: TravelMods[] = [{}, { meteorology: true }];
const MAX_GROUP_UNITS = 5;

export interface GuessInput { from: { ix: number; iy: number }; to: { ix: number; iy: number }; travelSec: number; speeds: MapSpeeds; conquest?: boolean }

/** Ranked candidate groups of "slowest unit in the command", or undefined when nothing fits. */
export function guessUnits(g: GuessInput): Prediction | undefined {
  if (!(g.travelSec >= 60)) return undefined;
  const fits: { id: string; score: number; speed: number; naval: boolean }[] = [];
  for (const [id, u] of Object.entries(g.speeds.units)) {
    if (!(u.speed > 0) || id === 'godsent' || id === 'militia') continue;
    if (id === 'colonize_ship' && !g.conquest) continue;
    const mods = u.naval ? NAVAL_MODS : LAND_MODS.flatMap((m) => u.flying ? [m] : [{ ...m, transport: 'big_transporter' as const }, { ...m, transport: 'small_transporter' as const }]);
    let best: { diff: number; tol: number; secs: number } | null = null;
    for (const m of mods) {
      const est = mapTownTravel(g.from, g.to, id, g.speeds, m);
      if (!est) continue;
      const tol = est.uncertainty + 0.03 * g.travelSec + 30;
      const diff = Math.abs(est.seconds - g.travelSec);
      if (!best || diff / tol < best.diff / best.tol) best = { diff, tol, secs: est.seconds };
    }
    if (!best || best.diff > best.tol) continue;
    fits.push({ id, score: best.diff / best.tol, speed: Math.round((50 * 1000) / Math.max(1, best.secs)), naval: u.naval });
  }
  if (!fits.length) return undefined;
  // Units that would take the same time are one group (e.g. land units riding the same transport).
  const groups = new Map<string, { units: string[]; score: number }>();
  for (const f of fits.sort((a, b) => a.score - b.score)) {
    const k = `${f.naval ? 'n' : 'l'}:${f.speed}`;
    const cur = groups.get(k);
    if (cur) { if (cur.units.length < MAX_GROUP_UNITS) cur.units.push(f.id); cur.score = Math.min(cur.score, f.score); }
    else groups.set(k, { units: [f.id], score: f.score });
  }
  const ranked = [...groups.values()].sort((a, b) => a.score - b.score).slice(0, 3);
  const w = ranked.map((r) => 1.05 - r.score);
  const sum = w.reduce((a, b) => a + b, 0);
  const out: PredGroup[] = ranked.map((r, i) => ({ units: r.units, pct: Math.max(1, Math.round((w[i] / sum) * 100)) }));
  const top = out[0];
  const naval = top.units.every((u) => g.speeds.units[u]?.naval);
  const land = top.units.every((u) => !g.speeds.units[u]?.naval);
  const kind = g.conquest ? 'colo' : naval ? 'naval' : land ? 'land' : undefined;
  return { ...(kind ? { kind } : {}), units: top.units, groups: out, conf: Math.round((top.pct / 100) * 100) / 100, guess: true };
}

/** Add a travel-time guess to commands without a client prediction (returns new objects; the input is not changed). */
export function withUnitGuesses(cmds: IncomingCmd[], townXY: (id: number) => { ix: number; iy: number } | undefined, speeds: MapSpeeds | null | undefined): IncomingCmd[] {
  if (!speeds) return cmds;
  return cmds.map((c) => {
    if (c.pred || !c.started || !c.from_town_id || (c.type !== 'attack' && c.type !== 'conquest')) return c;
    const from = townXY(c.from_town_id), to = townXY(c.town_id);
    if (!from || !to) return c;
    const pred = guessUnits({ from, to, travelSec: c.arrival - c.started, speeds, conquest: c.type === 'conquest' });
    return pred ? { ...c, pred } : c;
  });
}

/** MapSpeeds from the parsed official units.json + world settings. */
export function mapSpeedsFromInfo(wi: { worldSpeed: number; unitSpeed: number; units: Map<string, { speed: number; naval: boolean; flying: boolean }> }): MapSpeeds {
  return { world: wi.worldSpeed, unit: wi.unitSpeed, units: Object.fromEntries([...wi.units.entries()].map(([id, u]) => [id, { speed: u.speed, naval: u.naval, flying: u.flying }])) };
}
