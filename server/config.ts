import { readdirSync, readFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const VERSION: string = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8')).version

export type Messages = Record<string, string>
/** Interface texts of every language, by language code. */
export const I18N: Record<string, Messages> = Object.fromEntries(readdirSync(ROOT + 'web/i18n').sort()
  .map(file => [file.slice(0, 2), JSON.parse(readFileSync(`${ROOT}web/i18n/${file}`, 'utf8'))]))
export const LANGS = Object.keys(I18N)

export interface Config {
  baseUrl: string
  defaultLang: string
  noindex: boolean
  sourceUrl: string
  port: number
  /** From `node server/admin.ts`; without it there are no administration pages. */
  adminHash: string
  pluginsDir: string
  /** Keeps the data of all plugins in one place, a folder for each; empty: every plugin has it in its own `data/` folder. */
  dataDir: string
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const url = URL.parse(env.BASE_URL ?? '')
  if (!url || !/^https?:$/.test(url.protocol) || url.pathname !== '/') {
    throw new Error('BASE_URL must be the public address of the site without a path, e.g. https://multitv.example.com')
  }
  const defaultLang = env.DEFAULT_LANG || 'en'
  if (!LANGS.includes(defaultLang)) throw new Error(`DEFAULT_LANG must be one of: ${LANGS.join(', ')}`)
  const sourceUrl = env.SOURCE_URL || ''
  if (sourceUrl && !/^https?:$/.test(URL.parse(sourceUrl)?.protocol ?? '')) throw new Error('SOURCE_URL must be a web address')
  return {
    baseUrl: url.origin, defaultLang, sourceUrl,
    noindex: env.NOINDEX === 'true',
    port: Number(env.PORT || 3000),
    adminHash: env.ADMIN_PASSWORD_HASH || '',
    pluginsDir: env.PLUGINS_DIR || ROOT + 'plugins',
    dataDir: env.DATA_DIR || '',
  }
}

/** The language a visitor of `/` gets: the one chosen before, else the browser's, else the default. */
export function pickLang(req: IncomingMessage, defaultLang: string): string {
  const chosen = /(?:^|;\s*)lang=([a-z]{2})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
  const accepted = String(req.headers['accept-language'] ?? '').split(',')
    .map(part => ({ lang: part.trim().slice(0, 2).toLowerCase(), q: Number(/;\s*q=([\d.]+)/.exec(part)?.[1] ?? 1) }))
    .sort((a, b) => b.q - a.q).map(x => x.lang)
  return [chosen, ...accepted].find(l => l && LANGS.includes(l)) ?? defaultLang
}
