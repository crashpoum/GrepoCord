/**
 * Shared pinned map markers with notes, optionally linked to an ops item. Create/edit/delete follow the same
 * rules as strategy drawings (canDraw / moderateDraw). Visibility is a separate Access-matrix row (`pins`).
 */
import type { Store } from '../db.js';
import type { StringKey } from '../i18n.js';
import { PIN_LIMITS, validatePin, type Pin, type PinOp, type PinsView } from './pinsCore.js';

export type PinsResult = { status: number; body: unknown } | { status: number; err: StringKey; vars?: Record<string, string | number> };

export class PinsService {
  private writes = new Map<string, number[]>();
  constructor(private store: Store, private now: () => number = Date.now) {}

  list(guildId: string, world: string, userId: string, ops: PinOp[] = [], teamId: number | null = null): Pin[] {
    const labels = new Map(ops.map((o) => [o.id, o.label]));
    return this.store.listPins(guildId, world, teamId).map((p) => ({
      id: p.id, x: p.x, y: p.y, note: p.note, color: p.color, opsId: p.opsId,
      opsLabel: p.opsId ? labels.get(p.opsId) ?? p.opsId : null,
      author: p.author, mine: p.userId === userId, createdAt: p.createdAt, updatedAt: p.updatedAt,
    }));
  }

  view(guildId: string, world: string, userId: string, canEdit: boolean, canModerate: boolean, ops: PinOp[], teamId: number | null = null): PinsView {
    return { pins: this.list(guildId, world, userId, ops, teamId), canEdit, canModerate, ops };
  }

  private rateOk(userId: string): boolean {
    const n = this.now();
    const arr = (this.writes.get(userId) ?? []).filter((t) => n - t < 60_000);
    if (arr.length >= PIN_LIMITS.writesPerMin) { this.writes.set(userId, arr); return false; }
    arr.push(n); this.writes.set(userId, arr); return true;
  }

  create(guildId: string, world: string, userId: string, author: string, body: unknown): PinsResult {
    const v = validatePin(body);
    if (!v.ok) return { status: 400, err: 'web.pins.invalid' };
    if (!this.rateOk(userId)) return { status: 429, err: 'web.pins.rate' };
    const now = this.now();
    const teamId = Number.isInteger(Number((body as { teamId?: unknown }).teamId)) && Number((body as { teamId?: unknown }).teamId) > 0 ? Number((body as { teamId?: unknown }).teamId) : null;
    if (this.store.countPins(guildId, world, undefined, teamId) >= PIN_LIMITS.perGuild) return { status: 409, err: 'web.pins.full', vars: { n: PIN_LIMITS.perGuild } };
    if (this.store.countPins(guildId, world, userId, teamId) >= PIN_LIMITS.perUser) return { status: 409, err: 'web.pins.userFull', vars: { n: PIN_LIMITS.perUser } };
    const id = this.store.addPin({ guildId, world, userId, author, ...v.p, createdAt: now, updatedAt: now, teamId });
    const pin: Pin = { id, ...v.p, opsLabel: v.p.opsId, author, mine: true, createdAt: now, updatedAt: now };
    return { status: 200, body: { ok: true, pin } };
  }

  update(guildId: string, world: string, userId: string, body: unknown, moderate: boolean): PinsResult {
    const id = Number((body as { id?: unknown })?.id);
    if (!Number.isInteger(id) || id <= 0) return { status: 400, err: 'web.pins.invalid' };
    const v = validatePin(body);
    if (!v.ok) return { status: 400, err: 'web.pins.invalid' };
    if (!this.rateOk(userId)) return { status: 429, err: 'web.pins.rate' };
    const ok = this.store.updatePin(guildId, world, id, moderate ? null : userId, { ...v.p, updatedAt: this.now() });
    if (!ok) return { status: 403, err: 'web.pins.denied' };
    return { status: 200, body: { ok: true, id } };
  }

  remove(guildId: string, world: string, userId: string, id: unknown, moderate: boolean): PinsResult {
    const n = Number(id);
    if (!Number.isInteger(n) || n <= 0) return { status: 400, err: 'web.pins.invalid' };
    const ok = this.store.deletePin(guildId, world, n, moderate ? null : userId);
    if (!ok) return { status: 403, err: 'web.pins.denied' };
    return { status: 200, body: { ok: true, id: n } };
  }
}
