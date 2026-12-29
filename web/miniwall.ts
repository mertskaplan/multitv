import { getLayout } from '../shared/layouts.ts'
import { ghostDrag, h, icon, nearest } from './dom.ts'
import type { Status } from './player/player.ts'
import type { Host } from './settings.ts'

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** Shows on the drawings which streams fail. Not a new drawing: that would lose a click that is just being made. */
export function markFailed(statuses: Record<number, Status>): void {
  for (const el of document.querySelectorAll<HTMLElement>('.mini [data-key]')) el.classList.toggle('failed', statuses[Number(el.dataset.key)] === 'failed')
}

/** A small drawing of the wall with names instead of streams. Channels can be dropped on its tiles. */
export function miniWall(app: Host, selected: number | null, onselect: (key: number) => void): HTMLElement {
  const { t, run, state, resolve } = app
  const { tiles, layout, audio, max } = state()
  const statuses = app.statuses()
  const { grid, slots } = getLayout(layout)!
  const part = (n: number) => `${(n / grid) * 100}%`
  const buttons = tiles.map((tile, i) => {
    const channel = resolve(tile.entry)
    const name = channel?.name ?? t('tile.empty')
    const { x, y, size } = slots[i]!
    const button: HTMLElement = h('button', {
      type: 'button', title: name, 'data-key': tile.key, 'data-k': `t${tile.key}`, 'aria-pressed': tile.key === selected, tabindex: -1,
      class: [tile.key === max && 'max', channel && statuses[tile.key] === 'failed' && 'failed'].filter(Boolean).join(' '),
      'aria-label': [`${i + 1}. ${name}`, audio.includes(tile.key) && t('sound.on'), channel && statuses[tile.key] === 'failed' && t('tile.failed')].filter(Boolean).join(', '),
      style: `left:${part(x)};top:${part(y)};width:${part(size)};height:${part(size)}`,
      onclick: () => onselect(tile.key),
      onfocus: () => { for (const b of buttons) b.tabIndex = b === button ? 0 : -1 },
      onkeydown: (e: KeyboardEvent) => {
        const arrow = ARROWS[e.key]
        const next = arrow && nearest(buttons, button, ...arrow)
        if (next == null) return // at the edge, arrows leave the drawing
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) run({ type: 'swap', a: tile.key, b: next })
        else buttons.find(b => Number(b.dataset.key) === next)!.focus()
      },
    }, channel?.logo && h('img', { src: channel.logo, alt: '' }), h('span', {}, channel ? name : '+'), audio.includes(tile.key) && icon('sound'))
    ghostDrag(button, name, key => { if (key !== tile.key) run({ type: 'swap', a: tile.key, b: key }) })
    return button
  })
  buttons[Math.max(0, tiles.findIndex(x => x.key === selected))]!.tabIndex = 0
  return h('div', { class: 'mini', role: 'group', dir: 'ltr', 'aria-label': t('channels.wall') }, ...buttons)
}
