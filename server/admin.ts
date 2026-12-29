import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'
import { type Config, I18N, pickLang } from './config.ts'
import { escapeHtml, json } from './pages.ts'

/** What a plugin offers to the administrator. The application asks for the password; nothing here is called before that. */
export interface AdminSection {
  title: string
  /** An address of its own for the page, e.g. `/notes`; `/api/plugins/<id>/admin` then leads there. */
  path?: string
  /** Files in the plugin's `public/` folder: a script whose default export draws the page into an element, and its styles. */
  client: string
  css?: string
  /** How many things wait for the administrator. */
  badge?(): number
  /** Answers to GET `admin/<name>`. */
  views: Record<string, () => unknown>
  /** Answers to POST `admin/<name>` with a JSON object. An error with a `status` (400, 404, 409 …) is shown to the administrator as it is. */
  actions: Record<string, (body: Record<string, unknown>) => unknown>
}

/** For all plugins: one sign-in opens the pages of every one of them. */
const PATH = '/api/plugins'
const SESSION = 12 * 60 * 60_000
const WINDOW = 15 * 60_000
/** Wrong passwords within the window: from one address, and from all. Behind a proxy every visitor may have the same address. */
const TRIES = { one: 5, all: 20 }
const BODY_MAX = 1024 * 1024
const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 }

const hash = (password: string, salt: Buffer, cost = COST) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password.normalize('NFKC'), salt, 32, cost, (err, key) => (err ? reject(err) : resolve(key)))
})
/** Without `$`, which Docker Compose would take for a variable. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), (await hash(password, salt)).toString('base64url')].join('.')
}
interface Stored { cost: typeof COST; salt: Buffer; key: Buffer }
function readHash(text: string): Stored | null {
  const [, N, r, p, salt, key] = /^scrypt\.(\d{4,7})\.(\d{1,2})\.(\d{1,2})\.([\w-]{16,})\.([\w-]{43})$/.exec(text) ?? []
  return key ? { cost: { N: Number(N), r: Number(r), p: Number(p), maxmem: 2 ** 27 }, salt: Buffer.from(salt!, 'base64url'), key: Buffer.from(key, 'base64url') } : null
}

/** An answer that tells the administrator what is wrong with the request. */
class Refusal extends Error {
  status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}

type Body = Record<string, unknown>

/** Answers what comes to `/api/plugins/<id>/admin`; `name` is the part after that. */
export type AdminHandler = (req: IncomingMessage, res: ServerResponse, id: string, section: AdminSection, name: string) => Promise<void>

/** Sign-in and administration pages for the sections of all plugins; null without a proper password. `log` must write each message once. */
export function createAdmin(config: Config, log: (message: string) => void): AdminHandler | null {
  const password = readHash(config.adminHash)
  if (!password) return null
  const secure = config.baseUrl.startsWith('https:')
  const sessions = new Map<string, number>()
  let failures: { from: string; at: number }[] = []

  const sessionOf = (req: IncomingMessage) => {
    const id = /(?:^|;\s*)admin=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? ''
    if ((sessions.get(id) ?? 0) > Date.now()) return id
    sessions.delete(id)
    return ''
  }
  const cookie = (id: string, seconds: number) => `admin=${id}; Path=${PATH}; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`

  async function logIn(req: IncomingMessage, res: ServerResponse, body: Body, t: (key: string) => string): Promise<void> {
    const now = Date.now()
    const from = req.socket.remoteAddress ?? ''
    failures = failures.filter(f => now - f.at < WINDOW)
    if (failures.length >= TRIES.all || failures.filter(f => f.from === from).length >= TRIES.one) throw new Refusal(t('admin.tries'), 429)
    // Counted before the slow comparison, so that many requests at once cannot slip through.
    const attempt = { from, at: now }
    failures.push(attempt)
    const given = typeof body.password === 'string' ? body.password.slice(0, 1000) : ''
    if (!timingSafeEqual(await hash(given, password!.salt, password!.cost), password!.key)) {
      console.error(`wrong administrator password (${failures.length} in 15 minutes)`)
      throw new Refusal(t('admin.wrong'), 401)
    }
    failures = failures.filter(f => f !== attempt)
    for (const [id, until] of sessions) if (until < now) sessions.delete(id)
    const id = randomBytes(32).toString('base64url')
    sessions.set(id, now + SESSION)
    res.setHeader('Set-Cookie', cookie(id, SESSION / 1000))
  }

  async function readBody(req: IncomingMessage): Promise<Body> {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Refusal('JSON expected', 415)
    const parts: Buffer[] = []
    let size = 0
    for await (const part of req as AsyncIterable<Buffer>) {
      size += part.length
      if (size > BODY_MAX) throw new Refusal('The request is too large', 413)
      parts.push(part)
    }
    let body: unknown
    try { body = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new Refusal('Invalid JSON') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal('Invalid JSON')
    return body as Body
  }

  function answer(req: IncomingMessage, res: ServerResponse, status: number, value: unknown): void {
    const zip = /\bgzip\b/.test(String(req.headers['accept-encoding']))
    const data = JSON.stringify(value ?? {})
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...(zip && { 'Content-Encoding': 'gzip' }) }).end(zip ? gzipSync(data) : data)
  }

  function page(res: ServerResponse, id: string, { title, client, css }: AdminSection, lang: string): void {
    const nonce = randomBytes(16).toString('base64')
    // Sections may use the application's player: streams from anywhere, hls.js's worker and YouTube's player; nothing else may be loaded.
    res.setHeader('Content-Security-Policy', [
      "default-src 'none'", `script-src 'self' 'nonce-${nonce}' https://www.youtube.com`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
      "connect-src 'self' https:", 'media-src blob: https:', 'worker-src blob:', 'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
      "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join('; '))
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' }).end(`<!doctype html>
<html lang="${lang}" dir="${I18N[lang]!['dir']}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title)} - Multi TV</title><link rel="icon" href="/web/img/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/web/admin.css">
<script type="importmap" nonce="${nonce}">{"imports":{"hls.js":"/vendor/hls.mjs"}}</script>
<script type="application/json" id="admin">${json({ section: { id, title, client, css }, messages: I18N[lang] })}</script>
<script type="module" src="/web/admin.ts"></script></head><body></body></html>`)
  }

  return async (req, res, id, section, name) => {
    res.setHeader('Cache-Control', 'no-store')
    const lang = pickLang(req, config.defaultLang)
    const t = (key: string) => I18N[lang]![key]!
    try {
      if (!name) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refusal('', 405)
        return page(res, id, section, lang)
      }
      if (req.method === 'GET') {
        if (!sessionOf(req)) throw new Refusal(t('admin.password'), 401)
        if (!Object.hasOwn(section.views, name)) throw new Refusal('', 404)
        return answer(req, res, 200, await section.views[name]!())
      }
      if (req.method !== 'POST') throw new Refusal('', 405)
      if (req.headers.origin !== config.baseUrl) throw new Refusal('Request from another site', 403)
      if (name === 'login') {
        await logIn(req, res, await readBody(req), t)
        return answer(req, res, 200, {})
      }
      const session = sessionOf(req)
      if (!session) throw new Refusal(t('admin.password'), 401)
      if (name === 'logout') {
        sessions.delete(session)
        res.setHeader('Set-Cookie', cookie('', 0))
        return answer(req, res, 200, {})
      }
      if (!Object.hasOwn(section.actions, name)) throw new Refusal('', 404)
      answer(req, res, 200, await section.actions[name]!(await readBody(req)))
    } catch (err) {
      const { status, message } = err as { status?: unknown; message: string }
      const known = typeof status === 'number'
      if (!known) log(`[${id}] administration: ${err}`)
      if (!res.headersSent) answer(req, res, known ? status : 500, { error: known ? message : `${t('admin.failed')} (${message})` })
    }
  }
}

/** `node server/admin.ts` asks for a password and prints the line for .env. */
if (import.meta.main) {
  const { stdin, stderr } = process
  if (!stdin.isTTY) { stderr.write('Run this command in a terminal (with Docker: -it).\n'); process.exit(1) }
  const ask = (question: string) => new Promise<string>(resolve => {
    stderr.write(question)
    stdin.setRawMode(true).setEncoding('utf8').resume()
    let typed = ''
    const read = (part: string) => {
      for (const c of part) {
        if (c === '\u0003') process.exit(130)
        if (c === '\r' || c === '\n') {
          stdin.off('data', read).setRawMode(false).pause()
          stderr.write('\n')
          return resolve(typed)
        }
        typed = c === '\u007f' || c === '\b' ? [...typed].slice(0, -1).join('') : typed + c
      }
    }
    stdin.on('data', read)
  })
  const password = await ask('Administrator password (at least 12 characters): ')
  if ([...password].length < 12) { stderr.write('The password is shorter than 12 characters.\n'); process.exit(1) }
  if (await ask('Again: ') !== password) { stderr.write('The passwords differ.\n'); process.exit(1) }
  console.log(`ADMIN_PASSWORD_HASH=${await hashPassword(password)}`)
}
