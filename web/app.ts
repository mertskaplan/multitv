import { applyCommand, type Command, readCommand, type WallState } from '../shared/commands.ts'
import { getLayout, layoutsFor } from '../shared/layouts.ts'
import { decodePreset, encodePreset, type Entry, type OwnStream, type Preset, readOwn, readPreset } from '../shared/presets.ts'
import { type Channel, localNames } from '../shared/sources.ts'
import { canFullscreen, filled, h, type Icon, icon, iconButton, paintRange } from './dom.ts'
import type { Playback, Status } from './player/player.ts'
import { markFailed } from './miniwall.ts'
import { openMenu } from './menu.ts'
import { channelLangs, findChannel, type Host, isChannel, langLinks, PART, Settings, type Tab } from './settings.ts'
import { Wall } from './wall.ts'

export interface Boot {
  lang: string
  count: number | null
  messages: Record<string, string>
  /** The first channels of the list, as many as the page's wall needs. */
  channels: Channel[]
  /** The list has more of them, at `/api/channels/{lang}`. */
  more: boolean
  clients: string[]
  sourceUrl: string
  langs: { code: string; name: string }[]
  /** Languages that have channels. */
  filledLangs: string[]
  /** What the wall shows on a page of a plugin's own; it opens like a shared preset. */
  preset?: Preset
}
/** What a plugin adds to a tab of the settings (`tab`, else the General one): a block, or without a title buttons for the row at the end. `render` runs again after each change. */
export interface Section { tab?: Tab; title?(): string; render(el: HTMLElement): void }
/** A link at the bottom of the settings. With `render`, a click shows the page inside the settings; it runs again only for another language. */
export interface PluginLink { label(): string; href(): string; render?(el: HTMLElement): void | Promise<void> }

/** A button beside each of the user's saved presets. */
export interface PresetAction { icon: Icon; label(preset: Preset): string; run(preset: Preset): void }

/** A button in the toolbar, beside the settings. */
export interface Tool { icon: Icon; label(): string; run(): void }

/** Something that has happened on the page. The application's own are its commands (`setCount` …, with the command as `data`),
 * `setLang`, `fullscreen`, `openShared`, `openSettings`, `savePreset`, `share` and `shareVia`; plugins report theirs under names with a hyphen. */
export type Listener = (name: string, data: Record<string, unknown>) => void

/** The part of the application that plugins may use: their client file exports a function that gets this. */
export interface PluginApi {
  readonly boot: Boot
  readonly presets: Preset[]
  /** The streams the user has added, which begin the channel list. */
  readonly own: OwnStream[]
  readonly shared: boolean
  run(command: unknown): void
  /** Mutes everything, or gives the sound back to the channels that had it. */
  toggleSound(): void
  /** How often the browser has refused to play with sound, which it does until the page is clicked. */
  readonly refused: number
  state(): WallState
  statuses(): Record<number, Status>
  /** Address, picture quality and speed of each tile's stream, and what can be chosen (commands `setSource`, `setQuality`, `setRate` and `setCaptions`). */
  playback(): Record<number, Playback>
  setLang(lang: string): Promise<void>
  savePreset(name: string): void
  setPresets(presets: Preset[]): void
  setOwn(own: OwnStream[]): void
  keepShared(): void
  /** Calls back after every change of the state, the presets, the own streams, the language or a stream's status. */
  subscribe(listener: () => void): void
  /** The application's own texts. */
  t(key: string, values?: Record<string, string | number>): string
  resolve(entry: Entry | null): { name: string; logo?: string; src: string[]; youtubeFirst?: boolean } | null
  lang(): string
  toast(text: string, action?: { label: string; run(): void }): void
  addSection(section: Section): void
  readonly links: readonly PluginLink[]
  addLink(link: PluginLink): void
  addPresetAction(action: PresetAction): void
  addTool(tool: Tool): void
  readonly settings: { close(): void }
  /** The channels of a language that are here already; asks for the others. */
  channels(lang: string): Channel[]
  /** Tells whoever listens that something has happened. Without a listener nothing comes of it. */
  report(name: string, data?: Record<string, unknown>): void
  /** Hears everything reported, also what happened before there was a listener. */
  onReport(listener: Listener): void
  readonly ownNotes: string[]
  /** A sentence below the form for the user's own streams; an empty one is not shown. */
  addOwnNote(note: () => string): void
}

/** A link that is followed on an open page loads the page again, which must not pass for a reload. */
const FOLLOWED = 'multitv.followed'
function isOpening(): boolean {
  let followed = false
  try { followed = sessionStorage.getItem(FOLLOWED) !== null; sessionStorage.removeItem(FOLLOWED) } catch { /* then it counts as a reload */ }
  return followed || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate'
}

/** What the first screen does not show waits this long after the page has loaded, in milliseconds. */
const REST = 5000

const readBoot = (doc: Document): Boot => JSON.parse(doc.getElementById('boot')!.textContent!)

function load(key: string): unknown {
  try { return JSON.parse(localStorage.getItem('multitv.' + key) ?? 'null') } catch { return null }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem('multitv.' + key, JSON.stringify(value)) } catch { /* storage is full or forbidden: the wall still works */ }
}

/** How many channels the shared wall had that this tab showed last. */
function tabCount(): number {
  try { return Number(sessionStorage.getItem('multitv.count')) } catch { return 0 }
}

export class App implements PluginApi, Host {
  boot = readBoot(document)
  sections: Section[] = []
  links: PluginLink[] = []
  presetActions: PresetAction[] = []
  #ownNotes: (() => string)[] = []
  #reports: Parameters<Listener>[] = []
  #reporters: Listener[] = []
  #tools: Tool[] = []
  #toolbar = h('div', { id: 'toolbar' })
  #toolbarLook = ''
  /** A menu opened from a bar disappears together with it. */
  barMenu: HTMLElement | undefined
  #lastAudio: number[] = []
  refused = 0
  #notifying = false
  presets: Preset[]
  own = readOwn(load('own'))
  /** True while a shared preset is open: it must not replace the user's own wall. */
  shared = false
  /** Whole lists by language. Until the page's own is here, `boot.channels` stands in for it. */
  #lists = new Map<string, Channel[]>()
  /** The same lists with the names of the interface language. */
  #named = new WeakMap<Channel[], Channel[]>()
  /** The user picked channel languages; until then they follow the interface language. */
  #langsChosen = false
  #loading = new Map<string, Promise<void>>()
  /** Lists that something on the page has asked for; when they arrive, everything is drawn again. */
  #wanted = new Set<string>()
  #state: WallState
  #listeners: (() => void)[] = []
  #fullscreen = false
  #navigation = 0
  readonly wall: Wall
  readonly settings: Settings

  constructor() {
    if (!this.boot.more) this.#lists.set(this.boot.lang, this.boot.channels)
    const presets = load('presets')
    this.presets = Array.isArray(presets) ? presets.map(readPreset).filter(p => p !== undefined) : []
    this.#state = this.#firstState()
    if (isOpening() && this.shared && decodePreset(location.hash)) this.report('openShared')
    // Other lists arrive later; a wall the user has not changed is filled with them then.
    const first = this.#state
    const missing = this.#missing(first.langs, first.groups, first.tiles.length)
    if (missing.length && (!first.custom || first.tiles.some(x => !x.entry))) {
      Promise.all(missing.map(l => this.#fetchList(l))).then(() => {
        const { custom, langs, groups } = this.#state
        if (this.#state === first) this.#state = this.#firstState() // with the same keys, so that what plays goes on
        else if (custom) return
        else this.#state = applyCommand(this.#state, { type: 'setFilter', langs, groups }, this.#ids)
        this.#changed()
      }, () => {})
    }
    this.#lastAudio = [load('sound')].flat().flatMap(i => this.#state.tiles[Number(i)]?.key ?? [])
    document.body.prepend(this.#toolbar)
    this.wall = new Wall(this, document.getElementById('wall')!)
    this.settings = new Settings(this, document.getElementById('panel')!)
    this.#changed()
    if (this.shared && (location.hash || !this.boot.preset)) this.#save() // an address edited by hand becomes consistent
    this.#listen()
    this.#hint()
    if (this.shared) this.toast(this.t('shared.opened'), { label: this.t('save'), run: () => this.keepShared() })
    addEventListener('load', () => setTimeout(() => void this.#fetchRest(), REST)) // the page and the wall go first
    // Search engines do not open the settings; drawn once, their links lead to the other pages. `finally`, so that a plugin's fault is still reported.
    void Promise.all(this.boot.clients.map(url => import(url).then(m => m.default(this), err => console.error(`Plugin ${url} failed`, err)))).finally(() => this.settings.render(true))
  }

  /** The settings of a first visit, with empty tiles whose keys follow `after`. */
  #defaults(count: number | null = null, after = 0): WallState {
    const start = count ?? (matchMedia('(max-width: 600px)').matches ? 4 : 6) // six streams are a lot for mobile data
    return {
      langs: [this.boot.lang], groups: [], layout: layoutsFor(start)[0]!.id, audio: [], multiSound: false, volume: 1, channelVolumes: false, volumes: {}, max: null, outline: true, recorded: true, hideRecorded: false, custom: false,
      tiles: Array.from({ length: start }, (_, i) => ({ key: after + i + 1, entry: null, paused: false })),
    }
  }

  #firstState(): WallState {
    const { lang, count } = this.boot
    let s = this.#defaults(count)
    const ids = this.#ids
    const saved = load('wall') as { volume?: unknown; channelVolumes?: unknown; volumes?: unknown; multiSound?: unknown; outline?: unknown; recorded?: unknown; hideRecorded?: unknown; custom?: unknown; langsChosen?: unknown } | null
    const wall = readPreset(saved)
    if (typeof saved?.volume === 'number' && saved.volume >= 0 && saved.volume <= 1) s.volume = saved.volume
    s.channelVolumes = saved?.channelVolumes === true
    s.volumes = Object.fromEntries(Object.entries(saved?.volumes ?? {}).filter(([, v]) => typeof v === 'number' && v >= 0 && v <= 1))
    s.multiSound = saved?.multiSound === true
    s.outline = saved?.outline !== false
    s.recorded = saved?.recorded !== false
    s.hideRecorded = saved?.hideRecorded === true
    this.#langsChosen = saved?.langsChosen === true
    const shared = decodePreset(location.hash, [lang], count, tabCount()) ?? readPreset(this.boot.preset)
    if (shared) {
      this.shared = true
      return applyCommand(applyCommand(s, { type: 'loadPreset', preset: shared }, ids), { type: 'setLayout', layout: shared.layout }, ids)
    }
    if (wall) {
      s = { ...applyCommand(s, { type: 'loadPreset', preset: wall }, ids), custom: saved!.custom === true }
      if (count) s = applyCommand(s, { type: 'setCount', count }, ids)
    }
    return applyCommand(s, { type: 'setFilter', langs: this.#langsChosen ? s.langs : [lang], groups: s.groups }, ids)
  }

  state = (): WallState => this.#state
  lang = (): string => this.boot.lang
  subscribe = (listener: () => void): void => { this.#listeners.push(listener) }
  addSection = (section: Section): void => { this.sections.push(section); this.settings.render() }
  addPresetAction = (action: PresetAction): void => { this.presetActions.push(action); this.settings.render() }
  get ownNotes(): string[] { return this.#ownNotes.map(note => note()).filter(Boolean) }
  addOwnNote = (note: () => string): void => { this.#ownNotes.push(note); this.settings.render(); this.notify() }

  report = (name: string, data: Record<string, unknown> = {}): void => {
    if (!this.#reporters.length) return void (this.#reports.length < 50 && this.#reports.push([name, data]))
    for (const listener of this.#reporters) try { listener(name, data) } catch (err) { console.error(err) }
  }
  onReport = (listener: Listener): void => {
    this.#reporters.push(listener)
    for (const [name, data] of this.#reports.splice(0)) this.report(name, data)
  }

  addLink = (link: PluginLink): void => { this.links.push(link); this.settings.render() }

  t = (key: string, values: Record<string, string | number> = {}): string =>
    (this.boot.messages[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''))

  /** The channels of a list; if it is not here yet, it is fetched and everything is drawn again. */
  channels(list: string): Channel[] {
    if (!this.#lists.has(list)) {
      this.#wanted.add(list)
      this.#fetchList(list).catch(() => { if (list === this.boot.lang) this.toast(this.t('offline')) })
    }
    return this.#here(list)
  }

  /** True while the page's own list is on its way. */
  get waiting(): boolean { return this.#loading.has(this.boot.lang) }

  /** What is here of a list, without asking for the rest. */
  #here(list: string): Channel[] {
    const known = this.#lists.get(list) ?? (list === this.boot.lang ? this.boot.channels : [])
    if (!this.#named.has(known)) this.#named.set(known, localNames(known, this.boot.lang))
    return this.#named.get(known)!
  }

  /** The lists still needed to fill a wall of `count` channels. The first channels of the page's own list may do. */
  #missing(langs: string[], groups: string[], count: number): string[] {
    const enough = !groups.length && count <= this.boot.channels.length
    return channelLangs(this.boot, langs).filter(l => !this.#lists.has(l) && !(enough && l === this.boot.lang))
  }

  /** Today's channel of that id. One that is not among the first waits for the page's own list, so that not every language is asked for. */
  #find(id: string): Channel | null {
    if (this.#lists.has(this.boot.lang)) return findChannel(this, id)
    const first = this.#here(this.boot.lang).find(isChannel(id))
    if (!first) this.channels(this.boot.lang)
    return first ?? null
  }

  /** An entry that may still be found in a list that is on its way. */
  isPending = (entry: Entry | null): boolean => !!entry && this.#loading.size > 0 && !this.resolve(entry)

  /** Channel ids for new tiles: one from each language in turn, so that every chosen language gets a place. */
  #ids = (langs: string[], groups: string[]): string[] => {
    const lists = channelLangs(this.boot, langs).map(l => (l === this.boot.lang ? this.#here(l) : this.channels(l)).filter(c => !groups.length || groups.includes(c.group ?? '')))
    return [...new Set(Array.from({ length: Math.max(0, ...lists.map(l => l.length)) }, (_, i) => lists.flatMap(l => (l[i] ? [l[i].id] : []))).flat())]
  }

  /** Gets what nobody has asked for yet, one after the other, so that it is there when the user looks for a channel: the list the settings open with, its first logos, the other lists. */
  async #fetchRest(): Promise<void> {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
    const [first, ...others] = new Set([...channelLangs(this.boot, this.#state.langs), ...channelLangs(this.boot, [])])
    const get = async (list: string) => { if (!this.#lists.has(list)) await this.#fetchList(list, 'low').catch(() => {}) }
    await get(first!)
    for (const { logo } of this.#here(first!).slice(0, PART)) {
      if (logo) await new Promise(done => { Object.assign(new Image(), { fetchPriority: 'low', onload: done, onerror: done, src: logo }) })
    }
    for (const list of others) await get(list)
  }

  #fetchList(list: string, priority: RequestPriority = 'auto'): Promise<void> {
    const running = this.#loading.get(list)
    if (running) return running
    const request = fetch(`/api/channels/${list}`, { priority }).then(async res => {
      if (res.ok) this.#lists.set(list, await res.json())
      else if (res.status === 404) this.#lists.set(list, [])
      else throw new Error(String(res.status))
    }).finally(() => {
      this.#loading.delete(list)
      if (this.#lists.has(list) && this.#wanted.delete(list)) queueMicrotask(() => this.#changed())
    })
    this.#loading.set(list, request)
    return request
  }

  /** Name and addresses of an entry as they are today. Null if the channel is no longer in its list. */
  resolve = (entry: Entry | null): { name: string; logo?: string; src: string[]; youtubeFirst?: boolean } | null => {
    if (!entry) return null
    return 'id' in entry ? this.#find(entry.id) : entry
  }

  /** The only way to change the wall. Accepts anything; invalid commands are ignored. */
  run = (input: unknown): void => {
    const command = readCommand(input)
    if (!command) return console.warn('Invalid command', input)
    const missing = this.#neededFor(command)
    if (!missing.length) return this.#carryOut(command)
    Promise.all(missing.map(l => this.#fetchList(l))).then(() => this.#carryOut(command), () => (command.type === 'setFilter' ? this.toast(this.t('offline')) : this.#carryOut(command)))
  }

  /** The lists a command has to wait for. */
  #neededFor(command: Command): string[] {
    const { langs, groups, tiles } = this.#state
    if (command.type === 'setFilter') return this.#missing(command.langs, command.groups, tiles.length)
    const count = command.type === 'setCount' ? command.count : command.type === 'setLayout' ? getLayout(command.layout)!.count : 0
    return count > tiles.length ? this.#missing(langs, groups, count).filter(l => l === this.boot.lang) : []
  }

  #carryOut(command: Command): void {
    if (command.type === 'setFilter' && command.langs.join() !== this.#state.langs.join()) this.#langsChosen = true
    if (command.type === 'loadPreset') this.#langsChosen = true
    if (command.type === 'setSource') return this.wall.setSource(command.tile, command.index), this.notify(), this.report(command.type, command)
    if (command.type === 'setQuality') return this.wall.choose(command.tile, command.choice), this.notify(), this.report(command.type, command)
    if (command.type === 'setRate') return this.wall.setRate(command.tile, command.rate), this.notify(), this.report(command.type, command)
    if (command.type === 'setCaptions') return this.wall.setCaptions(command.tile, command.on), this.notify(), this.report(command.type, command)
    if (command.type === 'goLive') {
      this.run({ type: 'setPaused', tile: command.tile, paused: false })
      return this.wall.goLive(command.tile)
    }
    const before = this.#state
    if (command.type === 'reset') {
      this.#langsChosen = false
      const clean = this.#defaults(null, Math.max(...before.tiles.map(x => x.key))) // new keys: the players start afresh too
      this.#state = applyCommand(clean, { type: 'setFilter', langs: clean.langs, groups: [] }, this.#ids)
    } else this.#state = applyCommand(before, command, this.#ids)
    if (this.#state === before) return
    this.#changed()
    this.#save()
    this.report(command.type, command)
  }

  #changed(): void {
    // From here on a channel has the id it has today, whatever a saved wall or a link called it.
    const volumes = { ...this.#state.volumes }
    const tiles = this.#state.tiles.map(x => {
      if (!x.entry || !('id' in x.entry)) return x
      const old = x.entry.id
      const id = this.#find(old)?.id
      if (!id || id === old) return x
      if (old in volumes) volumes[id] ??= volumes[old]!
      return { ...x, entry: { id } }
    })
    if (tiles.some((x, i) => x !== this.#state.tiles[i])) this.#state = { ...this.#state, tiles, volumes }
    this.wall.render()
    this.settings.render()
    this.#drawToolbar()
    this.notify()
  }

  /** Tells plugins that something changed; many changes at the same moment make one call. */
  notify = (): void => {
    if (this.#notifying) return
    this.#notifying = true
    queueMicrotask(() => {
      this.#notifying = false
      markFailed(this.statuses())
      for (const listener of this.#listeners) {
        try { listener() } catch (err) { console.error(err) }
      }
    })
  }

  statuses = (): Record<number, Status> => this.wall.statuses()
  playback = (): Record<number, Playback> => this.wall.playback()
  select = (key: number | null): void => this.wall.select(key)
  addTool = (tool: Tool): void => { this.#tools.push(tool); this.#toolbarLook = ''; this.#drawToolbar() }

  /** Sound and full screen for the whole wall, plugin buttons, language, settings. */
  #drawToolbar(): void {
    const { t } = this
    const { audio, volume } = this.#state
    if (audio.length && audio !== this.#lastAudio) {
      this.#lastAudio = audio
      save('sound', audio.map(key => this.#state.tiles.findIndex(x => x.key === key))) // keys are new after a reload
    }
    const slider = this.#toolbar.querySelector('input')
    if (slider && !slider.matches(':active')) { slider.value = String(volume); paintRange(slider) }
    const look = JSON.stringify([audio.length > 0, !!document.fullscreenElement, canFullscreen(), this.boot.lang])
    if (look === this.#toolbarLook) return
    this.#toolbarLook = look
    const focused = this.#toolbar.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined
    const full = !!document.fullscreenElement
    const range = h('input', { type: 'range', class: 'volume', min: 0, max: 1, step: 0.05, 'aria-label': t('volume'), title: t('volume'), oninput: () => { paintRange(range); this.run({ type: 'setVolume', value: Number(range.value) }) } })
    range.value = String(volume)
    paintRange(range)
    const label = `${t('language')}: ${this.boot.langs.find(l => l.code === this.boot.lang)!.name}`
    const lang = iconButton('language', label, () => {
      const { left, bottom } = lang.getBoundingClientRect()
      this.barMenu = openMenu(t('language'), langLinks(this), { x: left, y: bottom + 8 }, lang)
    }, { 'aria-haspopup': 'menu', 'data-k': 'lang' })
    this.#toolbar.replaceChildren(
      iconButton(audio.length ? 'sound' : 'muted', t(!audio.length ? 'sound.on.do' : 'mute.all'), this.toggleSound, { 'data-k': 'mute' }), range, lang,
      ...this.#tools.map((x, i) => iconButton(x.icon, x.label(), () => x.run(), { 'data-k': `tool${i}` })),
      this.settings.button,
      canFullscreen() ? iconButton(full ? 'min' : 'max', t(full ? 'fullscreen.exit' : 'fullscreen'), this.toggleFullscreen, { 'data-k': 'full' }) : '')
    if (focused) this.#toolbar.querySelector<HTMLElement>(`[data-k=${focused}]`)?.focus()
  }

  toggleSound = (): void => {
    const { audio, tiles } = this.#state
    if (audio.length) return this.run({ type: 'setAudio', tile: null })
    const usable = tiles.filter(x => x.entry).map(x => x.key)
    const had = this.#lastAudio.filter(key => usable.includes(key))
    for (const tile of had.length ? had : usable.slice(0, 1)) this.run({ type: 'setAudio', tile })
  }

  toggleFullscreen = (): void => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    else document.documentElement.requestFullscreen().catch(() => {})
  }

  /** Explains the gestures once; nothing on the wall would reveal them. */
  #hint(): void {
    if (load('hinted') || !this.#state.tiles.some(x => x.entry)) return
    const card = h('aside', { id: 'hint' }, icon('sound'), h('p', {}, this.t('about.how')),
      h('button', { type: 'button', onclick: () => { save('hinted', true); card.remove() } }, this.t('hint.ok')))
    document.body.append(card)
  }

  preset(name = ''): Preset {
    const { langs, groups, layout, tiles } = this.#state
    return { name, langs, groups, layout, entries: tiles.map(t => t.entry) }
  }

  /** The part of the address that holds a shared preset. */
  #hash(): string {
    return this.shared ? '#' + encodePreset(this.preset((decodePreset(location.hash) ?? this.boot.preset)?.name)) : ''
  }

  #save(): void {
    const hash = this.#hash()
    // A plugin's page keeps its short address until its wall is changed.
    if (this.shared && this.boot.preset && hash === '#' + encodePreset(this.boot.preset)) return
    if (this.shared) try { sessionStorage.setItem('multitv.count', String(this.#state.tiles.length)) } catch { /* only helps to read edited addresses */ }
    const { custom, volume, channelVolumes, volumes, multiSound, outline, recorded, hideRecorded, tiles } = this.#state
    if (!this.shared) save('wall', { ...this.preset(), custom, volume, channelVolumes, volumes, multiSound, outline, recorded, hideRecorded, langsChosen: this.#langsChosen })
    const path = `/${this.boot.lang}/${tiles.length}`
    if (this.boot.preset || tiles.length !== (this.boot.count ?? tiles.length)) this.#openPage(path + hash)
    else if (new URL(hash, location.href).hash !== location.hash) history.replaceState(null, '', location.pathname + location.search + hash)
  }

  shareUrl(p: Preset): string {
    return `${location.origin}/${this.boot.lang}/${p.entries.length}#${encodePreset(p)}`
  }

  savePreset(name: string, shared = false): void {
    const preset = this.preset()
    this.setPresets([...this.presets.filter(p => p.name !== name), { ...preset, name }])
    this.toast(this.t('preset.saved', { name }))
    this.report('savePreset', { shared })
  }

  setPresets(presets: Preset[]): void {
    this.presets = presets
    save('presets', presets)
    this.settings.render()
    this.notify()
  }

  setOwn(own: OwnStream[]): void {
    this.own = own
    save('own', own)
    this.settings.render()
    this.notify()
  }

  /** Makes a shared preset the user's own. */
  keepShared(): void {
    const name = (decodePreset(location.hash) ?? this.boot.preset)?.name || this.t('preset.shared')
    this.shared = false
    this.#save()
    this.savePreset(name, true)
  }

  /** Takes texts and addresses from another page of the site without leaving this one, so that streams keep playing. */
  async #openPage(path: string): Promise<boolean> {
    const turn = ++this.#navigation
    const lang = path.slice(1, 3)
    const { count } = this.boot
    this.boot.count = Number(path.split('#')[0]!.split('/')[2]) || null
    history.replaceState(null, '', path)
    delete this.boot.preset // from here on the address has it
    try {
      const res = await fetch(path.split('#')[0]!)
      if (!res.ok) throw new Error(String(res.status))
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html')
      if (turn !== this.#navigation) return false
      this.boot = readBoot(doc)
      this.#named = new WeakMap()
      if (!this.boot.more) this.#lists.set(this.boot.lang, this.boot.channels)
      document.title = doc.title
      document.getElementById('intro')!.replaceWith(doc.getElementById('intro')!)
      document.documentElement.lang = this.boot.lang
      document.documentElement.dir = doc.documentElement.dir
      return true
    } catch {
      if (turn === this.#navigation && lang !== this.boot.lang) {
        this.boot.count = count
        history.replaceState(null, '', `/${this.boot.lang}/${this.#state.tiles.length}${location.hash}`)
        this.toast(this.t('offline'))
      }
      return false
    }
  }

  async setLang(lang: string): Promise<void> {
    const from = this.boot.lang
    document.cookie = `lang=${lang}; path=/; max-age=31536000; samesite=lax` // at once: the user may leave before the page is here
    if (lang === this.boot.lang || !await this.#openPage(`/${lang}/${this.#state.tiles.length}${this.#hash()}`)) return
    this.report('setLang', { lang, from })
    if (this.#langsChosen) return this.#changed()
    await Promise.all(this.#missing([lang], this.#state.groups, this.#state.tiles.length).map(l => this.#fetchList(l))).catch(() => {})
    if (lang !== this.boot.lang) return // changed again meanwhile
    const before = this.#state
    this.#state = applyCommand(before, { type: 'setFilter', langs: [lang], groups: before.groups }, this.#ids)
    this.#changed()
    this.#save()
    if (before.custom && before.langs.join() !== lang && this.boot.channels.length) {
      this.toast(this.t('list.offer'), { label: this.t('list.use'), run: () => this.run({ type: 'setFilter', langs: [lang], groups: this.#state.groups, reset: true }) })
    }
  }

  toggleMax = (key: number): void => {
    const on = this.#state.max !== key
    this.run({ type: 'maximize', tile: on ? key : null })
    if (on && !document.fullscreenElement) {
      // Not available on iPhone and without a click; the tile still fills the window.
      document.documentElement.requestFullscreen?.().then(() => { this.#fullscreen = true }, () => {})
    } else if (!on && this.#fullscreen) document.exitFullscreen().catch(() => {})
  }

  chooseChannel = (key: number): void => {
    if (this.#state.max !== null) this.toggleMax(this.#state.max)
    this.settings.open('channels', key)
  }

  toast = (text: string, action?: { label: string; run(): void }): void => {
    const el = h('div', { class: 'toast' }, h('span', {}, text),
      action && h('button', { type: 'button', onclick: () => { el.remove(); action.run() } }, action.label))
    document.getElementById('toasts')!.replaceChildren(el)
    setTimeout(() => el.remove(), 8000)
  }

  #listen(): void {
    let timer = 0
    const awake = () => {
      document.body.classList.add('awake')
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        document.body.classList.remove('awake')
        if (!this.barMenu?.matches(':popover-open')) return
        this.barMenu.hidePopover()
        ;(document.activeElement as HTMLElement).blur() // the focus returns to the bar, which would keep it visible
      }, 3000)
    }
    for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, awake)
    awake()
    addEventListener('hashchange', () => {
      const link = decodePreset(location.hash)
      if (link) try { sessionStorage.setItem(FOLLOWED, '') } catch { /* see isOpening */ }
      if (this.shared || link) location.reload()
    })
    filled.addEventListener('change', () => this.#drawToolbar())
    document.addEventListener('fullscreenchange', () => {
      this.#drawToolbar()
      if (document.fullscreenElement) return this.report('fullscreen')
      this.#fullscreen = false
      if (this.#state.max !== null) this.run({ type: 'maximize', tile: null })
    })
    document.addEventListener('click', e => {
      const link = (e.target as Element).closest('a')
      const page = /^\/([a-z]{2})(?:\/(\d+))?$/.exec(link?.getAttribute('href') ?? '')
      if (!page || e.ctrlKey || e.metaKey || e.shiftKey || !this.boot.langs.some(l => l.code === page[1])) return
      e.preventDefault()
      if (page[2] && Number(page[2]) !== this.#state.tiles.length) this.run({ type: 'setCount', count: Number(page[2]) })
      if (page[1] !== this.boot.lang) void this.setLang(page[1]!)
    })
    document.addEventListener('keydown', e => this.#key(e))
  }

  #key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement
    // The browser's own full screen could not be left with our buttons.
    if (e.key === 'F11' && canFullscreen() && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)) {
      e.preventDefault()
      if (!e.repeat) this.toggleFullscreen()
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open], .menu')) return
    if (e.key === 'Escape') {
      if (this.settings.modal || this.#state.max === null) this.settings.close()
      else this.toggleMax(this.#state.max)
      return
    }
    if (target.matches('input, textarea, select')) return
    if (this.settings.modal && e.key !== '?' && e.key.toLowerCase() !== 's') return
    const { current } = this.wall
    const onWall = target === document.body || target.matches('.tile')
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (arrow && onWall) {
      e.preventDefault()
      if (this.#state.max !== null) return
      if (target === document.body) return this.wall.focus()
      const next = this.wall.neighbour(current, arrow[0]!, arrow[1]!)
      if (next === null) return
      if (e.shiftKey) this.run({ type: 'swap', a: current, b: next })
      else this.wall.focus(next)
    } else if (e.key === 'Enter' && target.matches('.tile')) {
      e.preventDefault()
      const tile = this.#state.tiles.find(t => t.key === current)
      if (tile && this.resolve(tile.entry)) this.run({ type: 'setAudio', tile: current, on: !this.#state.audio.includes(current) })
      else this.chooseChannel(current)
    } else if (e.key.toLowerCase() === 'f') this.toggleMax(this.#state.max ?? current)
    else if (e.key.toLowerCase() === 'm') this.toggleSound()
    else if (e.key.toLowerCase() === 's') this.settings.toggle()
    else if (e.key === '?') this.settings.showShortcuts()
  }
}

new App()
