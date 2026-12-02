/**
 * Weekly alliance health check (pure): which of OUR members are shrinking, inactive (no change in points, fighting
 * points or towns for N days) or losing towns to other alliances, from the world files the bot already stores
 * (daily history, activity tracking, public conquests). The AI only writes a short note over these numbers; without
 * a key (or when the AI fails) a template note is used. Admin-only: never posted to a public channel by the bot.
 */
import type { WorldSnapshot } from '../data/snapshot.js';
import type { Activity } from '../diff.js';
import type { DailySet } from '../db.js';
import { fmt, t, type Lang } from '../i18n.js';
import { fitLines } from '../bot/trackers.js';

export type HealthFlag = 'shrinking' | 'inactive' | 'losing';
export interface HealthRow {
  playerId: number; name: string; alliance: string; points: number;
  /** Points change over the window (null when the bot has no history that old for this player). */
  delta: number | null; towns: number; townsDelta: number | null;
  /** Towns taken from this player by other alliances in the window (public conquests; internal swaps excluded). */
  lost: number;
  /** Whole days without any change in points, fighting points or towns (null when not tracked long enough). */
  idleDays: number | null;
  flags: HealthFlag[];
}
export interface HealthReport {
  at: number; world: string; windowDays: number; inactiveDays: number; sinceDay: string | null;
  members: number; counts: Record<HealthFlag, number>; rows: HealthRow[];
  note: string; byAi: boolean;
}
export interface HealthInput { ours: number[]; old: DailySet | null; activity: Map<number, Activity>; inactiveDays: number; nowSec: number; windowDays?: number }

/** Flagged members, worst first (towns lost, then number of flags, then the biggest drop). */
export function computeHealth(snap: WorldSnapshot, o: HealthInput): Omit<HealthReport, 'note' | 'byAi' | 'at'> {
  const win = o.windowDays ?? 7;
  const ours = new Set(o.ours);
  const from = o.nowSec - win * 86400;
  const lostBy = new Map<number, number>();
  for (const c of snap.conquers) {
    if (c.time < from || !c.oldPlayerId || c.newPlayerId === c.oldPlayerId) continue;
    if (c.newAllianceId !== null && ours.has(c.newAllianceId)) continue; // a swap inside our side is not a loss
    lostBy.set(c.oldPlayerId, (lostBy.get(c.oldPlayerId) ?? 0) + 1);
  }
  const rows: HealthRow[] = [];
  let members = 0;
  const counts: Record<HealthFlag, number> = { shrinking: 0, inactive: 0, losing: 0 };
  for (const p of snap.players.values()) {
    if (p.allianceId === null || !ours.has(p.allianceId)) continue;
    members++;
    const old = o.old?.rows.get(p.id);
    const delta = old ? p.points - old.points : null;
    const townsDelta = old ? p.towns - old.towns : null;
    const a = o.activity.get(p.id);
    const tracked = a && o.nowSec - a.firstSeenAt >= o.inactiveDays * 86400;
    const idleSec = a ? o.nowSec - a.lastChangeAt : 0;
    const idleDays = a && (tracked || idleSec < o.inactiveDays * 86400) ? Math.floor(idleSec / 86400) : null;
    const lost = lostBy.get(p.id) ?? 0;
    const flags: HealthFlag[] = [];
    if (delta !== null && delta < 0 && -delta >= Math.max(100, p.points * 0.01)) flags.push('shrinking');
    if (tracked && idleSec >= o.inactiveDays * 86400) flags.push('inactive');
    if (lost > 0) flags.push('losing');
    if (!flags.length) continue;
    for (const f of flags) counts[f]++;
    rows.push({ playerId: p.id, name: p.name, alliance: snap.alliances.get(p.allianceId)?.name ?? `#${p.allianceId}`, points: p.points, delta, towns: p.towns, townsDelta, lost, idleDays, flags });
  }
  rows.sort((a, b) => b.lost - a.lost || b.flags.length - a.flags.length || (a.delta ?? 0) - (b.delta ?? 0) || b.points - a.points);
  return { world: snap.world, windowDays: win, inactiveDays: o.inactiveDays, sinceDay: o.old?.day ?? null, members, counts, rows };
}

/** Facts for the AI note: only the numbers above, nothing else. */
export function healthPrompt(lang: Lang, r: Omit<HealthReport, 'note' | 'byAi' | 'at'>): { system: string; user: string } {
  const facts = {
    members: r.members, window_days: r.windowDays, inactive_after_days: r.inactiveDays, counts: r.counts,
    flagged: r.rows.slice(0, 15).map((x) => ({ player: x.name, points: x.points, points_change: x.delta, towns: x.towns, towns_lost: x.lost, idle_days: x.idleDays, flags: x.flags })),
  };
  return {
    system: [
      'You write a short private health note for the leaders of a Grepolis alliance.',
      `Write ${lang === 'el' ? 'in Greek' : 'in English'}, 2 to 4 short sentences, calm and practical (who to check on, who may need support).`,
      'Use ONLY the facts in the JSON. Never invent players or numbers. No headings, no lists, no markdown tables.',
    ].join('\n'),
    user: `Facts (JSON):\n${JSON.stringify(facts)}`,
  };
}

export function templateNote(lang: Lang, r: Omit<HealthReport, 'note' | 'byAi' | 'at'>): string {
  if (!r.members) return t(lang, 'health.noMembers');
  if (!r.rows.length) return t(lang, 'health.allGood', { n: r.members, d: r.windowDays });
  const worst = r.rows[0];
  return [
    t(lang, 'health.tpl', { n: r.rows.length, m: r.members, s: r.counts.shrinking, i: r.counts.inactive, l: r.counts.losing, d: r.windowDays }),
    t(lang, 'health.tplWorst', { p: worst.name }),
  ].join(' ');
}

const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
const sign = (n: number | null, lang: Lang) => (n === null ? '—' : `${n > 0 ? '+' : ''}${fmt(n, lang)}`);
export function healthTableLines(r: HealthReport, lang: Lang): string[] {
  const head = `${pad(t(lang, 'health.colPlayer'), 16)} ${pad(t(lang, 'health.colPts'), 9)} ${pad(t(lang, 'health.colTowns'), 6)} ${pad(t(lang, 'health.colLost'), 5)} ${t(lang, 'health.colIdle')}`;
  return [head, ...r.rows.map((x) => `${pad(x.name, 16)} ${pad(sign(x.delta, lang), 9)} ${pad(`${x.towns}${x.townsDelta ? ` (${x.townsDelta > 0 ? '+' : ''}${x.townsDelta})` : ''}`, 6)} ${pad(String(x.lost || ''), 5)} ${x.idleDays !== null && x.flags.includes('inactive') ? `${x.idleDays}d` : ''}`)];
}

/** The Discord embed (admin channel / DMs). */
export function healthEmbed(r: HealthReport, lang: Lang) {
  const lines = healthTableLines(r, lang);
  const table = r.rows.length ? `\`\`\`\n${fitLines(lines, 3400, (n) => t(lang, 'tracker.more', { n }))}\n\`\`\`` : '';
  return {
    title: t(lang, 'health.title', { world: r.world }),
    description: [r.note, table].filter(Boolean).join('\n\n').slice(0, 4000),
    color: r.counts.losing ? 0xed4245 : r.rows.length ? 0xfee75c : 0x57f287,
    footer: { text: t(lang, 'health.footer', { m: r.members, d: r.windowDays, i: r.inactiveDays, src: t(lang, r.byAi ? 'health.byAi' : 'health.byTpl') }) },
    timestamp: new Date(r.at).toISOString(),
  };
}
