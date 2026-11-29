/**
 * /help: a static guide (tabs, slash commands, admin setup, FAQ). Content is in helpContent.ts.
 */
import { helpFaq, helpGuide, helpSetup, HELP_COMMANDS, HELP_CONTEXT_MENU, type HelpLang } from '../../src/web/helpContent.js';
import type { ScreenOpts } from './ui.js';

export class HelpScreen {
  constructor(private el: HTMLElement, private o: ScreenOpts) {
    this.render();
  }
  destroy() { this.el.replaceChildren(); }
  private render() {
    const { L, esc, lang } = this.o;
    const hl = (lang === 'el' ? 'el' : 'en') as HelpLang;
    const name = (en: string, el: string) => hl === 'el' ? `/${el} · /${en}` : `/${en} · /${el}`;
    const desc = (c: { enDesc: string; elDesc: string }) => hl === 'el' ? c.elDesc : c.enDesc;
    const section = (id: string, title: string, inner: string) =>
      `<section class="help-sec" id="${id}"><h2>${esc(title)}</h2>${inner}</section>`;
    const blocks = (items: { title: string; body: string }[]) =>
      items.map((b) => `<h3>${esc(b.title)}</h3><p>${esc(b.body)}</p>`).join('');
    const cmd = (c: typeof HELP_COMMANDS[number]) => {
      const subs = c.subs?.length
        ? `<ul class="help-subs">${c.subs.map((s) => `<li><code>${esc(name(s.en, s.el))}</code> — ${esc(desc(s))}</li>`).join('')}</ul>`
        : '';
      return `<li><code>${esc(name(c.en, c.el))}</code> — ${esc(desc(c))}${subs}</li>`;
    };
    this.el.innerHTML = `<div class="help"><header class="help-top"><h1>❓ ${esc(L('helpTitle'))}</h1><p class="muted">${esc(L('helpLead'))}</p>
      <nav class="help-toc"><a href="#help-guide">${esc(L('helpGuide'))}</a><a href="#help-cmds">${esc(L('helpCommands'))}</a><a href="#help-setup">${esc(L('helpSetup'))}</a><a href="#help-faq">${esc(L('helpFaq'))}</a></nav></header>
      ${section('help-guide', L('helpGuide'), blocks(helpGuide(hl)))}
      ${section('help-cmds', L('helpCommands'), `<p class="muted small">${esc(L('helpCommandsHint'))}</p><ul class="help-cmds">${HELP_COMMANDS.map(cmd).join('')}
        <li><code>${esc(hl === 'el' ? HELP_CONTEXT_MENU.el : HELP_CONTEXT_MENU.en)} · ${esc(hl === 'el' ? HELP_CONTEXT_MENU.en : HELP_CONTEXT_MENU.el)}</code> — ${esc(desc(HELP_CONTEXT_MENU))}</li></ul>`)}
      ${section('help-setup', L('helpSetup'), blocks(helpSetup(hl)))}
      ${section('help-faq', L('helpFaq'), blocks(helpFaq(hl)))}
    </div>`;
    this.el.querySelectorAll<HTMLAnchorElement>('.help-toc a').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      this.el.querySelector(a.getAttribute('href')!)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  }
}
