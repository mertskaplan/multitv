import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as layouts from '../shared/layouts.ts'
import * as presets from '../shared/presets.ts'
import * as sources from '../shared/sources.ts'
import { type Channel, GROUPS, isChannelId, parseSource } from '../shared/sources.ts'
import type { AdminSection } from './admin.ts'
import { type Config, I18N, LANGS, type Messages, pickLang, ROOT, VERSION } from './config.ts'

/** A page that search engines may index. `text` changes when its content does. */
export interface PageInfo { path: string; text: string }

/** A page of the wall at an address of a plugin's own. */
export interface WallPage { lang: string; title: string; description: string; preset: presets.Preset }

export interface JsonFile<T> { data: T; save(): void }
function jsonFile<T>(path: string, start: T): JsonFile<T> {
  let data = start
  if (existsSync(path)) try { data = JSON.parse(readFileSync(path, 'utf8')) } catch (err) { throw new Error(`${path} is damaged; repair it or remove it: ${err}`) }
  return {
    data,
    save() {
      writeFileSync(`${path}.new`, JSON.stringify(this.data, null, 1), { mode: 0o600 })
      renameSync(`${path}.new`, path) // at once, so that a crash cannot leave half a file
    },
  }
}

/** Given to the function that a plugin's server file exports by default. */
export interface PluginContext {
  id: string
  config: Pick<Config, 'baseUrl' | 'defaultLang' | 'noindex'> & { languages: string[] }
  /** The plugin's own permanent folder: `data/` in its folder, which updates must not contain. */
  dataDir: string
  log(message: string): void
  /** A JSON file in `dataDir`, or `start` if there is none yet. Change `data`, then call `save`. A damaged file is an error and stays as it is. */
  file<T>(name: string, start: T): JsonFile<T>
  /** Every page search engines may index, including those of plugins; the same with NOINDEX. */
  pages(): Promise<PageInfo[]>
  /** The channels of a language from all plugins (or channels.json if none provides any), with their language prefix. */
  channels(lang: string): Promise<Channel[]>
  /** The application's texts by language. */
  texts: Record<string, Messages>
  /** The language that suits a visitor. */
  pickLang(req: IncomingMessage): string
  /** Everything in `shared/`; server files of plugins cannot import it by path. */
  shared: typeof layouts & typeof presets & typeof sources
  /** The administration sections of all plugins; `client` and `css` are addresses. */
  admins(): { id: string; title: string; client: string; css?: string; badge?: number }[]
}

/** What that function returns. */
export interface ServerPlugin {
  /** Channels of a language. Called on every page view: answer from memory, with the same array until something in it changes. */
  channels?(lang: string): Channel[] | Promise<Channel[]>
  /** Sees every request before the application. Return true if it was answered. */
  request?(req: IncomingMessage, res: ServerResponse, url: URL): boolean | Promise<boolean>
  /** Answers /api/plugins/<id>/<path>. */
  api?(req: IncomingMessage, res: ServerResponse, path: string): void | Promise<void>
  /** The wall at an address nothing else answers, e.g. `/tr/olympics`. It opens like a shared preset, with its own title and description. */
  wall?(path: string): WallPage | undefined | Promise<WallPage | undefined>
  /** Pages at `/api/plugins/<id>/admin`, behind the administrator's password. */
  admin?: AdminSection
  /** HTML for the head of a page of the wall, after the `head` file. */
  head?(page: { lang: string; count: number | null }): string
  /** Fields for the application's structured data (schema.org/WebApplication) on a page of the wall, e.g. `screenshot`. */
  schema?(page: { lang: string; count: number | null }): Record<string, unknown>
  /** Lines for robots.txt, which closes `/api/`: a plugin with pictures there opens them with `Allow:`. */
  robots?(): string
  /** The plugin's own pages that search engines may index. Do not look at `noindex` here. */
  pages?(): PageInfo[]
  /** Called when the plugin is removed or updated: stop timers here. */
  close?(): void
}

export interface Plugin extends Omit<ServerPlugin, 'head'> {
  id: string
  dir: string
  client?: string
  sw?: string
  headFile: string
  head?: ServerPlugin['head']
  signature: string
}

/** The usable part of a channel's `names`. */
function readNames(names: unknown): { names?: Record<string, string> } {
  const good = Object.entries(names && typeof names === 'object' ? names : {}).filter(([lang, name]) => LANGS.includes(lang) && typeof name === 'string' && name)
  return good.length ? { names: Object.fromEntries(good) } : {}
}

const NONE: Channel[] = []

export class Plugins {
  list: Plugin[] = []
  /** The application's own indexable pages. */
  corePages: () => Promise<PageInfo[]> = async () => []
  #config: Config
  #logged = new Set<string>()
  #checked = 0
  #running: Promise<void> | undefined

  constructor(config: Config) { this.#config = config }

  /** Writes each message once, so that a faulty plugin cannot flood the log. */
  log(message: string): void {
    if (this.#logged.has(message)) return
    if (this.#logged.size > 1000) this.#logged.clear()
    this.#logged.add(message)
    console.error(message)
  }

  /** Looks at the plugin folder again if the last look is more than `maxAge` ms old. */
  refresh(maxAge = 5000): Promise<void> {
    if (this.#running) return this.#running
    if (Date.now() - this.#checked < maxAge) return Promise.resolve()
    this.#running = this.#load().finally(() => { this.#checked = Date.now(); this.#running = undefined })
    return this.#running
  }

  async #load(): Promise<void> {
    const entries = await readdir(this.#config.pluginsDir).catch(() => [])
    const old = new Map(this.list.map(p => [p.dir, p]))
    const next: Plugin[] = []
    for (const name of entries.sort()) {
      const dir = join(this.#config.pluginsDir, name)
      if (!(await stat(join(dir, 'plugin.json')).catch(() => null))) continue
      try {
        const plugin = await this.#read(dir, old.get(dir))
        if (next.some(p => p.id === plugin.id)) throw new Error(`another plugin already uses the id "${plugin.id}"`)
        next.push(plugin)
      } catch (err) {
        this.log(`Plugin "${name}" skipped: ${err instanceof Error ? err.message : err}`)
      }
    }
    for (const p of this.list) {
      if (!next.includes(p)) this.#close(p)
    }
    this.list = next
  }

  #close(p: Plugin): void {
    const { close } = p
    p.close = undefined
    try { close?.() } catch (err) { this.log(`Plugin "${p.id}" did not close: ${err}`) }
  }

  async #read(dir: string, old?: Plugin): Promise<Plugin> {
    const text = await readFile(join(dir, 'plugin.json'), 'utf8')
    const m = JSON.parse(text)
    for (const key of ['id', 'name', 'version', 'requires']) {
      if (typeof m[key] !== 'string' || !m[key]) throw new Error(`plugin.json has no "${key}"`)
    }
    if (!/^[a-z0-9-]+$/.test(m.id)) throw new Error('"id" may contain only a-z, 0-9 and -')
    const [major, minor] = VERSION.split('.').map(Number) as [number, number]
    const [needMajor, needMinor = 0] = m.requires.split('.').map(Number)
    if (needMajor !== major || !(needMinor <= minor)) throw new Error(`requires version ${m.requires}`)

    let signature = text
    for (const key of ['server', 'client', 'sw', 'head']) {
      if (m[key] === undefined) continue
      const file = typeof m[key] === 'string' ? resolve(dir, m[key]) : ''
      if (!file.startsWith(dir + sep)) throw new Error(`"${key}" must be a file in the plugin folder`)
      signature += `|${key}:${(await stat(file)).mtimeMs}`
    }
    if (old?.signature === signature) return old
    // First of all: it may still have to write something that the new copy reads.
    if (old) this.#close(old)

    const headFile = m.head ? await readFile(join(dir, m.head), 'utf8') : ''
    let server: ServerPlugin = {}
    if (m.server) {
      const dataDir = this.#config.dataDir ? join(this.#config.dataDir, m.id) : join(dir, 'data')
      // Many plugins never write anything, so this must not stop them.
      try { mkdirSync(dataDir, { recursive: true, mode: 0o700 }) } catch (err) { this.log(`Plugin "${m.id}" cannot keep data: ${err}`) }
      // shortcut: files imported by the server file stay cached by Node, restart the server after changing those
      const url = `${pathToFileURL(join(dir, m.server))}?${encodeURIComponent(signature.slice(text.length))}`
      const { baseUrl, defaultLang, noindex } = this.#config
      server = (await (await import(url)).default({
        id: m.id, dataDir, config: { baseUrl, defaultLang, noindex, languages: LANGS },
        log: (message: string) => console.log(`[${m.id}] ${message}`),
        file: (name, start) => jsonFile(join(dataDir, name), start),
        pages: async () => [...await this.corePages(), ...this.list.flatMap(p => this.ask(p, () => p.pages?.()) ?? [])],
        channels: (lang: string) => this.channels(lang),
        texts: I18N,
        pickLang: (req: IncomingMessage) => pickLang(req, defaultLang),
        shared: { ...layouts, ...presets, ...sources },
        admins: () => this.admins(),
      } satisfies PluginContext)) ?? {}
    }
    return {
      id: m.id, dir, client: m.client, sw: m.sw, headFile, signature,
      channels: server.channels?.bind(server), request: server.request?.bind(server),
      api: server.api?.bind(server), wall: server.wall?.bind(server), admin: server.admin, head: server.head?.bind(server), schema: server.schema?.bind(server), robots: server.robots?.bind(server), pages: server.pages?.bind(server), close: server.close?.bind(server),
    }
  }

  /** Asks a plugin something; a fault in it is logged and gives undefined. */
  ask<T>(p: Plugin, question: () => T): T | undefined {
    try { return question() } catch (err) { this.log(`[${p.id}] ${err}`) }
  }

  admins(): ReturnType<PluginContext['admins']> {
    return this.list.flatMap(p => {
      if (!p.admin) return []
      const { title, client, css } = this.adminOf(p)!
      const badge = this.ask(p, () => p.admin!.badge?.())
      return [{ id: p.id, title, client, ...(css && { css }), ...(badge && { badge }) }]
    })
  }
  /** A plugin's administration section with addresses in place of file names. */
  adminOf({ id, admin }: Plugin): AdminSection | undefined {
    const at = (file: string) => `/plugins/${id}/public/${file}`
    return admin && { ...admin, client: at(admin.client), css: admin.css && at(admin.css) }
  }

  /** The channel list that comes with the application (empty in the repository); unused while a plugin provides channels. */
  channelsFile = ROOT + 'channels.json'
  #file = { mtime: NaN, lists: {} as Record<string, unknown> }

  /** A language's list in `channelsFile`, read again when the file changes. */
  #fileChannels(lang: string): Channel[] {
    try {
      const { mtimeMs } = statSync(this.channelsFile)
      if (mtimeMs !== this.#file.mtime) {
        this.#file.mtime = mtimeMs // a broken file is reported once, not on every page view
        this.#file.lists = {}
        this.#file.lists = JSON.parse(readFileSync(this.channelsFile, 'utf8')) ?? {}
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.log(`channels.json: ${err}`)
      return NONE
    }
    const list = this.#file.lists[lang]
    return Array.isArray(list) ? list : NONE
  }

  #given: Channel[][] = []
  #lists: Record<string, Channel[]> = {}

  /** The channels of every language from all plugins (or else from `channelsFile`), checked. */
  async lists(): Promise<Record<string, Channel[]>> {
    const providers = this.list.filter(p => p.channels)
    const sources = providers.length ? providers : [{ id: 'channels.json', channels: (l: string) => this.#fileChannels(l) }]
    const given: Channel[][] = []
    for (const lang of LANGS) {
      for (const p of sources) {
        try { given.push(await p.channels!(lang) ?? NONE) } catch (err) {
          given.push(NONE)
          this.log(`[${p.id}] channel list failed: ${err}`)
        }
      }
    }
    // Checking thousands of channels takes far longer than asking for them.
    if (given.length === this.#given.length && given.every((list, i) => list === this.#given[i])) return this.#lists

    /** An id is one channel in all languages: another list may repeat it only with the same addresses. */
    const known = new Map<string, string>()
    const lists: Record<string, Channel[]> = {}
    for (const [n, lang] of LANGS.entries()) {
      const channels = new Map<string, Channel>()
      for (const [i, p] of sources.entries()) {
        try {
          for (const c of given[n * sources.length + i]!) {
            const { id } = c
            const skip = (why: string) => this.log(`[${p.id}] ${why} skipped: ${lang}/${id}`)
            if (typeof id !== 'string' || !isChannelId(id) || typeof c.name !== 'string' || !c.name || !Array.isArray(c.src)) skip('invalid channel')
            else if (channels.has(id)) skip('repeated channel')
            else if (!c.src.some(s => typeof s === 'string' && parseSource(s))) skip('channel without a known source')
            else if ((known.get(id) ?? c.src.join()) !== c.src.join()) skip('channel with the id of another one')
            else {
              known.set(id, c.src.join())
              channels.set(id, {
                id, ...(Array.isArray(c.formerIds) && c.formerIds.length && { formerIds: c.formerIds.filter(x => typeof x === 'string' && isChannelId(x)) }), name: c.name, ...readNames(c.names),
                ...(c.logo ? { logo: String(c.logo) } : {}), ...(c.group && GROUPS.includes(c.group) ? { group: c.group } : {}), src: c.src.filter(s => typeof s === 'string'), ...(c.youtubeFirst === true && { youtubeFirst: true }),
              })
            }
          }
        } catch (err) {
          this.log(`[${p.id}] channel list failed: ${err}`)
        }
      }
      lists[lang] = [...channels.values()]
    }
    this.#given = given
    return this.#lists = lists
  }

  async channels(lang: string): Promise<Channel[]> {
    return (await this.lists())[lang] ?? []
  }

  /** A file that browsers may read: anything in public/, and the declared client file. */
  publicFile(id: string, path: string): string | null {
    const plugin = this.list.find(p => p.id === id)
    if (!plugin) return null
    const file = resolve(plugin.dir, path)
    const open = file.startsWith(join(plugin.dir, 'public') + sep) || (plugin.client && file === resolve(plugin.dir, plugin.client))
    return open ? file : null
  }
}
