import { describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_SETTINGS, canDraw, canSee, grantExpiry, isActive, mayRun, parseOwners, sanitizeSettings, suggestLinks, validTimezone, type Grant, type Viewer } from '../src/admin/settings.js';
import { claimAllowed, confirmLink, createClaim, effectivePlayer, linkState } from '../src/admin/linking.js';
import { AdminService, auditDetail } from '../src/admin/service.js';
import { clockBar, newGhosts, tzOffsetMin } from '../src/bot/trackers.js';
import { manualWait } from '../src/web/live.js';
import { Store } from '../src/db.js';
import { createWebApp } from '../src/web/server.js';
import { issueSession } from '../src/web/auth.js';
import { LiveHub } from '../src/web/live.js';
import { WEB_STRINGS } from '../src/web/strings.js';
import { formatGuildChannels, formatGuildRoles } from '../src/bot/guildLists.js';
import type { BotBridge } from '../src/bridge.js';
import { STRINGS } from '../src/i18n.js';
import type { Ctx } from '../src/services.js';
import { snap } from './helpers.js';

const V = (over: Partial<Viewer> = {}): Viewer => ({ userId: 'u1', roles: [], owner: false, admin: false, captain: false, link: 'confirmed', guest: false, ...over });
const NOW = 1_800_000_000_000;

describe('admin settings', () => {
  it('sanitizes untrusted input and keeps defaults for missing fields', () => {
    const s = sanitizeSettings({ alerts: { channelId: '123456789012', roleId: 'x', minSize: -5, types: ['attack', 'nope'] }, colors: { own: '#ABCDEF', enemy: 'red' },
      live: { pollSeconds: 1, teams: ['a', 'b', 'c', 'd'] }, planner: { windowMin: 999, timezone: 'Mars/Base' }, junk: 1 });
    expect(s.alerts).toEqual({ channelId: '123456789012', roleId: null, minSize: 0, types: ['attack'] });
    expect(s.colors).toEqual({ own: '#abcdef', ally: null, enemy: null });
    expect(s.live.pollSeconds).toBeGreaterThanOrEqual(3);
    expect(s.live.teams.length).toBeLessThanOrEqual(3);
    expect(s.planner.timezone).toBe('Europe/Athens');
    expect(s.visibility).toEqual(DEFAULT_SETTINGS.visibility);
    expect(s).not.toHaveProperty('junk');
    expect(validTimezone('Europe/London')).toBe('Europe/London');
    expect(validTimezone('Nope/Nope')).toBeNull();
  });
});

describe('permissions', () => {
  const s = sanitizeSettings({ visibility: { troops: { who: 'roles', roles: ['111111'] }, alerts: { who: 'all' }, ops: { who: 'admins' } }, drawing: { who: 'roles', roles: ['222222'] } });
  it('owner/admin see everything; guests nothing; role rules; pending members per setting', () => {
    expect(canSee('ops', V({ admin: true }), s, [], NOW)).toBe(true);
    expect(canSee('ops', V({ owner: true }), s, [], NOW)).toBe(true);
    expect(canSee('alerts', V({ guest: true }), s, [], NOW)).toBe(false);
    expect(canSee('alerts', V(), s, [], NOW)).toBe(true);
    expect(canSee('troops', V(), s, [], NOW)).toBe(false);
    expect(canSee('troops', V({ roles: ['111111'] }), s, [], NOW)).toBe(true);
    expect(canSee('troops', V({ roles: null }), s, [], NOW)).toBe(false); // roles unknown → deny
    expect(canSee('ops', V(), s, [], NOW)).toBe(false);
    const basic = sanitizeSettings({ linking: { unconfirmed: 'basic' } });
    expect(canSee('alerts', V({ link: 'pending' }), basic, [], NOW)).toBe(false);
    expect(canSee('alerts', V({ link: 'pending' }), DEFAULT_SETTINGS, [], NOW)).toBe(true);
  });
  it('grants: member or role, timed ones expire, revoked ones are gone', () => {
    const g = (over: Partial<Grant>): Grant => ({ id: 1, kind: 'user', targetId: 'u1', scope: 'ops', expiresAt: null, createdBy: 'o', createdAt: NOW, ...over });
    expect(canSee('ops', V(), s, [g({})], NOW)).toBe(true);
    expect(canSee('ops', V(), s, [g({ scope: 'troops' })], NOW)).toBe(false);
    expect(canSee('ops', V(), s, [g({ expiresAt: NOW - 1 })], NOW)).toBe(false);
    expect(canSee('ops', V({ roles: ['333333'] }), s, [g({ kind: 'role', targetId: '333333', expiresAt: NOW + 1000 })], NOW)).toBe(true);
    expect(canSee('ops', V({ guest: true }), s, [g({})], NOW)).toBe(false);
    expect(isActive(g({ expiresAt: NOW + 1 }), NOW)).toBe(true);
    expect(grantExpiry('perm', null, NOW)).toBeNull();
    expect(grantExpiry('1h', null, NOW)).toBe(NOW + 3600_000);
    expect(grantExpiry('1d', null, NOW)).toBe(NOW + 86400_000);
    expect(grantExpiry('1w', null, NOW)).toBe(NOW + 7 * 86400_000);
    expect(grantExpiry('custom', NOW + 7200_000, NOW)).toBe(NOW + 7200_000);
    expect(grantExpiry('custom', NOW - 1, NOW)).toBe('bad');
    expect(grantExpiry('forever', null, NOW)).toBe('bad');
  });
  it('drawing permission and owner-only actions', () => {
    expect(canDraw(V(), s)).toBe(false);
    expect(canDraw(V({ roles: ['222222'] }), s)).toBe(true);
    expect(canDraw(V({ admin: true }), s)).toBe(true);
    expect(canDraw(V({ guest: true }), DEFAULT_SETTINGS)).toBe(false);
    for (const a of ['admins.add', 'admins.remove', 'backup.restore']) { expect(mayRun(a, { owner: false, admin: true })).toBe(false); expect(mayRun(a, { owner: true, admin: true })).toBe(true); }
    expect(mayRun('settings.save', { owner: false, admin: true })).toBe(true);
    expect(mayRun('settings.save', { owner: false, admin: false })).toBe(false);
    expect([...parseOwners('123456789012, bad ,234567890123')]).toEqual(['123456789012', '234567890123']);
    expect(auditDetail('announce.post', { channelId: '1', text: 'hello' })).toContain('"hello"');
  });
});

describe('visibility matrix', () => {
  it('migrates old who/roles settings and preserves defaults', () => {
    const s = sanitizeSettings({ visibility: { troops: { who: 'roles', roles: ['111111'] }, alerts: { who: 'all' }, ops: { who: 'admins' } }, drawing: { who: 'roles', roles: ['222222'] } });
    expect(s.visibility.live).toEqual({ members: true, unlinked: true, unconfirmed: true, captains: true, roles: [] });
    expect(s.visibility.troops).toEqual({ members: false, unlinked: false, unconfirmed: false, captains: false, roles: ['111111'] });
    expect(s.visibility.alerts).toMatchObject({ members: true, unlinked: true, unconfirmed: true });
    expect(s.visibility.ops).toEqual({ members: false, unlinked: false, unconfirmed: false, captains: false, roles: [] });
    expect(s.visibility.draw).toEqual({ members: false, unlinked: false, unconfirmed: false, captains: false, roles: ['222222'] });
    expect(s.drawing.who).toBe('roles');
    expect(s.drawing.roles).toEqual(['222222']);
    const basic = sanitizeSettings({ linking: { unconfirmed: 'basic' } });
    expect(basic.visibility.alerts.unconfirmed).toBe(false);
    expect(basic.visibility.live.unconfirmed).toBe(true);
  });
  it('members, unlinked, unconfirmed and role columns; admins always see all; guests never', () => {
    const s = sanitizeSettings({
      visibility: {
        live: { members: false, unlinked: false, unconfirmed: false, roles: ['111111111111111111'] },
        troops: { members: true, unlinked: false, unconfirmed: true, roles: [] },
        map: { members: true, unlinked: true, unconfirmed: false, roles: [] },
      },
    });
    expect(canSee('live', V(), s, [], NOW)).toBe(false);
    expect(canSee('live', V({ roles: ['111111111111111111'] }), s, [], NOW)).toBe(true);
    expect(canSee('live', V({ admin: true }), s, [], NOW)).toBe(true);
    expect(canSee('live', V({ owner: true, link: 'none' }), s, [], NOW)).toBe(true);
    expect(canSee('live', V({ guest: true }), s, [], NOW)).toBe(false);
    expect(canSee('troops', V(), s, [], NOW)).toBe(true);
    expect(canSee('troops', V({ link: 'none' }), s, [], NOW)).toBe(false);
    expect(canSee('troops', V({ link: 'pending' }), s, [], NOW)).toBe(true);
    expect(canSee('map', V({ link: 'none' }), s, [], NOW)).toBe(true);
    expect(canSee('map', V({ link: 'pending' }), s, [], NOW)).toBe(false);
    expect(canSee('ruler', V({ link: 'none' }), s, [], NOW)).toBe(true); // default open
    expect(canSee('ops', V(), s, [], NOW)).toBe(false);
  });
  it('a grant can open a hidden tool', () => {
    const s = sanitizeSettings({ visibility: { ruler: { members: false, unlinked: false, unconfirmed: false, roles: [] } } });
    const grant: Grant = { id: 1, kind: 'user', targetId: 'u1', scope: 'ruler', expiresAt: NOW + 1000, createdBy: 'a', createdAt: NOW };
    expect(canSee('ruler', V(), s, [], NOW)).toBe(false);
    expect(canSee('ruler', V(), s, [grant], NOW)).toBe(true);
    expect(canSee('ruler', V(), s, [{ ...grant, expiresAt: NOW - 1 }], NOW)).toBe(false);
  });
});


describe('captains', () => {
  it('are a rank below admins: they see ticked features, never owner-only actions', () => {
    const s = sanitizeSettings({
      visibility: { ops: { members: false, unlinked: false, unconfirmed: false, captains: true, roles: [] } },
      captainPerms: { approveLinks: true, announce: true, moderateDraw: false, alertSettings: true, opsGrants: true, createTeams: false },
    });
    const cap = V({ captain: true });
    expect(canSee('ops', cap, s, [], NOW)).toBe(true);
    expect(canSee('ops', V(), s, [], NOW)).toBe(false);
    expect(canSee('live', cap, DEFAULT_SETTINGS, [], NOW)).toBe(true);
    const hidden = sanitizeSettings({ visibility: { live: { members: false, unlinked: false, unconfirmed: false, captains: false, roles: [] } } });
    expect(canSee('live', cap, hidden, [], NOW)).toBe(false);
    expect(canSee('live', V({ admin: true }), hidden, [], NOW)).toBe(true);
    expect(mayRun('admins.add', cap, s)).toBe(false);
    expect(mayRun('backup.restore', cap, s)).toBe(false);
    expect(mayRun('claims.approve', cap, s)).toBe(true);
    expect(mayRun('announce.post', cap, s)).toBe(true);
    expect(mayRun('marks.clear', cap, s)).toBe(false);
    expect(mayRun('settings.save', cap, s, { settings: { alerts: { minSize: 10 } } })).toBe(true);
    expect(mayRun('settings.save', cap, s, { settings: { visibility: {} } })).toBe(false);
    expect(mayRun('grants.add', cap, s, { scope: 'ops' })).toBe(true);
    expect(mayRun('grants.add', cap, s, { scope: 'live' })).toBe(false);
    expect(mayRun('claims.approve', V({ captain: true }), sanitizeSettings({}), {})).toBe(false);
  });
  it('old matrix rows without a captains column infer it from members/unlinked', () => {
    const open = sanitizeSettings({ visibility: { help: { members: true, unlinked: true, unconfirmed: true, roles: [] } } });
    expect(open.visibility.help.captains).toBe(true);
    const closed = sanitizeSettings({ visibility: { ops: { members: false, unlinked: false, unconfirmed: false, roles: [] } } });
    expect(closed.visibility.ops.captains).toBe(false);
    expect(sanitizeSettings({}).visibility.help).toMatchObject({ members: true, unlinked: true, unconfirmed: true, captains: true });
  });
});

describe('help tab', () => {
  it('is open by default, hideable, and never names a particular client', async () => {
    const { helpAllText } = await import('../src/web/helpContent.js');
    const text = helpAllText().toLowerCase();
    expect(text).not.toMatch(/grepogod|grepo god/);
    expect(text).toMatch(/compatible client userscript/);
    expect(canSee('help', V(), DEFAULT_SETTINGS, [], NOW)).toBe(true);
    expect(canSee('help', V({ link: 'none' }), DEFAULT_SETTINGS, [], NOW)).toBe(true);
    const hidden = sanitizeSettings({ visibility: { help: { members: false, unlinked: false, unconfirmed: false, captains: false, roles: [] } } });
    expect(canSee('help', V(), hidden, [], NOW)).toBe(false);
    expect(canSee('help', V({ admin: true }), hidden, [], NOW)).toBe(true);
  });
});

describe('linking', () => {
  const w = snap();
  it('claims only for our alliance/pacts (unless allowed), one player per member', () => {
    const sides = { ours: [10], allies: [] };
    expect(claimAllowed(w, 1, sides, DEFAULT_SETTINGS)).toEqual({ ok: true });
    expect(claimAllowed(w, 3, sides, DEFAULT_SETTINGS)).toEqual({ ok: false, why: 'notOurs' });
    expect(claimAllowed(w, 3, sides, sanitizeSettings({ linking: { allowAnyAlliance: true } }))).toEqual({ ok: true });
    expect(claimAllowed(w, 999, sides, DEFAULT_SETTINGS)).toEqual({ ok: false, why: 'unknown' });
    expect(claimAllowed(w, 3, { ours: [], allies: [] }, DEFAULT_SETTINGS)).toEqual({ ok: true });

    const st = new Store(':memory:');
    expect(createClaim(st, { guildId: 'g', userId: 'a', userName: 'A', world: 'en999', playerId: 1, source: 'iam' }, NOW)).toEqual({ ok: true });
    expect(linkState(st, 'g', 'a', 'en999')).toBe('pending');
    expect(effectivePlayer(st, 'g', 'a', 'en999', DEFAULT_SETTINGS)).toBe(1);
    expect(effectivePlayer(st, 'g', 'a', 'en999', sanitizeSettings({ linking: { unconfirmed: 'basic' } }))).toBeNull();
    // Someone else can't claim the same player while it is pending.
    expect(createClaim(st, { guildId: 'g', userId: 'b', userName: 'B', world: 'en999', playerId: 1, source: 'iam' }, NOW)).toEqual({ ok: false, why: 'taken' });
    expect(confirmLink(st, 'g', 'a', 'en999', 1, 'admin', NOW)).toEqual({ ok: true });
    expect(linkState(st, 'g', 'a', 'en999')).toBe('confirmed');
    expect(confirmLink(st, 'g', 'b', 'en999', 1, 'admin', NOW)).toEqual({ ok: false, why: 'taken' });
    expect(createClaim(st, { guildId: 'g', userId: 'a', userName: 'A', world: 'en999', playerId: 1, source: 'iam' }, NOW)).toEqual({ ok: false, why: 'already' });
  });
  it('nickname suggestions match normalized names and "[TAG] Name", skipping taken players and linked members', () => {
    const players = [{ id: 1, name: 'Leonidas_GR' }, { id: 2, name: 'Ariadne' }, { id: 3, name: 'Kleon' }];
    const out = suggestLinks([{ userId: 'm1', name: 'leonidas gr' }, { userId: 'm2', name: '[ABC] Ariadne' }, { userId: 'm3', name: 'Kleon' }, { userId: 'm4', name: 'zz' }], players, new Set([3]), new Set());
    expect(out.map((x) => [x.userId, x.playerId])).toEqual([['m1', 1], ['m2', 2]]);
    expect(suggestLinks([{ userId: 'm1', name: 'Ariadne' }], players, new Set(), new Set(['m1']))).toEqual([]);
  });
});

describe('trackers and live helpers', () => {
  it('activity clock bar shifts UTC hours to the guild timezone', () => {
    const h = Array(24).fill(0); h[18] = 4; h[19] = 2;
    const r = clockBar(h, 120);
    expect(r.bar).toHaveLength(24);
    expect(r.peak).toEqual([20, 21]);
    expect(tzOffsetMin('UTC')).toBe(0);
    expect([120, 180]).toContain(tzOffsetMin('Europe/Athens'));
  });
  it('ghost watcher finds towns that just became ghosts near our towns', () => {
    const prev = snap({ towns: ['100,1,Alice+1,450,530,1,600', '300,3,Cara+town,455,535,4,200', '500,2,Bob+far,900,900,5,100'].join('\n') });
    const next = snap({ towns: ['100,1,Alice+1,450,530,1,600', '300,,Cara+town,455,535,4,200', '500,,Bob+far,900,900,5,100'].join('\n') });
    const g = newGhosts(prev, next, new Set([10]), 15);
    expect(g.map((x) => x.id)).toEqual([300]);
    expect(g[0].was).toBe("Cara's");
  });
  it('manual refresh: 10 s cooldown, never during a poll', () => {
    expect(manualWait(0, false, 100_000)).toBe(0);
    expect(manualWait(100_000, false, 104_000)).toBe(6000);
    expect(manualWait(100_000, false, 110_000)).toBe(0);
    expect(manualWait(0, true, 100_000)).toBeGreaterThan(0);
  });
});

describe('admin and guest HTTP routes', () => {
  it('owner-only actions, CSRF header, audit log, guest links read-only and revocable', async () => {
    let t = NOW;
    const now = () => t;
    const OWNER = '100000000000000001', ADMIN = '200000000000000002';
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'gr125', lang: 'en', verifiedRoleId: null });
    const c = { store } as unknown as Ctx;
    const secret = 'g'.repeat(32);
    const admin = new AdminService(c, secret, now, new Set([OWNER]), () => null);
    const app = createWebApp({ ctx: c, guilds: { has: () => true, name: () => 'G' }, secret, staticDir: null, fetchImpl: fetch, admin, now,
      hub: new LiveHub(c, async () => [], { pollSeconds: 20, rpm: 5, now }) });
    const srv = http.createServer(app.handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const tok = (u: string) => issueSession(secret, { u, g: 'g1', n: u }, 1, t);
    const act = (u: string, body: Record<string, unknown>, csrf = true) => fetch(`${base}/api/admin/action`, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${tok(u)}`, 'Content-Type': 'application/json', ...(csrf ? { 'X-GC': '1' } : {}) } });
    try {
      expect((await act(OWNER, { action: 'admins.add', userId: ADMIN, name: 'Leo' }, false)).status).toBe(403); // no CSRF header
      expect((await act('300000000000000003', { action: 'settings.save', settings: {} })).status).toBe(403); // not an admin
      expect((await act(OWNER, { action: 'admins.add', userId: ADMIN, name: 'Leo' })).status).toBe(200);
      // An admin can change settings but not the admin list.
      expect((await act(ADMIN, { action: 'settings.save', settings: { alerts: { minSize: 50 } } })).status).toBe(200);
      const no = await act(ADMIN, { action: 'admins.add', userId: '400000000000000004' });
      expect(no.status).toBe(403);
      expect(await no.json()).toEqual({ error: 'ownerOnly' });
      expect((await act(ADMIN, { action: 'admins.remove', userId: ADMIN })).status).toBe(403);
      expect((await act(ADMIN, { action: 'backup.restore', data: {} })).status).toBe(403);
      expect(admin.settings('g1').alerts.minSize).toBe(50);
      const audit = store.listAudit('g1');
      expect(audit.map((a) => a.action)).toEqual(['settings.save', 'admins.add']);
      // Grants with expiry; revocable early.
      const gr = await (await act(ADMIN, { action: 'grants.add', kind: 'user', targetId: '500000000000000005', scope: 'ops', preset: '1h' })).json() as { id: number };
      expect(store.listGrants('g1')[0]).toMatchObject({ scope: 'ops', expiresAt: t + 3600_000 });
      expect((await act(ADMIN, { action: 'grants.remove', id: gr.id })).status).toBe(200);
      expect(store.listGrants('g1')).toHaveLength(0);
      // /api/me tabs reflect permissions.
      const me = await (await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${tok('600000000000000006')}` } })).json() as { tabs: Record<string, boolean> };
      expect(me.tabs).toMatchObject({ troops: true, alerts: true, ops: false, admin: false });

      // Guest link: read-only live/map, nothing else; revoking it kills the session.
      store.addGuestLink({ id: 'gl1', guildId: 'g1', label: 'Pact', createdBy: OWNER, createdAt: t, expiresAt: t + 3600_000 });
      const gtok = issueSession(secret, { u: 'guest:gl1', g: 'g1', n: 'Pact', k: 'guest', j: 'gl1' }, 1, t);
      const gh = { Authorization: `Bearer ${gtok}` };
      expect((await fetch(`${base}/api/me`, { headers: gh })).status).toBe(200);
      expect((await fetch(`${base}/api/sync/incoming`, { headers: gh })).status).toBe(403);
      expect((await fetch(`${base}/api/admin/state`, { headers: gh })).status).toBe(403);
      expect((await fetch(`${base}/api/live/refresh`, { method: 'POST', headers: { ...gh, 'X-GC': '1' } })).status).toBe(403);
      store.revokeGuestLink('g1', 'gl1');
      expect((await fetch(`${base}/api/me`, { headers: gh })).status).toBe(401);

      // Manual live refresh: second click inside 10 s → 429.
      const lr = () => fetch(`${base}/api/live/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${tok(ADMIN)}`, 'X-GC': '1' } });
      expect((await lr()).status).toBe(202);
      t += 2000;
      expect((await lr()).status).toBe(429);

      // Role-by-feature matrix is enforced on the API too.
      expect((await act(ADMIN, { action: 'settings.save', settings: { visibility: { live: { members: false, unlinked: false, unconfirmed: false, roles: [] }, mini: { members: false, unlinked: false, unconfirmed: false, roles: [] }, refresh: { members: false, unlinked: false, unconfirmed: false, roles: [] }, map: { members: false, unlinked: false, unconfirmed: false, roles: [] }, heatmap: { members: false, unlinked: false, unconfirmed: false, roles: [] }, movements: { members: false, unlinked: false, unconfirmed: false, roles: [] } } } })).status).toBe(200);
      const member = { Authorization: `Bearer ${tok('600000000000000006')}` };
      const me2 = await (await fetch(`${base}/api/me`, { headers: member })).json() as { tabs: Record<string, boolean> };
      expect(me2.tabs).toMatchObject({ live: false, map: false, refresh: false, admin: false });
      expect((await fetch(`${base}/api/live`, { headers: member })).status).toBe(403);
      expect((await fetch(`${base}/api/map`, { headers: member })).status).toBe(403);
      expect((await fetch(`${base}/api/live/refresh`, { method: 'POST', headers: { ...member, 'X-GC': '1' } })).status).toBe(403);
      expect((await fetch(`${base}/api/live`, { headers: { Authorization: `Bearer ${tok(ADMIN)}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/map`, { headers: { Authorization: `Bearer ${tok(ADMIN)}` } })).status).not.toBe(403);

      // Captains: assigned by hand, audit-logged, limited actions.
      const CAP = '700000000000000007';
      expect((await act(ADMIN, { action: 'captains.add', userId: CAP, name: 'Nico' })).status).toBe(200);
      expect(store.isCaptain('g1', CAP)).toBe(true);
      expect(store.listAudit('g1').some((a) => a.action === 'captains.add')).toBe(true);
      const ch = { Authorization: `Bearer ${tok(CAP)}` };
      const capMe = await (await fetch(`${base}/api/me`, { headers: ch })).json() as { tabs: Record<string, boolean> };
      expect(capMe.tabs).toMatchObject({ admin: true, captain: true, help: true, ops: false });
      expect((await fetch(`${base}/api/admin/state`, { headers: ch })).status).toBe(200);
      expect((await act(CAP, { action: 'claims.approve', userId: '800000000000000008' })).status).toBe(403);
      expect((await act(ADMIN, { action: 'settings.save', settings: { captainPerms: { approveLinks: true, opsGrants: true }, visibility: { ops: { members: false, unlinked: false, unconfirmed: false, captains: true, roles: [] } } } })).status).toBe(200);
      const capMe2 = await (await fetch(`${base}/api/me`, { headers: ch })).json() as { tabs: Record<string, boolean> };
      expect(capMe2.tabs.ops).toBe(true);
      expect((await act(CAP, { action: 'claims.approve', userId: '800000000000000008' })).status).not.toBe(403); // no pending claim → 400/404, not forbidden
      expect((await act(CAP, { action: 'admins.add', userId: '800000000000000008' })).status).toBe(403);
      expect((await act(CAP, { action: 'grants.add', kind: 'user', targetId: '800000000000000008', scope: 'live', preset: '1h' })).status).toBe(403);
      expect((await act(CAP, { action: 'settings.save', settings: { visibility: { live: { members: true } } } })).status).toBe(403);
      expect((await fetch(`${base}/api/admin/backup`, { headers: ch })).status).toBe(403);
      expect((await act(ADMIN, { action: 'captains.remove', userId: CAP })).status).toBe(200);
      expect(store.isCaptain('g1', CAP)).toBe(false);
    } finally { app.hub.stop(); srv.close(); }
  });
});

describe('strings', () => {
  it('new web and bot strings exist in EN and GR', () => {
    for (const k of ['tabAlerts', 'tabOps', 'tabAdmin', 'tabMini', 'tabHelp', 'alertsTitle', 'opsTitle', 'admTitle', 'heatLayer', 'townHistory', 'miniTitle', 'refreshNow', 'admVisHint', 'admFeatRuler', 'admColUnconfirmed', 'admColCaptains', 'helpTitle', 'admCapApprove', 'admNoChannels', 'admGdToken', 'admFeatPins', 'mapExport', 'islTowns', 'pinTitle'] as const) {
      expect(WEB_STRINGS.en[k]).toBeTruthy();
      expect(WEB_STRINGS.el[k]).toBeTruthy();
      expect(WEB_STRINGS.el[k]).not.toBe(WEB_STRINGS.en[k]);
    }
    const en = STRINGS.en as Record<string, string>, el = STRINGS.el as Record<string, string>;
    for (const k of Object.keys(en).filter((x) => /^(admin|alert|board|tracker|ghost|clock|iam)\./.test(x))) expect(el[k], k).toBeTruthy();
  });
});

describe('admin channel and role lists', () => {
  it('formats REST payloads: text, announcement, forum and threads; skips categories, voice, @everyone and managed roles', () => {
    const ch = formatGuildChannels([
      { id: '1', name: 'general', type: 0, position: 1 },
      { id: '2', name: 'news', type: 5, position: 0 },
      { id: '3', name: 'Cat', type: 4, position: 0 },
      { id: '4', name: 'reports', type: 15, position: 2 },
      { id: '5', name: 'voice', type: 2, position: 3 },
    ], [{ id: '9', name: 'today', type: 11, parent_id: '1' }]);
    expect(ch.map((c) => c.name)).toEqual(['news', 'general', 'reports', 'general / today']);
    const roles = formatGuildRoles([
      { id: 'g1', name: '@everyone', color: 0, position: 0 },
      { id: 'r1', name: 'Officers', color: 0xe67e22, position: 5 },
      { id: 'r2', name: 'Bot', color: 1, managed: true, position: 4 },
    ], 'g1');
    expect(roles).toEqual([{ id: 'r1', name: 'Officers', color: '#e67e22' }]);
  });

  it('GET /api/admin/channels and /roles use a mocked bridge, and /api/admin/state includes the same lists', async () => {
    const OWNER = '100000000000000001', ADMIN = '200000000000000002', MEMBER = '600000000000000006';
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'gr125', lang: 'en', verifiedRoleId: null });
    store.addAdmin('g1', ADMIN, 'Leo', OWNER, NOW);
    const c = { store } as unknown as Ctx;
    const secret = 'h'.repeat(32);
    const bridge: BotBridge = {
      post: async () => 'm', edit: async () => true, memberRoles: async () => [], members: async () => null, userName: async () => null, syncRoles: async () => undefined,
      channels: async (g) => (g === 'g1' ? [{ id: '600000000000000001', name: 'alerts', type: 0 }, { id: '600000000000000002', name: 'general / ops', type: 11 }] : []),
      roles: async (g) => (g === 'g1' ? [{ id: '700000000000000001', name: 'Officers', color: '#e67e22' }] : []),
    };
    const admin = new AdminService(c, secret, () => NOW, new Set([OWNER]), () => bridge);
    const app = createWebApp({ ctx: c, guilds: { has: () => true, name: () => 'G' }, secret, staticDir: null, fetchImpl: fetch, admin, now: () => NOW });
    const srv = http.createServer(app.handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const tok = (u: string) => issueSession(secret, { u, g: 'g1', n: u }, 1, NOW);
    const h = (u: string) => ({ Authorization: `Bearer ${tok(u)}` });
    try {
      expect((await fetch(`${base}/api/admin/channels`, { headers: h(MEMBER) })).status).toBe(403);
      expect((await fetch(`${base}/api/admin/roles`, { headers: h(MEMBER) })).status).toBe(403);
      const ch = await (await fetch(`${base}/api/admin/channels`, { headers: h(ADMIN) })).json() as { channels: { id: string; name: string }[] };
      const rl = await (await fetch(`${base}/api/admin/roles`, { headers: h(ADMIN) })).json() as { roles: { id: string; name: string }[] };
      expect(ch.channels).toEqual([{ id: '600000000000000001', name: 'alerts', type: 0 }, { id: '600000000000000002', name: 'general / ops', type: 11 }]);
      expect(rl.roles).toEqual([{ id: '700000000000000001', name: 'Officers', color: '#e67e22' }]);
      const st = await (await fetch(`${base}/api/admin/state`, { headers: h(ADMIN) })).json() as { channels: unknown[]; roles: unknown[]; status: { token: { hasToken: boolean } } };
      expect(st.channels).toEqual(ch.channels);
      expect(st.roles).toEqual(rl.roles);
      expect(st.status.token.hasToken).toBe(false);
    } finally { app.hub.stop(); srv.close(); }
  });
});

