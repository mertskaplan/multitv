import type Hls from 'hls.js'
import type { Engine, EngineEvents, EngineStart } from './player.ts'

/** The latest downloads of all streams. */
const loads: { start: number; end: number; bytes: number }[] = []
/** Bits per second of the whole line. Each stream alone only measures the share that the others leave to it. */
function lineSpeed(): number {
  let [busy, bytes, until] = [0, 0, 0]
  for (const l of loads.toSorted((a, b) => a.start - b.start)) {
    busy += Math.max(0, l.end - Math.max(l.start, until))
    until = Math.max(until, l.end)
    bytes += l.bytes
  }
  return busy ? bytes * 8000 / busy : 0
}

export function createHls(el: HTMLElement, url: string, start: EngineStart, on: EngineEvents): Engine {
  const video = document.createElement('video')
  video.playsInline = true
  video.tabIndex = -1
  video.muted = start.muted
  video.volume = start.volume
  video.defaultPlaybackRate = video.playbackRate = start.rate // loading goes back to the default
  el.append(video)
  let hls: Hls | undefined
  let destroyed = false
  let { paused, quality, choice } = start
  let shown: string | undefined

  const label = ({ height, bitrate }: { height: number; bitrate: number }) => (height ? `${height}p` : `${Math.round(bitrate / 1000)} kbps`)
  /** The best level with the chosen name; -1 leaves the choice to hls.js. */
  const chosen = () => hls!.levels.findLastIndex(l => label(l) === choice)

  /** Limits the levels to what the tile shows. `hurry`: replace what is loaded ahead, while the rest plays on. */
  const cap = (hurry: boolean) => {
    if (!hls?.levels.length) return
    const { levels } = hls
    const [width, height] = quality === 'high' ? [screen.width * devicePixelRatio, screen.height * devicePixelRatio] : [video.clientWidth, video.clientHeight]
    const enough = levels.find(l => l.width >= width || l.height >= height)
    const top = quality === 'low' ? 0 : enough ? levels.findLastIndex(l => l.width === enough.width && l.height === enough.height) : levels.length - 1
    const raised = top > hls.autoLevelCapping
    hls.autoLevelCapping = top
    if (!hurry || !raised || chosen() >= 0) return
    const speed = lineSpeed()
    if (speed > hls.bandwidthEstimate) hls.bandwidthEstimate = speed
    const next = Math.max(hls.loadLevel, levels.findLastIndex((l, i) => i <= top && l.bitrate < speed * 0.7))
    // hls.js replaces what lies at least a second ahead, or more if it knows that a big fragment is coming.
    // It is told beforehand only if that second would be too short; otherwise the sharp picture would come one fragment later.
    const seconds = (levels[next]?.bitrate ?? 0) * (hls.latestLevelDetails?.averagetargetduration ?? 6) / speed
    if (seconds > 0.8) hls.nextAutoLevel = next
    hls.nextLevel = -1
    hls.nextAutoLevel = next // only for the next fragment; hls.js chooses again as soon as it has measured that one
  }
  const resized = new ResizeObserver(() => cap(quality !== 'low'))

  const play = () => {
    if (paused || destroyed) return
    video.play().catch((err: DOMException) => {
      if (err.name !== 'NotAllowedError' || video.muted || destroyed) return
      video.muted = true
      video.play().catch(() => {})
      on.blocked()
    })
  }
  video.addEventListener('ended', on.error)

  import('hls.js').then(({ default: Hls }) => {
    if (destroyed) return
    if (!Hls.isSupported()) { // iPhone plays m3u8 itself
      video.addEventListener('error', on.error)
      video.src = url
      return play()
    }
    hls = new Hls({
      maxBufferLength: 10, maxMaxBufferLength: 20, backBufferLength: 10,
    })
    let recovered = false
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
        recovered = true
        hls!.recoverMediaError()
        play()
      } else on.error()
    })
    hls.on(Hls.Events.FRAG_LOADED, (_, { frag, part }) => {
      const { stats } = part ?? frag // low-latency streams report each part of a fragment
      loads.push({ start: stats.loading.start, end: stats.loading.end, bytes: stats.loaded })
      if (loads.length > 30) loads.shift()
    })
    hls.on(Hls.Events.MANIFEST_PARSED, () => { cap(false); hls!.loadLevel = chosen(); resized.observe(video); play() })
    hls.on(Hls.Events.LEVELS_UPDATED, () => cap(false))
    hls.loadSource(url)
    hls.attachMedia(video)
  }, on.error)

  const range = () => (video.seekable.length ? { start: video.seekable.start(0), end: video.seekable.end(video.seekable.length - 1) } : null)
  const isLive = () => hls?.latestLevelDetails?.live ?? video.duration === Infinity

  return {
    setAudio(muted, volume) {
      video.volume = volume
      if (video.muted === muted) return
      video.muted = muted
      play() // without a click on the page, browsers pause a video that gets sound
    },
    setPaused(value) {
      paused = value
      if (paused) video.pause()
      else play()
    },
    setQuality(value) {
      quality = value
      cap(value === 'high') // all others at once would fill the line
    },
    choices() {
      const all = [...new Set(hls?.levels.map(label))].reverse()
      return all.length > 1 ? all : []
    },
    current() {
      const level = hls?.levels[hls.currentLevel] // none for a moment between two fragments
      if (level) shown = label(level)
      return shown
    },
    choose(value) {
      choice = value
      if (!hls) return
      hls.nextLevel = chosen()
      cap(quality !== 'low')
    },
    setRate(rate) { video.defaultPlaybackRate = video.playbackRate = rate },
    goLive() {
      const live = hls?.liveSyncPosition ?? range()?.end
      if (live != null) video.currentTime = live
    },
    atLive() {
      if (!isLive()) return null
      // iPhone reports no better position than the very end, which its player keeps away from.
      const [live, tolerance] = hls ? [hls.liveSyncPosition, 15] : [range()?.end, 45]
      return live == null ? null : live - video.currentTime < tolerance
    },
    seek(time) { video.currentTime = time },
    position() {
      const r = range()
      const live = isLive()
      // Ordinary live streams keep about half a minute, which is not worth a seek bar.
      return r && r.end - r.start > (live ? 60 : 0) ? { ...r, time: video.currentTime, live } : null
    },
    progress: () => video.currentTime,
    frames() {
      const { totalVideoFrames: due, droppedVideoFrames: late } = video.getVideoPlaybackQuality()
      return { due, late }
    },
    destroy() {
      destroyed = true
      resized.disconnect()
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    },
  }
}
