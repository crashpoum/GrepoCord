/**
 * /ask (Discord) and the Ask boxes in the Map and Help tabs: one service, so both share the per-user cooldowns, the
 * free-tier Gemini queue (src/ai/gemini.ts) and the same validation. Callers check the access matrix first; answers
 * are always private (ephemeral replies or the viewer's own browser).
 */
import { randomBytes } from 'node:crypto';
import type { Ctx } from '../services.js';
import { Gemini, GeminiError } from './gemini.js';
import { UserError } from '../gdServices.js';
import type { Lang } from '../i18n.js';
import { log } from '../log.js';
import { applyMapFilter, describeFilter, MAP_FILTER_SCHEMA, mapAskPrompt, validateMapFilter, type MapAnswer, type MapFilter, type MapSidesIn } from './mapAsk.js';
import { FAQ_SCHEMA, faqCorpus, faqPrompt, normalizeFaq, searchFaq, type FaqAnswer, type FaqSection } from './faq.js';

export const ASK_COOLDOWN_MS = 15_000;
export const ASK_MAX_CHARS = 300;
export type AskKind = 'map' | 'help';
export interface MapAskResult { filter: MapFilter; answer: MapAnswer; summary: string; world: string; highlightId: string | null }
export interface HelpAskResult extends FaqAnswer { related: FaqSection[]; aiOff: boolean }

let keyless: Gemini | null = null;
const aiOf = (ctx: Ctx): Gemini => ctx.ai ?? (keyless ??= new Gemini({ apiKey: '' }));

export class AskService {
  private last = new Map<string, number>();
  constructor(private ctx: Ctx, private deps: { rules: (g: string) => string; sides: (g: string, world: string) => Promise<MapSidesIn>; now?: () => number }) {}
  private now() { return (this.deps.now ?? Date.now)(); }
  get aiAvailable() { return aiOf(this.ctx).available; }

  /** Per user and kind: one question every 15 s (the free-tier queue is shared by the whole bot). */
  private gate(kind: AskKind, g: string, u: string) {
    const k = `${kind}:${g}:${u}`, at = this.last.get(k) ?? 0, n = this.now();
    if (n - at < ASK_COOLDOWN_MS) throw new UserError('ask.cooldown', { s: Math.ceil((ASK_COOLDOWN_MS - (n - at)) / 1000) });
    this.last.set(k, n);
    if (this.last.size > 5000) this.last.delete(this.last.keys().next().value!);
  }
  private clean(q: string): string {
    const s = String(q ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, ASK_MAX_CHARS);
    if (s.length < 3) throw new UserError('ask.empty');
    return s;
  }

  /** Question → validated filter (AI) → the bot's own search over the world data. */
  async map(g: string, u: string, q: string, lang: Lang): Promise<MapAskResult> {
    const question = this.clean(q);
    const ai = aiOf(this.ctx);
    if (!ai.available) throw new GeminiError('noKey', 'GEMINI_API_KEY is not set');
    const world = this.ctx.store.getGuild(g).world;
    if (!world) throw new UserError('err.noWorld');
    this.gate('map', g, u);
    const raw = await ai.json([{ text: `Question: ${question}` }], { system: mapAskPrompt(lang), schema: MAP_FILTER_SCHEMA, temperature: 0, maxOutputTokens: 512 });
    const filter = validateMapFilter(raw);
    if (!filter.understood) throw new UserError('ask.notMap');
    const snap = await this.ctx.worlds.ensure(world);
    const sides = await this.deps.sides(g, world);
    const answer = applyMapFilter(snap, sides, filter, Math.floor(this.now() / 1000));
    const summary = describeFilter(filter, answer, lang);
    let highlightId: string | null = null;
    if (answer.rows.length) {
      highlightId = randomBytes(6).toString('base64url');
      this.ctx.store.saveAskHighlight({ id: highlightId, guildId: g, userId: u, world, townIds: answer.rows.map((r) => r.townId), label: summary, at: this.now() });
    }
    log.info(`ask map ${g}/${u}: ${answer.total} match(es)`);
    return { filter, answer, summary, world, highlightId };
  }

  /** How-to answer grounded in the help content + the admin rules text; keyword search when the AI is off or fails. */
  async help(g: string, u: string, q: string, lang: Lang): Promise<HelpAskResult> {
    const question = this.clean(q);
    this.gate('help', g, u);
    const sections = faqCorpus(lang, this.deps.rules(g));
    const related = searchFaq(question, sections, 3);
    const ai = aiOf(this.ctx);
    if (!ai.available) return { known: false, answer: '', sources: [], byAi: false, related, aiOff: true };
    try {
      const pr = faqPrompt(lang, sections);
      const raw = await ai.json([{ text: `${pr.context}\n\nQuestion: ${question}` }], { system: pr.system, schema: FAQ_SCHEMA, temperature: 0, maxOutputTokens: 1024 });
      const a = normalizeFaq(raw, sections);
      return { ...a, related: related.filter((s) => !a.sources.some((x) => x.n === s.n)).slice(0, 2), aiOff: false };
    } catch (e) {
      if (!(e instanceof GeminiError) || e.kind === 'noKey') throw e;
      log.warn(`ask help ${g}: AI failed (${e.kind}); keyword fallback`);
      return { known: false, answer: '', sources: [], byAi: false, related, aiOff: true };
    }
  }

  highlight(g: string, id: string) { return /^[\w-]{4,24}$/.test(id) ? this.ctx.store.askHighlight(g, id, this.now()) : null; }
}
