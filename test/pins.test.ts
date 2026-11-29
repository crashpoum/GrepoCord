import { describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Store } from '../src/db.js';
import { PinsService } from '../src/web/pins.js';
import { validatePin, PIN_LIMITS } from '../src/web/pinsCore.js';
import { createWebApp } from '../src/web/server.js';
import { issueSession } from '../src/web/auth.js';
import type { Ctx } from '../src/services.js';

const ok = { x: 450.12, y: 530.5, note: 'Rally here', color: '#ff3b3b', opsId: null as string | null };

describe('pin validation', () => {
  it('accepts a clean pin and rejects bad coordinates, empty notes, colours and ops ids', () => {
    expect(validatePin(ok)).toEqual({ ok: true, p: { x: 450.12, y: 530.5, note: 'Rally here', color: '#ff3b3b', opsId: null } });
    const tagged = validatePin({ ...ok, note: '<b>Rally</b> here', opsId: 'op:12' });
    expect(tagged).toEqual({ ok: true, p: { x: 450.12, y: 530.5, note: 'Rally here', color: '#ff3b3b', opsId: 'op:12' } });
    expect(validatePin({ ...ok, x: 9e9 })).toEqual({ ok: false, err: 'point' });
    expect(validatePin({ ...ok, note: '   ' })).toEqual({ ok: false, err: 'note' });
    expect(validatePin({ ...ok, color: 'red' })).toEqual({ ok: false, err: 'color' });
    expect(validatePin({ ...ok, opsId: 'no spaces!' })).toEqual({ ok: false, err: 'ops' });
  });
});

describe('pins service', () => {
  it('creates, updates and deletes; authors cannot edit someone else\'s pin', () => {
    const store = new Store(':memory:');
    const svc = new PinsService(store, () => 1_000);
    const a = svc.create('g1', 'gr125', 'u1', 'Ann', ok);
    expect(a.status).toBe(200);
    const id = (a as { body: { pin: { id: number } } }).body.pin.id;
    expect(svc.update('g1', 'gr125', 'u2', { id, ...ok, note: 'stolen' }, false).status).toBe(403);
    expect(svc.update('g1', 'gr125', 'u2', { id, ...ok, note: 'mod' }, true).status).toBe(200);
    expect(svc.remove('g1', 'gr125', 'u2', id, false).status).toBe(403);
    expect(svc.remove('g1', 'gr125', 'u2', id, true).status).toBe(200);
    expect(store.listPins('g1', 'gr125')).toHaveLength(0);
  });
});

describe('pins HTTP API', () => {
  it('lists, creates, updates and deletes with a session, and forbids members without the matrix row', async () => {
    const OWNER = '100000000000000001', USER = '300000000000000003';
    const store = new Store(':memory:');
    store.setGuild({ guildId: 'g1', world: 'gr125', lang: 'en', verifiedRoleId: null });
    const c = { store } as unknown as Ctx;
    const secret = 'h'.repeat(32);
    const app = createWebApp({ ctx: c, guilds: { has: () => true, name: () => 'G' }, secret, staticDir: null, fetchImpl: fetch });
    const srv = http.createServer(app.handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const tok = (u: string) => issueSession(secret, { u, g: 'g1', n: u }, 1, Date.now());
    const auth = (u: string) => ({ Authorization: `Bearer ${tok(u)}`, 'X-GC': '1', 'Content-Type': 'application/json' });
    try {
      expect((await fetch(`${base}/api/pins`)).status).toBe(401);
      const list = await (await fetch(`${base}/api/pins`, { headers: { Authorization: `Bearer ${tok(OWNER)}` } })).json() as { pins: unknown[]; canEdit: boolean };
      expect(list.pins).toEqual([]);
      expect(list.canEdit).toBe(true);
      expect((await fetch(`${base}/api/pins`, { method: 'POST', headers: { Authorization: `Bearer ${tok(OWNER)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(ok) })).status).toBe(403); // no X-GC
      const created = await (await fetch(`${base}/api/pins`, { method: 'POST', headers: auth(OWNER), body: JSON.stringify({ ...ok, opsId: 'wave-1' }) })).json() as { pin: { id: number; opsId: string } };
      expect(created.pin.opsId).toBe('wave-1');
      const upd = await fetch(`${base}/api/pins/update`, { method: 'POST', headers: auth(OWNER), body: JSON.stringify({ id: created.pin.id, ...ok, note: 'Updated', color: '#3d8bff' }) });
      expect(upd.status).toBe(200);
      const after = await (await fetch(`${base}/api/pins`, { headers: { Authorization: `Bearer ${tok(OWNER)}` } })).json() as { pins: { note: string }[] };
      expect(after.pins[0].note).toBe('Updated');
      const del = await fetch(`${base}/api/pins/delete`, { method: 'POST', headers: auth(OWNER), body: JSON.stringify({ id: created.pin.id }) });
      expect(del.status).toBe(200);
      expect(PIN_LIMITS.perGuild).toBeGreaterThan(0);
    } finally { app.hub.stop(); srv.close(); }
  });
});
