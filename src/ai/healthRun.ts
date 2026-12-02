/** Builds, stores and (weekly) delivers the alliance health check. Admin-only: an admin channel and/or DMs, never public. */
import type { Ctx } from '../services.js';
import type { BotBridge } from '../bridge.js';
import type { AdminSettings } from '../admin/settings.js';
import { Gemini, GeminiError } from './gemini.js';
import { computeHealth, healthEmbed, healthPrompt, templateNote, type HealthReport } from './health.js';
import { guildMapSides } from '../web/sides.js';
import { dayIn } from '../targets.js';
import { worldTz } from '../time.js';
import { newspaperDue } from '../newspaper.js';
import { config } from '../config.js';
import { log } from '../log.js';
import type { Lang } from '../i18n.js';

const LAST = 'ai.health.last', DAY = 'ai.health.day', ERR = 'ai.health.err';
let keyless: Gemini | null = null;
const aiOf = (ctx: Ctx): Gemini => ctx.ai ?? (keyless ??= new Gemini({ apiKey: '' }));

/** Our own alliance(s) only (not pacts): admin "own" list, else the map's guess. */
export async function healthOurs(ctx: Ctx, g: string, world: string, s: AdminSettings, live: { own: number[]; attackers: number[] }, nowSec: number): Promise<number[]> {
  if (s.ownAlliances.length) return s.ownAlliances;
  const snap = await ctx.worlds.ensure(world);
  return guildMapSides(ctx, g, snap, [], live, nowSec).ours;
}

export async function buildHealth(ctx: Ctx, g: string, world: string, lang: Lang, s: AdminSettings, ours: number[], ms = Date.now()): Promise<HealthReport> {
  const snap = await ctx.worlds.ensure(world);
  const nowSec = Math.floor(ms / 1000);
  const base = computeHealth(snap, { ours, old: ctx.store.dailyAt(world, 'p', dayIn(worldTz(world), nowSec - 7 * 86400)), activity: ctx.store.getActivity(world), inactiveDays: s.ai.health.inactiveDays, nowSec });
  let note = templateNote(lang, base), byAi = false;
  const ai = aiOf(ctx);
  if (ai.available && base.rows.length) {
    try {
      const pr = healthPrompt(lang, base);
      const text = await ai.generate([{ text: pr.user }], { system: pr.system, temperature: 0.4, maxOutputTokens: 600 });
      note = text.replace(/@(everyone|here)/g, '@\u200b$1').trim().slice(0, 900); byAi = true;
    } catch (e) {
      if (!(e instanceof GeminiError)) throw e;
      log.warn(`health ${g}: AI note failed (${e.kind}); template used`);
    }
  }
  const r: HealthReport = { ...base, at: ms, note, byAi };
  ctx.store.setSetting(g, LAST, JSON.stringify(r));
  return r;
}

export function lastHealth(ctx: Ctx, g: string): { report: HealthReport | null; error: string | null; day: string | null } {
  let report: HealthReport | null = null;
  try { report = JSON.parse(ctx.store.getSetting(g, LAST) ?? 'null') as HealthReport | null; } catch { report = null; }
  return { report, error: ctx.store.getSetting(g, ERR), day: ctx.store.getSetting(g, DAY) };
}

/** Deliver to the admin channel and/or DM the bot admins and owners. Returns how many places got it. */
export async function deliverHealth(ctx: Ctx, bridge: BotBridge, g: string, r: HealthReport, s: AdminSettings, lang: Lang): Promise<number> {
  const payload = { embeds: [healthEmbed(r, lang)], allowedMentions: { parse: [] } };
  let n = 0;
  const errs: string[] = [];
  if (s.ai.health.channelId) {
    try { await bridge.post(s.ai.health.channelId, payload); n++; } catch (e) { errs.push(`channel: ${(e as Error).message}`.slice(0, 120)); }
  }
  if (s.ai.health.dm && bridge.dm) {
    const users = [...new Set([...ctx.store.listAdmins(g).map((a) => a.userId), ...config.ownerUserIds])];
    for (const u of users.slice(0, 15)) { if (await bridge.dm(u, payload)) n++; else errs.push(`dm ${u}`); }
  }
  ctx.store.setSetting(g, ERR, errs.length ? errs.join('; ').slice(0, 300) : null);
  return n;
}

/** Scheduler hook (every few minutes, DB-only unless one is due): weekly per guild, in world time. */
export async function runHealthChecks(ctx: Ctx, deps: { bridge: BotBridge | null; settings: (g: string) => AdminSettings; live: (g: string) => { own: number[]; attackers: number[] } }, ms = Date.now()) {
  if (!deps.bridge) return;
  for (const gc of ctx.store.allGuilds()) {
    const g = gc.guildId;
    const s = deps.settings(g);
    if (!s.ai.health.on || (!s.ai.health.channelId && !s.ai.health.dm)) continue;
    if (!gc.world) continue;
    const day = newspaperDue({ weekday: s.ai.health.weekday, hour: s.ai.health.hour, lastSentDay: ctx.store.getSetting(g, DAY) }, worldTz(gc.world), ms);
    if (!day) continue;
    ctx.store.setSetting(g, DAY, day); // mark first: a crash never double-sends
    try {
      const ours = await healthOurs(ctx, g, gc.world, s, deps.live(g), Math.floor(ms / 1000));
      const r = await buildHealth(ctx, g, gc.world, gc.lang, s, ours, ms);
      const n = await deliverHealth(ctx, deps.bridge, g, r, s, gc.lang);
      log.info(`health check for guild ${g}: ${r.rows.length} flagged of ${r.members}, delivered to ${n} place(s) (${r.byAi ? 'AI' : 'template'})`);
    } catch (e) {
      log.warn(`health check ${g} failed: ${e}`);
      ctx.store.setSetting(g, ERR, String(e).slice(0, 300));
    }
  }
}
