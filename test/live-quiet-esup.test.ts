import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import { buildSnapshot } from '../src/data/snapshot.js';
import { GrepoDataClient, type GdSharedCommand } from '../src/data/grepodata.js';
import { activeCommands, isEnemySupport, LiveHub, pickTeams, problemOf } from '../src/web/live.js';
import { liveBoardPayload } from '../src/bot/trackers.js';
import { filterCommands } from '../web/src/liveView.js';
import { emptyFilters, parseViews } from '../web/src/views.js';
import { STRINGS } from '../src/i18n.js';
import type { Ctx } from '../src/services.js';
import type { WorldManager } from '../src/refresh.js';
import { files } from './helpers.js';

const NOW = 1_800_000_000;
const jwt = (p: object) => `x.${Buffer.from(JSON.stringify(p)).toString('base64url')}.y`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function ctxWith(fetchImpl: typeof fetch): Ctx {
  const store = new Store(':memory:');
  const sn = buildSnapshot('gr999', files({ players: '1,Alice,10,5000,1,2', alliances: '10,Red,5000,2,1,1', towns: '100,1,Alice+1,450,530,1,6000', conquers: '' }));
  const worlds = { ensure: async () => sn, get: () => sn } as unknown as WorldManager;
  store.setGuild({ guildId: 'g1', world: 'gr999', lang: 'el', verifiedRoleId: null });
  const exp = Date.now() + 3_600_000;
  store.setGdToken({ guildId: 'g1', accessToken: jwt({ exp: Math.floor(exp / 1000) }), refreshToken: null, accessExp: exp, refreshExp: null, adminUserId: null, source: 'command' });
  return { store, worlds, gd: new GrepoDataClient('https://gd', 1000, fetchImpl, async () => {}) } as Ctx;
}
const cmd = (id: string, extra: Partial<GdSharedCommand> = {}): GdSharedCommand =>
  ({ es_id: id, arrival_at: NOW + 600, type: 'support', src_all_id: 20, src_twn_n: 'E1', trg_all_id: 21, trg_twn_n: 'E2', units: '{"hoplite":50}', ...extra });

describe('GRE-18: inactive command-share teams are a quiet state, not an error', () => {
  const ops = [
    { index: 'aaaa1111', team: 'Quiet', world: 'gr999', active: false, players: 4 },
    { index: 'bbbb2222', team: 'Busy', world: 'gr999', active: true, commands: 3 },
    { index: 'cccc3333', team: 'Other world', world: 'gr1', active: true },
  ];
  it('keeps inactive teams of the world, prefers active ones and honours the admin pick', () => {
    const all = pickTeams(ops, 'gr999', null);
    expect(all.all.map((t) => t.key)).toEqual(['aaaa1111', 'bbbb2222']);
    expect(all.teams.map((t) => t.key)).toEqual(['bbbb2222', 'aaaa1111']);
    expect(all.teams[1].active).toBe(false);
    expect(pickTeams(ops, 'gr999', ['aaaa1111']).teams.map((t) => t.key)).toEqual(['aaaa1111']);
    expect(pickTeams(ops, 'gr999', ['zzzz']).pickGone).toBe(true);
    expect(pickTeams([], 'gr999', null)).toEqual({ all: [], teams: [], pickGone: false });
  });
  it('an only-inactive team polls without an error and reports quiet in the view, board and admin health', async () => {
    const fetchImpl = (async (u: string) => {
      const url = String(u);
      if (url.includes('/commands/activeteams')) return json({ success: true, operations: [ops[0]] });
      if (url.includes('/commands/get')) return json({ success: false, message: 'No active commands' });
      if (url.includes('/indexer/v2/getindex')) return json({ total_reports: 0 });
      return json({}, 404);
    }) as typeof fetch;
    const hub = new LiveHub(ctxWith(fetchImpl), async () => [10], { pollSeconds: 20, rpm: 10, now: () => NOW * 1000 });
    await hub.view('g1', 'el'); hub.stop();
    await hub.tick('g1');
    const v = await hub.view('g1', 'el'); hub.stop();
    expect(v.error).toBeNull();
    expect(v.status.state).toBe('ok');
    expect(v.status.quiet).toBe(true);
    expect(v.teams.map((t) => t.name)).toEqual(['Quiet']);
    expect(hub.health('g1', 'el')).toMatchObject({ state: 'ok', error: null, quiet: true });
    const board = liveBoardPayload(v, 'en', NOW, null);
    expect((board.embeds as { description: string }[])[0].description).toContain(STRINGS.en['board.quiet']);
  });
  it('shows noTeams only without any team, translated in the admin health', async () => {
    const fetchImpl = (async (u: string) => (String(u).includes('activeteams') ? json({ success: true, operations: [ops[2]] }) : json({}, 404))) as typeof fetch;
    const hub = new LiveHub(ctxWith(fetchImpl), async () => [], { pollSeconds: 20, rpm: 10, now: () => NOW * 1000 });
    await hub.view('g1', 'el'); hub.stop();
    await hub.tick('g1');
    const v = await hub.view('g1', 'el'); hub.stop();
    expect(v.status.problem).toBe('noTeams');
    const h = hub.health('g1', 'el');
    expect(h.error).toBe(STRINGS.el['web.err.noTeams'].replace('{world}', 'gr999'));
    expect(h.error).not.toContain('web.err');
    expect(h.errorKey).toBe('web.err.noTeams');
    expect(problemOf('web.err.pickGone')).toBe('other');
  });
});

describe('GRE-19: enemy supports', () => {
  const ours = new Set([10]), enemies = new Set([20]);
  const e = (sa: number | null, ta: number | null, type = 'support', ret = false) => ({ type, ret, src: { allianceId: sa }, trg: { allianceId: ta } });
  it('classifies supports with the ours/pacts/enemies lists', () => {
    expect(isEnemySupport(e(20, 21), ours, enemies)).toBe(true); // enemy alliance sends support
    expect(isEnemySupport(e(30, 20), ours, enemies)).toBe(true); // reinforcement into an enemy town
    expect(isEnemySupport(e(20, 21, 'portal_support_olympus'), ours, enemies)).toBe(true);
    expect(isEnemySupport(e(10, 20), ours, enemies)).toBe(false); // ours, never enemy
    expect(isEnemySupport(e(20, 21, 'attack'), ours, enemies)).toBe(false);
    expect(isEnemySupport(e(20, 21, 'support', true), ours, enemies)).toBe(false); // returning home
    expect(isEnemySupport(e(30, 31), ours, enemies)).toBe(false); // neutral with an enemy list set
    expect(isEnemySupport(e(30, 31), ours, new Set())).toBe(true); // no enemy list: anyone outside our side
    expect(isEnemySupport(e(30, 10), ours, new Set())).toBe(false);
  });
  it('marks the live commands and filters them as their own category', () => {
    const cmds = activeCommands([cmd('es'), cmd('our', { src_all_id: 10, trg_all_id: 10 }), cmd('atk', { type: 'attack', src_all_id: 20, trg_all_id: 10 })], ours, NOW, 5000, enemies);
    expect(cmds.find((c) => c.id === 'es')?.esup).toBe(true);
    expect(cmds.find((c) => c.id === 'our')?.esup).toBeUndefined();
    const f = emptyFilters();
    expect(filterCommands(cmds, { ...f, other: false, support: false }).map((c) => c.id)).toEqual(['es', 'atk']); // not hidden by support/side toggles
    expect(filterCommands(cmds, { ...f, esup: false }).map((c) => c.id).sort()).toEqual(['atk', 'our']);
    expect(filterCommands(cmds, { ...f, esupOnly: true }).map((c) => c.id)).toEqual(['es']);
  });
  it('old saved views get the new toggles with defaults', () => {
    const old = JSON.stringify({ v: 1, active: 'default', views: [{ id: 'default', name: '', f: { text: '', returns: false }, group: 'none' }] });
    const st = parseViews(old);
    expect(st.views[0].f).toMatchObject({ returns: false, esup: true, esupOnly: false });
  });
});
