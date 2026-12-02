/**
 * Alerts channel: when a member's sync client reports new incoming attacks (already visible to them in the game),
 * post them once to the channel picked in the admin panel, with an optional role ping and minimum size.
 * Deduped by player + command id (survives restarts). At most one message per POST (up to 10 lines).
 */
import { config } from '../config.js';
import { runtime } from '../bridge.js';
import { t, type Lang } from '../i18n.js';
import type { Ctx } from '../services.js';
import type { AdminService } from '../admin/service.js';
import { unitName } from './warPoster.js';
import { newAlerts, unitTotal, type IncomingCmd, type IncomingType } from '../web/syncFeeds.js';
import { mapSpeedsFromInfo, withUnitGuesses } from '../web/unitGuess.js';
import { getWorldInfo, peekWorldInfo } from '../data/worldInfo.js';
import type { DiscordPayload } from '../bridge.js';

const ICON: Record<IncomingType, string> = { attack: '⚔️', conquest: '🏳️', revolt: '🔥', spy: '🕵️', support: '🛡️', other: '❔' };
const MAX_LINES = 10;

export function predText(c: IncomingCmd, lang: Lang, world = ''): string {
  const p = c.pred;
  if (!p) return '';
  const name = (u: string) => (world ? unitName(u, lang, world) : u.replace(/_/g, ' '));
  const units = p.groups?.length
    ? p.groups.slice(0, 3).map((g) => `${g.units.map(name).join('+')} ${g.pct}%`).join(' / ')
    : typeof p.units === 'string' ? p.units : Array.isArray(p.units) ? `${p.units.map(name).join('+')}${p.conf != null ? ` ${Math.round(p.conf * 100)}%` : ''}`
      : p.units ? Object.entries(p.units).map(([k, n]) => `${n} ${name(k)}`).join(', ') : '';
  const kind = p.kind ? t(lang, `alert.kind.${p.kind}` as never) || p.kind : '';
  const parts = [kind, units || (p.conf != null ? `${Math.round(p.conf * 100)}%` : ''), p.note].filter(Boolean);
  if (!parts.length) return '';
  return t(lang, p.guess ? 'alert.guess' : 'alert.pred', { text: parts.join(' · ') });
}

export function alertLine(c: IncomingCmd, victim: string, lang: Lang, world = ''): string {
  const from = [c.from_player, c.from_alliance ? `[${c.from_alliance}]` : ''].filter(Boolean).join(' ') || t(lang, 'alert.unknown');
  const src = c.from_town_n ? ` (${c.from_town_n})` : '';
  const pred = predText(c, lang, world);
  return `${ICON[c.type]} **${t(lang, `alert.type.${c.type}`)}** → **${c.town_n}** (${victim}) · ${t(lang, 'alert.from')} ${from}${src} · <t:${c.arrival}:T> (<t:${c.arrival}:R>)${pred ? `\n-# ${pred}` : ''}`;
}

/** The alert message (pure, also used to edit it when a prediction arrives later). */
export function alertPayload(list: IncomingCmd[], playerName: string, lang: Lang, world: string, role: string | null): DiscordPayload {
  const lines = list.slice(0, MAX_LINES).map((c) => alertLine(c, playerName, lang, world));
  if (list.length > MAX_LINES) lines.push(t(lang, 'alert.more', { n: list.length - MAX_LINES }));
  const big = list.reduce((m, c) => Math.max(m, unitTotal(c.pred?.units) ?? 0), 0);
  return {
    content: role ? `<@&${role}>` : undefined,
    embeds: [{ title: t(lang, 'alert.title', { player: playerName, n: list.length }), description: lines.join('\n'), color: list.some((c) => c.type === 'conquest' || c.type === 'revolt') ? 0xed4245 : 0xfaa61a,
      footer: { text: `${t(lang, 'alert.footer')}${big ? ` · ${t(lang, 'alert.biggest', { n: big })}` : ''}` } }],
    allowedMentions: role ? { roles: [role] } : { parse: [] },
  };
}

/** Travel-time guesses for commands the client sent without a prediction (cached world data only). */
async function addGuesses(ctx: Ctx, world: string, cmds: IncomingCmd[]): Promise<IncomingCmd[]> {
  const snap = ctx.worlds?.get(world);
  if (!snap) return cmds;
  const wi = peekWorldInfo(world) ?? await getWorldInfo(world, ctx.store).catch(() => null);
  if (!wi) return cmds;
  return withUnitGuesses(cmds, (id) => { const tw = snap.towns.get(id); return tw ? { ix: tw.islandX, iy: tw.islandY } : undefined; }, mapSpeedsFromInfo(wi));
}

/**
 * When the client's own prediction arrives after the alert was posted (it is computed a little later), edit the
 * earlier message so it shows it (instead of nothing or our guess).
 */
export async function refreshAlertPredictions(ctx: Ctx, guildId: string, world: string, playerName: string, cmds: IncomingCmd[], now: number): Promise<number> {
  const bridge = runtime.bridge;
  if (!bridge) return 0;
  const fresh = new Map(cmds.filter((c) => c.pred && !c.pred.guess).map((c) => [c.id, c] as const));
  if (!fresh.size) return 0;
  const lang: Lang = ctx.store.getGuild(guildId, config.defaultLang).lang;
  let edited = 0;
  for (const m of ctx.store.recentAlertMsgs(guildId, now - 6 * 3600_000)) {
    if (m.world !== world || m.playerName !== playerName) continue;
    let list: IncomingCmd[] = [];
    try { list = JSON.parse(m.cmdsJson) as IncomingCmd[]; } catch { continue; }
    let changed = false;
    list = list.map((c) => {
      const f = fresh.get(c.id);
      if (!f || (c.pred && !c.pred.guess)) return c;
      changed = true;
      return { ...c, pred: f.pred };
    });
    if (!changed) continue;
    ctx.store.updateAlertMsg(guildId, m.messageId, JSON.stringify(list));
    const p = alertPayload(list, m.playerName, lang, m.world, m.roleId);
    if (await bridge.edit(m.channelId, m.messageId, { ...p, allowedMentions: { parse: [] } }).catch(() => false)) edited++;
  }
  return edited;
}

export async function dispatchIncomingAlerts(ctx: Ctx, admin: AdminService, e: { guildId: string; world: string; userId: string; playerId: number; playerName: string; cmds: IncomingCmd[] }, now: () => number = Date.now) {
  const s = admin.settings(e.guildId);
  const ch = s.alerts.channelId;
  const bridge = runtime.bridge;
  if (!ch || !bridge) return;
  await refreshAlertPredictions(ctx, e.guildId, e.world, e.playerName, e.cmds, now()).catch(() => 0);
  const key = (c: IncomingCmd) => `${e.playerId}:${c.id}`;
  const already = ctx.store.alertedIds(e.guildId, e.cmds.map(key));
  const todo = newAlerts(e.cmds, new Set([...already].map((k) => k.slice(k.indexOf(':') + 1))), Math.floor(now() / 1000), { minSize: s.alerts.minSize, types: s.alerts.types });
  if (!todo.length) return;
  const fresh = ctx.store.claimAlerts(e.guildId, todo.map(key), now());
  const list = await addGuesses(ctx, e.world, todo.filter((c) => fresh.has(key(c))));
  if (!list.length) return;
  const lang: Lang = ctx.store.getGuild(e.guildId, config.defaultLang).lang;
  const role = s.alerts.roleId;
  const id = await bridge.post(ch, alertPayload(list, e.playerName, lang, e.world, role));
  if (id) ctx.store.saveAlertMsg({ guildId: e.guildId, channelId: ch, messageId: id, world: e.world, playerName: e.playerName, roleId: role, cmdsJson: JSON.stringify(list.slice(0, MAX_LINES)), at: now() });
}
