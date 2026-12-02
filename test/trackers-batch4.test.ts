import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import { conquestMark, conquestPayload, fitLines, ghostListPayload, ghostRows, recordGhosts } from '../src/bot/trackers.js';
import type { Ctx } from '../src/services.js';
import { snap } from './helpers.js';

const sides = { friendly: new Set([10, 11]), enemies: new Set([20, 21]) };

describe('conquest feed colours', () => {
  it('green when we take from outside, also from a ghost town', () => {
    expect(conquestMark({ oldAllianceId: 20, newAllianceId: 10 }, sides)).toBe('🟢');
    expect(conquestMark({ oldAllianceId: null, newAllianceId: 10 }, sides)).toBe('🟢');
    expect(conquestMark({ oldAllianceId: 30, newAllianceId: 11 }, sides)).toBe('🟢');
  });
  it('orange for swaps inside our side (not red any more)', () => {
    expect(conquestMark({ oldAllianceId: 10, newAllianceId: 10 }, sides)).toBe('🟠');
    expect(conquestMark({ oldAllianceId: 10, newAllianceId: 11 }, sides)).toBe('🟠');
  });
  it('red when we lose to anyone outside our side', () => {
    expect(conquestMark({ oldAllianceId: 10, newAllianceId: 20 }, sides)).toBe('🔴');
    expect(conquestMark({ oldAllianceId: 10, newAllianceId: null }, sides)).toBe('🔴');
  });
  it('blue for an enemy alliance taking from its own members', () => {
    expect(conquestMark({ oldAllianceId: 20, newAllianceId: 20 }, sides)).toBe('🔵');
    expect(conquestMark({ oldAllianceId: 20, newAllianceId: 21 }, sides)).toBe('⚪');
  });
  it('white for everything else', () => {
    expect(conquestMark({ oldAllianceId: 20, newAllianceId: 30 }, sides)).toBe('⚪');
    expect(conquestMark({ oldAllianceId: 30, newAllianceId: 30 }, sides)).toBe('⚪');
    expect(conquestMark({ oldAllianceId: null, newAllianceId: null }, sides)).toBe('⚪');
  });
});

describe('fitLines', () => {
  const more = (n: number) => `+${n} more`;
  it('keeps everything when it fits', () => { expect(fitLines(['a', 'b'], 10, more)).toBe('a\nb'); });
  it('drops whole lines and adds +N more, never cutting a token', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `🟢 <t:1796100${String(i).padStart(3, '0')}:t> **Town ${i}**`);
    const out = fitLines(lines, 300, more);
    expect(out.length).toBeLessThanOrEqual(300);
    const rows = out.split('\n');
    expect(rows.at(-1)).toMatch(/^\+\d+ more$/);
    for (const r of rows.slice(0, -1)) expect(lines).toContain(r);
    expect(rows.length - 1 + Number(/\d+/.exec(rows.at(-1)!)![0])).toBe(50);
  });
  it('the conquest embed never ends in a broken timestamp', () => {
    const s = snap();
    const conquers = Array.from({ length: 60 }, (_, i) => ({ townId: 100, time: 1_000_000 + i, newPlayerId: 1, oldPlayerId: 3, newAllianceId: 10, oldAllianceId: 20, townPoints: 1 }));
    const p = conquestPayload({ ...s, conquers } as typeof s, { friendly: new Set([10]), enemies: new Set([20]) }, [], 'en', 1_000_100);
    const d = (p.embeds as { description: string }[])[0].description;
    expect(d.length).toBeLessThanOrEqual(4096);
    expect(d).not.toMatch(/<t:\d+$/);
    for (const line of d.split('\n').slice(1)) expect(line).toMatch(/(:t>.*→.*|more)$/);
  });
});

describe('ghost towns list', () => {
  it('lists ownerless towns nearest our towns first, within the radius and min points', () => {
    const s = snap();
    const rows = ghostRows(s, new Set([10]), new Map(), { radius: 0, minPoints: 0 });
    expect(rows.map((r) => r.id)).toEqual([400, 401]);
    expect(ghostRows(s, new Set([10]), new Map(), { radius: 20, minPoints: 0 }).map((r) => r.id)).toEqual([400]);
    expect(ghostRows(s, new Set(), new Map(), { radius: 0, minPoints: 500 }).map((r) => r.id)).toEqual([400]);
  });
  it('remembers since when a town is a ghost, and forgets re-owned towns', () => {
    const store = new Store(':memory:');
    const ctx = { store } as unknown as Ctx;
    const before = snap({ towns: ['400,1,Ghost+A,452,532,5,900', '401,,Ghost+B,800,100,6,300', '100,1,Alice+1,450,530,1,600'].join('\n') });
    const after = snap({ towns: ['400,,Ghost+A,452,532,5,900', '401,,Ghost+B,800,100,6,300', '100,1,Alice+1,450,530,1,600'].join('\n') });
    recordGhosts(ctx, undefined, before, 100);
    expect(store.ghostTowns('en999').get(401)).toEqual({ since: null, wasPlayer: '' });
    recordGhosts(ctx, before, after, 200);
    expect(store.ghostTowns('en999').get(400)).toEqual({ since: 200, wasPlayer: 'Alice' });
    recordGhosts(ctx, after, before, 300);
    expect(store.ghostTowns('en999').has(400)).toBe(false);
    const rows = ghostRows(after, new Set([10]), store.ghostTowns('en999'), { radius: 0, minPoints: 0 });
    const p = ghostListPayload('en999', rows, { radius: 0, minPoints: 0 }, 'el', 400);
    expect((p.embeds as { title: string }[])[0].title).toContain('en999');
  });
});
