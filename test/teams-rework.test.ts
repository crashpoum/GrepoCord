import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.js';
import { TeamsService } from '../src/web/teams.js';
import { conquestTally, parseFocus, parseWindow, sanitizeMemberRole, shouldExpire } from '../src/web/teamsCore.js';
import type { LiveCommand, LiveEnd } from '../src/web/types.js';
import { DEFAULT_SETTINGS } from '../src/admin/settings.js';
import { snap } from './helpers.js';

const end = (o: Partial<LiveEnd>): LiveEnd => ({ town: '', townId: null, player: '', playerId: null, alliance: '', allianceId: null, ...o });
const cmd = (id: string, arrival: number, src: Partial<LiveEnd>, trg: Partial<LiveEnd>, type = 'attack'): LiveCommand => ({
  id, type, sub: '', arrival, started: arrival - 3600, src: end(src), trg: end(trg), units: [], by: '', own: true, ret: false, planned: false, side: 'out', strat: 'regular', deleted: false, silver: null,
});

const ADMIN = '100000000000000001', CAP = '200000000000000002', MEM = '300000000000000003', OTHER = '400000000000000004';

function setup(cmds: LiveCommand[] = []) {
  let nowSec = 1_000_000;
  const store = new Store(':memory:');
  store.setGuild({ guildId: 'g', world: 'en999', lang: 'en', verifiedRoleId: null });
  store.setLink({ guildId: 'g', userId: MEM, world: 'en999', playerId: 1, verifiedAt: 1 }); // Alice, alliance 10
  store.setLink({ guildId: 'g', userId: OTHER, world: 'en999', playerId: 2, verifiedAt: 1 }); // Bob
  const s = snap();
  const svc = new TeamsService(store, {
    now: () => nowSec * 1000, snap: () => s, commands: () => cmds,
    settings: () => ({ ...DEFAULT_SETTINGS, captainPerms: { ...DEFAULT_SETTINGS.captainPerms, createTeams: true } }),
    friendly: () => [10],
  });
  return { store, svc, s, now: () => nowSec, advance: (sec: number) => { nowSec += sec; } };
}
const admin = { admin: true };
const cap = { captain: true, createTeams: true };

describe('teams core helpers', () => {
  it('member roles: presets, custom text, nothing', () => {
    expect(sanitizeMemberRole('ship_attack')).toBe('ship_attack');
    expect(sanitizeMemberRole('  Fake <b>spam</b>  ')).toBe('Fake bspam/b');
    expect(sanitizeMemberRole(5)).toBe('');
    expect(sanitizeMemberRole('x'.repeat(60))).toHaveLength(30);
  });
  it('landing window and focus parsing; campaigns without an end never expire', () => {
    expect(parseWindow(100, undefined)).toEqual({ from: 100, to: 100 });
    expect(parseWindow(100, 200)).toEqual({ from: 100, to: 200 });
    expect(parseWindow(200, 100)).toBeNull();
    expect(parseFocus({ islands: [{ x: 1, y: 2 }, { x: 1, y: 2 }, { x: -1, y: 0 }] }).islands).toEqual([{ x: 1, y: 2 }]);
    expect(shouldExpire('open', 0, 2e9)).toBe(false);
  });
  it('conquest tally counts taken and lost in the focus area since the start', () => {
    const t = conquestTally([
      { townId: 1, time: 10, newPlayerId: 5, oldPlayerId: 6, newAllianceId: 10, oldAllianceId: 20 },
      { townId: 1, time: 20, newPlayerId: 6, oldPlayerId: 5, newAllianceId: 20, oldAllianceId: 10 },
      { townId: 2, time: 30, newPlayerId: 5, oldPlayerId: 6, newAllianceId: 10, oldAllianceId: 20 },
      { townId: 1, time: 5, newPlayerId: 5, oldPlayerId: 6, newAllianceId: 10, oldAllianceId: 20 },
    ], (id) => id === 1, 8, (_p, a) => a === 10);
    expect([t.taken, t.lost, t.other]).toEqual([1, 1, 0]);
    expect(t.recent.map((r) => r.time)).toEqual([20, 10]);
  });
});

describe('one-off ops', () => {
  it('board shows only members\u2019 commands to the op targets, merged and in order', async () => {
    const cmds = [
      cmd('a', 1_000_500, { playerId: 1, player: 'Alice', town: 'Alice 1', townId: 100 }, { townId: 300, town: 'Cara', playerId: 3 }),
      cmd('b', 1_000_400, { playerId: null, player: 'Alice', town: 'Alice 2', townId: 101 }, { townId: 300, town: 'Cara', playerId: 3 }, 'attack_takeover'),
      cmd('c', 1_000_450, { playerId: 1, player: 'Alice' }, { townId: 200, town: 'Bob town' }), // not a target
      cmd('d', 1_000_460, { playerId: 2, player: 'Bob' }, { townId: 300, town: 'Cara' }), // not a member
    ];
    const { svc, store } = setup(cmds);
    const r = svc.create('g', 'en999', ADMIN, 'Admin', admin, {
      kind: 'op', name: 'Dawn', endsAt: 1_000_000 + 7200, landFrom: 1_000_400, landTo: 1_000_600,
      members: [{ userId: MEM, role: 'ground_attack' }], targets: [{ townId: 300 }],
    }) as { status: number; body: { id: number } };
    expect(r.status).toBe(200);
    const d = (await svc.detail('g', r.body.id, MEM, {}))!;
    expect(d.kind).toBe('op');
    expect(d.landFrom).toBe(1_000_400);
    expect(d.targets).toHaveLength(1);
    expect(d.targets[0].owner).toBe('Cara\u0027s');
    expect(d.targets[0].landings.map((l) => l.id)).toEqual(['live:b', 'live:a']);
    expect(d.targets[0].conflicts.some((c) => c.kind === 'take_before_clear')).toBe(true);
    const mem = d.members.find((m) => m.userId === MEM)!;
    expect(mem.role).toBe('ground_attack');
    expect(mem.landings).toBe(2);
    expect(d.members.find((m) => m.userId === ADMIN)!.landings).toBe(0);
    expect(store.getOpTeam(r.body.id)!.kind).toBe('op');
  });

  it('captains with create-teams manage only their own teams', async () => {
    const { svc } = setup();
    const mine = svc.create('g', 'en999', CAP, 'Cap', cap, { name: 'Mine', endsAt: 1_000_000 + 3600 }) as { status: number; body: { id: number } };
    const theirs = svc.create('g', 'en999', ADMIN, 'Admin', admin, { name: 'Theirs', endsAt: 1_000_000 + 3600 }) as { status: number; body: { id: number } };
    expect(svc.extend('g', CAP, 'Cap', cap, { id: mine.body.id, endsAt: 1_000_000 + 7200 }).status).toBe(200);
    expect(svc.extend('g', CAP, 'Cap', cap, { id: theirs.body.id, endsAt: 1_000_000 + 7200 }).status).toBe(403);
    expect(svc.close('g', CAP, 'Cap', cap, { id: theirs.body.id }).status).toBe(403);
    expect(svc.addTarget('g', CAP, cap, { id: theirs.body.id, townId: 300 }).status).toBe(403);
    const list = svc.list('g', 'en999', CAP, cap);
    expect(list.teams.map((t) => [t.name, t.canManage])).toEqual(expect.arrayContaining([['Mine', true], ['Theirs', false]]));
    expect((await svc.detail('g', theirs.body.id, CAP, cap))?.canManage).toBe(false);
    expect(svc.close('g', ADMIN, 'Admin', admin, { id: mine.body.id }).status).toBe(200);
  });

  it('sets member roles (preset or custom) for managers only', () => {
    const { svc, store } = setup();
    const r = svc.create('g', 'en999', ADMIN, 'A', admin, { name: 'R', endsAt: 1_000_000 + 3600, members: [{ userId: MEM }] }) as { body: { id: number } };
    expect(svc.setMemberRole('g', MEM, 'M', {}, { id: r.body.id, userId: MEM, role: 'flying' }).status).toBe(403);
    expect(svc.setMemberRole('g', ADMIN, 'A', admin, { id: r.body.id, userId: MEM, role: 'Scout on 45' }).status).toBe(200);
    expect(store.listOpTeamMembers(r.body.id).find((m) => m.userId === MEM)!.role).toBe('Scout on 45');
  });

  it('finds towns by name, player or id', async () => {
    const { svc } = setup();
    expect((await svc.searchTowns('en999', 'bob')).map((t) => t.id)).toContain(200);
    expect((await svc.searchTowns('en999', '300')).map((t) => t.id)[0]).toBe(300);
    expect((await svc.searchTowns('en999', 'ghost')).length).toBe(2);
  });
});

describe('campaigns', () => {
  it('has no end, watches focus islands, tallies conquests and lists its ops', async () => {
    const cmds = [cmd('x', 1_000_900, { playerId: 1, player: 'Alice' }, { townId: 300, town: 'Cara' })];
    const { svc, advance } = setup(cmds);
    const c = svc.create('g', 'en999', ADMIN, 'A', admin, { kind: 'campaign', name: 'Ocean 45', members: [{ userId: MEM, role: 'mix' }], focus: { islands: [{ x: 455, y: 535 }] } }) as { status: number; body: { id: number } };
    expect(c.status).toBe(200);
    expect(svc.setIsland('g', ADMIN, admin, { id: c.body.id, x: 452, y: 532 }, true).status).toBe(200);
    const op = svc.create('g', 'en999', ADMIN, 'A', admin, { kind: 'op', name: 'Night 1', endsAt: 1_000_000 + 3600, parentId: c.body.id }) as { status: number; body: { id: number } };
    expect(op.status).toBe(200);
    const d0 = (await svc.detail('g', c.body.id, MEM, {}))!;
    expect(d0.kind).toBe('campaign');
    expect(d0.areas.map((a) => a.label)).toEqual(['455|535', '452|532']);
    expect(d0.areas[0].landings.map((l) => l.id)).toEqual(['live:x']);
    expect(d0.tally).not.toBeNull();
    expect(d0.children).toEqual([]); // MEM is not in the op: it stays hidden from them
    advance(10 * 86400); // campaigns without an end do not expire
    const d = (await svc.detail('g', c.body.id, ADMIN, admin))!;
    expect(d.status).toBe('open');
    expect(d.children.map((x) => x.name)).toEqual(['Night 1']);
    const opDetail = (await svc.detail('g', op.body.id, ADMIN, admin))!;
    expect(opDetail.parent?.name).toBe('Ocean 45');
    expect(opDetail.status).toBe('expired');
  });
  it('rejects a parent that is not an open campaign', () => {
    const { svc } = setup();
    const o = svc.create('g', 'en999', ADMIN, 'A', admin, { name: 'Op', endsAt: 1_000_000 + 3600 }) as { body: { id: number } };
    expect(svc.create('g', 'en999', ADMIN, 'A', admin, { name: 'Child', endsAt: 1_000_000 + 3600, parentId: o.body.id }).status).toBe(400);
  });
});

describe('migration', () => {
  it('keeps existing teams as one-off ops', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gc-mig-'));
    try {
      const path = join(dir, 'old.db');
      const db = new DatabaseSync(path);
      db.exec(`CREATE TABLE op_teams (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, world TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#c45c26',
        created_by TEXT NOT NULL, created_by_name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, closed_at INTEGER, status TEXT NOT NULL DEFAULT 'open', region TEXT, summary_json TEXT);
        CREATE TABLE op_team_members (team_id INTEGER NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', player_id INTEGER, player_name TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL, PRIMARY KEY (team_id, user_id));
        INSERT INTO op_teams (guild_id, world, name, created_by, created_at, ends_at) VALUES ('g', 'w', 'Old', 'u', 1, 2);
        INSERT INTO op_team_members (team_id, user_id, added_at) VALUES (1, 'u', 1);`);
      db.close();
      const store = new Store(path);
      const row = store.getOpTeam(1)!;
      expect(row.kind).toBe('op');
      expect(row.parentId).toBeNull();
      expect(store.listOpTeamMembers(1)[0].role).toBe('');
      store.db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
