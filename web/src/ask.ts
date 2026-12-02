/**
 * Ask boxes (AI helpers) for the Map and Help tabs. Answers come back only to this viewer; the server checks the
 * access matrix and the per-user cooldown. Map answers are lists the server computed from its own world data; the
 * matches are ringed on the map.
 */
import type { MapView } from './map.js';
import type { ScreenOpts } from './ui.js';

type Post = (path: string, body: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }>;
interface AskRowView { townId: number; name: string; player: string | null; alliance: string | null; points: number; ix: number; iy: number; ocean: number; dist: number | null; conqueredAt: number | null }

/** Map tab: "✨ Ask" button in the top bar, a small panel with the question and the matches. */
export class MapAsk {
  private panel: HTMLElement;
  private btn: HTMLButtonElement;
  private busy = false;
  constructor(private root: HTMLElement, private map: MapView, private o: ScreenOpts & { post: Post; get: <T>(p: string) => Promise<T> }) {
    const { L, esc } = o;
    const bar = root.querySelector('.topbar');
    this.btn = document.createElement('button');
    this.btn.className = 'gbtn ask-btn'; this.btn.type = 'button';
    this.btn.innerHTML = `✨ ${esc(L('askBtn'))}`;
    this.btn.title = L('askMapHint');
    bar?.insertBefore(this.btn, bar.querySelector('[data-hl-clear]'));
    this.panel = document.createElement('div');
    this.panel.className = 'ask-panel'; this.panel.hidden = true;
    this.panel.innerHTML = `<form class="ask-form"><input type="search" maxlength="300" placeholder="${esc(L('askMapPh'))}" autocomplete="off"><button class="gbtn" type="submit">${esc(L('askGo'))}</button><button class="gbtn ask-x" type="button" title="${esc(L('close'))}">✕</button></form>
      <p class="muted small ask-note">${esc(L('askMapNote'))}</p><div class="ask-out"></div>`;
    root.querySelector('.mapmain')?.appendChild(this.panel);
    this.btn.addEventListener('click', () => this.toggle());
    this.panel.querySelector('.ask-x')!.addEventListener('click', () => this.toggle(false));
    this.panel.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); void this.ask(); });
    this.panel.querySelector('.ask-out')!.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-town]');
      if (li) this.map.focusTownById(Number(li.dataset.town));
      if ((e.target as HTMLElement).closest('.ask-clear')) { this.map.setMatches(null); this.out(''); }
    });
  }
  toggle(on: boolean = this.panel.hidden === true) {
    this.panel.hidden = !on; this.btn.classList.toggle('on', on);
    if (on) this.panel.querySelector<HTMLInputElement>('input')!.focus();
  }
  private out(html: string) { this.panel.querySelector('.ask-out')!.innerHTML = html; }
  private async ask() {
    if (this.busy) return;
    const { L, esc } = this.o;
    const q = this.panel.querySelector<HTMLInputElement>('input')!.value.trim();
    if (q.length < 3) return;
    this.busy = true; this.out(`<p class="muted small">⏳ ${esc(L('askThinking'))}</p>`);
    try {
      const r = await this.o.post('/api/ask/map', { q });
      if (!r.ok) { this.out(`<p class="err small">${esc(String(r.body.error ?? `HTTP ${r.status}`))}</p>`); return; }
      this.show(String(r.body.summary ?? ''), Number(r.body.total ?? 0), (r.body.rows as AskRowView[]) ?? [], r.body.missing ? String(r.body.missing) : null);
    } catch (e) { this.out(`<p class="err small">${esc(e instanceof Error ? e.message : String(e))}</p>`); }
    finally { this.busy = false; }
  }
  /** Render matches (from a question here, or from a Discord "show on map" link). */
  show(summary: string, total: number, rows: AskRowView[], missing: string | null = null) {
    const { L, esc } = this.o;
    this.map.setMatches(rows.map((r) => r.townId));
    const list = rows.map((r) => `<li data-town="${r.townId}"><b>${esc(r.name)}</b> <span class="muted">${r.points.toLocaleString()}</span><br><span class="small">${r.player ? `${esc(r.player)}${r.alliance ? ` [${esc(r.alliance)}]` : ''}` : esc(L('ghost'))} · ${r.ix}|${r.iy}${r.dist !== null ? ` · ${esc(L('askDist', { d: r.dist }))}` : ''}</span></li>`).join('');
    this.out(`<p class="small"><b>${esc(L('askSearched'))}</b> ${esc(summary)}</p>${missing ? `<p class="err small">${esc(missing)}</p>` : ''}
      <p class="muted small">${esc(L(total > rows.length ? 'askCountMore' : 'askCount', { n: total, shown: rows.length }))} ${rows.length ? `<a href="#" class="ask-clear">${esc(L('mapHighlightClear'))}</a>` : ''}</p><ul class="ask-list">${list}</ul>`);
    this.toggle(true);
  }
  /** Highlight from a Discord /ask link (?hl=<id>). */
  async highlight(id: string) {
    try {
      const r = await this.o.get<{ townIds: number[]; label: string }>(`/api/ask/hl?id=${encodeURIComponent(id)}`);
      this.map.setMatches(r.townIds);
      const { L, esc } = this.o;
      this.out(`<p class="small"><b>${esc(L('askSearched'))}</b> ${esc(r.label)}</p><p class="muted small">${esc(L('askCount', { n: r.townIds.length, shown: r.townIds.length }))} <a href="#" class="ask-clear">${esc(L('mapHighlightClear'))}</a></p>`);
      this.toggle(true);
    } catch (e) { this.out(`<p class="err small">${this.o.esc(e instanceof Error ? e.message : String(e))}</p>`); this.toggle(true); }
  }
  destroy() { this.panel.remove(); this.btn.remove(); }
}

/** Help tab: a question box answered only from the help and the server's rules text. */
export function mountHelpAsk(host: HTMLElement, o: ScreenOpts & { post: Post }) {
  const { L, esc } = o;
  const box = document.createElement('section');
  box.className = 'help-sec help-ask';
  box.innerHTML = `<h2>✨ ${esc(L('askHelpTitle'))}</h2><p class="muted small">${esc(L('askHelpNote'))}</p>
    <form class="ask-form"><input type="search" maxlength="300" placeholder="${esc(L('askHelpPh'))}" autocomplete="off"><button class="btn small" type="submit">${esc(L('askGo'))}</button></form><div class="ask-out"></div>`;
  const top = host.querySelector('.help-top');
  top?.after(box);
  let busy = false;
  const out = (h: string) => { box.querySelector('.ask-out')!.innerHTML = h; };
  box.querySelector('form')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = box.querySelector<HTMLInputElement>('input')!.value.trim();
    if (busy || q.length < 3) return;
    busy = true; out(`<p class="muted small">⏳ ${esc(L('askThinking'))}</p>`);
    try {
      const r = await o.post('/api/ask/help', { q });
      if (!r.ok) return out(`<p class="err small">${esc(String(r.body.error ?? `HTTP ${r.status}`))}</p>`);
      const b = r.body as { known: boolean; answer: string; aiOff: boolean; sources: { title: string; source: string }[]; related: { title: string; body: string; source: string }[] };
      const src = (s: { title: string; source: string }) => `${s.source === 'rules' ? '📜' : '📘'} ${esc(s.title)}`;
      out(`${b.known ? `<p class="ask-answer">${esc(b.answer)}</p><p class="muted small">${esc(L('askFrom'))}: ${b.sources.map(src).join(' · ')}</p>` : `<p class="ask-unknown">${esc(L(b.aiOff ? 'askHelpAiOff' : 'askHelpUnknown'))}</p>`}
        ${b.related.length ? `<h4>${esc(L(b.known ? 'askSeeAlso' : 'askClosest'))}</h4>${b.related.map((s) => `<blockquote><b>${src(s)}</b><br>${esc(s.body)}${s.body.length >= 400 ? '…' : ''}</blockquote>`).join('')}` : ''}`);
    } catch (err) { out(`<p class="err small">${esc(err instanceof Error ? err.message : String(err))}</p>`); }
    finally { busy = false; }
  });
}
