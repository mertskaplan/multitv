import { RATES } from '../../shared/commands.ts'
import type { Source } from '../../shared/sources.ts'
import { createHls } from './hls.ts'
import { createYouTube } from './youtube.ts'

export interface Position { time: number; start: number; end: number; live: boolean }

/** What each kind of stream implements. `setAudio`, `setPaused` and `setQuality` may be called before the stream is ready. */
export interface Engine {
  setAudio(muted: boolean, volume: number): void
  setPaused(paused: boolean): void
  setQuality(quality: Quality): void
  /** The pictures to choose from, best first, such as "720p". Empty if the stream leaves no choice. */
  choices(): string[]
  /** The picture on screen now, named like the choices. */
  current(): string | undefined
  /** Null: chosen by `setQuality` and the speed of the line. */
  choose(choice: string | null): void
  setRate(rate: number): void
  /** The speeds that the stream allows; missing: all. */
  rates?(): number[] | undefined
  /** Whether captions are shown; undefined if the stream has none, as far as is known. */
  captions?(): boolean | undefined
  setCaptions?(on: boolean): void
  goLive(): void
  /** Whether the picture is close to the live one. Null if that is not known (yet) or the stream is not live. */
  atLive(): boolean | null
  seek(time: number): void
  /** Null if the stream cannot be rewound. */
  position(): Position | null
  /** A number that changes as long as the picture moves. */
  progress(): number
  destroy(): void
  /** Milliseconds a stream may take to start, for players that are slow to load and report their own errors. */
  patience?: number
  /** Frames that were due so far, and those of them that the device was too slow to show. Missing: not known. */
  frames?(): { due: number; late: number }
  /** Whether the stream has not begun to load because others go first. */
  waiting?(): boolean
  /** Whether this is an ordinary video, such as a broadcast that has ended. */
  recorded?(): boolean
}
export interface EngineEvents {
  error(): void
  /** The browser refused to play with sound until the page is clicked; the stream goes on muted. */
  blocked(): void
}
/** `high`: as sharp as the screen, whatever the size of the tile; `low`: as little data as possible. */
export type Quality = 'low' | 'auto' | 'high'
export interface EngineStart { muted: boolean; volume: number; paused: boolean; quality: Quality; choice: string | null; rate: number; captions: boolean }

const ENGINES = { hls: createHls, youtube: createYouTube }
const STALL = 10_000
const RETRY = 15_000
const MAX_RETRY = 300_000

/** What can be chosen for a stream now; an empty list means nothing. */
export interface Playback { choice: string | null; choices: string[]; current?: string; rate: number; rates: number[]; source: number; sources: Source['type'][]; captions?: boolean }
export type Status = 'empty' | 'loading' | 'playing' | 'failed'

/** Plays the first working source of a channel, whatever its kind, and keeps trying. */
export class Player {
  readonly el = document.createElement('div')
  status: Status = 'empty'
  #sources: Source[] = []
  #index = 0
  #engine: Engine | null = null
  #start: EngineStart = { muted: true, volume: 1, paused: false, quality: 'auto', choice: null, rate: 1, captions: false }
  #failures = 0
  #timer = 0
  #progress = 0
  #movedAt = 0
  #moved = false
  #checked = false
  #skipRecorded = false
  #frames = { due: 0, late: 0 }
  #onstatus: () => void
  #onblocked: () => void

  constructor(onstatus: () => void, onblocked: () => void) {
    this.el.className = 'media'
    this.#onstatus = onstatus
    this.#onblocked = onblocked
    addEventListener('online', this.#wake)
    document.addEventListener('visibilitychange', this.#wake)
  }

  /** The address that is playing, or that will be tried next. */
  get source(): Source | undefined { return this.#sources[this.#index] }

  load(sources: Source[], delay = 0): void {
    if (JSON.stringify(sources) === JSON.stringify(this.#sources)) return
    this.#sources = sources
    this.#index = 0
    this.#failures = 0
    Object.assign(this.#start, { choice: null, rate: 1, captions: false })
    this.#open(delay)
  }

  #open(delay = 0): void {
    this.#close()
    if (!this.#sources.length) return this.#set('empty')
    this.#set('loading')
    this.#timer = window.setTimeout(() => {
      const source = this.#sources[this.#index]!
      const events: EngineEvents = {
        error: () => { if (this.#engine === engine) this.#fail() },
        blocked: () => { if (this.#engine === engine) this.#onblocked() },
      }
      this.#movedAt = Date.now()
      this.#moved = false
      this.#progress = 0
      this.#checked = false
      const engine: Engine = ENGINES[source.type](this.el, source.value, { ...this.#start }, events)
      this.#engine = engine
    }, delay)
  }

  #close(): void {
    clearTimeout(this.#timer)
    const engine = this.#engine
    this.#engine = null
    engine?.destroy()
    this.el.replaceChildren()
  }

  #fail(): void {
    this.#close()
    Object.assign(this.#start, { choice: null, rate: 1 }) // they may have been too much for the line
    if (++this.#index < this.#sources.length) return this.#open()
    this.#index = 0
    this.#set('failed')
    this.#timer = window.setTimeout(() => this.#open(), Math.min(RETRY * 2 ** this.#failures++, MAX_RETRY))
  }

  /** The line or the user is back: nothing waits any longer. */
  #wake = () => {
    if (document.hidden) return
    this.#movedAt = Date.now() // a sleeping page has not noticed the time
    if (this.status === 'failed') {
      this.#failures = 0
      this.#open()
    } else if (!this.#start.paused) this.#engine?.setPaused(false) // phones pause what is out of sight
  }

  #set(status: Status): void {
    if (this.status === status) return
    this.status = status
    this.#onstatus()
  }

  /** Called every second: notices streams that start moving or stand still. */
  tick(): void {
    if (!this.#engine) return
    const progress = this.#engine.progress()
    if (progress !== this.#progress) {
      this.#progress = progress
      this.#movedAt = Date.now()
      this.#failures = 0
      // Some streams start hours behind. Only once: later it is the user who has paused or rewound.
      const atLive = this.#checked ? null : this.#engine.atLive()
      if (atLive !== null) {
        this.#checked = true
        if (!atLive) this.#engine.goLive()
      }
      this.#moved = true
      if (this.#skipRecorded && this.#engine.recorded?.()) return this.#fail()
      if (this.#start.rate > 1 && this.#engine.atLive()) this.setRate(1) // nothing is left to catch up with
      this.#set('playing')
    } else if (this.#start.paused || document.hidden || this.#engine.waiting?.()) {
      this.#movedAt = Date.now() // browsers slow hidden pages down; that is not a fault of the stream
    } else if (Date.now() - this.#movedAt > (this.#moved ? STALL : this.#engine.patience ?? STALL)) this.#fail()
  }

  setAudio(muted: boolean, volume: number): void {
    if (muted === this.#start.muted && volume === this.#start.volume) return
    Object.assign(this.#start, { muted, volume })
    this.#engine?.setAudio(muted, volume)
  }

  setPaused(paused: boolean): void {
    if (paused === this.#start.paused) return
    this.#start.paused = paused
    this.#movedAt = Date.now()
    this.#engine?.setPaused(paused)
  }

  setQuality(quality: Quality): void {
    if (quality === this.#start.quality) return
    this.#start.quality = quality
    this.#engine?.setQuality(quality)
  }

  get playback(): Playback {
    const { choice, rate } = this.#start
    return { choice, choices: this.#engine?.choices() ?? [], current: this.#engine?.current(), rate, rates: this.#rates(), source: this.#index, sources: this.#sources.length > 1 ? this.#sources.map(s => s.type) : [], captions: this.#engine?.captions?.() }
  }
  choose(choice: string | null): void {
    if (choice !== null && !this.playback.choices.includes(choice)) return
    this.#start.choice = choice
    this.#movedAt = Date.now()
    this.#engine?.choose(choice)
  }

  /** The live picture cannot be overtaken. */
  #rates(): number[] {
    if (this.status !== 'playing') return []
    const allowed = this.#engine?.rates?.() ?? RATES
    const live = this.#engine?.atLive()
    const rates = RATES.filter(r => allowed.includes(r) && !(live && r > 1))
    return rates.length > 1 ? rates : []
  }
  setRate(rate: number): void {
    this.#start.rate = rate
    this.#engine?.setRate(rate)
  }

  setCaptions(on: boolean): void {
    this.#start.captions = on
    this.#engine?.setCaptions?.(on)
  }

  /** Treats videos that are not live as broken, so that the next source is tried. */
  setSkipRecorded(skip: boolean): void {
    if (skip === this.#skipRecorded) return
    this.#skipRecorded = skip
    if (!skip && this.status === 'failed') this.#open() // the video it refused may be fine now
  }

  /** Frames since the last call; none if they say nothing about the device. */
  newFrames(): { due: number; late: number } {
    const before = this.#frames
    const { due, late } = this.#frames = this.#engine?.frames?.() ?? { due: 0, late: 0 }
    // A stream that has started again counts from zero. A fast one has more frames than the screen can show.
    return this.status !== 'playing' || this.#start.rate > 1 || due < before.due ? { due: 0, late: 0 } : { due: due - before.due, late: late - before.late }
  }

  setSource(index: number): void {
    if (!this.#sources[index]) return
    this.#index = index
    this.#open()
  }

  retry(): void { this.#open() }
  goLive(): void {
    this.setRate(1) // a slower picture would fall behind again
    this.#engine?.goLive()
  }
  get live(): boolean { return this.status === 'playing' && !this.#start.paused && this.#engine?.atLive() === true }
  get recorded(): boolean { return this.status === 'playing' && this.#engine?.recorded?.() === true }
  seek(time: number): void { this.#engine?.seek(time) }
  position(): Position | null { return this.#engine?.position() ?? null }

  destroy(): void {
    removeEventListener('online', this.#wake)
    document.removeEventListener('visibilitychange', this.#wake)
    this.#close()
  }
}
