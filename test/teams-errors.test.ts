import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import { TeamsService } from '../src/web/teams.js';
import { DEFAULT_SETTINGS } from '../src/admin/settings.js';
import { WEB_STRINGS } from '../src/web/strings.js';
import { windowIssue } from '../web/src/teams.js';
import { snap } from './helpers.js';
import { readFileSync } from 'node:fs';

const NOW = 1_000_000;
function svc() {
  const store = new Store(':memory:');
  store.setGuild({ guildId: 'g', world: 'en999', lang: 'en', verifiedRoleId: null });
  const s = snap();
  return new TeamsService(store, { now: () => NOW * 1000, snap: () => s, commands: () => [], settings: () => DEFAULT_SETTINGS, friendly: () => [10] });
}
const admin = { admin: true };
const err = (r: unknown) => (r as { error?: string }).error;

describe('GRE-22: team error codes are specific and translated', () => {
  it('landing until before landing from → windowOrder; after the end → windowEnd', () => {
    const t = svc();
    const base = { name: 'Op', kind: 'op', endsAt: NOW + 7200 };
    expect(err(t.create('g', 'en999', 'u', 'U', admin, { ...base, landFrom: NOW + 3600, landTo: NOW + 1800 }))).toBe('windowOrder');
    expect(err(t.create('g', 'en999', 'u', 'U', admin, { ...base, landFrom: NOW + 3600, landTo: NOW + 9000 }))).toBe('windowEnd');
    expect(err(t.create('g', 'en999', 'u', 'U', admin, { ...base, landFrom: 'nonsense' }))).toBe('window');
    const ok = t.create('g', 'en999', 'u', 'U', admin, { ...base, landFrom: NOW + 3600, landTo: NOW + 4000 }) as { status: number; body: { id: number } };
    expect(ok.status).toBeLessThan(300);
    expect(err(t.updateMeta('g', 'u', 'U', admin, { id: ok.body.id, landFrom: NOW + 4000, landTo: NOW + 100 }))).toBe('windowOrder');
    expect(err(t.updateMeta('g', 'u', 'U', admin, { id: ok.body.id, landFrom: NOW + 4000, landTo: NOW + 9000 }))).toBe('windowEnd');
  });
  it('client check mirrors the server rules', () => {
    expect(windowIssue(200, 100, 500)).toBe('teamWarnWindowOrder');
    expect(windowIssue(100, 600, 500)).toBe('teamWarnWindowEnd');
    expect(windowIssue(100, 200, 500)).toBeNull();
    expect(windowIssue(null, null, null)).toBeNull();
  });
  it('every error code the teams service can return has an en and el sentence', () => {
    const src = readFileSync(new URL('../src/web/teams.ts', import.meta.url), 'utf8');
    const codes = [...new Set([...src.matchAll(/error: '([a-zA-Z]+)'/g)].map((m) => m[1]))];
    for (const c of [...codes, 'windowOrder', 'windowEnd']) {
      const key = `teamErr${c[0].toUpperCase()}${c.slice(1)}`;
      expect(WEB_STRINGS.en[key as never], key).toBeTruthy();
      expect(WEB_STRINGS.el[key as never], key).toBeTruthy();
    }
  });
});
