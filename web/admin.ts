import { getLayout, layoutsFor, MAX_COUNT } from '../shared/layouts.ts'
import { decodePreset, type Entry, encodePreset, type Preset } from '../shared/presets.ts'
import { type Channel, parseSource } from '../shared/sources.ts'
import { draggable, h, icon, iconButton } from './dom.ts'
import { drawing } from './settings.ts'

/** The administration page of a plugin: signs in, then lets a plugin's script draw. That script imports its tools from here. */
interface Section { id: string; title: string; client: string; css?: string }
const page: { section: Section; messages: Record<string, string> } = JSON.parse(document.getElementById('admin')!.textContent!)

export const t = (key: string, values: Record<string, string | number> = {}): string =>
  (page.messages[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''))

// ---- Requests ----

export const say = (text: string): void => {
  document.getElementById('toast')?.remove()
  const el = h('div', { id: 'toast', role: 'status', popover: 'manual' }, text)
  document.body.append(el)
  el.showPopover() // above an open dialog
  setTimeout(() => el.remove(), 6000)
}

/** The session is over; the sign-in form is on the page already. */
export class Closed extends Error {}

let current = page.section
/** Asks the present section's plugin: a view, or with a body an action. */
export async function ask<T = Record<string, unknown>>(name: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/plugins/${current.id}/admin/${name}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const answer = await res.json().catch(() => ({}))
  if (res.status === 401 && name !== 'login') { logIn(); throw new Closed() }
  if (!res.ok) throw new Error(answer.error || `${t('admin.failed')} (${res.status})`)
  return answer
}

/** Runs what a button does; meanwhile the button keeps its place and takes no second click. */
export async function busy(button: HTMLElement, job: () => Promise<unknown>): Promise<void> {
  if (button.ariaBusy === 'true') return
  button.ariaBusy = 'true'
  try { await job() } catch (err) { if (!(err instanceof Closed)) say((err as Error).message) } finally { button.ariaBusy = null }
}
export const act = (label: string, job: () => Promise<unknown>, props: Record<string, unknown> = {}): HTMLButtonElement => {
  const button: HTMLButtonElement = h('button', { type: 'button', onclick: () => void busy(button, job), ...props }, label)
  return button
}

/** The content of a chosen file, as actions take it. */
export async function readFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))
}

// ---- Sorting ----

/** Lets a row (with a `data-id`) be dragged to another place. `rows` looks them up anew each time, as the list may be drawn again meanwhile. */
export function dragRow(li: HTMLElement, rows: () => HTMLElement[], move: (to: number) => Promise<unknown>): void {
  const { id } = li.dataset
  let y: number | null = null
  let frame = 0
  const others = () => rows().filter(row => row.dataset.id !== id)
  const placeAt = (at: number) => {
    const all = others()
    const next = all.findIndex(row => { const r = row.getBoundingClientRect(); return r.top + r.height / 2 > at })
    return next < 0 ? all.length : next
  }
  const clear = () => { for (const row of rows()) row.classList.remove('dragged', 'before', 'after') }
  const follow = () => {
    frame = requestAnimationFrame(follow)
    if (y === null) return
    const dialog = li.closest('dialog')
    const [from, to] = dialog ? [dialog.getBoundingClientRect().top + 40, dialog.getBoundingClientRect().bottom - 60] : [(document.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 40, innerHeight - 60]
    if (y < from) (dialog ?? window).scrollBy(0, Math.max(-20, (y - from) / 4))
    else if (y > to) (dialog ?? window).scrollBy(0, Math.min(20, (y - to) / 4))
    clear()
    rows().find(row => row.dataset.id === id)?.classList.add('dragged')
    const all = others()
    const next = placeAt(y)
    if (all[next]) all[next].classList.add('before')
    else all.at(-1)?.classList.add('after')
  }
  draggable(li, {
    start: () => { li.classList.add('dragged'); follow() },
    move: (_, at) => { y = at },
    drop: (_, at) => {
      const to = placeAt(at)
      if (to !== rows().findIndex(row => row.dataset.id === id)) void busy(li, () => move(to))
    },
    end: () => { cancelAnimationFrame(frame); y = null; clear() },
  })
}

// ---- Channels ----

let lists: Promise<Map<string, Channel>> | undefined
/** Every channel visitors can choose, by id; former ids lead to the present channel. */
export const allChannels = (): Promise<Map<string, Channel>> => lists ??= (async () => {
  const { languages } = await (await fetch('/api/config')).json() as { languages: string[] }
  const all = (await Promise.all(languages.map(async l => (await (await fetch(`/api/channels/${l}`)).json()) as Channel[]))).flat()
  return new Map([...all.flatMap(c => (c.formerIds ?? []).map(id => [id, c] as const)), ...all.map(c => [c.id, c] as const)])
})()

const plain = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')

/** Chooses the channels of a wall, their order and the layout. `own`: addresses of streams are taken too. */
export async function picker(start: Pick<Preset, 'layout' | 'entries'> | null, own = false): Promise<{ el: HTMLElement; value(): Pick<Preset, 'layout' | 'entries'> }> {
  const known = await allChannels()
  const channels = [...new Set(known.values())]
  let entries: (Entry | null)[] = [...start?.entries ?? []]
  let layout = start?.layout ?? ''
  const chosen = h('ul', { class: 'rows sortable' })
  const found = h('ul', { class: 'rows found' })
  const layouts = h('div', { class: 'layouts', role: 'group', 'aria-label': t('layouts') })
  const search = h('input', { type: 'search', placeholder: t('admin.search'), 'aria-label': t('admin.search'), oninput: () => find(), onkeydown: (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault() // the form around it would be sent
    found.querySelector('button')?.click()
  } })

  /** For the form around it, as if something was typed. */
  const changed = () => chosen.dispatchEvent(new Event('input', { bubbles: true }))
  const change = (next: (Entry | null)[]) => { entries = next.slice(0, MAX_COUNT); draw(); changed() }
  function draw(): void {
    const fitting = entries.length ? layoutsFor(entries.length) : []
    if (getLayout(layout)?.count !== entries.length) layout = fitting[0]?.id ?? ''
    chosen.replaceChildren(...entries.map((e, i) => {
      const channel = e && 'id' in e ? known.get(e.id) : null
      const name = !e ? t('tile.empty') : 'id' in e ? channel?.name ?? e.id : e.name
      const move = (to: number) => { const next = entries.filter((_, n) => n !== i); next.splice(to, 0, e); change(next) }
      const li = h('li', { 'data-id': i }, h('span', { class: 'what' }, `${i + 1}. ${name}`, h('small', { class: channel === undefined ? 'bad' : '' }, !e ? '' : 'id' in e ? channel ? channel.id : t('admin.missing') : e.src.join(' '))),
        h('span', { class: 'acts' }, h('button', { type: 'button', 'aria-label': t('admin.up', { name }), disabled: !i, onclick: () => move(i - 1) }, '↑'),
          h('button', { type: 'button', 'aria-label': t('admin.down', { name }), disabled: i === entries.length - 1, onclick: () => move(i + 1) }, '↓'),
          iconButton('trash', e ? t('channel.remove', { name }) : t('tile.empty.remove'), () => change(entries.filter((_, n) => n !== i)))))
      dragRow(li, () => [...chosen.children] as HTMLElement[], async to => move(to))
      return li
    }))
    layouts.replaceChildren(...fitting.map((l, i) => h('button', { type: 'button', 'aria-pressed': l.id === layout, 'aria-label': t('layout.n', { n: i + 1 }), onclick: () => { layout = l.id; draw(); changed() } }, drawing(l))))
    find()
  }
  function find(): void {
    const text = search.value.trim()
    const offer = (label: string, note: string, run: () => void) => h('li', {}, h('button', { type: 'button', disabled: entries.length >= MAX_COUNT, onclick: () => { search.value = ''; run(); search.focus() } }, icon('plus'), label), h('small', { class: 'dim' }, note))
    const shared = text.includes('#') ? decodePreset(text.slice(text.indexOf('#'))) : undefined
    if (shared) return found.replaceChildren(offer(t('admin.paste'), t('count.n', { n: shared.entries.length }), () => { layout = shared.layout; change(own ? shared.entries : shared.entries.filter(e => !e || 'id' in e)) }))
    if (own && text.length > 11 && parseSource(text)) return found.replaceChildren(offer(t('own.add'), text, () => {
      const name = prompt(t('own.name'))?.trim().slice(0, 100)
      if (name) change([...entries, { name, src: [text] }])
    }))
    const query = plain(text)
    const used = new Set(entries.map(e => e && 'id' in e && known.get(e.id)))
    found.replaceChildren(...(query ? channels.filter(c => !used.has(c) && [c.id, c.name, ...Object.values(c.names ?? {})].some(n => plain(n).includes(query))) : []).slice(0, 6)
      .map(c => offer(c.name, c.id, () => change([...entries, { id: c.id }]))))
  }
  draw()
  return { el: h('div', { class: 'picker' }, h('div', {}, search, found), h('div', {}, chosen, layouts)), value: () => ({ layout, entries }) }
}

/** The address that shows a wall to the visitors. */
export const wallAddress = (lang: string, p: Preset): string => `/${lang}/${p.entries.length}#${encodePreset(p)}`

// ---- The page ----

/** The top of the page: the name of the section (or a menu, if a section puts one there) and the way out. */
export const menu = h('nav')
const top = h('div', { id: 'top' }, menu, act(t('admin.signout'), async () => { await ask('logout', {}); logIn() }))
const place = h('div')

/** Shows a section in place of the present one. One a page: its script may keep its state in variables, so a menu loads the page again. */
export async function show(section: Section): Promise<void> {
  current = section
  if (section.css && !document.querySelector(`link[href="${CSS.escape(section.css)}"]`)) {
    const css = h('link', { rel: 'stylesheet', href: section.css })
    await new Promise(done => { css.onload = css.onerror = done; document.head.append(css) })
  }
  await (await import(section.client)).default(place)
}
async function open(): Promise<void> {
  menu.replaceChildren(h('h1', {}, page.section.title))
  place.replaceChildren()
  await show(page.section)
  if (!top.isConnected) document.body.replaceChildren(top, place)
}

function logIn(): void {
  if (document.querySelector('.login')) return // several requests may fail together; what is typed stays
  for (const d of document.querySelectorAll('dialog')) d.close()
  const password = h('input', { type: 'password', required: true, autocomplete: 'current-password' })
  const message = h('p', { class: 'message bad', role: 'alert' })
  const go = h('button', { class: 'main' }, t('admin.signin'))
  document.body.replaceChildren(h('form', { class: 'login', onsubmit: (e: Event) => {
    e.preventDefault()
    message.textContent = ''
    void busy(go, async () => {
      try { await ask('login', { password: password.value }); await open() } catch (err) { message.textContent = (err as Error).message }
    })
  } }, h('h1', {}, 'Multi TV'), h('label', {}, t('admin.password'), password), message, go))
  password.focus()
}

open().catch(err => { if (!(err instanceof Closed)) document.body.textContent = err.message })
