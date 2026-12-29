import type { Engine, EngineEvents, EngineStart } from './player.ts'

interface YTPlayer {
  mute(): void
  unMute(): void
  setVolume(percent: number): void
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  setPlaybackRate(rate: number): void
  getAvailablePlaybackRates?(): number[]
  /** Not documented by YouTube. */
  getAvailableQualityLevels?(): string[]
  getPlaybackQuality?(): string
  getVideoData(): { isLive?: boolean }
  /** When the picture on screen was broadcast, in seconds since 1970; for other videos the time in the video. Not documented by YouTube. */
  getMediaReferenceTime?(): number
  getIframe(): HTMLIFrameElement
  loadModule?(name: string): void
  unloadModule?(name: string): void
  /** Names "captions" if the video has any, also while they are off. */
  getOptions?(): string[]
  destroy(): void
}
interface YTApi { Player: new (el: HTMLElement, options: object) => YTPlayer }
declare global {
  interface Window { YT?: YTApi; onYouTubeIframeAPIReady?: () => void }
}

/**
 * YouTube ignores requests for a quality and goes by the size of its frame in device pixels. So the frame gets the
 * size that leads to the chosen picture and is scaled to the tile. Smaller frames do not get less than 360p.
 */
const PICTURES = [
  { name: '1080p', level: 'hd1080', height: 1080 },
  { name: '720p', level: 'hd720', height: 720 },
  { name: '480p', level: 'large', height: 480 },
  { name: '360p', level: 'medium', height: 360 },
]
/** Pictures that YouTube may choose itself but that are not on offer. */
const OTHERS: Record<string, string> = { hd2160: '2160p', hd1440: '1440p', small: '240p', tiny: '144p' }

const ENDED = 0
const PLAYING = 1
const PAUSED = 2

let api: Promise<YTApi> | undefined
const loadApi = () => (api ??= new Promise<YTApi>((resolve, reject) => {
  window.onYouTubeIframeAPIReady = () => resolve(window.YT!)
  const script = document.createElement('script')
  script.src = 'https://www.youtube.com/iframe_api'
  script.onerror = () => { api = undefined; script.remove(); reject(new Error('YouTube is not reachable')) }
  document.head.append(script)
}))

/** Browsers run all frames of one site in one process, so players opened together hold each other up. YouTube has two sites: each opens one player at a time. */
const hosts = ['https://www.youtube.com', 'https://www.youtube-nocookie.com']
const queue: ((host: string) => void)[] = []
const openNext = () => { while (hosts.length && queue.length) queue.shift()!(hosts.shift()!) }
const MAX_TURN = 5000

/** YouTube's rules require its own player; its buttons are hidden and ours control it. */
export function createYouTube(el: HTMLElement, videoId: string, start: EngineStart, on: EngineEvents): Engine {
  let player: YTPlayer | undefined
  let ready = false
  let destroyed = false
  let beats = 0
  let endTurn = () => {}
  let { muted, volume, paused, choice, rate, captions } = start
  const target = document.createElement('div')
  el.append(target)

  const applyAudio = () => {
    player!.setVolume(volume * 100)
    if (muted) player!.mute()
    else player!.unMute()
  }

  const applyCaptions = () => {
    if (captions) player!.loadModule?.('captions')
    else player!.unloadModule?.('captions') // muted live streams get captions, which cover the news ticker
  }
  // YouTube writes them at the lower edge of its frame, which is otherwise out of sight.
  el.classList.toggle('captions', captions)

  const size = () => {
    const { style } = player!.getIframe()
    const height = (PICTURES.find(p => p.name === choice)?.height ?? 0) / devicePixelRatio
    const width = height * 16 / 9
    const scale = Math.min(el.clientWidth, el.clientHeight * 16 / 9) / width
    // Twice as high as the picture unless there are captions, as in style.css.
    Object.assign(style, height
      ? { inset: '50% auto auto 50%', width: `${width}px`, height: `${height * (captions ? 1 : 2)}px`, transform: `translate(-50%, -50%) scale(${scale})` }
      : { inset: '', width: '', height: '', transform: '' })
  }
  const resized = new ResizeObserver(() => { if (ready && choice) size() })
  resized.observe(el)

  const open = (host: string) => {
    const timer = setTimeout(() => endTurn(), MAX_TURN) // a player that hangs must not hold up the others
    endTurn = () => {
      endTurn = () => {}
      clearTimeout(timer)
      hosts.push(host)
      openNext()
    }
    player = new window.YT!.Player(target, {
      host, videoId, width: '100%', height: '100%',
      playerVars: { autoplay: paused ? 0 : 1, mute: 1, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: () => {
          if (destroyed) return
          ready = true
          player!.getIframe().tabIndex = -1
          applyAudio()
          if (choice) size()
          if (rate !== 1) player!.setPlaybackRate(rate)
          if (paused) endTurn()
          else player!.playVideo()
        },
        onError: on.error,
        onStateChange: ({ data }: { data: number }) => {
          if (data === ENDED) on.error()
          if (data === PLAYING) {
            endTurn()
            applyCaptions()
          }
          // Getting sound without a click on the page pauses the player.
          if (data === PAUSED && !paused && !muted && !navigator.userActivation?.hasBeenActive) {
            muted = true
            player!.mute()
            player!.playVideo()
            on.blocked()
          }
        },
      },
    })
  }

  loadApi().then(() => {
    if (destroyed) return
    queue.push(open)
    openNext()
  }, on.error)

  return {
    patience: 30_000, // many players starting at once take well over 10 seconds
    waiting: () => queue.includes(open),
    recorded: () => ready && player!.getVideoData().isLive === false && player!.getDuration() > 0,
    setAudio(m, v) {
      muted = m
      volume = v
      if (ready) applyAudio()
    },
    setPaused(value) {
      paused = value
      if (!ready) return
      if (paused) player!.pauseVideo()
      else player!.playVideo()
    },
    setQuality() {}, // YouTube goes by the size of its frame, and resizing that makes the picture blink
    choices() {
      const levels = (ready && player!.getAvailableQualityLevels?.()) || []
      const all = PICTURES.filter(p => levels.includes(p.level)).map(p => p.name)
      return all.length > 1 ? all : []
    },
    current() {
      const level = (ready && player!.getPlaybackQuality?.()) || ''
      return PICTURES.find(p => p.level === level)?.name ?? OTHERS[level]
    },
    choose(value) {
      choice = value
      if (ready) size()
    },
    rates: () => (ready ? player!.getAvailablePlaybackRates?.() : undefined),
    setRate(value) {
      rate = value
      if (ready) player!.setPlaybackRate(rate)
    },
    captions: () => (ready && player!.getOptions?.().includes('captions') ? captions : undefined),
    setCaptions(on) {
      captions = on
      el.classList.toggle('captions', on)
      if (!ready) return
      applyCaptions()
      if (choice) size()
    },
    goLive() { if (ready) player!.seekTo(player!.getDuration(), true) },
    atLive() {
      const time = ready && player!.getMediaReferenceTime?.()
      return time && time > 1e9 ? Date.now() / 1000 - time < 60 : null // ordinary live streams are about 20 seconds behind
    },
    seek(time) { if (ready) player!.seekTo(time, true) },
    position() {
      // For live videos YouTube reports an end that lies far ahead of the live picture, so there is no usable range.
      if (!ready || player!.getVideoData().isLive !== false || !player!.getDuration()) return null
      return { time: player!.getCurrentTime(), start: 0, end: player!.getDuration(), live: false }
    },
    progress: () => (ready && player!.getPlayerState() === PLAYING ? ++beats : beats), // the time stands still during adverts
    destroy() {
      destroyed = true
      resized.disconnect()
      el.classList.remove('captions')
      if (queue.includes(open)) queue.splice(queue.indexOf(open), 1)
      player?.destroy()
      endTurn()
    },
  }
}
