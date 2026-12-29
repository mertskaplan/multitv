import { readFileSync } from 'node:fs'
import { type Channel, localNames } from '../shared/sources.ts'
import type { WallPage } from './plugins.ts'
import { type Config, I18N, LANGS, ROOT, VERSION } from './config.ts'

const TEMPLATE = readFileSync(ROOT + 'web/index.html', 'utf8')

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''))
export const pagePath = (lang: string, count: number | null) => `/${lang}${count ? `/${count}` : ''}`

/**
 * The only rule on what search engines may index; the robots tag, hreflang and sitemaps must all use it.
 * NOINDEX is not part of it: it closes every page with the robots tag, while sitemaps still list them.
 * Only the counts people search for are in it: the pages differ in little but the number. 18 stays out in any case,
 * so that the site does not answer searches for adult content.
 */
const INDEXED_COUNTS = [4, 6, 9, 16]
export function isIndexable(filledLangs: string[], lang: string, count: number | null): boolean {
  return filledLangs.includes(lang) && (count === null || INDEXED_COUNTS.includes(count))
}

export interface Page {
  config: Config
  lang: string
  count: number | null
  channels: Channel[]
  /** Languages that have channels. */
  filledLangs: string[]
  head: string
  /** What plugins add to the structured data. */
  schema: object
  clients: string[]
  /** A page of a plugin's own, and its path. */
  own?: WallPage & { path: string }
}

/** The channels a wall needs to open; the browser fetches the whole list (`/api/channels/{lang}`) later. Six, as many as a first visit shows on a wide screen. */
function firstChannels(channels: Channel[], count: number | null, own?: WallPage): Channel[] {
  const shown = new Set(own?.preset.entries.map(e => e && 'id' in e && e.id))
  return channels.filter((c, i) => i < Math.max(count ?? 6, 6) || [c.id, ...c.formerIds ?? []].some(id => shown.has(id)))
}

/** What a page is about; sitemaps compare it to see whether the page has changed. */
export function pageText(lang: string, count: number | null, channels: Channel[]): string {
  const { title, description } = titles(lang, count, channels)
  return [title, description, ...channels.map(c => c.name)].join('\n')
}

/** The description ends with a sentence on the first channels of the wall, as many as search results have room for. */
function titles(lang: string, count: number | null, channels: Channel[]) {
  const m = I18N[lang]!
  const part = count ? '.count' : ''
  const names = new Intl.ListFormat(lang).format(localNames(channels.slice(0, Math.min(count ?? 6, 6)), lang).map(c => c.name))
  return { title: fill(m[`title${part}`]!, { n: count ?? 0 }), description: [fill(m[`description${part}`]!, { n: count ?? 0 }), names && fill(m['description.channels']!, { names })].filter(Boolean).join(' ') }
}

export function renderPage({ config, lang, count, channels, filledLangs, head, schema, clients, own }: Page): string {
  const m = I18N[lang]!
  const { title, description } = own ?? titles(lang, count, channels)
  const canonical = config.baseUrl + (own ? encodeURI(own.path) : pagePath(lang, count))
  const index = !config.noindex && (!!own || isIndexable(filledLangs, lang, count))

  const alternates: string[][] = index && !own ? LANGS.filter(l => isIndexable(filledLangs, l, count)).map(l => [l, config.baseUrl + pagePath(l, count)]) : []
  if (index && !own && !count) alternates.push(['x-default', config.baseUrl + '/'])
  if (index && !own && count && filledLangs.includes(config.defaultLang)) alternates.push(['x-default', config.baseUrl + pagePath(config.defaultLang, count)])

  const meta = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<meta name="robots" content="${index ? 'index, follow' : 'noindex, follow'}">`,
    `<link rel="canonical" href="${canonical}">`,
    ...alternates.map(([l, href]) => `<link rel="alternate" hreflang="${l}" href="${href}">`),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Multi TV">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<script type="application/ld+json">${json({
      '@context': 'https://schema.org', '@type': 'WebApplication', '@id': config.baseUrl + '/#app', name: 'Multi TV', url: canonical, description, inLanguage: lang,
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Any', softwareVersion: VERSION, isAccessibleForFree: true, featureList: m['features']!.split('; '), offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
      author: { '@type': 'Person', name: 'Mert S. Kaplan', url: 'https://mertskaplan.com' }, license: config.baseUrl + '/license', ...schema,
    })}</script>`,
  ].join('\n  ')

  const intro = `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p><p>${escapeHtml(m['about.how']!)}</p>`
  const first = firstChannels(channels, count, own)
  const boot = {
    lang, count, messages: Object.fromEntries(Object.entries(m).filter(([key]) => !/^(admin\.|description|features)/.test(key))), channels: first, more: first.length < channels.length, clients, sourceUrl: config.sourceUrl,
    langs: LANGS.map(code => ({ code, name: I18N[code]!['name'] })), filledLangs, ...(own && { preset: own.preset }),
  }
  const values: Record<string, string> = { lang, dir: m['dir']!, meta, head, intro, boot: json(boot), version: VERSION }
  return TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]!)
}

/** JSON that is safe inside a script element. */
export const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

// A wall of channels without reception. Words are kept to "404" and the name, so it needs no translation.
const notFound = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>404 - Multi TV</title><link rel="icon" href="/web/img/icon.svg" type="image/svg+xml">
<style>
:root { color-scheme: dark; font: 16px/1.45 system-ui, sans-serif; color: #eef0f4; background: #0c0e12; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 16px; box-sizing: border-box; }
main { width: min(100%, 720px, (100dvh - 32px) * 16 / 9); display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
.tile { position: relative; overflow: hidden; aspect-ratio: 16 / 9; border-radius: 6px; background: #12151b; }
canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; }
.tile:not(.on)::after { content: ""; position: absolute; inset: 0; background: linear-gradient(transparent, #ffffff2e 45%, #0009 55%, transparent) 0 0 / 100% 45% no-repeat, repeating-linear-gradient(#0000 0 2px, #0005 2px 4px); animation: roll 5s linear infinite; }
.tile:nth-child(2n)::after { animation-duration: 7s; animation-delay: -3s; }
.tile:nth-child(3n)::after { animation-duration: 9s; animation-delay: -5s; }
.tile.on { overflow: visible; z-index: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .3em;
  background: #171a21; box-shadow: inset 0 0 0 3px #6aa5ff, 0 0 40px #6aa5ff40; container-type: inline-size; }
h1 { margin: 0; font-size: 24cqw; line-height: .9; font-weight: 800; letter-spacing: -.04em; background: linear-gradient(#fff, #a5adbb); -webkit-background-clip: text; background-clip: text; color: transparent; }
a { display: inline-flex; align-items: center; gap: .4em; padding: .35em .8em; border-radius: 8px; background: #6aa5ff; color: #0c0e12; font-weight: 600; font-size: max(12px, 6cqw); text-decoration: none; }
a:hover { background: #8cbaff; }
a:focus-visible { outline: 3px solid #eef0f4; outline-offset: 2px; }
a img { width: 1.2em; height: 1.2em; }
@media (max-width: 600px) { h1 { font-size: 26cqw; } .tile a { padding: .1em .6em; } }
@keyframes roll { from { background-position: 0 -90%, 0 0; } to { background-position: 0 190%, 0 0; } }
@media (prefers-reduced-motion: reduce) { .tile:not(.on)::after { animation: none; } }
</style>
<main>${'<div class="tile" aria-hidden="true"><canvas width="160" height="90"></canvas></div>'.repeat(4)}<div class="tile on"><h1>404</h1><a href="/"><img src="/web/img/icon.svg" alt="">Multi TV</a></div>${'<div class="tile" aria-hidden="true"><canvas width="160" height="90"></canvas></div>'.repeat(4)}</main>
<script>
const screens = [...document.querySelectorAll('canvas')].map(c => c.getContext('2d'))
const image = new ImageData(160, 90), dots = new Uint32Array(image.data.buffer)
function snow() {
  for (const [n, screen] of screens.entries()) {
    const light = 150 + n % 3 * 35 // some channels come in brighter
    for (let i = 0; i < dots.length; i++) dots[i] = 0xff000000 | Math.floor(Math.random() ** 2 * light) * 0x10101
    screen.putImageData(image, 0, 0)
  }
}
snow()
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(snow, 60)
</script>
</html>`
export const notFoundPage = () => notFound
