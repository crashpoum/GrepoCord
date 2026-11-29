import { describe, expect, it } from 'vitest';
import { cmpPlayer, cmpTown, parseOpenState, troopsOpenKey, troopsViewKey, type TroopsView } from '../web/src/troops.js';
import type { GgPlayerSnap } from '../src/web/ggCore.js';

const town = (id: number, n: string): GgPlayerSnap['towns'][number] =>
  ({ id, n, sea: 45, home: {}, total: { sword: id }, sup: {} });

const player = (playerId: number, playerName: string, mine = false, towns = [town(playerId, 'A')]): GgPlayerSnap =>
  ({ playerId, playerName, mine, ts: 1, recvAt: 10, towns });

describe('troops open state', () => {
  it('players stay collapsed by default and remembered open state is keyed by player id', () => {
    expect(parseOpenState(null)).toEqual({ players: [], towns: [] });
    expect(parseOpenState('not-json')).toEqual({ players: [], towns: [] });
    expect(parseOpenState('[]')).toEqual({ players: [], towns: [] });
    const saved = parseOpenState(JSON.stringify({ players: [12, '34', 'x'], towns: ['12:1', 9] }));
    expect(saved.players).toEqual([12, 34]);
    expect(saved.towns).toEqual(['12:1', '9']);
    expect(troopsOpenKey('g1:gr125')).toBe('gc.troops.open.g1:gr125');
  });
});

describe('troops sort and refresh key', () => {
  it('sorts players and towns stably (mine, then name, then id)', () => {
    const rows = [player(3, 'Bo'), player(1, 'Ana'), player(2, 'Ana', true), player(4, 'Bo')];
    expect([...rows].sort(cmpPlayer).map((p) => p.playerId)).toEqual([2, 1, 3, 4]);
    const towns = [town(9, 'Zeta'), town(2, 'Alpha'), town(8, 'Alpha')];
    expect([...towns].sort(cmpTown).map((t) => t.id)).toEqual([2, 8, 9]);
  });
  it('view key ignores serverNow so a poll with the same towns does not look like new data', () => {
    const a: TroopsView = { serverNow: 100, players: [player(1, 'Ana')] };
    const b: TroopsView = { serverNow: 200, players: [player(1, 'Ana')] };
    const c: TroopsView = { serverNow: 200, players: [player(1, 'Ana', false, [town(1, 'A'), town(2, 'B')])] };
    expect(troopsViewKey(a)).toBe(troopsViewKey(b));
    expect(troopsViewKey(a)).not.toBe(troopsViewKey(c));
  });
});
