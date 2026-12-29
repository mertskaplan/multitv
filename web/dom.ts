type Props = Record<string, unknown>
type Child = Node | string | null | undefined | false

/** Creates an element: `on*` functions become listeners, other values attributes; text is never read as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') el.addEventListener(key.slice(2), value as EventListener)
    else if (key.startsWith('aria-') && value != null) el.setAttribute(key, String(value)) // "false" is a value there
    else if (value === true) el.setAttribute(key, '')
    else if (value !== false && value != null) el.setAttribute(key, String(value))
  }
  el.append(...children.filter(c => c || c === '') as (Node | string)[])
  return el
}

export const filled = matchMedia('(display-mode: fullscreen)')
/** Pages cannot leave a full screen that was opened with the browser's own menu, so there is no button for it then. */
export const canFullscreen = (): boolean => document.fullscreenEnabled && (!!document.fullscreenElement || !filled.matches)

const ICONS = {
  sound: 'M3 9v6h4l5 5V4L7 9zm12-1a5 5 0 0 1 0 8m2.5-11a9 9 0 0 1 0 14',
  muted: 'M3 9v6h4l5 5V4L7 9zm13 1 5 5m0-5-5 5',
  pause: 'M7 5v14M17 5v14',
  play: 'M7 4v16l13-8z',
  live: 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4M7.5 7.5a6.4 6.4 0 0 0 0 9m9-9a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15m15-15a10.6 10.6 0 0 1 0 15',
  source: 'M4 9h13l-4-4m7 10H7l4 4',
  change: 'M4 6h16M4 12h10M4 18h7m7-5v8m-4-4h8',
  max: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  min: 'M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5',
  settings: 'M4 7h10m4 0h2M4 17h2m4 0h10M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0',
  close: 'M5 5l14 14M19 5 5 19',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  reload: 'M20 5v5h-5M19.5 10A8 8 0 1 0 20 14',
  external: 'M14 4h6v6m0-6-9 9M18 14v6H4V6h6',
  quality: 'M3 5h18v14H3zM7 9v6m4-6v6m-4-3h4M14 9v6h1a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2z',
  captions: 'M3 5h18v14H3zM11 10.5a2 2 0 1 0 0 3m6-3a2 2 0 1 0 0 3',
  captionsOff: 'M7 5h14v14m-3 0H3V5M3 2l18 20',
  speed: 'M4.5 18a9 9 0 1 1 15 0M12 14l4-5',
  language: 'M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8',
  share: 'M15 5a3 3 0 1 0 6 0 3 3 0 0 0-6 0M3 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0m12 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0M8.6 10.5l6.8-4m-6.8 7 6.8 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  save: 'M6 3h12v18l-6-4-6 4z',
}
export type IconName = keyof typeof ICONS

/** Tells the slider's track how much of it to fill (style.css draws `.seek` and `.volume` themselves). Call it after setting the value. */
export function paintRange(el: HTMLInputElement): void {
  const [value, min, max] = [el.value, el.min || 0, el.max || 100].map(Number) as [number, number, number]
  el.style.setProperty('--p', `${max > min ? (value - min) / (max - min) * 100 : 0}%`)
}
/** One of the application's icons, or a plugin's own: the path of a 24×24 SVG line drawing. */
export type Icon = IconName | { d: string }

export function icon(name: Icon): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', typeof name === 'string' ? ICONS[name] : name.d)
  svg.append(path)
  return svg
}

export const iconButton = (name: Icon, label: string, onclick: (e: MouseEvent) => void, props: Props = {}) =>
  h('button', { type: 'button', class: 'icon', 'aria-label': label, title: label, onclick, ...props }, icon(name))

/** Every modal dialog, also a plugin's, closes on a click beside it. The press counts too: selecting text with the mouse may end outside. */
let pressedBeside: EventTarget | null = null
document.addEventListener('pointerdown', e => {
  pressedBeside = null
  if (!(e.target instanceof HTMLDialogElement)) return // what lies behind a modal dialog belongs to it, too
  const { left, right, top, bottom } = e.target.getBoundingClientRect()
  if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) pressedBeside = e.target
}, true)
document.addEventListener('click', e => { if (pressedBeside && e.target === pressedBeside) leave(pressedBeside as HTMLDialogElement) }, true)
/** Closes a dialog for the visitor, as Esc does: the dialog may refuse. `close()` does not ask. */
export const leave = (dialog: HTMLDialogElement): void => { if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close() }

/** Opens a modal dialog as DESIGN.md describes it: the title and the way out on top, then the content. It is removed when it closes. */
export function openDialog(title: string, t: (key: string) => string, props: Props, ...content: Child[]): HTMLDialogElement {
  const dialog: HTMLDialogElement = h('dialog', { 'aria-label': title, ...props }, h('header', {}, h('h2', {}, title), iconButton('close', t('close'), () => leave(dialog))), ...content)
  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing) return
    e.preventDefault()
    e.stopPropagation() // the page would close what lies behind the dialog
    leave(dialog)
  })
  document.body.append(dialog)
  dialog.showModal()
  dialog.querySelector<HTMLElement>('input, textarea, select')?.focus() // not the way out
  return dialog
}

/** Opens the share menu on touch devices, copies the link elsewhere. True when the link was copied. */
export async function shareLink(title: string, url: string, manually: string): Promise<boolean> {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title, url })
    else {
      await navigator.clipboard.writeText(url)
      return true
    }
  } catch (err) {
    if ((err as DOMException).name !== 'AbortError') prompt(manually, url)
  }
  return false
}

export interface DragHandlers {
  /** Return false to refuse the drag. */
  start(): boolean | void
  move(x: number, y: number, dx: number, dy: number): void
  drop(x: number, y: number): void
  /** Always called last, also after a cancelled drag. */
  end(): void
}

/** Drag with a mouse (press and move) or a finger (hold, then move, so that scrolling still works). */
export function draggable(el: HTMLElement, on: DragHandlers): void {
  let from: { x: number; y: number; id: number; touch: boolean } | null = null
  let dragging = false
  let swallowClick = false
  let timer = 0

  const begin = () => {
    if (!from || on.start() === false) return finish()
    dragging = true
  }
  const finish = () => {
    clearTimeout(timer)
    from = null
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', up)
    removeEventListener('pointercancel', finish)
    if (!dragging) return
    dragging = false
    on.end()
  }
  el.addEventListener('pointerdown', e => {
    swallowClick = false
    const control = (e.target as Element).closest('button, a, input')
    if (e.button || !e.isPrimary || (control && control !== el)) return
    from = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== 'mouse' }
    if (from.touch) timer = window.setTimeout(begin, 300)
    // On the window: a fast mouse leaves the element at once, and the element may be drawn again during the drag.
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', finish)
  })
  function move(e: PointerEvent): void {
    if (!from || e.pointerId !== from.id) return
    const dx = e.clientX - from.x
    const dy = e.clientY - from.y
    if (!dragging && Math.hypot(dx, dy) > 8) {
      if (from.touch) return finish()
      begin()
    }
    if (dragging) on.move(e.clientX, e.clientY, dx, dy)
  }
  function up(e: PointerEvent): void {
    if (e.pointerId !== from?.id) return
    if (dragging) {
      swallowClick = true
      on.drop(e.clientX, e.clientY)
    }
    finish()
  }
  el.addEventListener('touchmove', e => { if (dragging) e.preventDefault() }, { passive: false })
  el.addEventListener('contextmenu', e => { if (from?.touch) e.preventDefault() })
  el.addEventListener('dragstart', e => e.preventDefault())
  el.addEventListener('click', e => {
    if (!swallowClick) return
    swallowClick = false
    e.stopImmediatePropagation()
    e.preventDefault()
  }, { capture: true })
}

/** The key of the tile (on the wall or in the panel's list) at a point. */
export function keyAt(x: number, y: number): number | null {
  const el = document.elementsFromPoint(x, y).map(e => e.closest<HTMLElement>('[data-key]')).find(Boolean)
  return el ? Number(el.dataset.key) : null
}

export function markDrop(key: number | null): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-key]')) el.classList.toggle('drop', key !== null && Number(el.dataset.key) === key)
}

/** The key of the nearest element in a direction, measured between centres. */
export function nearest(els: Iterable<HTMLElement>, from: HTMLElement, dx: number, dy: number): number | null {
  const centre = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }
  const start = centre(from)
  let best: { key: number; score: number } | null = null
  for (const el of els) {
    const to = centre(el)
    const ahead = (to.x - start.x) * dx + (to.y - start.y) * dy
    const aside = Math.abs((to.x - start.x) * dy) + Math.abs((to.y - start.y) * dx)
    if (el === from || ahead <= 1 || aside > ahead * 2) continue
    if (!best || ahead + aside * 2 < best.score) best = { key: Number(el.dataset.key), score: ahead + aside * 2 }
  }
  return best?.key ?? null
}

/** Drags a name from the panel onto a tile; the panel may draw itself again meanwhile. */
export function ghostDrag(el: HTMLElement, name: string, drop: (key: number) => void): void {
  const ghost = h('div', { class: 'ghost' }, name)
  draggable(el, {
    start: () => { document.body.append(ghost) },
    move: (x, y) => {
      ghost.style.translate = `${x}px ${y}px`
      markDrop(keyAt(x, y))
    },
    drop: (x, y) => {
      const key = keyAt(x, y)
      if (key !== null) drop(key)
    },
    end: () => {
      ghost.remove()
      markDrop(null)
    },
  })
}
