import { getLayout, isCount, layoutsFor, MAX_COUNT } from './layouts.ts'
import { type Entry, isText, type Preset, readEntry, readGroups, readLangs, readPreset } from './presets.ts'

/** `key` identifies a tile for as long as it is on the wall, wherever it moves. */
export interface Tile { key: number; entry: Entry | null; paused: boolean }
export interface WallState {
  /** Channel languages whose channels fill new tiles; empty means all. */
  langs: string[]
  /** Channel groups that fill new tiles; empty means all. */
  groups: string[]
  layout: string
  tiles: Tile[]
  /** The channels with sound, the latest last. More than one only with `multiSound`. */
  audio: number[]
  /** A channel that gets the sound does not take it from the others. */
  multiSound: boolean
  volume: number
  /** Each channel also has a volume of its own, which is a part of `volume`. */
  channelVolumes: boolean
  /** By `volumeKey`, for every channel that ever got one; without `channelVolumes` they are kept but not used. */
  volumes: Record<string, number>
  max: number | null
  /** A line around the channel that has the sound. */
  outline: boolean
  /** A mark on videos that are not live. */
  recorded: boolean
  /** Videos that are not live count as a broken source. */
  hideRecorded: boolean
  /** The user chose the channels; changing the language must not replace them. */
  custom: boolean
}

export type Command =
  /** Gives a channel the sound; with `on: false` takes it away. Null mutes everything. */
  | { type: 'setAudio'; tile: number | null; on?: boolean }
  | { type: 'setMultiSound'; on: boolean }
  /** With `tile`, the volume of its channel. */
  | { type: 'setVolume'; value: number; tile?: number }
  | { type: 'setChannelVolumes'; on: boolean }
  | { type: 'setOutline'; on: boolean }
  | { type: 'setRecorded'; on: boolean }
  | { type: 'setHideRecorded'; on: boolean }
  | { type: 'maximize'; tile: number | null }
  | { type: 'swap'; a: number; b: number }
  | { type: 'setChannel'; tile: number; entry: Entry | null }
  /** Plays one of the addresses that `playback()` lists. */
  | { type: 'setSource'; tile: number; index: number }
  | { type: 'addChannel'; entry: Entry }
  | { type: 'removeChannel'; tile: number }
  | { type: 'setCount'; count: number }
  | { type: 'setLayout'; layout: string }
  /** `reset` replaces channels the user chose; otherwise only a wall the user has not changed is filled again. */
  | { type: 'setFilter'; langs: string[]; groups: string[]; reset?: boolean }
  | { type: 'loadPreset'; preset: Preset }
  /** Back to the wall and the settings of a first visit; the interface language, the saved presets and the own streams stay. */
  | { type: 'reset' }
  | { type: 'goLive'; tile: number }
  /** One of the pictures that `playback()` offers; null leaves it to the player. */
  | { type: 'setQuality'; tile: number; choice: string | null }
  | { type: 'setRate'; tile: number; rate: number }
  /** Only for streams whose `playback()` has `captions`. */
  | { type: 'setCaptions'; tile: number; on: boolean }
  | { type: 'setPaused'; tile: number; paused: boolean }

/** What a channel's own volume is remembered by: it stays with the channel, wherever it is shown. */
export const volumeKey = (entry: Entry): string => ('id' in entry ? entry.id : entry.src[0]!)
export const channelVolume = (s: WallState, entry: Entry | null): number => (entry && s.volumes[volumeKey(entry)]) ?? 1

/** The playback speeds on offer. */
export const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

/** Validates a command that came from outside (remote control, plugin). Returns a clean copy or null. */
export function readCommand(v: unknown): Command | null {
  if (typeof v !== 'object' || v === null) return null
  const c = v as Record<string, unknown>
  const key = (k: unknown): k is number => Number.isInteger(k)
  switch (c.type) {
    case 'setAudio':
      return c.tile === null || key(c.tile) ? { type: c.type, tile: c.tile, ...(c.on === false && { on: false }) } : null
    case 'maximize':
      return c.tile === null || key(c.tile) ? { type: c.type, tile: c.tile } : null
    case 'goLive':
    case 'removeChannel':
      return key(c.tile) ? { type: c.type, tile: c.tile } : null
    case 'setQuality':
      return key(c.tile) && (c.choice === null || isText(c.choice, 30)) ? { type: c.type, tile: c.tile, choice: c.choice } : null
    case 'setSource':
      return key(c.tile) && key(c.index) ? { type: c.type, tile: c.tile, index: c.index } : null
    case 'setRate':
      return key(c.tile) && RATES.includes(c.rate as number) ? { type: c.type, tile: c.tile, rate: c.rate as number } : null
    case 'setCaptions':
      return key(c.tile) && typeof c.on === 'boolean' ? { type: c.type, tile: c.tile, on: c.on } : null
    case 'setVolume':
      return typeof c.value === 'number' && c.value >= 0 && c.value <= 1 && (c.tile === undefined || key(c.tile)) ? { type: c.type, value: c.value, ...(c.tile !== undefined && { tile: c.tile }) } : null
    case 'setMultiSound':
    case 'setChannelVolumes':
    case 'setOutline':
    case 'setRecorded':
    case 'setHideRecorded':
      return typeof c.on === 'boolean' ? { type: c.type, on: c.on } : null
    case 'swap':
      return key(c.a) && key(c.b) ? { type: c.type, a: c.a, b: c.b } : null
    case 'setPaused':
      return key(c.tile) && typeof c.paused === 'boolean' ? { type: c.type, tile: c.tile, paused: c.paused } : null
    case 'setChannel': {
      const entry = readEntry(c.entry)
      return key(c.tile) && entry !== undefined ? { type: c.type, tile: c.tile, entry } : null
    }
    case 'addChannel': {
      const entry = readEntry(c.entry)
      return entry ? { type: c.type, entry } : null
    }
    case 'setCount':
      return isCount(c.count) ? { type: c.type, count: c.count } : null
    case 'setLayout':
      return typeof c.layout === 'string' && getLayout(c.layout) ? { type: c.type, layout: c.layout } : null
    case 'setFilter': {
      const langs = readLangs(c.langs)
      const groups = readGroups(c.groups)
      return langs && groups ? { type: c.type, langs, groups, ...(c.reset === true && { reset: true }) } : null
    }
    case 'reset':
      return { type: c.type }
    case 'loadPreset': {
      const preset = readPreset(c.preset)
      return preset ? { type: c.type, preset } : null
    }
    default:
      return null
  }
}

/**
 * The state after a command. `ids` are the channel ids of a filter, in order; they fill new tiles.
 * `setSource`, `goLive`, `setQuality`, `setRate` and `setCaptions` only concern the player and leave the state as it is.
 * So does `reset`: only the application knows its first state.
 */
export function applyCommand(s: WallState, c: Command, ids: (langs: string[], groups: string[]) => string[]): WallState {
  const has = (key: number) => s.tiles.some(t => t.key === key)
  const change = (key: number, part: Partial<Tile>) => s.tiles.map(t => (t.key === key ? { ...t, ...part } : t))
  let next = Math.max(0, ...s.tiles.map(t => t.key))
  const sound = (key: number) => (s.multiSound ? [...s.audio.filter(k => k !== key), key] : [key])
  const make = (entry: Entry | null): Tile => ({ key: ++next, entry, paused: false })

  switch (c.type) {
    case 'setAudio':
      if (c.tile === null) return { ...s, audio: [] }
      if (c.on === false) return { ...s, audio: s.audio.filter(k => k !== c.tile) }
      // While one channel fills the screen, the one that takes the sound from it also takes its place.
      return has(c.tile) ? { ...s, audio: sound(c.tile), max: s.max === null || s.multiSound ? s.max : c.tile } : s
    case 'setMultiSound':
      return { ...s, multiSound: c.on, audio: c.on ? s.audio : s.audio.slice(-1) }
    case 'setVolume': {
      if (c.tile === undefined) return { ...s, volume: c.value }
      const entry = s.tiles.find(t => t.key === c.tile)?.entry
      return entry ? { ...s, volumes: { ...s.volumes, [volumeKey(entry)]: c.value } } : s
    }
    case 'setChannelVolumes':
      return { ...s, channelVolumes: c.on }
    case 'setOutline':
      return { ...s, outline: c.on }
    case 'setRecorded':
      return { ...s, recorded: c.on }
    case 'setHideRecorded':
      return { ...s, hideRecorded: c.on }
    case 'maximize':
      if (c.tile === null) return { ...s, max: null }
      return has(c.tile) ? { ...s, max: c.tile, audio: sound(c.tile) } : s
    case 'setPaused':
      return { ...s, tiles: change(c.tile, { paused: c.paused }) }
    case 'swap': {
      const a = s.tiles.findIndex(t => t.key === c.a)
      const b = s.tiles.findIndex(t => t.key === c.b)
      if (a < 0 || b < 0 || a === b) return s
      return { ...s, custom: true, tiles: s.tiles.with(a, s.tiles[b]!).with(b, s.tiles[a]!) }
    }
    case 'setChannel':
      return has(c.tile) ? { ...s, custom: true, tiles: change(c.tile, { entry: c.entry, paused: false }) } : s
    case 'addChannel':
      return s.tiles.length < MAX_COUNT ? { ...resize(s, [...s.tiles, make(c.entry)]), custom: true } : s
    case 'removeChannel':
      return s.tiles.length > 1 && has(c.tile) ? { ...resize(s, s.tiles.filter(t => t.key !== c.tile)), custom: true } : s
    case 'setCount': {
      if (c.count === s.tiles.length) return s
      const used = new Set(s.tiles.map(t => t.entry && 'id' in t.entry && t.entry.id))
      const free = ids(s.langs, s.groups).filter(id => !used.has(id))
      const added = Array.from({ length: Math.max(0, c.count - s.tiles.length) }, (_, i) => make(free[i] ? { id: free[i] } : null))
      return resize(s, [...s.tiles, ...added].slice(0, c.count))
    }
    case 'setLayout': {
      const { count } = getLayout(c.layout)!
      return { ...applyCommand(s, { type: 'setCount', count }, ids), layout: c.layout }
    }
    case 'setFilter': {
      const filtered = { ...s, langs: c.langs, groups: c.groups }
      if (s.custom && !c.reset) return filtered
      const list = ids(c.langs, c.groups)
      return { ...filtered, custom: false, audio: [], max: null, tiles: s.tiles.map((_, i) => make(list[i] ? { id: list[i] } : null)) }
    }
    case 'loadPreset':
      return { ...s, langs: c.preset.langs, groups: c.preset.groups, layout: c.preset.layout, custom: true, audio: [], max: null, tiles: c.preset.entries.map(make) }
    default:
      return s
  }
}

function resize(s: WallState, tiles: Tile[]): WallState {
  const kept = (key: number | null) => tiles.some(t => t.key === key)
  return { ...s, tiles, layout: layoutsFor(tiles.length)[0]!.id, audio: s.audio.filter(kept), max: kept(s.max) ? s.max : null }
}
