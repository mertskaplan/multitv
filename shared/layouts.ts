/** A tile's place on the wall, in units of `Layout.grid` (the wall is grid × grid units). */
export interface Slot { x: number; y: number; size: number }
/** `gapless`: the tiles cover the whole wall; otherwise the block of tiles is centred. */
export interface Layout { id: string; count: number; grid: number; slots: Slot[]; equal: boolean; gapless: boolean }

export const MAX_COUNT = 25
export const QUICK_COUNTS = [4, 6, 9, 10, 11, 13, 16, 18, 21, 25]

const at = (size: number, ...points: [number, number][]): Slot[] => points.map(([x, y]) => ({ x, y, size }))

/** Adds 1-unit tiles wherever the big ones leave room. */
function fill(grid: number, big: Slot[]): Slot[] {
  const slots = [...big]
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!big.some(b => x >= b.x && x < b.x + b.size && y >= b.y && y < b.y + b.size)) slots.push({ x, y, size: 1 })
    }
  }
  return slots
}

/** The 4×4 grid whose top left 3×3 area is itself split like a 4×4 grid with `big` double tiles. */
function split(big: number): Slot[] {
  const area = fill(4, at(2, ...CORNERS4.slice(0, big))).map(s => ({ x: s.x * 3, y: s.y * 3, size: s.size * 3 }))
  const edge = fill(4, at(3, [0, 0])).slice(1).map(s => ({ x: s.x * 4, y: s.y * 4, size: 4 }))
  return [...area, ...edge]
}

const CORNERS4: [number, number][] = [[0, 0], [2, 0], [0, 2], [2, 2]]
const PAIRS6: [number, number][] = [[0, 0], [2, 0], [4, 0], [0, 2], [2, 2], [4, 2], [0, 4], [2, 4]]
const pairs = (n: number) => fill(6, at(2, ...PAIRS6.slice(0, n)))
const oneBig = (...points: [number, number][]) => fill(6, [...at(4, [0, 0]), ...at(2, ...points)])
const four = (n: number) => fill(4, at(2, ...CORNERS4.slice(0, n)))
const five = (n: number) => fill(5, at(2, ...CORNERS4.slice(0, n)))
/** One big tile in the middle, small ones all around. */
const centre = (grid: number) => fill(grid, at(grid - 2, [1, 1]))
/** One big tile, a single row of small ones to its right and below. */
const frame = (grid: number) => fill(grid, at(grid - 1, [0, 0]))
/** A 3×3 tile, 2×2 tiles at `points`, small ones in the rest of the 5×5 grid. */
const mixed = (...points: [number, number][]) => fill(5, [...at(3, [0, 0]), ...at(2, ...points)])

/** Gapless layouts. Ids are stored in presets and shared links: never change or reuse one. */
const GAPLESS: [id: string, grid: number, slots: Slot[]][] = [
  ['1a', 1, fill(1, [])],
  ['4a', 2, fill(2, [])],
  ['6a', 3, fill(3, at(2, [0, 0]))],
  ['7a', 4, four(3)],
  ['8a', 4, fill(4, at(3, [0, 0]))],
  ['9a', 3, fill(3, [])],
  ['9b', 6, oneBig([4, 0], [4, 2], [0, 4], [2, 4])],
  ['10a', 4, four(2)],
  ['10b', 5, fill(5, at(4, [0, 0]))],
  ['11a', 16, split(4)],
  ['12a', 6, pairs(8)],
  ['12b', 6, oneBig([4, 0], [0, 4], [2, 4])],
  ['13a', 4, four(1)],
  ['13b', 5, five(4)],
  ['14a', 16, split(3)],
  ['15a', 6, pairs(7)],
  ['15b', 6, oneBig([4, 0], [4, 2])],
  ['16a', 4, four(0)],
  ['16b', 5, five(3)],
  ['17a', 16, split(2)],
  ['18a', 6, pairs(6)],
  ['18b', 6, oneBig([4, 0])],
  ['19a', 5, five(2)],
  ['20a', 16, split(1)],
  ['21a', 6, pairs(5)],
  ['21b', 6, oneBig()],
  ['22a', 5, five(1)],
  ['23a', 16, split(0)],
  ['24a', 6, pairs(4)],
  ['25a', 5, five(0)],
  // Added later; each comes after the older layouts of its count.
  ['8b', 5, mixed([3, 0], [3, 2], [0, 3])],
  ['11b', 5, mixed([3, 0], [0, 3])],
  ['12c', 6, frame(6)],
  ['13c', 4, centre(4)],
  ['14b', 7, frame(7)],
  ['14c', 5, mixed([3, 3])],
  ['16c', 8, frame(8)],
  ['17b', 5, centre(5)],
  ['21c', 6, centre(6)],
]

/** Counts a square cannot be cut into without a gap: one big tile beside smaller ones, centred. Grids are in half units. */
const GAPPED: [id: string, grid: number, slots: Slot[]][] = [
  ['2a', 6, [...at(4, [0, 1]), ...at(2, [4, 2])]],
  ['3a', 6, [...at(4, [0, 1]), ...at(2, [4, 1], [4, 3])]],
  ['5a', 4, [...at(2, [0, 1]), ...at(1, [2, 1], [3, 1], [2, 2], [3, 2])]],
]

/** All tiles the same size; incomplete rows and the block as a whole are centred. */
function equal(count: number): Layout {
  const cols = Math.ceil(Math.sqrt(count))
  const rows = Math.ceil(count / cols)
  // Half units, so that a row can be shifted by half a tile.
  const slots = Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / cols)
    const inRow = row === rows - 1 ? count - row * cols : cols
    return { x: (i % cols) * 2 + (cols - inRow), y: row * 2 + (cols - rows), size: 2 }
  })
  return { id: `${count}e`, count, grid: cols * 2, slots, equal: true, gapless: false }
}

// Big tiles first: they get the channels at the start of the list.
const make = (list: typeof GAPLESS, gapless: boolean): Layout[] => list.map(([id, grid, slots]) => ({
  id, count: slots.length, grid, equal: false, gapless,
  slots: slots.toSorted((a, b) => b.size - a.size || a.y - b.y || a.x - b.x),
}))
const gapless = make(GAPLESS, true)
const gapped = make(GAPPED, false)

const SQUARES = [1, 4, 9, 16, 25] // their first gapless layout already has equal tiles

/** Layouts of each count, the default one first. */
export const LAYOUTS: Layout[] = Array.from({ length: MAX_COUNT }, (_, i) => i + 1).flatMap(count => [
  ...gapless.filter(l => l.count === count),
  ...(SQUARES.includes(count) ? [] : [equal(count)]),
  ...gapped.filter(l => l.count === count),
])

export const layoutsFor = (count: number): Layout[] => LAYOUTS.filter(l => l.count === count)
export const getLayout = (id: string): Layout | undefined => LAYOUTS.find(l => l.id === id)
export const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_COUNT
