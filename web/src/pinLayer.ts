/**
 * Shared pinned markers on the map: a note at a world point, optionally linked to an ops item.
 * Visibility is gated by the Access matrix (`pins`); writes follow the same rules as drawings.
 */
import { PIN_COLORS, type Pin, type PinOp, type PinsView } from '../../src/web/pinsCore.js';
import type { WebKey } from '../../src/web/strings.js';
import type { MapView } from './map.js';

interface Opts {
  L: (k: WebKey, v?: Record<string, string | number>) => string; esc: (s: unknown) => string;
  get: (path: string) => Promise<Response>;
  post: (path: string, body: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
}

const POLL_MS = 4000;

export class PinLayer {
  readonly cv: HTMLCanvasElement;
  private c: CanvasRenderingContext2D;
  private bar: HTMLElement;
  private pop: HTMLElement;
  private pins: Pin[] = [];
  private ops: PinOp[] = [];
  private canEdit = false;
  private canModerate = false;
  private placing = false;
  private visible = true;
  private color: string = PIN_COLORS[0];
  private lastPoll = 0;
  private polling = false;
  private teamId: number | null = null;
  private extraPins: Pin[] = [];
  private raf = 0;

  constructor(private map: MapView, host: HTMLElement, private o: Opts) {
    const { L, esc } = o;
    this.cv = document.createElement('canvas');
    this.cv.className = 'pinlayer';
    this.c = this.cv.getContext('2d')!;
    host.querySelector('canvas')!.after(this.cv);
    this.bar = document.createElement('div');
    this.bar.className = 'pinbar';
    this.bar.innerHTML = `<button class="dtog dvis on" data-act="vis" title="${esc(L('pinTitle'))}">📌</button>
      <button class="dtog" data-act="place" title="${esc(L('pinPlace'))}">＋</button>`;
    (host.querySelector('.map-ctrls') ?? host).appendChild(this.bar);
    this.pop = document.createElement('div');
    this.pop.className = 'pin-pop';
    this.pop.hidden = true;
    host.appendChild(this.pop);
    this.bar.querySelector('[data-act=vis]')!.addEventListener('click', (e) => {
      this.visible = !this.visible;
      (e.currentTarget as HTMLElement).classList.toggle('on', this.visible);
      this.schedule();
    });
    this.bar.querySelector('[data-act=place]')!.addEventListener('click', (e) => {
      if (!this.canEdit) return;
      this.placing = !this.placing;
      (e.currentTarget as HTMLElement).classList.toggle('on', this.placing);
      this.closePop();
    });
    map.addAfterPaint(() => this.paint());
    const prevClick = map.clickExtra;
    map.clickExtra = (sx, sy) => {
      if (prevClick?.(sx, sy)) return true;
      return this.onClick(sx, sy);
    };
    const prevHover = map.hoverExtra;
    map.hoverExtra = (sx, sy) => {
      const mine = this.hover(sx, sy);
      if (mine) return mine;
      return prevHover?.(sx, sy) ?? null;
    };
    void this.poll(true);
  }

  setTeamLayer(id: number | null) { this.teamId = id; void this.poll(); }
  maybePoll(now = Date.now()) { if (!document.hidden && now - this.lastPoll >= POLL_MS) void this.poll(); }

  async poll(force = false) {
    if (this.polling) return;
    this.polling = true; this.lastPoll = Date.now();
    try {
      const res = await this.o.get('/api/pins');
      if (res.status === 403 || res.status === 404) { this.bar.hidden = true; return; }
      if (!res.ok) return;
      const v = await res.json() as PinsView;
      this.pins = v.pins; this.ops = v.ops ?? []; this.canEdit = !!v.canEdit; this.canModerate = !!v.canModerate;
      this.bar.querySelector<HTMLElement>('[data-act=place]')!.hidden = !this.canEdit;
      if (this.teamId) {
        const tr = await this.o.get(`/api/pins?team=${this.teamId}`);
        if (tr.ok) {
          const tv = await tr.json() as PinsView;
          const seen = new Set(this.pins.map((x) => x.id));
          this.extraPins = tv.pins.filter((x) => !seen.has(x.id));
          this.pins = [...this.pins, ...this.extraPins];
        }
      } else this.extraPins = [];
      this.schedule();
    } finally { this.polling = false; }
  }

  private schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }

  paint() {
    const map = this.map, dpr = map.dpr, cv = this.cv;
    const W = Math.max(1, Math.round(map.w * dpr)), H = Math.max(1, Math.round(map.h * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const c = this.c;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
    if (!this.visible) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [wx0, wy0] = map.toWorld(-20, -20), [wx1, wy1] = map.toWorld(map.w + 20, map.h + 20);
    for (const p of this.pins) {
      if (p.x < wx0 || p.x > wx1 || p.y < wy0 || p.y > wy1) continue;
      const [sx, sy] = map.toScreen(p.x, p.y);
      this.drawPin(c, sx, sy, p.color);
    }
  }

  private drawPin(c: CanvasRenderingContext2D, sx: number, sy: number, color: string) {
    c.save();
    c.translate(sx, sy);
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-9, -12, -8, -22, 0, -24);
    c.bezierCurveTo(8, -22, 9, -12, 0, 0);
    c.closePath();
    c.fillStyle = color;
    c.strokeStyle = 'rgba(0,0,0,.7)';
    c.lineWidth = 1.4;
    c.fill(); c.stroke();
    c.beginPath(); c.arc(0, -16, 3.2, 0, Math.PI * 2);
    c.fillStyle = 'rgba(0,0,0,.35)'; c.fill();
    c.restore();
  }

  private hit(sx: number, sy: number): Pin | null {
    let best: Pin | null = null, bd = 14 * 14;
    for (const p of this.pins) {
      const [x, y] = this.map.toScreen(p.x, p.y);
      // tip of the pin sits above the point
      const d = (x - sx) ** 2 + ((y - 14) - sy) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  private hover(sx: number, sy: number): string | null {
    if (!this.visible || this.placing || !this.pop.hidden) return null;
    const p = this.hit(sx, sy);
    if (!p) return null;
    const { L, esc } = this.o;
    const op = p.opsLabel ? `<br>${esc(L('pinLinked', { name: p.opsLabel }))}` : '';
    return `<b>${esc(p.note)}</b><br><span class="muted">${esc(L('pinBy', { name: p.author }))}</span>${op}`;
  }

  private onClick(sx: number, sy: number): boolean {
    if (!this.visible) return false;
    if (this.placing && this.canEdit) {
      const [x, y] = this.map.toWorld(sx, sy);
      this.placing = false;
      this.bar.querySelector('[data-act=place]')!.classList.remove('on');
      this.openForm(null, x, y, sx, sy);
      return true;
    }
    const p = this.hit(sx, sy);
    if (!p) { this.closePop(); return false; }
    this.openForm(p, p.x, p.y, sx, sy);
    return true;
  }

  private openForm(pin: Pin | null, x: number, y: number, sx: number, y0: number) {
    const { L, esc } = this.o;
    const canWrite = pin ? (pin.mine && this.canEdit) || this.canModerate : this.canEdit;
    const note = pin?.note ?? '';
    const col = pin?.color ?? this.color;
    const opsId = pin?.opsId ?? '';
    const opsOpts = `<option value="">${esc(L('pinOpsNone'))}</option>` + this.ops.map((o) => `<option value="${esc(o.id)}"${o.id === opsId ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
    if (!canWrite) {
      this.pop.innerHTML = `<p><b>${esc(pin?.note ?? '')}</b></p>
        <p class="muted small">${esc(L('pinBy', { name: pin?.author ?? '' }))}${pin?.opsLabel ? `<br>${esc(L('pinLinked', { name: pin.opsLabel }))}` : ''}</p>
        <div class="pin-act"><button type="button" class="gbtn" data-act="cancel">${esc(L('pinCancel'))}</button></div>`;
    } else {
      this.pop.innerHTML = `<form>
        <label>${esc(L('pinNote'))}</label>
        <textarea name="note" maxlength="200" required>${esc(note)}</textarea>
        <div class="dcolors">${PIN_COLORS.map((c) => `<button type="button" data-color="${c}" style="--c:${c}" class="${c === col ? 'on' : ''}"></button>`).join('')}</div>
        <label>${esc(L('pinOps'))}</label>
        <select name="ops">${opsOpts}</select>
        <div class="pin-act">
          <button type="submit" class="gbtn">${esc(L('pinSave'))}</button>
          <button type="button" class="gbtn" data-act="cancel">${esc(L('pinCancel'))}</button>
          ${pin ? `<button type="button" class="gbtn danger" data-act="del">${esc(L('pinDelete'))}</button>` : ''}
        </div>
      </form>`;
    }
    this.pop.hidden = false;
    const w = Math.min(280, this.map.w - 16);
    this.pop.style.left = `${Math.min(Math.max(8, sx + 12), this.map.w - w - 8)}px`;
    this.pop.style.top = `${Math.min(Math.max(8, y0 + 12), this.map.h - 80)}px`;
    this.pop.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => b.addEventListener('click', () => {
      this.color = b.dataset.color!;
      this.pop.querySelectorAll('[data-color]').forEach((x) => x.classList.toggle('on', x === b));
    }));
    this.pop.querySelector('[data-act=cancel]')?.addEventListener('click', () => this.closePop());
    this.pop.querySelector('[data-act=del]')?.addEventListener('click', () => { if (pin) void this.remove(pin.id); });
    this.pop.querySelector('form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const fd = ev.currentTarget as HTMLFormElement;
      const body = {
        id: pin?.id, x, y,
        note: (fd.querySelector('[name=note]') as HTMLTextAreaElement).value,
        color: this.pop.querySelector<HTMLElement>('[data-color].on')?.dataset.color ?? this.color,
        opsId: (fd.querySelector('[name=ops]') as HTMLSelectElement).value || null,
      };
      void this.save(pin, body);
    });
  }

  private closePop() { this.pop.hidden = true; this.pop.innerHTML = ''; }

  private async save(pin: Pin | null, body: Record<string, unknown>) {
    const path = pin ? '/api/pins/update' : '/api/pins';
    const r = await this.o.post(path, this.teamId ? { ...body, teamId: this.teamId } : body);
    if (!r.ok) return;
    this.closePop();
    await this.poll(true);
  }
  private async remove(id: number) {
    const r = await this.o.post('/api/pins/delete', this.teamId ? { id, teamId: this.teamId } : { id });
    if (!r.ok) return;
    this.closePop();
    await this.poll(true);
  }

  destroy() {
    this.closePop();
    this.bar.remove(); this.pop.remove(); this.cv.remove();
    cancelAnimationFrame(this.raf);
    this.map.clickExtra = null;
  }
}
