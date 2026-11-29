/**
 * Shared pinned markers on the world map (types + validation). Kept free of Node imports so the client bundle
 * can reuse the same checks. Pins live in world coordinates and stay put on pan/zoom.
 */
import { MARK_COLORS, sanitizeText } from './marksCore.js';

export const PIN_COLORS = MARK_COLORS;
export const PIN_LIMITS = { perGuild: 200, perUser: 40, note: 200, writesPerMin: 30 } as const;

export interface PinInput { x: number; y: number; note: string; color: string; opsId: string | null }
export interface Pin {
  id: number; x: number; y: number; note: string; color: string; opsId: string | null;
  opsLabel: string | null; author: string; mine: boolean; createdAt: number; updatedAt: number;
}
export interface PinOp { id: string; label: string }
export interface PinsView { pins: Pin[]; canEdit: boolean; canModerate: boolean; ops: PinOp[] }

const OPS_ID = /^[\w:.\-]{1,64}$/;
const round = (v: number) => Math.round(v * 100) / 100;

export function validatePin(x: unknown): { ok: true; p: PinInput } | { ok: false; err: 'point' | 'note' | 'color' | 'ops' } {
  const o = (x ?? {}) as Partial<PinInput> & { ops_id?: unknown };
  const x0 = Number(o.x), y0 = Number(o.y);
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || x0 < -50 || x0 > 1050 || y0 < -50 || y0 > 1050) return { ok: false, err: 'point' };
  if (!(PIN_COLORS as readonly string[]).includes(String(o.color))) return { ok: false, err: 'color' };
  const note = sanitizeText(o.note, PIN_LIMITS.note);
  if (!note) return { ok: false, err: 'note' };
  const raw = o.opsId ?? o.ops_id;
  let opsId: string | null = null;
  if (raw != null && raw !== '') {
    const s = String(raw).trim();
    if (!OPS_ID.test(s)) return { ok: false, err: 'ops' };
    opsId = s;
  }
  return { ok: true, p: { x: round(x0), y: round(y0), note, color: String(o.color), opsId } };
}
