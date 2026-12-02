import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import { applyMapFilter, describeFilter, validateMapFilter } from '../src/ai/mapAsk.js';
import { faqCorpus, normalizeFaq, searchFaq, splitRules } from '../src/ai/faq.js';
import { computeHealth, templateNote } from '../src/ai/health.js';
import { AskService, ASK_COOLDOWN_MS } from '../src/ai/ask.js';
import { GeminiError } from '../src/ai/gemini.js';
import { UserError } from '../src/gdServices.js';
import { DEFAULT_SETTINGS, FEATURES, sanitizeSettings, mayRun } from '../src/admin/settings.js';
import { commandJson } from '../src/bot/commands.js';
import type { Ctx } from '../src/services.js';
import type { WorldManager } from '../src/refresh.js';
import type { Activity } from '../src/diff.js';
import { snap } from './helpers.js';

const sides = { ours: [10], allies: [], enemies: [20] };

describe('GRE-20b: map filter validation (the AI never supplies numbers we trust blindly)', () => {
  it('clamps, drops unknown values and swaps an inverted range', () => {
    const f = validateMapFilter({ understood: true, side: 'martians', min_points: 9e9, max_points: -5, limit: 500, ocean: 300, sort: 'random', near: 'town', near_town: '' });
    expect(f.side).toBe('any');
    expect(f.minPoints).toBe(0); expect(f.maxPoints).toBe(200_000);
    expect(f.limit).toBe(25); expect(f.ocean).toBe(99); expect(f.sort).toBe('auto');
    expect(f.near).toBe('none'); expect(f.nearTown).toBeNull();
  });
  it('garbage input is a no-filter search; understood=false is kept', () => {
    expect(validateMapFilter('nope').limit).toBe(15);
    expect(validateMapFilter({ understood: false }).understood).toBe(false);
  });
  it('conquest kind without days defaults to 7 days; island needs both coordinates', () => {
    const f = validateMapFilter({ conquest: 'lost_by_us', island_x: 450 });
    expect(f.conqueredWithinDays).toBe(7); expect(f.islandX).toBeNull();
  });
});

describe('GRE-20b: the bot applies the filter to its own world data', () => {
  const s = snap();
  it('ghost towns over 500 points', () => {
    const a = applyMapFilter(s, sides, validateMapFilter({ side: 'ghost', min_points: 500 }), 5000);
    expect(a.rows.map((r) => r.townId)).toEqual([400]);
    expect(a.total).toBe(1);
  });
  it('our towns (side from the admin sides)', () => {
    const a = applyMapFilter(s, sides, validateMapFilter({ side: 'ours' }), 5000);
    expect(a.rows.map((r) => r.townId).sort()).toEqual([100, 101]);
    expect(a.rows.every((r) => r.side === 'ours')).toBe(true);
  });
  it('player name lookup is case-insensitive, and an unknown name is reported', () => {
    expect(applyMapFilter(s, sides, validateMapFilter({ player: 'alice' }), 5000).rows).toHaveLength(2);
    const miss = applyMapFilter(s, sides, validateMapFilter({ player: 'Zed' }), 5000);
    expect(miss.rows).toHaveLength(0); expect(miss.missing?.kind).toBe('player');
  });
  it('limit caps the list but total counts every match; the summary is localized', () => {
    const f = validateMapFilter({ side: 'any', limit: 2 });
    const a = applyMapFilter(s, sides, f, 5000);
    expect(a.rows).toHaveLength(2); expect(a.total).toBe(6);
    expect(describeFilter(f, a, 'el')).not.toMatch(/ask\./);
    expect(describeFilter(validateMapFilter({ side: 'ghost', min_points: 500 }), a, 'en')).not.toMatch(/ask\./);
  });
});

describe('GRE-20c: rules/FAQ helper is grounded and says when it does not know', () => {
  const corpus = faqCorpus('en', '# Night bonus\nNo attacks between 01:00 and 08:00.\n\nSupports\nAsk in #support first.');
  it('rules text is split into titled sections after the help', () => {
    expect(splitRules('Title one\nbody one\n\n# Two\nbody two').map((b) => b.title)).toEqual(['Title one', 'Two']);
    const rules = corpus.filter((x) => x.source === 'rules');
    expect(rules.map((r) => r.title)).toEqual(['Night bonus', 'Supports']);
  });
  it('an answer without valid sources is "not known"', () => {
    expect(normalizeFaq({ known: true, answer: 'Yes', sources: [9999] }, corpus).known).toBe(false);
    const n = corpus.find((x) => x.title === 'Night bonus')!.n;
    const ok = normalizeFaq({ known: true, answer: 'No attacks at night @everyone', sources: [n] }, corpus);
    expect(ok.known).toBe(true); expect(ok.sources[0].title).toBe('Night bonus'); expect(ok.answer).not.toContain('@everyone');
  });
  it('keyword fallback finds the rules section', () => {
    expect(searchFaq('when is the night bonus?', corpus)[0].title).toBe('Night bonus');
    expect(searchFaq('??', corpus)).toEqual([]);
  });
});

describe('GRE-20a: alliance health check', () => {
  const s = snap();
  const day = 86400, now = 1000 + day;
  it('flags shrinking, inactive and losing members of our side only', () => {
    const activity = new Map<number, Activity>([[3, { playerId: 3, points: 200, abp: 0, dbp: 0, towns: 1, lastChangeAt: now - 5 * day, firstSeenAt: now - 20 * day }]]);
    const old = { day: '2026-11-25', rows: new Map([[3, { playerId: 3, points: 900, towns: 2 }]]) } as never;
    const r = computeHealth(s, { ours: [20], old, activity, inactiveDays: 3, nowSec: now });
    expect(r.members).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ playerId: 3, delta: -700, lost: 1, idleDays: 5 });
    expect(r.rows[0].flags.sort()).toEqual(['inactive', 'losing', 'shrinking']);
    expect(templateNote('el', r)).not.toMatch(/health\./);
  });
  it('nothing flagged → empty table and a calm template note', () => {
    const r = computeHealth(s, { ours: [10], old: null, activity: new Map(), inactiveDays: 3, nowSec: now });
    expect(r.rows).toEqual([]);
    expect(templateNote('en', r).length).toBeGreaterThan(5);
  });
  it('settings: clamped, rules capped, and captains cannot save them', () => {
    const st = sanitizeSettings({ ai: { health: { on: true, inactiveDays: 99, hour: 30, weekday: 9, channelId: 'bad' }, rules: 'x'.repeat(9000) } }, DEFAULT_SETTINGS);
    expect(st.ai.health).toMatchObject({ on: true, inactiveDays: 30, hour: 23 });
    expect(st.ai.health.weekday).toBeLessThanOrEqual(6);
    expect(st.ai.rules.length).toBe(8000);
    const cap = { owner: false, admin: false, captain: true };
    const s2 = { ...DEFAULT_SETTINGS, captainPerms: { ...DEFAULT_SETTINGS.captainPerms, alertSettings: true } };
    expect(mayRun('settings.save', cap, s2, { settings: { ai: { rules: 'x' } } })).toBe(false);
    expect(mayRun('health.run', cap, s2, {})).toBe(false);
    expect(mayRun('health.run', { owner: false, admin: true }, s2, {})).toBe(true);
  });
});

describe('GRE-20: AskService (private answers, cooldowns, AI off)', () => {
  function ctxWith(ai?: unknown): Ctx {
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'en999', lang: 'en', verifiedRoleId: null });
    const sn = snap();
    return { store, worlds: { ensure: async () => sn, get: () => sn } as unknown as WorldManager, gd: null as never, ai: ai as never };
  }
  const fakeAi = (out: unknown) => ({ available: true, json: async () => out });
  it('map: AI filter → bot search → saved highlight for the "show on map" link; cooldown per user', async () => {
    let now = 1_000_000;
    const ctx = ctxWith(fakeAi({ understood: true, side: 'ghost', near: 'none', conquest: 'any', sort: 'points_desc' }));
    const ask = new AskService(ctx, { rules: () => '', sides: async () => sides, now: () => now });
    const r = await ask.map('g1', 'u1', 'ghost towns', 'en');
    expect(r.answer.rows.map((x) => x.townId)).toEqual([400, 401]);
    expect(r.highlightId).toBeTruthy();
    expect(ask.highlight('g1', r.highlightId!)?.townIds).toEqual([400, 401]);
    expect(ask.highlight('g2', r.highlightId!)).toBeNull();
    await expect(ask.map('g1', 'u1', 'ghost towns', 'en')).rejects.toMatchObject({ key: 'ask.cooldown' });
    await expect(ask.map('g1', 'u2', 'ghost towns', 'en')).resolves.toBeTruthy();
    now += ASK_COOLDOWN_MS;
    await expect(ask.map('g1', 'u1', 'ghost towns', 'en')).resolves.toBeTruthy();
  });
  it('map: not a map question, too short', async () => {
    const ask = new AskService(ctxWith(fakeAi({ understood: false })), { rules: () => '', sides: async () => sides });
    await expect(ask.map('g1', 'u1', 'what is love', 'en')).rejects.toBeInstanceOf(UserError);
    await expect(ask.map('g1', 'u3', 'x', 'en')).rejects.toMatchObject({ key: 'ask.empty' });
  });
  it('AI off: /ask map says so; /ask help falls back to keyword search', async () => {
    const ask = new AskService(ctxWith(undefined), { rules: () => '# Night bonus\nNo attacks at night.', sides: async () => sides });
    await expect(ask.map('g1', 'u1', 'ghost towns', 'en')).rejects.toBeInstanceOf(GeminiError);
    const h = await ask.help('g1', 'u1', 'night bonus rules', 'en');
    expect(h.aiOff).toBe(true); expect(h.known).toBe(false);
    expect(h.related[0].title).toBe('Night bonus');
  });
  it('help with AI: grounded answer with sources', async () => {
    const corpus = faqCorpus('en', '# Night bonus\nNo attacks at night.');
    const n = corpus.find((x) => x.title === 'Night bonus')!.n;
    const ask = new AskService(ctxWith(fakeAi({ known: true, answer: 'No attacks at night.', sources: [n] })), { rules: () => '# Night bonus\nNo attacks at night.', sides: async () => sides });
    const h = await ask.help('g1', 'u1', 'night bonus?', 'en');
    expect(h.known).toBe(true); expect(h.sources[0].source).toBe('rules');
  });
  it('the access matrix has an "ask" feature and /ask is registered with two subcommands', () => {
    expect(FEATURES).toContain('ask');
    const c = (commandJson() as unknown as { name: string; name_localizations?: Record<string, string>; options?: { name: string }[] }[]).find((x) => x.name === 'ask');
    expect(c?.name_localizations?.el).toBe('ρώτα');
    expect(c?.options?.map((o) => o.name).sort()).toEqual(['help', 'map']);
  });
});

describe('GRE-20: web endpoints respect the access matrix', () => {
  it('unlinked member is refused; admin gets a private help answer; map says AI off; health state is admin-only', async () => {
    const { default: http } = await import('node:http');
    const { createWebApp } = await import('../src/web/server.js');
    const { issueSession } = await import('../src/web/auth.js');
    const { AdminService } = await import('../src/admin/service.js');
    const NOW = 1_800_000_000_000;
    const OWNER = '100000000000000001', ADMIN = '200000000000000002', CAP = '300000000000000003', MEMBER = '600000000000000006';
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'en999', lang: 'en', verifiedRoleId: null });
    store.addAdmin('g1', ADMIN, 'Leo', OWNER, NOW);
    store.addCaptain('g1', CAP, 'Cap', OWNER, NOW);
    const sn = snap();
    const c = { store, worlds: { ensure: async () => sn, get: () => sn, lastRefreshAt: () => null } } as unknown as Ctx;
    const secret = 'h'.repeat(32);
    const admin = new AdminService(c, secret, () => NOW, new Set([OWNER]), () => null);
    const app = createWebApp({ ctx: c, guilds: { has: () => true, name: () => 'G' }, secret, staticDir: null, fetchImpl: fetch, admin, now: () => NOW });
    const srv = http.createServer(app.handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.address() as import('node:net').AddressInfo).port}`;
    const h = (u: string) => ({ Authorization: `Bearer ${issueSession(secret, { u, g: 'g1', n: u }, 1, NOW)}`, 'Content-Type': 'application/json', 'X-GC': '1' });
    const post = (u: string, p: string, q: string) => fetch(`${base}${p}`, { method: 'POST', headers: h(u), body: JSON.stringify({ q }) });
    try {
      expect((await post(MEMBER, '/api/ask/help', 'how do I link')).status).toBe(403);
      const r = await post(ADMIN, '/api/ask/help', 'how do I link my account');
      expect(r.status).toBe(200);
      const b = await r.json() as { aiOff: boolean; known: boolean; related: unknown[] };
      expect(b.aiOff).toBe(true); expect(b.known).toBe(false); expect(b.related.length).toBeGreaterThan(0);
      expect((await post(ADMIN, '/api/ask/help', 'how do I link my account')).status).toBe(429);
      const m = await post(ADMIN, '/api/ask/map', 'ghost towns');
      expect(m.status).toBeGreaterThanOrEqual(400);
      expect(String(((await m.json()) as { error: string }).error)).not.toMatch(/^ai\./);
      expect((await fetch(`${base}/api/ask/hl?id=nope-nope`, { headers: h(ADMIN) })).status).toBe(404);
      const st = async (u: string) => (await (await fetch(`${base}/api/admin/state`, { headers: h(u) })).json()) as { health?: unknown };
      const sa = await st(ADMIN); expect(sa.health, JSON.stringify(sa).slice(0, 300)).toBeTruthy();
      expect((await st(CAP)).health ?? null).toBeNull();
    } finally { app.hub.stop(); srv.close(); }
  });
});
