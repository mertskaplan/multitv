import { getLayout, isCount, layoutsFor, MAX_COUNT } from './layouts.ts'
import { GROUPS, isChannelId, parseSource } from './sources.ts'

/** What a tile shows: a channel of a list (by permanent id, so that new addresses reach old presets) or the user's own stream. */
export type Entry = { id: string } | OwnStream
export interface OwnStream { name: string; src: string[] }
/** `langs` and `groups` choose the channels that fill new tiles; an empty one means all. */
export interface Preset { name: string; langs: string[]; groups: string[]; layout: string; entries: (Entry | null)[] }

export const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
export const isList = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{2}$/.test(v)

const distinct = (v: unknown, ok: (x: unknown) => boolean): v is string[] =>
  Array.isArray(v) && v.length <= 32 && v.every(ok) && new Set(v).size === v.length
/** Channel languages of a filter, or undefined if invalid. */
export const readLangs = (v: unknown): string[] | undefined => (distinct(v, isList) ? [...v] : undefined)
/** Groups of a filter, or undefined if invalid. */
export const readGroups = (v: unknown): string[] | undefined => (distinct(v, x => GROUPS.includes(x as string)) ? [...v] : undefined)

/** Returns a clean copy of an entry that came from outside, or undefined if it is invalid. */
export function readEntry(v: unknown): Entry | null | undefined {
  if (v === null) return null
  if (typeof v !== 'object') return undefined
  const { id, name, src } = v as Record<string, unknown>
  if (typeof id === 'string') {
    const bare = id.replace(/^[a-z]{2}\//, '') // walls and links from before ids were the same in every language: "tr/ntv"
    return isChannelId(bare) ? { id: bare } : undefined
  }
  if (!isText(name, 100) || !Array.isArray(src) || src.length < 1 || src.length > 10) return undefined
  return src.every(s => isText(s, 2000) && parseSource(s)) ? { name, src: [...src] } : undefined
}

/** The user's own streams from the storage or another device, without the invalid ones. */
export const readOwn = (v: unknown): OwnStream[] =>
  Array.isArray(v) ? v.map(readEntry).filter(e => !!e && 'src' in e) : []

export function readPreset(v: unknown): Preset | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const { name, list, layout, entries, ...filter } = v as Record<string, unknown>
  // Presets from before 3.1 have one `list` instead of `langs` and `groups`.
  const langs = isList(list) ? [list] : readLangs(filter.langs)
  const groups = isList(list) ? [] : readGroups(filter.groups)
  if (typeof name !== 'string' || name.length > 100 || !langs || !groups || typeof layout !== 'string' || !Array.isArray(entries)) return undefined
  const clean = entries.map(readEntry)
  if (getLayout(layout)?.count !== clean.length || clean.includes(undefined)) return undefined
  return { name, langs, groups, layout, entries: clean as (Entry | null)[] }
}

/** Letters and digits of every script stay readable; the rest is written as %XX unless it is in `keep`. */
const escape = (s: string, keep = '') => s.toWellFormed().replace(/[^\p{L}\p{M}\p{N}_.~]/gu, c => (keep.includes(c) ? c
  : encodeURIComponent(c).replace(/^[^%]$/, x => '%' + x.charCodeAt(0).toString(16).toUpperCase())))
const escapeName = (s: string) => escape(s).replace(/%20/g, '-')
const readName = (s: string) => decodeURIComponent(s.replace(/-/g, ' '))

/**
 * The part of a shared address after `#`, which browsers never send to the server: `name@layout:channel+channel`.
 * A channel is an id, `-` for an empty tile, or `name=address,address` for the user's own stream. `langs` and `groups` are left out.
 */
export function encodePreset(p: Preset): string {
  const entries = p.entries.map(e => (e === null ? '-' : 'id' in e ? e.id : `${escapeName(e.name)}=${e.src.map(s => escape(s, ':/?=&@;-')).join(',')}`))
  return `${p.name && escapeName(p.name) + '@'}${p.layout}:${entries.join('+')}`
}

/** One channel of a shared address; undefined if it is invalid. */
function decodeEntry(e: string): Entry | null | undefined {
  if (!e || e === '-') return null
  const at = e.indexOf('=')
  try {
    return readEntry(at < 0 ? { id: e } : { name: readName(e.slice(0, at)), src: e.slice(at + 1).split(',').map(s => decodeURIComponent(s)) })
  } catch { return undefined }
}

/**
 * `langs`: the channel languages for addresses that do not have them.
 * People edit addresses by hand, and the number of channels is in three places: the layout, the path (`count`) and the list.
 * If they differ, the edited one counts: the one that is not `before`, the number this tab showed last, or else not what the other two say.
 * So `entries` can be shorter or longer than `layout`; the command `setLayout` fills or cuts the wall.
 */
export function decodePreset(hash: string, langs: string[] = [], count?: number | null, before?: unknown): Preset | undefined {
  try {
    const base64 = /^#?d=([\w-]+)$/.exec(hash)?.[1]
    if (base64) return decodeOld(base64)
    const [, name = '', layout, list] = /^#?(?:([^@:]*)@)?(\w+):(.*)$/.exec(hash) ?? []
    if (!layout || !list) return undefined
    const read = list.split('+').slice(0, MAX_COUNT).map(decodeEntry)
    if (read.includes(undefined) && !read.some(e => e)) return undefined
    const entries = read.map(e => e ?? null) // one mistyped channel leaves its tile empty

    const counts = [parseInt(layout), count, entries.length].filter(isCount)
    const old = counts.find(n => n === before) ?? counts.find((n, i) => counts.indexOf(n) !== i)
    const size = counts.find(n => n !== old) ?? old!
    const fits = getLayout(layout)?.count === size
    const preset = readPreset({ name: readName(name), langs, groups: [], layout: layoutsFor(entries.length)[0]!.id, entries })
    return preset && { ...preset, layout: fits ? layout : layoutsFor(size)[0]!.id }
  } catch { return undefined }
}

/** The addresses used first: JSON in Base64. */
function decodeOld(data: string): Preset | undefined {
  const bytes = Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  const parts = JSON.parse(new TextDecoder().decode(bytes))
  // Version 1 (before 3.1) had one list: [1, name, list, layout, entries].
  if (parts[0] === 1) parts.splice(2, 1, [parts[2]], [])
  else if (parts[0] !== 2) return undefined
  const [, name, langs, groups, layout, entries] = parts
  return readPreset({ name, langs, groups, layout, entries: entries.map((e: unknown) =>
    e === 0 ? null : Array.isArray(e) ? { name: e[0], src: e.slice(1) } : { id: e }) })
}
