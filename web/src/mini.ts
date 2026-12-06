/**
 * Mobile mini live view: the next arrivals only (incoming to us / our own), big countdowns, one tap to refresh.
 * Reuses the /api/live data the full view gets; nothing extra is polled.
 */
import type { LiveCommand, LiveEnd, LiveView } from '../../src/web/types.js';
import { commandIsVisible, visibleCommands, HOSTILE } from '../../src/web/cmdKind.js';
import { BADGE_LABEL, infoOf, KIND_LABEL } from './liveView.js';
import { injectSprite, loadOfficialIcons, typeIcon, unitIcon } from './icons.js';
import { ageText, fmtAt, fmtCd, tickCountdowns, type ScreenOpts } from './ui.js';

/** Units shown on the row itself (the rest is behind the tap). */
const MAIN_UNITS = 4;

/**
 * Every movement the full /live view lists, in three groups. Same source and visibility rule as /live (visibleCommands:
 * not yet gone from the share, landed ones stay for the grace window), no category filter and no row cap: a command
 * that is on /live is on /mini (returns, supports, hidden-by-uploader and third-party/enemy-support moves included).
 */
export function miniGroups(cmds: readonly LiveCommand[], nowSec: number): { incoming: LiveCommand[]; outgoing: LiveCommand[]; other: LiveCommand[] } {
  const all = visibleCommands(cmds, nowSec).sort((a, b) => a.arrival - b.arrival);
  return { incoming: all.filter((c) => c.side === 'in'), outgoing: all.filter((c) => c.side === 'out'), other: all.filter((c) => c.side !== 'in' && c.side !== 'out') };
}

export class MiniScreen {
  private data: LiveView | null = null;
  private skew = 0;
  private body: HTMLElement;
  /** Rows opened by a tap (kept across re-renders). */
  private open = new Set<string>();
  constructor(private el: HTMLElement, private o: ScreenOpts & { onRefresh: () => void; onFull: () => void; canRefresh?: boolean; canFull?: boolean }) {
    injectSprite();
    const { L, esc, canRefresh, canFull } = o;
    el.innerHTML = `<div class="mini"><div class="mini-top"><b>⏱️ ${esc(L('miniTitle'))}</b><span class="muted small" id="mn-age"></span>
      ${canRefresh === false ? '' : `<button class="btn small" id="mn-ref">🔄 ${esc(L('refreshNow'))}</button>`}${canFull === false ? '' : `<button class="btn small ghost" id="mn-full">${esc(L('miniFull'))}</button>`}</div><div id="mn-body"></div></div>`;
    this.body = el.querySelector('#mn-body')!;
    el.querySelector('#mn-ref')?.addEventListener('click', () => o.onRefresh());
    el.querySelector('#mn-full')?.addEventListener('click', () => o.onFull());
    this.body.addEventListener('click', (e) => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('.mini-row');
      if (!r?.dataset.id) return;
      const id = r.dataset.id;
      if (this.open.has(id)) this.open.delete(id); else this.open.add(id);
      r.classList.toggle('open', this.open.has(id));
      r.setAttribute('aria-expanded', String(this.open.has(id)));
    });
    this.body.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).classList.contains('mini-row')) { e.preventDefault(); (e.target as HTMLElement).click(); } });
    void loadOfficialIcons().then((ok) => { if (ok) this.render(); });
  }
  setData(v: LiveView) { this.data = v; this.skew = (v.status?.serverNow ?? Date.now()) - Date.now(); this.render(); }
  private now() { return (Date.now() + this.skew) / 1000; }
  render() {
    const { L, esc, lang } = this.o;
    const v = this.data;
    if (!v) return;
    const nowS = this.now();
    const g = miniGroups(v.commands, nowS);
    const loc = lang === 'el' ? 'el-GR' : 'en-GB';
    const unitChip = (u: string, n: number, size: number) => `<span class="mu">${unitIcon(u, this.o.units[u] ?? u, size)}<i>${n.toLocaleString(loc)}</i></span>`;
    const endLine = (e: LiveEnd) => `${esc(e.town || '?')}${e.player ? ` <span class="muted">(${esc(e.player)}${e.alliance ? ` [${esc(e.alliance)}]` : ''})</span>` : ''}`;
    const row = (c: LiveCommand) => {
      const d = infoOf(c, nowS);
      const kindTitle = L(KIND_LABEL[d.kind]);
      const hostileIn = c.side === 'in' && HOSTILE.has(d.kind);
      const cls = `mini-row ${c.side}${hostileIn ? ' hostile' : ''}${c.esup ? ' esup' : ''}${c.deleted ? ' deleted' : ''}${this.open.has(c.id) ? ' open' : ''}`;
      const [a1, a2, arrow] = c.ret ? [c.trg, c.src, '←'] : [c.src, c.trg, '→'];
      const left = d.countdownAt - nowS;
      const cd = left > 0 ? `<span class="sx-cd" data-end="${d.countdownAt}">${fmtCd(left)}</span>` : `<span class="mini-landed">${esc(L('landed'))}</span>`;
      const tags = d.badges.filter((b) => b !== 'planned').map((b) => `<span class="tag t-${b}">${esc(L(BADGE_LABEL[b]))}</span>`).join('')
        + (c.esup ? ` <span class="tag t-esup">🛡️ ${esc(L('enemySupport'))}</span>` : '') + (c.planned ? ` <span class="tag">${esc(L('planned'))}</span>` : '') + (c.deleted ? ` <span class="tag t-del">${esc(L('hiddenCmd'))}</span>` : '');
      const sorted = [...c.units].sort((x, y) => y[1] - x[1]);
      const main = c.silver !== null ? `<span class="mu silver">🪙<i>${c.silver.toLocaleString(loc)}</i></span>`
        : sorted.length ? sorted.slice(0, MAIN_UNITS).map(([u, n]) => unitChip(u, n, 18)).join('') + (sorted.length > MAIN_UNITS ? `<span class="mu more">+${sorted.length - MAIN_UNITS}</span>` : '')
        : `<span class="mu unk" title="${esc(L('unitsUnknown'))}">?</span>`;
      const all = sorted.length ? sorted.map(([u, n]) => unitChip(u, n, 22)).join('') : `<span class="muted small">${esc(L('unitsUnknown'))}</span>`;
      return `<div class="${cls}" data-id="${esc(c.id)}" role="button" tabindex="0" aria-expanded="${this.open.has(c.id)}">${typeIcon(d.kind, kindTitle, 26, d.icon)}
        <div class="mini-main"><div class="mini-l1"><b>${esc(c.trg.town || '?')}</b> ${tags}</div>
          <div class="mini-l2"><span class="mini-kind">${esc(kindTitle)}</span> · ${esc(a1.town || a1.player || '?')} ${arrow} ${esc(a2.town || a2.player || '?')}</div>
          <div class="mini-u">${main}</div></div>
        <div class="mini-when">${cd}<span class="muted small">${esc(fmtAt(c.arrival, lang, undefined, nowS))}</span><span class="mini-chev" aria-hidden="true">▾</span></div>
        <div class="mini-more"><dl>
          <dt>${esc(L('miniFrom'))}</dt><dd>${endLine(c.src)}</dd>
          <dt>${esc(L('miniTo'))}</dt><dd>${endLine(c.trg)}</dd>
          <dt>${esc(L('miniArrival'))}</dt><dd>${esc(fmtAt(c.arrival, lang, undefined, nowS))}</dd>
          <dt>${esc(L('miniUnits'))}</dt><dd class="mini-u">${all}</dd>
          ${c.by ? `<dt></dt><dd class="muted small">${esc(L('by', { n: c.by }))}</dd>` : ''}
        </dl></div></div>`;
    };
    const sec = (title: string, list: LiveCommand[], hide = false) => hide && !list.length ? '' : `<section class="mini-sec"><h3>${esc(title)} <span class="sx-count">${list.length}</span></h3>${list.length ? list.map(row).join('') : `<div class="muted small sx-none">${esc(L('miniNone'))}</div>`}</section>`;
    this.body.innerHTML = (v.status?.quiet ? `<p class="muted small mini-quiet">${esc(L('liveQuiet'))}</p>` : '') + sec(L('miniIncoming'), g.incoming) + sec(L('miniOutgoing'), g.outgoing) + sec(L('miniOther'), g.other, true)
      + `<p class="muted small mini-hint">${esc(L('miniTapHint'))}</p>`;
    const age = this.el.querySelector('#mn-age')!;
    age.textContent = v.updatedAt ? L('updatedAgo', { t: ageText(Date.now() + this.skew - v.updatedAt, L) }) : '';
    tickCountdowns(this.body, nowS);
  }
  tick() {
    if (!this.data) return;
    const nowS = this.now();
    const ended = [...this.body.querySelectorAll<HTMLElement>('[data-end]')].some((e) => Number(e.dataset.end) <= nowS);
    if (ended || this.data.commands.some((c) => !commandIsVisible(c, nowS) && commandIsVisible(c, nowS - 2))) {
      this.render();
      return;
    }
    tickCountdowns(this.body, nowS);
    if (this.data.updatedAt) this.el.querySelector('#mn-age')!.textContent = this.o.L('updatedAgo', { t: ageText(Date.now() + this.skew - this.data.updatedAt, this.o.L) });
  }
  destroy() { this.el.innerHTML = ''; }
}
