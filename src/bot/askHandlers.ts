/** /ask map and /ask help: private (ephemeral) answers from the shared AskService; the access matrix decides who may ask. */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type APIEmbed, type ChatInputCommandInteraction } from 'discord.js';
import { config } from '../config.js';
import { runtime } from '../bridge.js';
import { AskService } from '../ai/ask.js';
import { GeminiError } from '../ai/gemini.js';
import { askRowText } from '../ai/mapAsk.js';
import { UserError } from '../gdServices.js';
import { t, type Lang } from '../i18n.js';
import { DEFAULT_SETTINGS, sanitizeSettings, type AdminSettings, type FeatureId } from '../admin/settings.js';
import { LINK_HOURS, webSecret } from '../web/auth.js';
import { dashboardLink } from '../web/server.js';
import { guildMapSides } from '../web/sides.js';
import { fitLines } from './trackers.js';
import type { Ctx } from '../services.js';
import { md } from '../war.js';

const PRIVATE = { flags: MessageFlags.Ephemeral } as const;
const settingsOf = (ctx: Ctx, g: string): AdminSettings => {
  if (runtime.admin) return runtime.admin.settings(g);
  try { return sanitizeSettings(JSON.parse(ctx.store.getSetting(g, 'admin.settings') ?? 'null'), DEFAULT_SETTINGS); } catch { return DEFAULT_SETTINGS; }
};
let fallback: AskService | null = null;
/** The web app's AskService (same cooldowns as the Map/Help tabs), or a bot-only one when the web app is off. */
export function askOf(ctx: Ctx): AskService {
  return runtime.ask ?? (fallback ??= new AskService(ctx, {
    rules: (g) => settingsOf(ctx, g).ai.rules,
    sides: async (g, w) => guildMapSides(ctx, g, await ctx.worlds.ensure(w), settingsOf(ctx, g).ownAlliances, runtime.hub?.liveSides(g) ?? { own: [], attackers: [] }, Math.floor(Date.now() / 1000)),
  }));
}
/** Same access matrix as the web app (the "ask" row plus the map or help row). Without the web app there is no matrix to apply. */
async function mayAsk(g: string, u: string, feature: FeatureId): Promise<boolean> {
  const a = runtime.admin;
  if (!a) return true;
  const v = await a.viewer({ u, g, exp: 0, k: 'link' });
  return a.can('ask', v, g) && a.can(feature, v, g);
}
const displayName = (i: ChatInputCommandInteraction) => (i.member && 'displayName' in i.member ? String(i.member.displayName) : i.user.globalName ?? i.user.username);

export async function handleAsk(ctx: Ctx, i: ChatInputCommandInteraction, lang: Lang) {
  if (!i.guildId) throw new UserError('err.guildOnly');
  const sub = i.options.getSubcommand();
  const q = i.options.getString('question', true);
  if (!(await mayAsk(i.guildId, i.user.id, sub === 'map' ? 'map' : 'help'))) throw new UserError('ask.denied');
  await i.deferReply(PRIVATE);
  const ask = askOf(ctx);
  if (sub === 'map') {
    let r;
    try { r = await ask.map(i.guildId, i.user.id, q, lang); } catch (e) {
      if (e instanceof GeminiError && e.kind === 'noKey') return void (await i.editReply({ embeds: [{ description: t(lang, 'ask.aiOff'), color: 0xfee75c }] }));
      throw e;
    }
    const a = r.answer;
    const lines = a.rows.map((x) => askRowText(x, lang, md));
    const body = a.missing ? t(lang, `ask.missing.${a.missing.kind}` as never, { q: md(a.missing.q) })
      : lines.length ? fitLines(lines, 3600, (n) => t(lang, 'tracker.more', { n })) : t(lang, 'ask.none');
    const embed: APIEmbed = {
      title: t(lang, 'ask.mapTitle', { world: r.world }).slice(0, 256),
      description: `${t(lang, 'ask.searched', { f: r.summary })}\n\n${body}`.slice(0, 4096),
      color: 0x5865f2,
      footer: { text: t(lang, a.total > a.rows.length ? 'ask.footerMore' : 'ask.footer', { n: a.total, shown: a.rows.length }) },
    };
    const link = r.highlightId && config.webEnabled ? dashboardLink(webSecret(ctx.store), i.guildId, i.user.id, displayName(i), 'map', LINK_HOURS) : null;
    const components = link ? [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(t(lang, 'ask.showOnMap')).setURL(`${link}&hl=${r.highlightId}`).setEmoji('🗺️'))] : [];
    return void (await i.editReply({ embeds: [embed], components }));
  }
  const r = await ask.help(i.guildId, i.user.id, q, lang);
  const src = (s: { title: string; source: string }) => `${s.source === 'rules' ? '📜' : '📘'} ${md(s.title)}`;
  const parts: string[] = [];
  if (r.known) parts.push(r.answer, `-# ${t(lang, 'ask.sources')}: ${r.sources.map(src).join(' · ')}`);
  else parts.push(t(lang, r.aiOff ? 'ask.helpAiOff' : 'ask.helpUnknown'));
  if (r.related.length) parts.push(`**${t(lang, r.known ? 'ask.seeAlso' : 'ask.closest')}**\n${r.related.map((s) => `${src(s)}\n> ${md(s.body.slice(0, 280)).replace(/\n/g, '\n> ')}${s.body.length > 280 ? '…' : ''}`).join('\n')}`);
  await i.editReply({ embeds: [{ title: `❓ ${md(q).slice(0, 240)}`, description: parts.join('\n\n').slice(0, 4096), color: r.known ? 0x57f287 : 0xfee75c }], allowedMentions: { parse: [] } });
}
