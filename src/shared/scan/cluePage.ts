import { applyHomography, computeHomography, cropBuffer, flattenLighting, resample } from '../imageProcessing/imageProcessing'
import type { PixelBuffer, Point } from '../imageProcessing/imageProcessing'
import type { GridDims } from '../imageProcessing/alignGrid'

type Quad = [Point, Point, Point, Point]

/** Width of one grid cell in the straightened clue text. Large enough for small print. */
const CELL_PX = 150
/** Clues are often set wider than the grid: how much to take on each side, as a share of it. */
const SIDE_SHARE = 0.7
/** Size of the patches used to even out shadows, in grid cells: about two lines of print. */
const TEXT_SCALE = 0.35
/** Memory on a phone is limited, so a tall page is read at a lower resolution. */
const MAX_PIXELS = 7_000_000

/** A stretch of the page from left to right, in pixels. */
interface Span {
  from: number
  to: number
}

/**
 * The part of the page below the grid, straightened by following the grid's own edges.
 *
 * `grid` is where the grid stands above it. Null when there is too little page below the grid to hold any clues.
 */
export function clueAreaBelow(src: PixelBuffer, corners: Quad, { cols, rows }: GridDims): { page: PixelBuffer; grid: Span } | null {
  const toSource = computeHomography([{ x: 0, y: 0 }, { x: cols, y: 0 }, { x: cols, y: rows }, { x: 0, y: rows }], corners)
  const inside = (p: Point) => p.y >= 0 && p.y < src.height

  // Follow the page down until the photo ends.
  const top = rows + 0.3
  let bottom = top
  while (bottom < rows * 4 && inside(applyHomography(toSource, cols / 2, bottom + 0.25))) bottom += 0.25
  if (bottom - top < 2) return null

  const margin = cols * SIDE_SHARE
  const wide = cols + 2 * margin
  const cell = Math.min(CELL_PX, Math.sqrt(MAX_PIXELS / (wide * (bottom - top))))
  const sourceOf = (x: number, y: number) => applyHomography(toSource, x / cell - margin, y / cell + top)
  const page = flattenLighting(
    resample(src, Math.round(wide * cell), Math.round((bottom - top) * cell), sourceOf),
    cell * TEXT_SCALE,
  )
  // Past the edge of the photo there is nothing, not a smear of its last pixels.
  for (let y = 0; y < page.height; y++) {
    for (let x = 0; x < page.width; x++) {
      const p = sourceOf(x, y)
      if (p.x < 0 || p.y < 0 || p.x > src.width - 1 || p.y > src.height - 1) page.data.fill(255, (y * page.width + x) * 4, (y * page.width + x + 1) * 4)
    }
  }
  return { page, grid: { from: margin * cell, to: (margin + cols) * cell } }
}

/** How far columns may lean, as sideways shift per pixel down. */
const MAX_LEAN = 0.2

/**
 * Stands leaning columns upright, for a photo with no grid to straighten it by.
 *
 * Upright columns have the starts of all their lines, and the gaps beside them, above one
 * another, so the print gathers in fewer pixel columns than at any other lean.
 */
export function uprightColumns(page: PixelBuffer): PixelBuffer {
  const { width, height, data } = page
  const ink: { x: number; y: number }[] = []
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) if (data[(y * width + x) * 4] < 150) ink.push({ x, y: y - height / 2 })
  }
  let lean = 0
  let most = -1
  for (let k = -MAX_LEAN; k <= MAX_LEAN + 1e-9; k += 0.01) {
    const counts = new Float64Array((width >> 2) + 1)
    for (const p of ink) {
      const column = Math.round((p.x - k * p.y) / 4)
      if (column >= 0 && column < counts.length) counts[column]++
    }
    let total = 0
    for (const count of counts) total += count * count
    if (total > most) {
      most = total
      lean = k
    }
  }
  return resample(page, width, height, (x, y) => ({ x: Math.max(0, Math.min(width - 1, x + lean * (y - height / 2))), y }))
}

/** The widest gap between two columns of one page, as a share of the clue area. A spine is at least twice this. */
const MAX_COLUMN_GAP = 0.035

/** Where the printed columns of a page of clues stand, from left to right. */
export function columnSpans(page: PixelBuffer, rightToLeft: boolean): Span[] {
  const { width, height, data } = page
  const bands = 24
  const bandHeight = Math.floor(height / bands)
  /** For each x, in how many bands there is print. */
  const busy = new Array<number>(width).fill(0)
  for (let band = 0; band < bands; band++) {
    for (let x = 0; x < width; x++) {
      let dark = 0
      for (let y = band * bandHeight; y < (band + 1) * bandHeight; y += 2) if (data[(y * width + x) * 4] < 150) dark++
      // A ruled line between columns is dark all the way down; text never is.
      if (dark > 1 && dark < bandHeight * 0.4) busy[x]++
    }
  }

  const least = Math.round(width * 0.008)
  const columns: Span[] = []
  let start = -1
  let lastBusy = -1
  for (let x = 0; x < width; x++) {
    if (busy[x] <= bands * 0.12) continue
    if (start === -1) start = x
    else if (x - lastBusy > least) {
      columns.push({ from: start, to: lastBusy })
      start = x
    }
    lastBusy = x
  }
  if (start !== -1) columns.push({ from: start, to: lastBusy })

  // Clue numbers set well apart from the text look like a column of their own. They stand
  // where the lines start, so on the right in Hebrew.
  const joined: Span[] = []
  for (const column of columns) {
    const last = joined.at(-1)
    const narrow = (c: Span) => c.to - c.from < width * 0.07
    const numbers = last && (rightToLeft ? narrow(column) && !narrow(last) : narrow(last) && !narrow(column))
    if (last && numbers && column.from - last.to < width * 0.03) last.to = column.to
    else joined.push({ ...column })
  }

  return joined.filter((c) => c.to - c.from > width * 0.07)
}

/**
 * Splits a page of clues into its printed columns, in reading order.
 *
 * Text readers tend to run straight across neighbouring columns, which mixes two clues in
 * one line. A gap counts as one between columns when it stays clear over most of the page:
 * a heading or a drawing may cross it.
 *
 * With `under`, only the columns below that stretch are kept, and those close beside them: a
 * grid may be narrower than its clues. Past a wider gap is the facing page, which has clues
 * and headings of its own.
 */
export function splitColumns(page: PixelBuffer, rightToLeft: boolean, under?: Span): PixelBuffer[] {
  const { width, height } = page
  const pad = Math.round(width * 0.004)
  const spans = columnSpans(page, rightToLeft)
  let first = 0
  let last = spans.length - 1
  if (under) {
    const below = spans.map((c) => c.to > under.from && c.from < under.to)
    first = below.indexOf(true)
    last = below.lastIndexOf(true)
    if (first === -1) return []
    const near = (left: Span, right: Span) => right.from - left.to < width * MAX_COLUMN_GAP
    while (first > 0 && near(spans[first - 1], spans[first])) first--
    while (last < spans.length - 1 && near(spans[last], spans[last + 1])) last++
  }
  const found = spans.slice(first, last + 1).map((c) => {
    const from = Math.max(0, c.from - pad)
    return cropBuffer(page, from, 0, Math.min(width, c.to + pad) - from, height)
  })
  return rightToLeft ? found.reverse() : found
}

/** The steepest a line of print may still run, and the most it may bow, after straightening. */
const MAX_SLOPE = 0.28
const SLOPE_STEP = 0.02
const MAX_BOW = 0.06
const BOW_STEP = 0.01

/** The path of a line of print: how far it has moved down at `t`, from -1 (left) to 1, in column widths. */
interface Path {
  slope: number
  bow: number
}
const pathAt = ({ slope, bow }: Path, t: number) => (slope / 2) * t + bow * t * t

/**
 * Turns lines of print level.
 *
 * Near the spine a page curls away, so its lines climb and bend more and more towards the
 * bottom. The path of the lines is measured in overlapping bands down the column: along the
 * right path, print falls into few rows with clear paper in between.
 */
export function levelLines(column: PixelBuffer): PixelBuffer {
  const { width, height, data } = column
  const bands = Math.max(1, Math.round(height / (width * 0.35)))
  const bandHeight = height / bands
  const paths: Path[] = []
  for (let slope = -MAX_SLOPE; slope <= MAX_SLOPE + 1e-9; slope += SLOPE_STEP) {
    for (let bow = -MAX_BOW; bow <= MAX_BOW + 1e-9; bow += BOW_STEP) paths.push({ slope, bow })
  }

  const scores = Array.from({ length: bands }, (_, band) => {
    const from = Math.max(0, Math.round((band - 0.3) * bandHeight))
    const to = Math.min(height, Math.round((band + 1.3) * bandHeight))
    const ink: { t: number; y: number }[] = []
    for (let x = 0; x < width; x += 3) {
      const found: number[] = []
      for (let y = from; y < to; y += 2) if (data[(y * width + x) * 4] < 150) found.push(y - from)
      // A ruled line or frame beside the text says nothing about the text.
      if (found.length > ((to - from) / 2) * 0.5) continue
      for (const y of found) ink.push({ t: (2 * x) / width - 1, y })
    }
    return paths.map((path) => {
      const rows = new Float64Array(((to - from) >> 1) + 1)
      for (const p of ink) {
        const row = Math.round((p.y - pathAt(path, p.t) * width) / 2)
        if (row >= 0 && row < rows.length) rows[row]++
      }
      let total = 0
      for (const count of rows) total += count * count
      return total
    })
  })

  // Neighbouring bands curl alike, so a band with a drawing in it follows the others.
  const steps = paths.map((a) => paths.map((b) => Math.abs(a.slope - b.slope) / SLOPE_STEP + Math.abs(a.bow - b.bow) / BOW_STEP))
  let cost = paths.map(() => 0)
  const cameFrom: number[][] = []
  for (const band of scores) {
    const most = Math.max(...band) || 1
    const from = paths.map(() => 0)
    cost = paths.map((_, i) => {
      let best = -Infinity
      for (let j = 0; j < paths.length; j++) {
        const value = cost[j] - 0.02 * steps[i][j]
        if (value > best) {
          best = value
          from[i] = j
        }
      }
      return best + band[i] / most
    })
    cameFrom.push(from)
  }
  const chosen = new Array<number>(bands)
  chosen[bands - 1] = cost.indexOf(Math.max(...cost))
  for (let b = bands - 1; b > 0; b--) chosen[b - 1] = cameFrom[b][chosen[b]]

  return resample(column, width, height, (x, y) => {
    const at = Math.max(0, Math.min(bands - 1, y / bandHeight - 0.5))
    const b = Math.floor(at)
    const t = (2 * x) / width - 1
    const above = pathAt(paths[chosen[b]], t)
    const below = pathAt(paths[chosen[Math.min(bands - 1, b + 1)]], t)
    return { x, y: Math.max(0, Math.min(height - 1, y + (above + (below - above) * (at - b)) * width)) }
  })
}
