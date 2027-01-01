import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { isCount, QUICK_COUNTS } from '../shared/layouts.ts'
import { readPreset } from '../shared/presets.ts'
import { createAdmin } from './admin.ts'
import { type Config, LANGS, pickLang, readConfig, ROOT, VERSION } from './config.ts'
import { isIndexable, notFoundPage, type Page, pagePath, pageText, renderPage } from './pages.ts'
import { type Plugin, Plugins } from './plugins.ts'

const TYPES: Record<string, string> = {
  '.ts': 'text/javascript', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.xml': 'application/xml', '.m3u8': 'application/vnd.apple.mpegurl',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.m4s': 'video/iso.segment',
}

function send(req: IncomingMessage, res: ServerResponse, type: string, body: string, status = 200): void {
  const etag = `"${createHash('sha1').update(body).digest('base64url')}"`
  res.setHeader('Content-Type', `${type}; charset=utf-8`)
  res.setHeader('Vary', 'Accept-Encoding')
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache')
  if (status === 200) {
    res.setHeader('ETag', etag)
    // Proxies that compress turn the tag into a weak one (W/"…").
    if (req.headers['if-none-match']?.includes(etag)) return void res.writeHead(304).end()
  }
  const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding']))
  const data = gzip ? gzipSync(body) : Buffer.from(body)
  if (gzip) res.setHeader('Content-Encoding', 'gzip')
  res.writeHead(status, { 'Content-Length': data.length }).end(data)
}

const stripped = new Map<string, { mtime: number; code: string }>()

/** A script's source as browsers can run it. */
async function readScript(file: string): Promise<string> {
  const { mtimeMs: mtime } = await stat(file)
  const known = stripped.get(file)
  if (known?.mtime === mtime) return known.code
  const source = await readFile(file, 'utf8')
  const code = extname(file) === '.ts' ? stripTypeScriptTypes(source) : source
  stripped.set(file, { mtime, code })
  return code
}

/** Sends a file; false if there is no such file. */
async function sendFile(req: IncomingMessage, res: ServerResponse, file: string): Promise<boolean> {
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return false
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  if (type === 'text/javascript') send(req, res, type, await readScript(file))
  else if (/^text|json|xml|mpegurl/.test(type)) send(req, res, type, await readFile(file, 'utf8'))
  else {
    const etag = `"${info.size}-${info.mtimeMs}"`
    res.setHeader('ETag', etag).setHeader('Cache-Control', 'no-cache') // the ETag decides: nothing of an older version may stay in use
    if (req.headers['if-none-match']?.includes(etag)) return res.writeHead(304).end(), true
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size })
    if (req.method === 'HEAD') res.end()
    else await pipeline(createReadStream(file), res).catch(() => res.destroy()) // the visitor left
  }
  return true
}

function within(dir: string, path: string): string {
  const file = resolve(dir, path)
  return file.startsWith(dir + sep) ? file : ''
}

export function createApp(config: Config): Server {
  const plugins = new Plugins(config)
  const admin = createAdmin(config, m => plugins.log(m))
  plugins.corePages = async () => {
    const lists = await plugins.lists()
    const filled = LANGS.filter(l => lists[l]!.length)
    return LANGS.flatMap(lang => [null, ...QUICK_COUNTS].filter(count => isIndexable(filled, lang, count))
      .map(count => ({ path: pagePath(lang, count), text: pageText(lang, count, lists[lang]!) })))
  }

  async function sendWall(req: IncomingMessage, res: ServerResponse, lang: string, count: number | null, own?: Page['own']): Promise<void> {
    const lists = await plugins.lists()
    send(req, res, 'text/html', renderPage({
      config, lang, count, channels: lists[lang]!, filledLangs: LANGS.filter(l => lists[l]!.length), own,
      head: plugins.list.flatMap(p => [p.headFile, plugins.ask(p, () => p.head?.({ lang, count }))]).filter(Boolean).join('\n'),
      schema: Object.assign({}, ...plugins.list.map(p => plugins.ask(p, () => p.schema?.({ lang, count })))),
      clients: plugins.list.filter(p => p.client).map(p => `/plugins/${p.id}/${p.client}`),
    }))
  }

  async function openAdmin(req: IncomingMessage, res: ServerResponse, plugin: Plugin, name: string): Promise<void> {
    if (admin) return admin(req, res, plugin.id, plugins.adminOf(plugin)!, name)
    plugins.log(`The administration pages are off: ADMIN_PASSWORD_HASH is ${config.adminHash ? 'not a hash' : 'not set'} (see node server/admin.ts)`)
    res.writeHead(404).end()
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = URL.parse(req.url ?? '/', config.baseUrl)
    let path: string
    try { path = decodeURIComponent(url!.pathname) } catch { return void res.writeHead(400).end() }
    if (path.includes('\0')) return void res.writeHead(400).end()
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin') // YouTube refuses embeds without a referrer

    await plugins.refresh()
    for (const p of plugins.list) {
      try {
        if (await p.request?.(req, res, url!)) return
      } catch (err) {
        plugins.log(`[${p.id}] request failed: ${err}`)
        if (res.headersSent) return void res.destroy()
      }
    }

    const [, first = '', second = '', third = ''] = path.split('/')
    const rest = path.split('/').slice(3).join('/')
    const section = plugins.list.find(p => p.admin?.path === path)
    if (first === 'api' || section) res.setHeader('X-Robots-Tag', 'noindex')
    if (section) return openAdmin(req, res, section, '')
    if (first === 'api' && second === 'plugins') {
      const plugin = plugins.list.find(p => p.id === third)
      const [, , , , part, ...name] = path.split('/')
      if (plugin?.admin && part === 'admin') {
        if (admin && plugin.admin.path && !name.join('/')) return void res.writeHead(302, { Location: plugin.admin.path }).end()
        return openAdmin(req, res, plugin, name.join('/'))
      }
      if (plugin?.api) return plugin.api(req, res, path.split('/').slice(4).join('/'))
      return void res.writeHead(404).end()
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, { Allow: 'GET, HEAD' }).end()

    if (first === 'api') {
      res.setHeader('Access-Control-Allow-Origin', '*')
      if (path === '/api/config') return send(req, res, 'application/json', JSON.stringify({ apiVersion: 1, version: VERSION, defaultLang: config.defaultLang, languages: LANGS, counts: QUICK_COUNTS }))
      if (second === 'channels' && LANGS.includes(third) && !path.split('/')[4]) return send(req, res, 'application/json', JSON.stringify(await plugins.channels(third)))
    }

    if (path === '/') {
      res.setHeader('Vary', 'Accept-Language, Cookie').setHeader('Cache-Control', 'private, no-cache')
      return void res.writeHead(302, { Location: `/${pickLang(req, config.defaultLang)}${url!.search}` }).end()
    }
    if (path === '/robots.txt') return send(req, res, 'text/plain', ['User-agent: *', 'Disallow: /api/', ...plugins.list.map(p => plugins.ask(p, () => p.robots?.()))].filter(x => x !== undefined).join('\n') + '\n')
    if (path === '/license') {
      res.setHeader('X-Robots-Tag', 'noindex')
      return send(req, res, 'text/plain', await readFile(ROOT + 'PLUGIN-EXCEPTION.md', 'utf8') + '\n\n' + await readFile(ROOT + 'LICENSE', 'utf8'))
    }
    if (path === '/sw.js') {
      const parts = await Promise.all(plugins.list.filter(p => p.sw).map(p => readScript(join(p.dir, p.sw!))))
      if (parts.length) return send(req, res, 'text/javascript', parts.map(code => `{\n${code}\n}`).join('\n'))
    }

    let file: string | null = null
    if (path === '/favicon.ico') file = ROOT + 'web/img/icon.svg'
    if (path === '/vendor/hls.mjs') file = fileURLToPath(import.meta.resolve('hls.js/dist/hls.min.mjs'))
    if (first === 'web' || first === 'shared') file = within(ROOT + first, path.slice(first.length + 2))
    if (first === 'plugins') file = plugins.publicFile(second, rest)
    if (file && await sendFile(req, res, file)) return

    if (LANGS.includes(first)) {
      const count = second === '' ? null : /^[1-9]\d?$/.test(second) ? Number(second) : NaN
      if ((count === null || isCount(count)) && path.split('/').length <= 4 && !third) {
        const clean = `/${first}${count ? `/${count}` : ''}`
        if (path !== clean) return void res.writeHead(301, { Location: clean + url!.search }).end()
        return sendWall(req, res, first, count)
      }
    }
    for (const p of plugins.list) {
      try {
        const own = await p.wall?.(path)
        const preset = own && LANGS.includes(own.lang) && readPreset(own.preset)
        if (preset) return await sendWall(req, res, own.lang, preset.entries.length, { ...own, preset, path })
        if (own) plugins.log(`[${p.id}] invalid page: ${path}`)
      } catch (err) { plugins.log(`[${p.id}] page failed: ${err}`) }
    }
    send(req, res, 'text/html', notFoundPage(), 404)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(err => {
      console.error(err)
      if (res.headersSent) res.destroy()
      else res.writeHead(500).end()
    })
  })
  server.on('close', () => plugins.list.forEach(p => p.close?.()))
  return server
}

if (import.meta.main) {
  const config = readConfig(process.env)
  const server = createApp(config).listen(config.port, () => console.log(`Multi TV ${VERSION} is listening on port ${config.port}`))
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { server.close(() => process.exit()); server.closeAllConnections() })
}
