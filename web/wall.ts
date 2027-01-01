import { channelVolume, type Tile, type WallState } from '../shared/commands.ts'
import { getLayout } from '../shared/layouts.ts'
import { playableSources } from '../shared/sources.ts'
import type { App } from './app.ts'
import { choiceButtons, choiceMenus, menuItem as item, onMenu, openMenu } from './menu.ts'
import { canFullscreen, draggable, h, icon, iconButton, keyAt, markDrop, nearest, paintRange } from './dom.ts'
import { type Playback, Player, type Quality, type Status } from './player/player.ts'

const DOUBLE_CLICK = 250
const START_GAP = 150
/** The device is too slow if in two checks in a row (seconds) more than this part of the frames came too late. */
const CHECK = 5
const TOO_LATE = 0.25
/** Checks to skip after a change, until it can be seen whether it was enough. */
const SETTLE = 2

/** Phones do not get more data than they show. */
const roomy = matchMedia('(min-width: 961px), (min-width: 601px) and (hover: hover)')
const mayPrepare = (): boolean => {
  const { connection } = navigator as { connection?: { saveData?: boolean; type?: string } }
  return roomy.matches && !connection?.saveData && connection?.type !== 'cellular'
}

class TileView {
  readonly el: HTMLDivElement
  readonly player: Player
  visible = true
  /** Gets less than its size asks for, because the device is too slow. */
  eased = false
  #app: App
  #tile: Tile
  #cover = h('div', { class: 'cover' })
  #recorded = h('div', { class: 'recorded' })
  #bar = h('div', { class: 'bar' })
  #seek: HTMLInputElement
  #volume: HTMLInputElement
  #look = ''
  #playback = ''
  #hide = 0

  constructor(app: App, tile: Tile) {
    this.#app = app
    this.#tile = tile
    this.player = new Player(() => { this.draw(); app.notify() }, () => {
      app.refused++
      if (app.state().audio.includes(tile.key)) app.run({ type: 'setAudio', tile: tile.key, on: false })
      app.toast(app.t('sound.blocked'))
    })
    this.#seek = h('input', { type: 'range', class: 'seek', min: 0, max: 1, step: 'any', oninput: () => paintRange(this.#seek), onchange: () => this.player.seek(Number(this.#seek.value)) })
    this.#volume = h('input', { type: 'range', class: 'volume', min: 0, max: 1, step: 0.05, 'data-k': 'volume', oninput: () => { paintRange(this.#volume); app.run({ type: 'setVolume', tile: tile.key, value: Number(this.#volume.value) }) } })
    const overlay = h('div', { class: 'overlay' })
    this.el = h('div', { class: 'tile', role: 'group', tabindex: -1, 'data-key': tile.key, onpointermove: () => this.show(), onfocusin: () => this.show() },
      this.player.el, overlay, this.#recorded, this.#cover, this.#bar)
    this.#clicks(overlay)
    draggable(overlay, {
      start: () => {
        if (app.state().max !== null) return false
        this.el.classList.add('dragging')
      },
      move: (x, y, dx, dy) => {
        this.el.style.transform = `translate(${dx}px, ${dy}px)`
        markDrop(this.#target(x, y))
      },
      drop: (x, y) => {
        const b = this.#target(x, y)
        if (b !== null) app.run({ type: 'swap', a: tile.key, b })
      },
      end: () => {
        this.el.classList.remove('dragging')
        this.el.style.transform = ''
        markDrop(null)
      },
    })
  }

  /** The tile under the pointer, except this one, which is being dragged. */
  #target(x: number, y: number): number | null {
    this.el.style.visibility = 'hidden'
    const key = keyAt(x, y)
    this.el.style.visibility = ''
    return key === this.#tile.key ? null : key
  }

  /** One click: sound. Two clicks: full screen. Muting waits, so that a double click does not interrupt the sound. */
  #clicks(overlay: HTMLElement): void {
    let last = -Infinity
    let timer = 0
    overlay.addEventListener('click', () => {
      const { key, entry } = this.#tile
      this.show()
      if (!this.#app.resolve(entry)) return this.#app.chooseChannel(key)
      if (performance.now() - last < DOUBLE_CLICK) {
        last = -Infinity
        clearTimeout(timer)
        return this.#app.toggleMax(key)
      }
      last = performance.now()
      if (!this.#app.state().audio.includes(key)) this.#app.run({ type: 'setAudio', tile: key })
      else timer = window.setTimeout(() => this.#app.run({ type: 'setAudio', tile: key, on: false }), DOUBLE_CLICK)
    })
  }

  show(): void {
    this.el.classList.add('show')
    clearTimeout(this.#hide)
    this.#hide = window.setTimeout(() => this.el.classList.remove('show'), 3000)
  }

  update(tile: Tile, delay: number): void {
    const s = this.#app.state()
    const audio = s.audio.includes(tile.key)
    this.#tile = tile
    const own = channelVolume(s, tile.entry)
    this.player.setAudio(!audio, s.channelVolumes ? s.volume * own : s.volume)
    if (!this.#volume.matches(':active')) { this.#volume.value = String(own); paintRange(this.#volume) }
    this.player.setPaused(tile.paused)
    this.player.setQuality(this.#quality(s))
    this.player.setSkipRecorded(s.hideRecorded)
    const channel = this.#app.resolve(tile.entry)
    this.player.load(playableSources(channel?.src ?? [], location.protocol === 'https:', channel?.youtubeFirst), delay)
    this.el.classList.toggle('audio', audio)
    this.el.classList.toggle('max', s.max === tile.key)
    this.draw()
  }

  /** The channel that got the sound last is the one most likely to be made full screen, so it is sharp beforehand. */
  #quality({ max, audio }: WallState): Quality {
    const { key } = this.#tile
    const quality = max !== null ? (max === key ? 'high' : 'low') : audio.at(-1) === key && mayPrepare() ? 'high' : 'auto'
    return !this.eased ? quality : quality === 'high' ? 'auto' : 'low'
  }

  /** Rebuilds name, logo and buttons if something they show has changed. */
  draw(): void {
    const { t, state, run, resolve } = this.#app
    const { key, paused, entry } = this.#tile
    const s = state()
    const audio = s.audio.includes(key)
    const channel = resolve(entry)
    const { status, playback: { choices, rates, sources, captions } } = this.player
    const pending = this.#app.isPending(entry)
    const recorded = s.recorded && this.player.recorded
    const look = JSON.stringify([pending, channel?.name, channel?.logo, status, recorded, sources, choices.length, rates.length > 0, captions, paused, audio, s.channelVolumes, s.max === key, this.#app.lang()])
    if (look === this.#look) return
    this.#look = look
    const name = channel?.name ?? t('tile.empty')
    this.el.setAttribute('aria-label', [name, audio && t('sound.on'), status === 'failed' && t('tile.failed'), recorded && t('tile.recorded')].filter(Boolean).join(', '))
    this.#recorded.hidden = !recorded
    this.#recorded.textContent = t('tile.recorded')
    this.#cover.hidden = status === 'playing'
    this.#cover.classList.toggle('loading', status === 'loading' || pending)
    this.#cover.replaceChildren(...(channel
      ? [channel.logo ? h('img', { src: channel.logo, alt: '' }) : '', h('span', {}, channel.name), h('small', {}, t(status === 'failed' ? 'tile.failed' : 'tile.loading')),
          status === 'failed' ? h('div', { class: 'row' },
            h('button', { type: 'button', onclick: () => this.player.retry() }, t('retry')),
            h('button', { type: 'button', onclick: () => this.#app.chooseChannel(key) }, t('channel.change'))) : '']
      : pending ? [h('small', {}, t('tile.loading'))] : [icon('plus'), h('span', {}, t('tile.choose'))]))

    const focused = this.#bar.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined
    this.#seek.setAttribute('aria-label', t('seek'))
    this.#volume.title = t('volume')
    this.#volume.setAttribute('aria-label', t('volume'))
    this.#bar.replaceChildren(...(channel ? [
      iconButton(audio ? 'sound' : 'muted', t(audio ? 'sound.off' : 'sound.on.do'), () => run({ type: 'setAudio', tile: key, on: !audio }), { 'data-k': 'sound' }),
      s.channelVolumes ? this.#volume : '',
      iconButton(paused ? 'play' : 'pause', t(paused ? 'play' : 'pause'), () => run({ type: 'setPaused', tile: key, paused: !paused }), { 'data-k': 'pause' }),
      iconButton('live', t('live'), () => run({ type: 'goLive', tile: key }), { 'data-k': 'live', 'aria-pressed': this.player.live }),
      h('span', { class: 'name' }, name), this.#seek,
      ...choiceButtons(this.#app, key, () => this.player.playback, menu => { this.#app.barMenu = menu }),
      iconButton('change', t('channel.change'), () => this.#app.chooseChannel(key), { 'data-k': 'change' }),
      iconButton(s.max === key ? 'min' : 'max', t(s.max === key ? 'fullscreen.exit' : 'fullscreen'), () => this.#app.toggleMax(key), { 'data-k': 'max' }),
    ] : []))
    if (focused) this.#bar.querySelector<HTMLElement>(`[data-k=${focused}]`)?.focus()
    this.#showPicture()
  }

  /** Writes the present picture beside its button (style.css), without drawing the bar again under the pointer. */
  #showPicture(): void {
    const button = this.#bar.querySelector<HTMLElement>('[data-k=quality]')
    if (!button) return
    const { current = '' } = this.player.playback
    button.dataset.now = current
    button.title = [this.#app.t('quality'), current].filter(Boolean).join(': ')
    button.setAttribute('aria-label', button.title)
  }

  tick(): void {
    this.player.tick()
    this.draw() // whether a video is live is only known once it plays
    const playback = JSON.stringify(this.player.playback)
    if (playback !== this.#playback) this.#app.notify()
    this.#playback = playback
    this.#showPicture()
    this.#bar.querySelector('[data-k=live]')?.setAttribute('aria-pressed', String(this.player.live))
    const p = this.player.position()
    this.#seek.hidden = !p
    if (!p || this.#seek.matches(':active')) return
    this.#seek.min = String(p.start)
    this.#seek.max = String(p.end)
    this.#seek.value = String(p.time)
    paintRange(this.#seek)
  }

  destroy(): void {
    clearTimeout(this.#hide)
    this.player.destroy()
    this.el.remove()
  }
}

export class Wall {
  #app: App
  #el: HTMLElement
  #views = new Map<number, TileView>()
  #current = 0
  #seconds = 0
  #slow = 0
  #layout = ''

  constructor(app: App, el: HTMLElement) {
    this.#app = app
    this.#el = el
    setInterval(() => {
      this.#views.forEach(v => v.tick())
      if (++this.#seconds % CHECK === 0) this.#ease()
    }, 1000)
    onMenu(el.parentElement!, e => this.#openMenu(e))
    el.addEventListener('focusin', e => this.#focusable(Number((e.target as Element).closest<HTMLElement>('.tile')?.dataset.key)))
  }

  /** Lowers the quality step by step while the device cannot keep up: half of the muted channels first, the largest before the others. */
  #ease(): void {
    const { max, audio } = this.#app.state()
    let [due, late] = [0, 0]
    for (const [key, { player, visible }] of this.#views) {
      const frames = player.newFrames()
      if (max === null ? !visible : max !== key) continue // nobody sees them, so the browser may skip them
      due += frames.due
      late += frames.late
    }
    if (this.#slow < 0) return void this.#slow++
    this.#slow = !document.hidden && late > due * TOO_LATE ? this.#slow + 1 : 0
    if (this.#slow < 2) return
    const able = [...this.#views].filter(([key, { eased, player }]) => !eased && (max === null || max === key) && player.playback.choice === null && player.playback.choices.length)
    const muted = able.filter(([key]) => !audio.includes(key)).sort(([, a], [, b]) => b.el.clientWidth - a.el.clientWidth)
    const next = muted.length ? muted.slice(0, Math.ceil(muted.length / 2)) : able
    for (const [, view] of next) view.eased = true
    this.#slow = -SETTLE
    if (!next.length) return
    this.render()
    for (const [, view] of next) view.player.choose(null) // replaces what is loaded ahead
  }

  #openMenu(e: PointerEvent): void {
    const app = this.#app
    const { t, run } = app
    const { tiles, audio, max } = app.state()
    const tile = tiles.find(x => x.key === Number((e.target as Element).closest<HTMLElement>('.tile')?.dataset.key))
    const at = { x: e.clientX, y: e.clientY }
    const wall = [
      item('save', t('preset.save'), () => app.settings.askPresetName(), { 'data-k': 'save' }),
      item('share', t('preset.share.current'), () => void app.settings.share(app.preset()), { 'data-k': 'share' }),
    ]
    if (!tile) {
      const full = !!document.fullscreenElement
      return void openMenu('Multi TV', [
        item(audio.length ? 'sound' : 'muted', t(!audio.length ? 'sound.on.do' : 'mute.all'), app.toggleSound),
        ...(canFullscreen() ? [item(full ? 'min' : 'max', t(full ? 'fullscreen.exit' : 'fullscreen'), app.toggleFullscreen)] : []),
        ...wall,
        item('settings', t('settings'), () => app.settings.toggle()),
      ], at)
    }
    const { key, paused } = tile
    const loud = audio.includes(key)
    const channel = app.resolve(tile.entry)
    const name = channel?.name ?? t('tile.empty')
    const player = this.#views.get(key)!.player
    const video = player.source?.type === 'youtube' && player.source.value
    const remove = item('trash', channel ? t('channel.remove', { name }) : t('tile.empty.remove'), () => {
      if (max === key) app.toggleMax(key)
      run({ type: 'removeChannel', tile: key })
    }, { disabled: tiles.length < 2 })
    if (!channel) return void openMenu(name, [item('plus', t('tile.choose'), () => app.chooseChannel(key)), remove], at)
    openMenu(name, [
      item(loud ? 'sound' : 'muted', t(loud ? 'sound.off' : 'sound.on.do'), () => run({ type: 'setAudio', tile: key, on: !loud })),
      item(paused ? 'play' : 'pause', t(paused ? 'play' : 'pause'), () => run({ type: 'setPaused', tile: key, paused: !paused })),
      item('live', t('live'), () => run({ type: 'goLive', tile: key }), { 'data-k': 'live', 'aria-pressed': player.live }),
      item(max === key ? 'min' : 'max', t(max === key ? 'fullscreen.exit' : 'fullscreen'), () => app.toggleMax(key)),
      ...choiceMenus(app, key, player.playback),
      ...(video ? [h('a', { class: 'out', href: `https://www.youtube.com/watch?v=${video}`, target: '_blank', rel: 'noopener' }, icon('external'), t('youtube.open'))] : []),
      item('reload', t('reload'), () => this.#views.get(key)?.player.retry()),
      item('change', t('channel.change'), () => app.chooseChannel(key)),
      ...wall,
      remove,
    ], at)
  }

  #sight = new IntersectionObserver(entries => {
    for (const e of entries) {
      const view = this.#views.get(Number((e.target as HTMLElement).dataset.key))
      if (view) view.visible = e.isIntersecting
    }
  })

  /**
   * Tiles are only moved with styles, never in the document: moving a YouTube frame would reload it.
   */
  render(): void {
    const { tiles, layout, max, outline } = this.#app.state()
    const { grid, slots } = getLayout(layout)!
    for (const [key, view] of this.#views) {
      if (tiles.some(t => t.key === key)) continue
      this.#sight.unobserve(view.el)
      view.destroy()
      this.#views.delete(key)
    }
    // Another wall may be easier for the device.
    if (layout !== this.#layout) for (const view of this.#views.values()) view.eased = false
    this.#layout = layout
    let started = 0
    tiles.forEach((tile, i) => {
      let view = this.#views.get(tile.key)
      let delay = 0
      if (!view) {
        view = new TileView(this.#app, tile)
        this.#views.set(tile.key, view)
        this.#el.append(view.el)
        this.#sight.observe(view.el)
        delay = started++ * START_GAP // opening all streams at the same moment would overload weak devices
      }
      const { x, y, size } = slots[i]!
      const part = (n: number) => `${(n / grid) * 100}%`
      Object.assign(view.el.style, { left: part(x), top: part(y), width: part(size), height: part(size), order: i })
      view.update(tile, delay)
    })
    document.body.classList.toggle('maximized', max !== null)
    this.#el.classList.toggle('outline', outline)
    if (!this.#views.has(this.#current)) this.#focusable(tiles[0]!.key)
  }

  #focusable(key: number): void {
    if (!this.#views.has(key)) return
    this.#current = key
    for (const [k, view] of this.#views) view.el.tabIndex = k === key ? 0 : -1
  }

  get current(): number { return this.#current }

  focus(key = this.#current): void { this.#views.get(key)?.el.focus() }

  /** The nearest tile in a direction. */
  neighbour(key: number, dx: number, dy: number): number | null {
    return nearest([...this.#views.values()].map(v => v.el), this.#views.get(key)!.el, dx, dy)
  }

  /** How each tile's stream is doing, by tile key. */
  statuses(): Record<number, Status> {
    return Object.fromEntries([...this.#views].map(([key, view]) => [key, view.player.status]))
  }

  playback(): Record<number, Playback> {
    return Object.fromEntries([...this.#views].map(([key, view]) => [key, view.player.playback]))
  }

  choose(key: number, choice: string | null): void { this.#views.get(key)?.player.choose(choice) }
  setRate(key: number, rate: number): void { this.#views.get(key)?.player.setRate(rate) }
  setCaptions(key: number, on: boolean): void { this.#views.get(key)?.player.setCaptions(on) }
  setSource(key: number, index: number): void { this.#views.get(key)?.player.setSource(index) }
  goLive(key: number): void { this.#views.get(key)?.player.goLive() }

  select(key: number | null): void {
    for (const [k, view] of this.#views) view.el.classList.toggle('selected', k === key)
  }
}
