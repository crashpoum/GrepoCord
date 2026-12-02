import { describe, expect, it } from 'vitest';
import { fallbackSpeeds, mapTownTravel } from '../src/web/travel.js';
import { guessUnits, withUnitGuesses } from '../src/web/unitGuess.js';
import { alertPayload, predText, refreshAlertPredictions } from '../src/bot/alerts.js';
import { runtime, type DiscordPayload } from '../src/bridge.js';
import { Store } from '../src/db.js';
import type { Ctx } from '../src/services.js';
import type { IncomingCmd } from '../src/web/syncFeeds.js';

const speeds = fallbackSpeeds(1, 1);
const from = { ix: 450, iy: 530 }, to = { ix: 470, iy: 545 };

describe('travel-time unit guess', () => {
  it('finds a naval attack at bireme speed', () => {
    const secs = mapTownTravel(from, to, 'bireme', speeds, {})!.seconds;
    const p = guessUnits({ from, to, travelSec: secs, speeds })!;
    expect(p.guess).toBe(true);
    expect(p.groups![0].units).toContain('bireme');
    expect(p.kind).toBe('naval');
    expect(p.groups!.reduce((a, g) => a + g.pct, 0)).toBeGreaterThanOrEqual(98);
  });
  it('groups land units that ride the same transport', () => {
    const secs = mapTownTravel(from, to, 'sword', speeds, { transport: 'big_transporter' })!.seconds;
    const p = guessUnits({ from, to, travelSec: secs, speeds })!;
    expect(p.groups!.some((g) => g.units.includes('sword'))).toBe(true);
  });
  it('only considers the colony ship for conquests, and gives up on nonsense', () => {
    const secs = mapTownTravel(from, to, 'colonize_ship', speeds, {})!.seconds;
    expect(guessUnits({ from, to, travelSec: secs, speeds, conquest: true })!.groups![0].units).toContain('colonize_ship');
    expect(guessUnits({ from, to, travelSec: 30, speeds })).toBeUndefined();
  });
  it('keeps client predictions and skips commands without a start time', () => {
    const base: IncomingCmd = { id: '1', town_id: 2, town_n: 'B', type: 'attack', arrival: 10_000, from_town_id: 1, started: 10_000 - mapTownTravel(from, to, 'bireme', speeds, {})!.seconds };
    const xy = (id: number) => (id === 1 ? from : to);
    const [g] = withUnitGuesses([base], xy, speeds);
    expect(g.pred?.guess).toBe(true);
    expect(predText(g, 'en')).toMatch(/^Guess from travel time/);
    expect(predText(g, 'el')).toMatch(/^Εκτίμηση/);
    const client = { ...base, pred: { kind: 'land', units: ['sword'] } };
    expect(withUnitGuesses([client], xy, speeds)[0].pred).toEqual(client.pred);
    expect(withUnitGuesses([{ ...base, started: undefined }], xy, speeds)[0].pred).toBeUndefined();
  });
});

describe('alert message gets the client prediction later', () => {
  it('edits the posted alert once the client prediction arrives', async () => {
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g', world: 'en1', lang: 'en', verifiedRoleId: null });
    const ctx = { store } as unknown as Ctx;
    const edits: DiscordPayload[] = [];
    runtime.bridge = { edit: async (_c: string, _m: string, p: DiscordPayload) => { edits.push(p); return true; } } as unknown as typeof runtime.bridge;
    const cmd: IncomingCmd = { id: 'c1', town_id: 2, town_n: 'B', type: 'attack', arrival: 2_000_000_000 };
    store.saveAlertMsg({ guildId: 'g', channelId: 'ch', messageId: 'm1', world: 'en1', playerName: 'Me', roleId: null, cmdsJson: JSON.stringify([cmd]), at: Date.now() });
    expect(await refreshAlertPredictions(ctx, 'g', 'en1', 'Me', [cmd], Date.now())).toBe(0);
    const n = await refreshAlertPredictions(ctx, 'g', 'en1', 'Me', [{ ...cmd, pred: { kind: 'naval', groups: [{ pct: 90, units: ['bireme'] }] } }], Date.now());
    expect(n).toBe(1);
    expect(JSON.stringify(edits[0])).toMatch(/bireme 90%/i);
    expect(await refreshAlertPredictions(ctx, 'g', 'en1', 'Me', [{ ...cmd, pred: { kind: 'naval', groups: [{ pct: 90, units: ['bireme'] }] } }], Date.now())).toBe(0);
    runtime.bridge = null;
    expect(JSON.stringify(alertPayload([cmd], 'Me', 'en', 'en1', 'r1'))).toContain('<@&r1>');
  });
});
