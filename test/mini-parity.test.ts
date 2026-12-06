import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { miniGroups } from '../web/src/mini.js';
import { visibleCommands } from '../src/web/cmdKind.js';
import { WEB_STRINGS } from '../src/web/strings.js';
import type { LiveCommand, LiveEnd } from '../src/web/types.js';

const NOW = 1_800_000_000;
const end = (o: Partial<LiveEnd> = {}): LiveEnd => ({ town: 'T', townId: 1, player: 'P', playerId: 1, alliance: '', allianceId: null, ...o });
const cmd = (id: string, o: Partial<LiveCommand> = {}): LiveCommand => ({
  id, type: 'attack', sub: '', arrival: NOW + 600, started: NOW - 600, src: end(), trg: end(), units: [['sword', 5]], by: '', own: true, ret: false, planned: false,
  side: 'in', strat: 'regular', silver: null, ...o,
} as LiveCommand);

describe('GRE-23a: /mini lists every movement /live lists', () => {
  const all: LiveCommand[] = [
    cmd('in-atk'), cmd('in-sup', { type: 'support' }), cmd('out-1', { side: 'out' }), cmd('out-ret', { side: 'out', ret: true, type: 'attack' }),
    cmd('other-1', { side: 'other' }), cmd('esup', { side: 'other', type: 'support', esup: true }),
    cmd('landed', { arrival: NOW - 5 }), cmd('hidden', { deleted: true }),
    cmd('gone', { arrival: NOW - 3600 }), // landed long ago: /live drops it too
    ...Array.from({ length: 30 }, (_, i) => cmd(`many-${i}`, { arrival: NOW + 1000 + i })),
  ];
  it('same visibility rule as /live: nothing dropped by side, kind, return, landed grace or a row cap', () => {
    const g = miniGroups(all, NOW);
    const ids = new Set([...g.incoming, ...g.outgoing, ...g.other].map((c) => c.id));
    const live = visibleCommands(all, NOW);
    expect(ids.size).toBe(live.length);
    for (const c of live) expect(ids.has(c.id), c.id).toBe(true);
    expect(ids.has('gone')).toBe(false);
    for (const k of ['in-sup', 'out-ret', 'esup', 'other-1', 'landed', 'hidden']) expect(ids.has(k), k).toBe(true);
    expect(g.incoming.length).toBeGreaterThan(12);
  });
  it('groups by side and sorts by arrival', () => {
    const g = miniGroups(all, NOW);
    expect(g.other.map((c) => c.id).sort()).toEqual(['esup', 'other-1']);
    expect(g.outgoing.map((c) => c.id)).toContain('out-ret');
    const t = g.incoming.map((c) => c.arrival);
    expect(t).toEqual([...t].sort((a, b) => a - b));
  });
  it('en and el strings exist for the new mini labels', () => {
    for (const k of ['miniOther', 'miniFrom', 'miniTo', 'miniUnits', 'miniArrival', 'miniTapHint']) {
      expect(WEB_STRINGS.en[k as never], k).toBeTruthy(); expect(WEB_STRINGS.el[k as never], k).toBeTruthy();
    }
  });
});

describe('GRE-23c: narrow-screen CSS', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  const narrow = css.slice(css.indexOf('narrow screens (phones'));
  it('nav tabs are one scrollable row, filters stack full width, rows get their own units line', () => {
    expect(narrow).toMatch(/header \.tabs \{[^}]*flex-wrap:nowrap[^}]*overflow-x:auto/);
    expect(narrow).toMatch(/\.gd-filters \{[^}]*flex-direction:column/);
    expect(narrow).toMatch(/\.gd-filters select[^{]*\{[^}]*width:100%/);
    expect(narrow).toMatch(/\.gr-u \{[^}]*overflow-x:auto/);
    expect(narrow).toMatch(/table \{[^}]*overflow-x:auto/);
  });
});
