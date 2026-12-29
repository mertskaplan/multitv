export interface Source { type: 'hls' | 'youtube'; value: string }

/**
 * A channel as plugins provide it and `/api/channels/{lang}` returns it. The `id` means the same channel in every language's list.
 * `formerIds`: ids it had before; saved walls and shared links that still use them find it.
 * `names`: by interface language, where the channel is known by another name than `name`.
 * `youtubeFirst`: its YouTube addresses are tried before the m3u8 ones.
 */
export interface Channel { id: string; formerIds?: string[]; name: string; names?: Record<string, string>; logo?: string; group?: string; src: string[]; youtubeFirst?: boolean }

export const isChannelId = (id: string): boolean => /^\w[\w.-]{0,63}$/.test(id)

/** The channels with the names that people using the interface in `lang` know them by. */
export const localNames = (channels: Channel[], lang: string): Channel[] =>
  channels.map(c => (c.names?.[lang] ? { ...c, name: c.names[lang] } : c))

/** Groups the channel list can be filtered by; other names are ignored. */
export const GROUPS = ['news', 'sports', 'music', 'kids', 'entertainment', 'documentary', 'religious']

const YOUTUBE_ID = /^[\w-]{11}$/

/** Recognises an m3u8 address, a YouTube address or `youtube:ID`. Unknown kinds give null, so newer lists do not break older versions. */
export function parseSource(text: string): Source | null {
  text = text.trim()
  if (text.startsWith('youtube:')) return youtube(text.slice(8))
  let url: URL
  try { url = new URL(text) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.replace(/^(www|m|music)\./, '')
  if (host === 'youtu.be') return youtube(url.pathname.slice(1))
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    return youtube(url.searchParams.get('v') ?? /^\/(?:live|embed|shorts)\/([^/]+)/.exec(url.pathname)?.[1] ?? '')
  }
  return /\.m3u8\b/i.test(url.href) ? { type: 'hls', value: url.href } : null
}

const youtube = (id: string): Source | null => (YOUTUBE_ID.test(id) ? { type: 'youtube', value: id } : null)

/** The order in which sources are tried: m3u8 first, then YouTube (or the other way round), each in list order. Secure pages cannot load http streams. */
export function playableSources(src: string[], securePage: boolean, youtubeFirst = false): Source[] {
  const sources = src.map(parseSource).filter(s => s !== null)
    .filter(s => !(securePage && s.value.startsWith('http:')))
  const unique = sources.filter((s, i) => sources.findIndex(o => o.value === s.value) === i)
  const [hls, youtube] = [unique.filter(s => s.type === 'hls'), unique.filter(s => s.type === 'youtube')]
  return youtubeFirst ? [...youtube, ...hls] : [...hls, ...youtube]
}
