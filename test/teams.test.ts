import { describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Store } from '../src/db.js';
import { createWebApp } from '../src/web/server.js';
import { issueSession } from '../src/web/auth.js';
import { LiveHub } from '../src/web/live.js';
import { AdminService } from '../src/admin/service.js';
import { canCreateTeam, canManageTeam, canViewTeam, detectConflicts, shouldExpire, shouldPurge, buildSummary, type Landing } from '../src/web/teamsCore.js';
import { TeamsService } from '../src/web/teams.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/admin/settings.js';
import type { Ctx } from '../src/services.js';

const L = (partial: Partial<Landing> & Pick<Landing, 'id' | 'at' | 'kind' | 'townId'>): Landing => ({
  source: 'live', ...partial,
});

describe('team visibility rules', () => {
  it('members see the team; others do not, unless admin, owner, or a captain who may create teams', () => {
    const members = ['u1', 'u2'];
    expect(canViewTeam('u1', members, {})).toBe(true);
    expect(canViewTeam('u3', members, {})).toBe(false);
    expect(canViewTeam('u3', members, { admin: true })).toBe(true);
    expect(canViewTeam('u3', members, { owner: true })).toBe(true);
    expect(canViewTeam('u3', members, { captainCreate: true })).toBe(true);
  });
  it('create: admin, owner, or captain with the permission; manage: creator, admin or owner only', () => {
    expect(canCreateTeam({})).toBe(false);
    expect(canCreateTeam({ captain: true, createTeams: false })).toBe(false);
    expect(canCreateTeam({ captain: true, createTeams: true })).toBe(true);
    expect(canCreateTeam({ admin: true })).toBe(true);
    expect(canManageTeam('c', 'c', {})).toBe(true);
    expect(canManageTeam('x', 'c', {})).toBe(false);
    expect(canManageTeam('x', 'c', { admin: true })).toBe(true);
    expect(canManageTeam('x', 'c', { captainCreate: true })).toBe(false); // captains manage only their own teams
    expect(canManageTeam('c', 'c', { captainCreate: true })).toBe(true);
  });
});

describe('landing conflict detection', () => {
  it('flags a takeover landing before the clear on the same town', () => {
    const conflicts = detectConflicts([
      L({ id: 'take', at: 100, kind: 'takeover', townId: 1 }),
      L({ id: 'clear', at: 200, kind: 'attack', role: 'clear', townId: 1 }),
    ], 10);
    expect(conflicts.some((c) => c.kind === 'take_before_clear' && c.a === 'take' && c.b === 'clear')).toBe(true);
  });
  it('does not flag a takeover after the clear, or a fake as a clear', () => {
    expect(detectConflicts([
      L({ id: 'clear', at: 100, kind: 'attack', role: 'clear', townId: 1 }),
      L({ id: 'take', at: 200, kind: 'takeover', townId: 1 }),
    ], 10).some((c) => c.kind === 'take_before_clear')).toBe(false);
    expect(detectConflicts([
      L({ id: 'take', at: 100, kind: 'takeover', townId: 1 }),
      L({ id: 'fake', at: 200, kind: 'attack', role: 'fake', townId: 1 }),
    ], 10).some((c) => c.kind === 'take_before_clear')).toBe(false);
  });
  it('flags landings closer than the gap, but not those at or beyond it', () => {
    const close = detectConflicts([
      L({ id: 'a', at: 100, kind: 'attack', townId: 2 }),
      L({ id: 'b', at: 109, kind: 'attack', townId: 2 }),
    ], 10);
    expect(close.some((c) => c.kind === 'too_close' && c.gap === 9)).toBe(true);
    const ok = detectConflicts([
      L({ id: 'a', at: 100, kind: 'attack', townId: 2 }),
      L({ id: 'b', at: 110, kind: 'attack', townId: 2 }),
    ], 10);
    expect(ok.some((c) => c.kind === 'too_close')).toBe(false);
  });
  it('flags a support landing after an attack on the same town, not before', () => {
    expect(detectConflicts([
      L({ id: 'atk', at: 100, kind: 'attack', townId: 3 }),
      L({ id: 'sup', at: 150, kind: 'support', townId: 3 }),
    ], 10).some((c) => c.kind === 'support_after_attack' && c.a === 'sup')).toBe(true);
    expect(detectConflicts([
      L({ id: 'sup', at: 80, kind: 'support', townId: 3 }),
      L({ id: 'atk', at: 150, kind: 'attack', townId: 3 }),
    ], 10).some((c) => c.kind === 'support_after_attack')).toBe(false);
  });
  it('ignores failed sends and does not mix towns', () => {
    const conflicts = detectConflicts([
      L({ id: 'fail', at: 100, kind: 'attack', townId: 4, status: 'failed' }),
      L({ id: 'ok', at: 101, kind: 'attack', townId: 4 }),
      L({ id: 'other', at: 101, kind: 'attack', townId: 99 }),
    ], 10);
    expect(conflicts.filter((c) => c.kind === 'too_close')).toHaveLength(0);
  });
});

describe('expiry and archive cleanup', () => {
  it('expires an open team at or after endsAt, and purges archived teams after N days', () => {
    expect(shouldExpire('open', 100, 99)).toBe(false);
    expect(shouldExpire('open', 100, 100)).toBe(true);
    expect(shouldExpire('closed', 100, 200)).toBe(false);
    expect(shouldPurge('expired', 100, 100 + 30 * 86400, 30)).toBe(true);
    expect(shouldPurge('expired', 100, 100 + 29 * 86400, 30)).toBe(false);
    expect(shouldPurge('open', 100, 1e12, 1)).toBe(false);
    expect(shouldPurge('closed', null, 1e12, 1)).toBe(false);
  });
});

describe('end-of-op summary', () => {
  it('marks targets taken or lost from conquests and counts sent vs failed ops per member', () => {
    const s = buildSummary({
      reason: 'closed', closedAt: 500, createdAt: 100,
      targets: [{ townId: 1, name: 'A', role: 'take' }, { townId: 2, name: 'B', role: 'clear' }, { townId: 3, name: 'C', role: 'take' }],
      members: [{ userId: 'u1', name: 'Ana' }, { userId: 'u2', name: 'Bo' }],
      ops: [
        { userId: 'u1', status: 'sent' }, { userId: 'u1', status: 'sent' }, { userId: 'u1', status: 'failed' },
        { userId: 'u2', status: 'scheduled' }, { userId: 'u2', status: 'failed' },
      ],
      conflicts: [{ kind: 'too_close', townId: 1, a: 'a', b: 'b', at: 200, gap: 2 }],
      conquests: [
        { townId: 1, time: 200, newPlayerId: 10, oldPlayerId: 99, newAllianceId: 1, oldAllianceId: 9 },
        { townId: 2, time: 300, newPlayerId: 50, oldPlayerId: 10, newAllianceId: 8, oldAllianceId: 1 },
        { townId: 3, time: 50, newPlayerId: 10, oldPlayerId: 1, newAllianceId: 1, oldAllianceId: 0 }, // before the team
      ],
      memberPlayerIds: [10],
      memberAllianceIds: [1],
    });
    expect(s.targets.find((t) => t.townId === 1)?.outcome).toBe('taken');
    expect(s.targets.find((t) => t.townId === 2)?.outcome).toBe('lost');
    expect(s.targets.find((t) => t.townId === 3)?.outcome).toBe('unknown');
    expect(s.members).toEqual([
      { userId: 'u1', name: 'Ana', sent: 2, failed: 1 },
      { userId: 'u2', name: 'Bo', sent: 0, failed: 1 },
    ]);
    expect(s.conflicts).toHaveLength(1);
    expect(s.reason).toBe('closed');
  });
});

describe('admin settings for teams', () => {
  it('clamps archive days and the landing-gap threshold', () => {
    const s = sanitizeSettings({ teamsArchiveDays: 900, teamsConflictGap: -3 }, DEFAULT_SETTINGS);
    expect(s.teamsArchiveDays).toBe(365);
    expect(s.teamsConflictGap).toBe(0);
    expect(sanitizeSettings({}, DEFAULT_SETTINGS).teamsArchiveDays).toBe(30);
    expect(DEFAULT_SETTINGS.visibility.teams.members).toBe(true);
    expect(DEFAULT_SETTINGS.visibility.teams.unlinked).toBe(false);
  });
});

describe('operation teams HTTP and store', () => {
  it('enforces visibility, expires open teams, and stores a summary', async () => {
    let t = 1_700_000_000_000; // ms
    const now = () => t;
    const OWNER = '100000000000000001', ADMIN = '200000000000000002';
    const MEM = '300000000000000003', OTHER = '400000000000000004', UNLINKED = '500000000000000005';
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'gr125', lang: 'en', verifiedRoleId: null });
    store.setLink({ guildId: 'g1', userId: MEM, world: 'gr125', playerId: 10, verifiedAt: 1 });
    store.setLink({ guildId: 'g1', userId: OTHER, world: 'gr125', playerId: 11, verifiedAt: 1 });
    store.seeMember('g1', MEM, 'Mem', 1);
    store.seeMember('g1', OTHER, 'Other', 1);
    const c = { store } as unknown as Ctx;
    const secret = 't'.repeat(32);
    const admin = new AdminService(c, secret, now, new Set([OWNER]), () => null);
    const app = createWebApp({
      ctx: c, guilds: { has: () => true, name: () => 'G' }, secret, staticDir: null, fetchImpl: fetch, admin, now,
      hub: new LiveHub(c, async () => [], { pollSeconds: 20, rpm: 5, now }),
    });
    const srv = http.createServer(app.handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const tok = (u: string) => issueSession(secret, { u, g: 'g1', n: u }, 1, t);
    const get = (u: string, path: string) => fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${tok(u)}` } });
    const post = (u: string, body: Record<string, unknown>, csrf = true) => fetch(`${base}/api/teams`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${tok(u)}`, 'Content-Type': 'application/json', ...(csrf ? { 'X-GC': '1' } : {}) },
    });
    try {
      expect((await post(OWNER, { action: 'create', name: 'Dawn', endsAt: Math.floor(t / 1000) + 3600, members: [{ userId: MEM }] }, false)).status).toBe(403);
      const created = await post(OWNER, { action: 'create', name: 'Dawn', color: '#112233', endsAt: Math.floor(t / 1000) + 3600, members: [{ userId: MEM }] });
      expect(created.status).toBe(200);
      const { id } = await created.json() as { id: number };
      expect(id).toBeGreaterThan(0);

      const listMem = await (await get(MEM, '/api/teams')).json() as { teams: { id: number }[] };
      expect(listMem.teams.map((x) => x.id)).toContain(id);
      const listOther = await (await get(OTHER, '/api/teams')).json() as { teams: { id: number }[] };
      expect(listOther.teams.map((x) => x.id)).not.toContain(id);
      expect((await get(OTHER, `/api/teams?id=${id}`)).status).toBe(404);
      expect((await get(UNLINKED, '/api/teams')).status).toBe(403);
      expect((await get(MEM, `/api/teams?id=${id}`)).status).toBe(200);

      expect((await post(MEM, { action: 'close', id })).status).toBe(403); // member, not manager
      expect((await post(MEM, { action: 'target.add', id, townId: 42, townName: 'Port' })).status).toBe(403); // targets: managers only
      const addT = await post(OWNER, { action: 'target.add', id, townId: 42, townName: 'Port', role: 'take' });
      expect(addT.status).toBe(200);

      // forbidden create for a linked non-admin
      expect((await post(MEM, { action: 'create', name: 'Nope', endsAt: Math.floor(t / 1000) + 7200 })).status).toBe(403);

      // expire: move past endsAt and tick via GET
      t += 2 * 3600 * 1000;
      const after = await (await get(MEM, `/api/teams?id=${id}`)).json() as { status: string; summary: { reason: string; targets: { townId: number }[] } | null };
      expect(after.status).toBe('expired');
      expect(after.summary?.reason).toBe('expired');
      expect(after.summary?.targets.some((x) => x.townId === 42)).toBe(true);
      expect((await post(OWNER, { action: 'extend', id, endsAt: Math.floor(t / 1000) + 3600 })).status).toBe(404); // no longer open

      const audits = store.listAudit('g1', 20);
      expect(audits.some((a) => a.action === 'teams.create')).toBe(true);
    } finally {
      await new Promise<void>((r, j) => srv.close((e) => e ? j(e) : r()));
    }

    // Direct service: close + purge
    let nowSec = 2_000_000_000;
    const store2 = new Store(':memory:');
    store2.setGuild({ guildId: 'g1', world: 'gr125', lang: 'en', verifiedRoleId: null });
    const svc = new TeamsService(store2, {
      now: () => nowSec * 1000,
      settings: () => ({ ...DEFAULT_SETTINGS, teamsArchiveDays: 2 }),
    });
    const id2 = store2.createOpTeam({
      guildId: 'g1', world: 'gr125', name: 'Old', color: '#c45c26', createdBy: 'u', createdByName: 'u',
      createdAt: nowSec - 10, endsAt: nowSec - 5, region: null,
    });
    store2.addOpTeamMember({ teamId: id2, userId: 'u', userName: 'u', playerId: null, playerName: '', addedAt: nowSec - 10 });
    expect(svc.tick().expired).toBe(1);
    expect(store2.getOpTeam(id2)?.status).toBe('expired');
    nowSec += 3 * 86400;
    expect(svc.tick().purged).toBe(1);
    expect(store2.getOpTeam(id2)).toBeNull();
  });

  it('keeps team-scoped marks off the guild-wide map list', () => {
    const store = new Store(':memory:');
    const now = Date.now();
    const common = { guildId: 'g1', world: 'en80', userId: 'u', author: 'u', kind: 'arrow', color: '#ff0000', width: 2, pts: [1, 2, 3, 4], text: '', createdAt: now, expiresAt: now + 60_000 };
    const a = store.addMark(common);
    const b = store.addMark({ ...common, teamId: 7 });
    const guild = store.listMarks('g1', 'en80', now);
    const team = store.listMarks('g1', 'en80', now, 7);
    expect(guild.map((m) => m.id)).toEqual([a]);
    expect(team.map((m) => m.id)).toEqual([b]);
  });
});
