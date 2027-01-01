import { getLayout, type Layout, layoutsFor, MAX_COUNT, QUICK_COUNTS } from '../shared/layouts.ts'
import { decodePreset, type Entry, type OwnStream, type Preset } from '../shared/presets.ts'
import { type Channel, GROUPS, parseSource } from '../shared/sources.ts'
import type { WallState } from '../shared/commands.ts'
import type { Boot, PluginLink, PresetAction, Section } from './app.ts'
import type { Status } from './player/player.ts'
import { ghostDrag, h, icon, iconButton, openDialog } from './dom.ts'
import { miniWall } from './miniwall.ts'

const TABS = ['layout', 'channels', 'presets', 'general'] as const
export type Tab = (typeof TABS)[number]

/** What the settings control: the wall of this page, or a distant one (remote control). */
export interface Host {
  readonly boot: Pick<Boot, 'lang' | 'langs' | 'filledLangs' | 'sourceUrl'>
  readonly sections: Section[]
  readonly links: PluginLink[]
  readonly presetActions: PresetAction[]
  readonly presets: Preset[]
  readonly own: OwnStream[]
  readonly shared: boolean
  /** What plugins say below the form for own streams. */
  readonly ownNotes: string[]
  report(name: string, data?: Record<string, unknown>): void
  t(key: string, values?: Record<string, string | number>): string
  lang(): string
  state(): WallState
  statuses(): Record<number, Status>
  run(command: unknown): void
  resolve(entry: Entry | null): { name: string; logo?: string; src: string[] } | null
  channels(list: string): Channel[]
  /** The list of the page's own language is on its way; `channels` has only its first ones. */
  readonly waiting?: boolean
  preset(): Preset
  shareUrl(preset: Preset): string
  savePreset(name: string): void
  setPresets(presets: Preset[]): void
  setOwn(own: OwnStream[]): void
  keepShared(): void
  toast(text: string, action?: { label: string; run(): void }): void
  /** Marks a tile on the wall. */
  select(key: number | null): void
}
const SHORTCUTS = [['← ↑ → ↓', 'key.move'], ['Enter', 'key.sound'], ['F', 'key.fullscreen'], ['Shift + ← ↑ → ↓', 'key.swap'], ['M', 'key.mute'], ['S', 'key.settings'], ['Esc', 'key.close'], ['?', 'key.help']]

/** Wide screens show the settings as a dialog, phones as a sheet that leaves the wall usable (the same limit is in style.css). */
const wide = matchMedia('(min-width: 601px)')

/** Channels drawn at a time: more than a screen holds, few enough for slow devices to draw on every key press. */
export const PART = 60

/** Every change takes effect at once; there is no save button. */
export class Settings {
  #app: Host
  #el: HTMLElement
  #embedded: boolean
  /** Opens the settings; the toolbar shows it. */
  readonly button: HTMLButtonElement
  #backdrop = h('div', { id: 'backdrop', hidden: true, onclick: () => this.close() })
  #tab: Tab = 'layout'
  #selected: number | null = null
  #lang = ''
  #opener: Element | null = null
  // These keep what the user has typed while the panel is drawn again.
  #search!: HTMLInputElement
  #ownNote = h('p', { class: 'hint' })
  #form!: HTMLElement
  #presetForm!: HTMLElement
  #presetName!: HTMLInputElement
  /** How many channels of the list are drawn; more follow when the user gets near the end. */
  #drawn = PART
  #drawnFor = ''
  #nearEnd = new IntersectionObserver(seen => { if (seen.some(x => x.isIntersecting)) this.#more() })
  #more = (): void => {}
  #body = h('div', { class: 'body', role: 'tabpanel', id: 'tabpanel', tabindex: -1 })
  #footer = h('footer', { class: 'credits' })
  /** A plugin's page that is shown in place of a tab. */
  #page: PluginLink | null = null
  #drawnPage: PluginLink | null = null

  /** `embedded`: the settings are a part of the page, always open and without a drawing of the wall. */
  constructor(app: Host, el: HTMLElement, embedded = false) {
    this.#embedded = embedded
    this.#app = app
    this.#el = el
    this.button = iconButton('settings', '', () => this.toggle(), { id: 'settings-button', 'aria-controls': 'panel', 'data-k': 'settings' })
    el.hidden = !embedded
    if (!embedded) {
      el.before(this.#backdrop)
      el.setAttribute('role', 'dialog')
    }
    wide.addEventListener('change', () => { this.#cover(); this.render() })
    el.addEventListener('keydown', e => this.#arrows(e))
    // Also links between the pages.
    el.addEventListener('click', e => {
      const href = (e.target as Element).closest('a')?.getAttribute('href')
      const page = this.#app.links.find(l => l.render && l.href() === href)
      if (!page || e.ctrlKey || e.metaKey || e.shiftKey) return
      e.preventDefault()
      this.#page = page
      this.render()
      this.#body.focus()
    })
  }

  get #open() { return !this.#el.hidden }
  /** True while the dialog covers the wall, which then takes no input. */
  get modal(): boolean { return this.#open && wide.matches && !this.#embedded }

  /** Not a modal <dialog>: that would also block the undo button in messages. */
  #cover(): void {
    if (this.#embedded) return
    this.#backdrop.hidden = !this.modal
    this.#el.setAttribute('aria-modal', String(this.modal))
    document.getElementById('stage')!.inert = this.modal
  }

  toggle(): void { if (this.#open) this.close(); else this.open(this.#tab) }

  get selected(): number | null { return this.#selected }
  set selected(key: number | null) { this.#selected = key; this.render() }

  open(tab: Tab, selected: number | null = null): void {
    if (!this.#open) this.#opener = document.activeElement
    this.#tab = tab
    this.#page = null
    this.#selected = selected
    this.#el.hidden = false
    this.#app.channels(this.#app.lang()) // so that the list is there when its tab is opened
    this.#app.report('openSettings', { tab })
    document.body.classList.add('panel-open')
    this.#cover()
    this.render()
    this.#el.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
  }

  close(): void {
    if (!this.#open || this.#embedded) return
    this.#el.hidden = true
    this.#selected = null
    document.body.classList.remove('panel-open')
    this.#cover()
    this.render()
    if (this.#opener instanceof HTMLElement && this.#opener.isConnected) this.#opener.focus()
  }

  /** `closed`: draws the panel also while nobody sees it. */
  render(closed = false): void {
    const { t } = this.#app
    if (this.#lang !== this.#app.lang()) this.#frame()
    this.button.setAttribute('aria-expanded', String(this.#open))
    const { tiles } = this.#app.state()
    if (!tiles.some(x => x.key === this.#selected)) this.#selected = null
    this.#app.select(this.#open ? this.#selected : null)
    this.#ownNote.textContent = this.#app.ownNotes.join(' ')
    this.#ownNote.hidden = !this.#ownNote.textContent
    if (!this.#open && !closed) return

    for (const tab of this.#el.querySelectorAll<HTMLElement>('[role=tab]')) {
      const on = tab.dataset.k === this.#tab
      tab.setAttribute('aria-selected', String(on && !this.#page))
      tab.tabIndex = on ? 0 : -1
    }
    this.#foot()
    if (this.#page) return this.#drawPage(this.#page)
    this.#drawnPage = null
    const active = document.activeElement as HTMLElement | null
    const label = t(`tab.${this.#tab}`)
    if (active?.matches('select') && this.#body.contains(active) && this.#body.getAttribute('aria-label') === label) return // drawing again would close its open list
    this.#body.setAttribute('aria-label', label)
    const inside = active && this.#body.contains(active) ? active : null
    const focusKey = inside?.dataset.k
    const rows = () => this.#body.querySelectorAll<HTMLElement>('.chips')
    const moved = new Map([...rows()].map(r => [r.dataset.row, r.scrollLeft]))
    this.#body.replaceChildren(...{ layout: this.#layout, channels: this.#channels, presets: this.#presets, general: this.#general }[this.#tab].call(this), ...(this.#tab === 'general' ? [] : this.#added(this.#tab)))
    for (const r of rows()) r.scrollLeft = moved.get(r.dataset.row) ?? 0
    this.#placeFooter()
    if (inside?.isConnected) inside.focus()
    else if (focusKey) this.#body.querySelector<HTMLElement>(`[data-k="${CSS.escape(focusKey)}"]`)?.focus()
  }

  /** Unlike a tab it is not drawn again after each change: the visitor may be reading or writing there. */
  #drawPage(page: PluginLink): void {
    if (this.#drawnPage !== page) {
      this.#drawnPage = page
      const el = h('article')
      this.#body.replaceChildren(el)
      this.#body.setAttribute('aria-label', page.label())
      this.#body.scrollTop = 0
      void (async () => page.render!(el))().catch(err => console.error(err))
    }
    this.#placeFooter()
  }

  /** Phones have no room for a footer that stays: there it ends the content. As a part of a page it follows the settings, so that the page can give it its whole width. */
  #placeFooter(): void {
    if (this.#embedded) {
      if (!this.#footer.isConnected) this.#el.after(this.#footer)
      return
    }
    const place = wide.matches ? this.#el : this.#body
    if (this.#footer.parentElement !== place) place.append(this.#footer)
  }

  #foot(): void {
    const { t, boot, links } = this.#app
    const nav = this.#footer.querySelector('nav')
    if (!nav || nav.childElementCount !== links.length) {
      const external = { target: '_blank', rel: 'noopener nofollow', dir: 'ltr' }
      const parts: Record<string, Node> = {
        '\u0001': h('a', { href: 'https://mertskaplan.com', target: '_blank', rel: 'noopener', dir: 'ltr' }, 'Mert S. Kaplan'),
        '\u0002': h('a', { href: 'https://www.gnu.org/licenses/agpl-3.0.html', ...external }, 'AGPL-3.0'),
      }
      this.#footer.replaceChildren(
        h('nav', { 'aria-label': t('about') }, ...links.map(l => h('a', { href: l.href() }, l.label()))),
        h('p', {}, ...t('credit', { author: '\u0001', license: '\u0002' }).split(/([\u0001\u0002])/).map(x => parts[x] ?? x), ' | ',
          // Whoever changes the code has to offer their own.
          h('a', { href: boot.sourceUrl || 'https://github.com/mertskaplan/multitv', ...external }, boot.sourceUrl ? t('source.code') : 'GitHub')))
    }
    links.forEach((l, i) => this.#footer.querySelectorAll('nav a')[i]!.setAttribute('aria-current', l === this.#page ? 'page' : 'false'))
  }

  /** The parts that only change with the language. */
  #frame(): void {
    const { t } = this.#app
    this.#lang = this.#app.lang()
    this.#footer.replaceChildren()
    this.#drawnPage = null
    this.button.setAttribute('aria-label', t('settings'))
    this.button.title = t('settings')
    this.#el.setAttribute('aria-label', t('settings'))
    const handle = h('button', { type: 'button', class: 'handle', 'aria-label': t('panel.size') })
    let from = 0
    handle.addEventListener('pointerdown', e => { from = e.clientY; handle.setPointerCapture(e.pointerId) })
    handle.addEventListener('pointerup', e => {
      const dy = e.clientY - from
      if (dy > 30 && !this.#el.classList.contains('full')) this.close()
      else this.#el.classList.toggle('full', Math.abs(dy) > 30 ? dy < 0 : undefined)
    })
    handle.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') this.#el.classList.toggle('full') })
    const tabs = h('div', { role: 'tablist', 'aria-label': t('settings') }, ...TABS.map(tab =>
      h('button', { type: 'button', role: 'tab', 'data-k': tab, 'aria-controls': 'tabpanel', onclick: () => { this.#tab = tab; this.#page = null; this.#body.scrollTop = 0; this.render(); this.#app.report('openSettings', { tab }) } }, t(`tab.${tab}`))))
    if (this.#embedded) this.#el.replaceChildren(h('header', {}, tabs), this.#body)
    else this.#el.replaceChildren(handle, h('header', {}, tabs, iconButton('close', t('close'), () => this.close())), this.#body)

    this.#search = h('input', { type: 'search', placeholder: t('channels.search'), 'aria-label': t('channels.search'), oninput: () => this.render() })
    this.#form = this.#ownStream()
    const name = h('input', { required: true, maxlength: 100, placeholder: t('preset.name'), 'aria-label': t('preset.name'), value: decodePreset(location.hash)?.name ?? '' })
    this.#presetName = name
    this.#presetForm = h('form', { class: 'row', onsubmit: (e: Event) => {
      e.preventDefault()
      const value = name.value.trim()
      if (!value) return
      name.value = ''
      this.#app.savePreset(value)
    } }, name, h('button', { class: 'main' }, t('save')))
  }

  /** Arrow keys walk through the panel, which is how TV remotes work in browsers. */
  #arrows(e: KeyboardEvent): void {
    const target = e.target as HTMLElement
    const tab = target.closest('[role=tab]')
    if (tab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const step = (e.key === 'ArrowRight') === (document.documentElement.dir !== 'rtl') ? 1 : -1
      this.#tab = TABS[(TABS.indexOf(this.#tab) + step + TABS.length) % TABS.length]!
      this.#page = null
      this.render()
      this.#el.querySelector<HTMLElement>('[role=tab][aria-selected=true]')!.focus()
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !this.#page && !e.shiftKey && !target.matches('textarea, select, input[type=range]')) {
      const all = [...(target.closest('dialog') ?? this.#el).querySelectorAll<HTMLElement>('button, a, input, select, textarea, summary, [tabindex="0"]')].filter(x => x.tabIndex >= 0 && x.checkVisibility() && !x.matches(':disabled'))
      all[all.indexOf(target) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    } else return
    e.preventDefault()
  }

  /** The drawing of the wall beside the content of a tab. */
  /** `note` goes under the small wall, or above the content where there is no small wall. */
  #withWall(content: (Node | string)[], note: Node | string = ''): (Node | string)[] {
    if (this.#embedded) return [note, ...content]
    const { t, run, state, resolve } = this.#app
    const { tiles } = state()
    const tile = tiles.find(x => x.key === this.#selected)
    const channel = tile && resolve(tile.entry)
    return [h('div', { class: 'split' },
      h('div', { class: 'side' },
        miniWall(this.#app, this.#selected, key => this.#select(key)),
        tile && h('button', { type: 'button', 'data-k': 'remove', disabled: tiles.length < 2, onclick: () => run({ type: 'removeChannel', tile: tile.key }) },
          icon('trash'), channel ? t('channel.remove', { name: channel.name }) : t('tile.empty.remove')), note),
      h('div', {}, ...content))]
  }

  // ---- Layout ----

  #layout(): (Node | string)[] {
    const { t, run, state, lang } = this.#app
    const { tiles, layout } = state()
    const n = tiles.length
    const step = (name: 'plus' | 'minus', count: number) =>
      iconButton(name, t(`count.${name}`), () => run({ type: 'setCount', count }), { disabled: count < 1 || count > MAX_COUNT, 'data-k': name })
    return this.#withWall([
      h('div', { class: 'row heading' }, h('h2', {}, t('count'))),
      h('div', { class: 'row stepper' }, step('minus', n - 1), h('output', {}, String(n)), step('plus', n + 1),
        h('button', { type: 'button', class: 'reset', 'data-k': 'reset', onclick: () => run({ type: 'reset' }) }, t('reset'))),
      h('nav', { class: 'counts', 'aria-label': t('count') }, ...QUICK_COUNTS.map(c =>
        h('a', { href: `/${lang()}/${c}`, 'aria-label': t('count.n', { n: c }), 'aria-current': c === n && 'true', 'data-k': `c${c}` }, String(c)))),
      h('h2', {}, t('layouts')),
      h('div', { class: 'layouts' }, ...layoutsFor(n).map((l, i) =>
        h('button', { type: 'button', 'aria-pressed': l.id === layout, 'data-k': l.id, 'aria-label': l.equal ? t('layout.equal') : t('layout.n', { n: i + 1 }), onclick: () => run({ type: 'setLayout', layout: l.id }) }, drawing(l)))),
    ])
  }

  // ---- Channels ----

  #channels(): (Node | string)[] {
    const { t, run, state } = this.#app
    const { tiles, langs, groups } = state()
    const { boot, own } = this.#app
    const query = plain(this.#search.value.trim(), this.#lang)
    const shownLangs = channelLangs(boot, langs)
    const names = langNames(boot.lang)
    /** Where each channel was found first; it may stand in several lists. */
    const listOf = new Map<string, string>()
    const available = shownLangs.flatMap(l => this.#app.channels(l).filter(c => !listOf.has(c.id) && listOf.set(c.id, l)))
    // In one go: a list that grows would move what stands around it.
    if (this.#app.waiting && shownLangs.includes(boot.lang)) return this.#withWall([h('div', { class: 'row heading' }, h('h2', {}, t('channels.list'))), h('p', { class: 'hint' }, t('tile.loading'))])
    const offered = GROUPS.filter(g => groups.includes(g) || available.filter(c => c.group === g).length > 1)
    const matches = (name: string) => plain(name, this.#lang).includes(query)
    // Own streams have neither language nor group: only the search leaves them out.
    const foundOwn = own.filter(o => matches(o.name))
    const found = available.filter(c => [c.name, ...Object.values(c.names ?? {})].some(matches) && (!groups.length || groups.includes(c.group ?? '')))
    const shown = new Set(tiles.map(x => x.entry && keyOf(x.entry)))
    const filter = JSON.stringify([query, shownLangs, groups])
    if (filter !== this.#drawnFor) [this.#drawnFor, this.#drawn] = [filter, PART]
    const row = (entry: Entry, name: string, picture: Node | null, mark?: Node | false, remove?: Node) => {
      const k = keyOf(entry)
      const pick = h('button', { type: 'button', class: 'pick', 'data-k': k, onclick: () => this.#use(entry) }, picture, h('span', {}, name), shown.has(k) && h('small', { title: t('channel.shown') }, t('channel.shown')), mark)
      ghostDrag(pick, name, key => run({ type: 'setChannel', tile: key, entry }))
      return h('li', {}, pick, remove, iconButton('plus', t('channel.add', { name }), () => run({ type: 'addChannel', entry }), { disabled: tiles.length >= MAX_COUNT, 'data-k': `a${k}` }))
    }
    const item = (c: Channel) => row({ id: c.id }, c.name, logo(c), shownLangs.length > 1 && flag(listOf.get(c.id)!))
    const ownItem = (o: OwnStream) => row(o, o.name, icon('live'), false, iconButton('trash', t('own.delete', { name: o.name }), () => {
      this.#app.setOwn(own.filter(x => x !== o))
      this.#focusOwn()
      this.#app.toast(t('deleted'), { label: t('undo'), run: () => this.#app.setOwn(own) })
    }, { 'data-k': `d${keyOf(o)}` }))
    const list = h('ul', { class: 'channels grid' }, ...foundOwn.map(ownItem), ...found.slice(0, this.#drawn).map(item))
    const watch = () => {
      this.#nearEnd.disconnect()
      // Several, as a quick scroll may skip any single one.
      if (this.#drawn < found.length) for (const li of [...list.children].slice(-PART / 2)) this.#nearEnd.observe(li)
    }
    this.#more = () => {
      list.append(...found.slice(this.#drawn, this.#drawn += PART).map(item))
      watch()
    }
    watch()
    const any = available.length + own.length > 0
    const hint = any ? h('p', { class: 'hint' }, t(this.#selected === null ? 'channels.hint' : 'channels.hint.selected')) : ''
    const beside = wide.matches && !this.#embedded // above the heading it would push it down
    const choose = [
      h('div', { class: 'row heading' }, h('h2', {}, t('channels.list')),
        any && h('button', { type: 'button', 'data-k': 'own', 'aria-haspopup': 'dialog', onclick: () => this.#askOwn() }, icon('plus'), t('own.title'))),
      beside ? '' : hint,
      available.length ? '' : h('p', { class: 'hint' }, t('channels.none')),
      // Without any channel this is all there is to do here. An open dialog keeps the form.
      any || this.#form.closest('dialog') ? '' : this.#form,
      any ? h('div', { class: 'search' }, this.#search, h('small', {}, t('count.n', { n: (foundOwn.length + found.length).toLocaleString(boot.lang) })), iconButton('close', t('channels.search.clear'), () => {
        this.#search.value = ''
        this.#search.focus()
        this.render()
      }, { hidden: !this.#search.value })) : '',
      boot.filledLangs.length > 1 ? this.#toggles(t('channels.langs'), 'cl', boot.filledLangs, langs,
        code => [flag(code), names.of(code)], next => run({ type: 'setFilter', langs: next, groups })) : '',
      offered.length > 1 ? this.#toggles('', 'g', offered, groups, g => [t(`group.${g}`)], next => run({ type: 'setFilter', langs, groups: next })) : '',
      list,
    ]
    return this.#withWall(choose, beside ? hint : '')
  }

  /** A row of buttons that each add or remove their channels. "All" empties the choice, as does removing the last one.
   * Choosing every group is not "All": channels without a known group would be left out. */
  #toggles(label: string, prefix: string, items: string[], chosen: string[], content: (item: string) => (Node | string)[], change: (next: string[]) => void): HTMLElement {
    const toggle = (item: string) => change(chosen.includes(item) ? chosen.filter(x => x !== item) : [...chosen, item])
    return h('div', { class: 'chips', 'data-row': prefix, role: 'group', 'aria-label': label || undefined },
      h('button', { type: 'button', 'aria-pressed': !chosen.length, 'data-k': `${prefix}`, onclick: () => change([]) }, this.#app.t('group.all')),
      ...items.map(item => h('button', { type: 'button', 'aria-pressed': chosen.includes(item), 'data-k': `${prefix}${item}`, onclick: () => toggle(item) }, ...content(item))))
  }

  #select(key: number): void {
    this.#selected = this.#selected === key ? null : key
    this.render()
  }

  /** Puts a channel on the selected tile, or at the end if none is selected. */
  #use(entry: Entry): void {
    const empty = this.#app.state().tiles.find(x => !x.entry)?.key
    const tile = this.#selected ?? empty
    this.#app.run(tile == null ? { type: 'addChannel', entry } : { type: 'setChannel', tile, entry })
  }

  #askOwn(): void {
    const { t } = this.#app
    openDialog(t('own.title'), t, { class: 'own', onkeydown: (e: KeyboardEvent) => this.#arrows(e), onclose: () => this.#focusOwn() }, this.#form)
  }

  /** The list may have been drawn again, so the element that had the focus is gone. */
  #focusOwn(): void { this.#body.querySelector<HTMLElement>('[data-k=own]')?.focus() }

  #ownStream(): HTMLElement {
    const { t } = this.#app
    const name = h('input', { required: true, maxlength: 100, name: 'name' })
    const src = h('textarea', { required: true, rows: 3, name: 'src', dir: 'ltr', spellcheck: 'false', placeholder: 'https://example.com/live.m3u8\nhttps://youtu.be/…', oninput: () => src.setCustomValidity('') })
    const form = h('form', { onsubmit: (e: Event) => {
      e.preventDefault()
      const addresses = src.value.split(/\s+/).filter(Boolean)
      if (!addresses.length || addresses.length > 10 || !name.value.trim() || !addresses.every(a => a.length <= 2000 && parseSource(a))) {
        src.setCustomValidity(t('own.invalid'))
        return void src.reportValidity()
      }
      const entry = { name: name.value.trim(), src: addresses }
      const { own } = this.#app
      const known = own.findIndex(o => keyOf(o) === keyOf(entry))
      this.#search.value = '' // it could hide the new stream
      this.#use(entry)
      this.#app.setOwn(known < 0 ? [entry, ...own] : own.with(known, entry))
      name.value = src.value = ''
      const dialog = form.closest('dialog')
      if (dialog) dialog.close()
      else this.#focusOwn()
    } }, h('label', {}, t('own.name'), name), h('label', {}, t('own.address'), src), h('p', { class: 'hint' }, t('own.hint')), h('p', { class: 'hint' }, t('own.local')), this.#ownNote, h('div', { class: 'foot' }, h('button', { class: 'main' }, t('own.add'))))
    return form
  }

  // ---- Presets ----

  #presets(): Node[] {
    const { t, presets, run } = this.#app
    return [
      this.#app.shared ? h('p', { class: 'row' }, t('shared.opened'), h('button', { type: 'button', 'data-k': 'keep', onclick: () => this.#app.keepShared() }, t('save'))) : '',
      h('h2', {}, t('preset.save')), this.#presetForm,
      h('button', { type: 'button', 'data-k': 'share', onclick: () => this.share(this.#app.preset()) }, icon('share'), t('preset.share.current')),
      h('h2', {}, t('tab.presets')),
      presets.length ? '' : h('p', { class: 'hint' }, t('preset.none')),
      h('ul', { class: 'channels' }, ...presets.map(p => h('li', {},
        h('button', { type: 'button', class: 'pick', 'data-k': `p${p.name}`, onclick: () => run({ type: 'loadPreset', preset: p }) }, drawing(getLayout(p.layout)!), h('span', {}, p.name), h('small', {}, t('count.n', { n: p.entries.length }))),
        ...this.#app.presetActions.map((a, i) => iconButton(a.icon, a.label(p), () => a.run(p), { 'data-k': `a${i}${p.name}` })),
        iconButton('share', t('preset.share', { name: p.name }), () => this.share(p)),
        iconButton('trash', t('preset.delete', { name: p.name }), () => {
          this.#app.setPresets(presets.filter(x => x !== p))
          this.#app.toast(t('deleted'), { label: t('undo'), run: () => this.#app.setPresets(presets) })
        })))),
      h('p', { class: 'hint' }, t('preset.local')),
    ].filter(x => x !== '') as Node[]
  }

  /** Opens the form that saves the wall on screen. */
  askPresetName(): void {
    this.open('presets')
    this.#presetName.focus()
  }

  /** Phones offer every installed app themselves; elsewhere a dialog with the link and the popular sites. */
  async share(p: Preset): Promise<void> {
    const { t } = this.#app
    const [title, url] = [p.name || 'Multi TV', this.#app.shareUrl(p)]
    const via = (via: string) => this.#app.report('shareVia', { via })
    this.#app.report('share', { count: p.entries.length })
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title, url }); return via('device') } catch (err) { if ((err as DOMException).name === 'AbortError') return }
    }
    const [u, text] = [encodeURIComponent(url), encodeURIComponent(title)]
    const sites = [
      ['X', `https://x.com/intent/post?url=${u}&text=${text}`],
      ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`],
      ['Reddit', `https://www.reddit.com/submit?url=${u}&title=${text}`],
      ['WhatsApp', `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`],
      ['Telegram', `https://t.me/share/url?url=${u}&text=${text}`],
    ]
    const field = h('input', { readonly: true, value: url, dir: 'ltr', 'aria-label': t('share.link'), onfocus: () => field.select() })
    const copy = h('button', { type: 'button', 'data-k': 'copy', 'aria-live': 'polite', onclick: async () => {
      copy.style.minWidth = `${copy.getBoundingClientRect().width}px` // a longer text must not move the field
      try {
        await navigator.clipboard.writeText(url)
        copy.textContent = t('copy.done')
        via('copy')
      } catch { field.select() } // Ctrl+C still works
    } }, t('copy'))
    const heading = p.name ? t('preset.share', { name: p.name }) : t('preset.share.current')
    openDialog(heading, t, { class: 'share' },
      h('div', { class: 'row' }, field, copy),
      h('ul', {}, ...sites.map(([name, href]) => h('li', {}, h('a', { href, target: '_blank', rel: 'noopener', 'data-k': name, onclick: () => via(name!.toLowerCase()) }, name, icon('external'))))))
  }

  // ---- General ----

  #general(): Node[] {
    const { t, boot, state, run } = this.#app
    const toggle = (key: 'multiSound' | 'channelVolumes' | 'outline' | 'recorded' | 'hideRecorded', type: string) => {
      const input = h('input', { type: 'checkbox', role: 'switch', checked: state()[key], 'data-k': key, onchange: () => run({ type, on: input.checked }) })
      return h('label', {}, t(key), input)
    }
    // Phones show the list, wider screens the links (style.css).
    const all = langLinks(this.#app)
    const languages = h('nav', { class: 'langs', 'aria-label': t('language') }, ...all)
    const choice = h('select', { class: 'lang', 'aria-label': t('language'), 'data-k': 'lang', onchange: () => all.find(a => a.lang === choice.value)!.click() },
      ...all.map(a => h('option', { value: a.lang, selected: a.lang === boot.lang }, [...new Set([...a.querySelectorAll('span')].map(x => x.textContent))].join(' – '))))
    return [
      h('div', { class: 'switches' }, toggle('multiSound', 'setMultiSound'), toggle('channelVolumes', 'setChannelVolumes'), toggle('outline', 'setOutline'), toggle('recorded', 'setRecorded'), toggle('hideRecorded', 'setHideRecorded')),
      h('h2', {}, t('language')),
      languages, choice,
      ...this.#added('general', h('button', { type: 'button', class: 'keys', 'data-k': 'shortcuts', onclick: () => this.showShortcuts() }, icon('keyboard'), t('shortcuts'))),
    ]
  }

  /** What plugins have added to a tab: blocks, then a row of buttons that begins with `first`. */
  #added(tab: Tab, ...first: Node[]): Node[] {
    const draw = (s: Section) => {
      const el = h('div')
      try { s.render(el) } catch (err) { console.error(err) }
      return el
    }
    const sections = this.#app.sections.filter(s => (s.tab ?? 'general') === tab)
    const buttons = [...first, ...sections.filter(s => !s.title).map(draw)]
    return [...sections.filter(s => s.title).map(s => h('section', {}, h('h2', {}, s.title!()), draw(s))), ...(buttons.length ? [h('div', { class: 'actions' }, ...buttons)] : [])]
  }

  showShortcuts(): void {
    const { t } = this.#app
    openDialog(t('shortcuts'), t, {},
      h('dl', {}, ...SHORTCUTS.flatMap(([keys, text]) => [h('dt', {}, h('kbd', { dir: 'ltr' }, keys!)), h('dd', {}, t(text!))])))
  }
}

/** The languages whose channels a filter shows: the chosen ones, or for none every language with channels, this page's first, then English. */
export const channelLangs = (boot: Pick<Boot, 'lang' | 'filledLangs'>, langs: string[]): string[] =>
  langs.length ? langs : [...new Set([boot.lang, ...boot.filledLangs.filter(l => l === 'en'), ...boot.filledLangs])]

/** The same for two entries that show the same: the name of an own stream does not count. */
const keyOf = (e: Entry): string => ('id' in e ? e.id : e.src.join(' '))

export const isChannel = (id: string) => (c: Channel): boolean => c.id === id || !!c.formerIds?.includes(id)

/** Today's channel of that id, also a former one, or null. Looks in the page's own list first; the others are fetched only if it is not there. */
export function findChannel(host: Pick<Host, 'boot' | 'channels'>, id: string): Channel | null {
  for (const list of channelLangs(host.boot, [])) {
    const channel = host.channels(list).find(isChannel(id))
    if (channel) return channel
  }
  return null
}

/** For searching: "Kıbrıs" is found by "kibris", and the other way round. */
const plain = (s: string, lang: string) => s.toLocaleLowerCase(lang).normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')

const flag = (code: string) => h('img', { class: 'flag', src: `/web/img/flags/${code}.svg`, alt: '' })

/** Names of languages in `lang`, or in English if the browser does not know it. Many languages write them small; here each stands alone, like a title. */
function langNames(lang: string) {
  const names = new Intl.DisplayNames([lang, 'en'], { type: 'language' })
  const { locale } = names.resolvedOptions()
  return { locale, of: (code: string) => names.of(code)!.replace(/^./u, c => c.toLocaleUpperCase(locale)) }
}

/** Every language with its name in the present language, its flag and its own name. The page that shows the links changes the language. */
export function langLinks({ boot, state }: Pick<Host, 'boot' | 'state'>): HTMLElement[] {
  const names = langNames(boot.lang)
  return boot.langs.map(l => h('a', { href: `/${l.code}/${state().tiles.length}`, lang: l.code, 'aria-current': l.code === boot.lang && 'true', 'data-k': `l${l.code}` },
    h('span', { lang: names.locale }, names.of(l.code)), flag(l.code), h('span', {}, l.name)))
}

const logo = (c: Pick<Channel, 'logo'> | null) => (c?.logo ? h('img', { src: c.logo, alt: '', loading: 'lazy' }) : null)

export function drawing(l: Layout): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 160 90')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('drawing')
  for (const s of l.slots) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    const [w, h] = [160 / l.grid, 90 / l.grid]
    for (const [k, v] of Object.entries({ x: s.x * w + 1, y: s.y * h + 1, width: s.size * w - 2, height: s.size * h - 2, rx: 2 })) rect.setAttribute(k, String(v))
    svg.append(rect)
  }
  return svg
}
