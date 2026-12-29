import { h, icon, iconButton, type IconName } from './dom.ts'
import type { Playback } from './player/player.ts'
import type { Host } from './settings.ts'

const EDGE = 8
let closed: { opener?: Element; at: number } = { at: 0 }

export const menuItem = (name: IconName, label: string, onclick: () => void, props = {}) => h('button', { type: 'button', onclick, ...props }, icon(name), label)

const subs = new WeakMap<Element, HTMLElement[]>()
/** An item that opens a second menu beside the first. */
export function subMenu(name: IconName, label: string, items: HTMLElement[]): HTMLElement {
  const item = menuItem(name, label, () => {}, { class: 'sub', 'aria-haspopup': 'menu', 'aria-expanded': false })
  subs.set(item, items)
  return item
}

/** Replaces the browser's menu of the right button. Links and text fields keep it: it copies and pastes. */
export function onMenu(el: HTMLElement, open: (e: PointerEvent) => void): void {
  el.addEventListener('contextmenu', e => {
    // Shift leaves the browser's own menu reachable; a held finger drags.
    if (e.defaultPrevented || e.pointerType === 'touch' || (e.shiftKey && e.button === 2)) return
    if ((e.target as Element).closest('a, textarea, select, input:not([type=range], [type=checkbox])')) return
    e.preventDefault()
    // On Linux and Mac this event comes with the press; Firefox would take the release for a click outside the menu and close it.
    if (e.buttons) addEventListener('pointerup', () => open(e), { once: true })
    else open(e)
  })
}

const onclosed = (menu: HTMLElement, act: () => void) => {
  menu.addEventListener('beforetoggle', e => {
    if (e.newState !== 'closed') return
    act()
    // `toggle` comes a moment later, after the click; until then the closed menu must not count as one.
    menu.className = ''
  })
  menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove() })
}
const focusFirst = (items: HTMLElement[]) => (items.find(i => i.matches('[aria-current=true]')) ?? items[0])!.focus()

function show(parent: HTMLElement, label: string, items: HTMLElement[], place: (width: number, height: number) => { x: number; y: number }): HTMLElement {
  for (const item of items) {
    item.setAttribute('role', 'menuitem')
    item.tabIndex = -1
  }
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label, popover: 'auto' }, ...items)
  menu.addEventListener('contextmenu', e => e.preventDefault())
  menu.addEventListener('keydown', e => {
    const usable = items.filter(i => !i.matches(':disabled'))
    const at = usable.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    e.stopPropagation() // the menu around this one
    usable.at(next % usable.length)!.focus()
  })
  parent.append(menu)
  menu.showPopover()
  const { width, height } = menu.getBoundingClientRect()
  const { x, y } = place(width, height)
  menu.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - width - EDGE))}px`
  menu.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - height - EDGE))}px`
  return menu
}

/** Opens a menu of buttons and links at a point. The browser closes it on Esc or a click outside and gives the focus back. */
export function openMenu(label: string, items: HTMLElement[], at: { x: number; y: number }, opener?: Element): HTMLElement | undefined {
  // A press on the opener has just closed the menu; its click must not open it again.
  if (opener && opener === closed.opener && performance.now() - closed.at < 300) return
  const menu = show(document.body, label, items, () => at)
  let timer = 0
  let sub: { item: HTMLElement; menu: HTMLElement } | undefined
  onclosed(menu, () => {
    clearTimeout(timer)
    closed = { opener, at: performance.now() }
  })

  /** Being inside the first menu, the second one leaves it open. */
  const openSub = (item: HTMLElement) => {
    clearTimeout(timer)
    if (sub?.item === item) return
    sub?.menu.hidePopover()
    const inner = show(menu, item.textContent!, subs.get(item)!, width => {
      const [outer, { top }] = [menu.getBoundingClientRect(), item.getBoundingClientRect()]
      const [left, right] = [outer.left - width - 2, outer.right + 2]
      const [fitsLeft, fitsRight] = [left >= EDGE, right + width <= innerWidth - EDGE]
      const toLeft = rtl() ? fitsLeft || !fitsRight : fitsLeft && !fitsRight
      return { x: toLeft ? left : right, y: top - menu.clientTop - parseFloat(getComputedStyle(menu).paddingTop) }
    })
    item.setAttribute('aria-expanded', 'true')
    sub = { item, menu: inner }
    inner.addEventListener('pointerenter', () => clearTimeout(timer))
    onclosed(inner, () => {
      item.setAttribute('aria-expanded', 'false')
      if (inner.contains(document.activeElement)) item.focus()
      sub = undefined
    })
  }
  // The wait lets the mouse cross other items on its way to the second menu.
  for (const item of items) item.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse') return
    clearTimeout(timer)
    timer = window.setTimeout(() => { if (subs.has(item)) openSub(item); else sub?.menu.hidePopover() }, 200)
  })
  menu.addEventListener('keydown', e => {
    const [forward, back] = rtl() ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft']
    const item = document.activeElement!
    if (e.key === back) sub?.menu.hidePopover()
    else if (e.key === forward && subs.has(item)) (item as HTMLElement).click()
    else return
    e.preventDefault()
  })
  // Before the item acts, so that a panel it opens can later return the focus to where it was.
  menu.addEventListener('click', e => {
    const item = (e.target as Element).closest<HTMLElement>('a, button:enabled')
    if (!item) return
    if (!subs.has(item)) return menu.hidePopover()
    openSub(item)
    focusFirst(subs.get(item)!)
  }, { capture: true })
  focusFirst(items)
  return menu
}
const rtl = () => document.documentElement.dir === 'rtl'

// ---- What can be chosen for a stream, on the wall and on a remote control ----

const CHOICES = ['quality', 'speed', 'source'] as const
type Actor = Pick<Host, 't' | 'lang' | 'run'>

/** Empty if the stream leaves no choice. */
function options({ t, lang, run }: Actor, tile: number, p: Playback, name: (typeof CHOICES)[number]): HTMLElement[] {
  const option = (text: string, current: boolean, command: object) => h('button', { type: 'button', 'aria-current': current, onclick: () => run({ tile, ...command }) }, text)
  if (name === 'speed') return p.rates.map(rate => option(`${rate.toLocaleString([lang(), 'en'])}×`, rate === p.rate, { type: 'setRate', rate }))
  if (name === 'source') return p.sources.map((type, index) => option(`${index + 1}. ${type === 'youtube' ? 'YouTube' : 'm3u8'}`, index === p.source, { type: 'setSource', index }))
  return p.choices.length ? [null, ...p.choices].map(choice => option(choice ?? t('quality.auto'), choice === p.choice, { type: 'setQuality', choice })) : []
}

/** Turns the captions on or off; nothing if the stream has none. The icon shows what is, the label what will be. */
const captions = ({ t, run }: Actor, tile: number, { captions: on }: Playback): Parameters<typeof menuItem>[] =>
  on === undefined ? [] : [[on ? 'captions' : 'captionsOff', t(on ? 'captions.off' : 'captions.on'), () => run({ type: 'setCaptions', tile, on: !on }), { 'data-k': 'captions' }]]

export const choiceMenus = (app: Actor, tile: number, playback: Playback): HTMLElement[] => [...CHOICES.flatMap(name => {
  const items = options(app, tile, playback, name)
  return items.length ? [subMenu(name, app.t(name), items)] : []
}), ...captions(app, tile, playback).map(x => menuItem(...x))]

/** Buttons that each open a list below them, and the one for the captions. */
export const choiceButtons = (app: Actor, tile: number, playback: () => Playback, opened: (menu?: HTMLElement) => void = () => {}): HTMLElement[] =>
  [...CHOICES.filter(name => options(app, tile, playback(), name).length).map(name => iconButton(name, app.t(name), e => {
    const button = e.currentTarget as HTMLElement
    const { left, bottom } = button.getBoundingClientRect()
    const items = options(app, tile, playback(), name)
    if (items.length) opened(openMenu(app.t(name), items, { x: left, y: bottom + 8 }, button))
  }, { 'data-k': name, 'aria-haspopup': 'menu' })), ...captions(app, tile, playback()).map(x => iconButton(...x))]
