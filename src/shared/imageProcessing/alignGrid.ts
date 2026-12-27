import { applyHomography, computeHomography, flattenLighting, warpToRect } from './imageProcessing'
import type { PixelBuffer, Point } from './imageProcessing'

type Quad = [Point, Point, Point, Point]

/** Size of one cell in the small picture the search runs on. */
const CELL = 30
/** How far around the tapped quad to look, in cells. */
const MARGIN_CELLS = 1.6
/** A corner is never moved further than this, in cells, so the grid cannot slip a row. */
const MAX_SHIFT_CELLS = 0.45
/** Share of the predicted lines that must be printed before the result is believed. */
const MIN_COVERAGE = 0.6
/** The same for a grid with next to nothing in it. Only its lines can score at all, so pale ones will do. */
const MIN_EMPTY_COVERAGE = 0.3
/** Above this, there is no point looking for a better fit. */
const GOOD_COVERAGE = 0.84
/** How many times to shake a poor fit loose. */
const SHAKES = 24
/** The furthest a side of the grid may bow out, in cells. */
const MAX_BEND_CELLS = 1.3
/** Step sizes of the search, coarse to fine, in search-picture pixels. */
const STEPS = [6, 3, 1.5, 0.75]

/** How many cells a grid has. Crosswords are often wider than they are tall. */
export interface GridDims {
  cols: number
  rows: number
}

const rectOf = (width: number, height: number): Quad => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
]

/** Shrinks to half size by averaging, which keeps hairlines that plain sampling would skip. */
function halve({ width, height, data }: PixelBuffer): PixelBuffer {
  const w = width >> 1
  const h = height >> 1
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * 2 * width + x * 2) * 4
      for (let c = 0; c < 4; c++) {
        out[(y * w + x) * 4 + c] = (data[i + c] + data[i + 4 + c] + data[i + width * 4 + c] + data[i + width * 4 + 4 + c]) / 4
      }
    }
  }
  return { width: w, height: h, data: out }
}

/**
 * How much each pixel looks like print, 0 to 1, fading out over `radius` pixels so that a
 * near miss still scores.
 *
 * Shades count, not just clear ink: a hairline shrunk to the search picture is only a
 * little darker than the paper, and those hairlines are most of the grid.
 */
function inkMap(buffer: PixelBuffer, radius: number): Float32Array {
  const { width, height, data } = buffer
  let map = new Float32Array(width * height)
  for (let i = 0; i < map.length; i++) {
    const level = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3
    map[i] = Math.max(0, Math.min(1, (215 - level) / 90))
  }

  for (let pass = 0; pass < radius; pass++) {
    const next = map.slice()
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x
        const near = Math.max(map[i - 1], map[i + 1], map[i - width], map[i + width]) - 1 / (radius + 1)
        if (near > next[i]) next[i] = near
      }
    }
    map = next
  }
  return map
}

/**
 * How a page bends away from flat, in search-picture pixels.
 *
 * A book page curls towards its spine, which bows the lines running across it, usually more
 * on one side of the grid than the other. Each side of the grid gets a bow and a skew (an
 * S-shape or a bow with its peak off centre); between two opposite sides they blend.
 *
 * Seen from above, the part that slopes down to the spine is also foreshortened, so its
 * cells look narrower than the rest. The two crowding pairs shift lines along the page to
 * allow for that.
 */
type Bend = readonly number[]
const FLAT: Bend = Array(14).fill(0)
/** Index into `Bend`: the bow of the top, bottom, left and right side. The skew follows it. */
const TOP = 0
const BOTTOM = 2
const LEFT = 4
const RIGHT = 6
/** Uneven column widths, and uneven row heights. */
const CROWD_X = 8
const CROWD_Y = 11

interface Shape {
  corners: Quad
  bend: Bend
}

/** Maps grid position (0..1, 0..1) to the search picture. */
function shapeMapper({ corners, bend }: Shape): (u: number, v: number) => Point {
  const h = computeHomography(rectOf(1, 1), corners)
  // Both terms vanish at the ends, so a corner stays a corner however the sides bend.
  const side = (i: number, t: number) => 4 * t * (1 - t) * (bend[i] + bend[i + 1] * (2 * t - 1))
  // Crowding is sharpest right beside the spine, which takes one more term to follow.
  const crowd = (i: number, t: number) => side(i, t) + 4 * t * (1 - t) * bend[i + 2] * (2 * t - 1) ** 2
  return (u, v) => {
    const p = applyHomography(h, u, v)
    p.y += side(TOP, u) * (1 - v) + side(BOTTOM, u) * v + crowd(CROWD_Y, v)
    p.x += side(LEFT, v) * (1 - u) + side(RIGHT, v) * u + crowd(CROWD_X, u)
    return p
  }
}

/** Fewer on big grids, which have lines to spare; otherwise a 20x20 would take five times as long. */
const samplesPerCell = (cells: number) => (cells <= 10 ? 4 : cells <= 16 ? 3 : 2)

/** Average ink under the lines of a grid laid out as `shape`. */
function lineCoverage(map: Float32Array, width: number, shape: Shape, dims: GridDims, direction?: 'across' | 'down'): number {
  const at = shapeMapper(shape)
  const height = map.length / width
  const perCell = samplesPerCell(Math.max(dims.cols, dims.rows))
  let sum = 0
  let count = 0
  const add = (u: number, v: number) => {
    const p = at(u, v)
    const x = Math.round(p.x)
    const y = Math.round(p.y)
    if (x >= 0 && y >= 0 && x < width && y < height) sum += map[y * width + x]
    count++
  }
  // Half-steps, so no sample sits on a crossing, where both directions have ink.
  const alongDown = dims.rows * perCell
  const alongAcross = dims.cols * perCell
  if (direction !== 'across') {
    for (let line = 0; line <= dims.cols; line++) {
      for (let s = 0; s < alongDown; s++) add(line / dims.cols, (s + 0.5) / alongDown)
    }
  }
  if (direction !== 'down') {
    for (let line = 0; line <= dims.rows; line++) {
      for (let s = 0; s < alongAcross; s++) add((s + 0.5) / alongAcross, line / dims.rows)
    }
  }
  return sum / count
}

/** How far a single crossing may move in the last step, in search-picture pixels. */
const MAX_SETTLE = 7
/** How strongly crossings hold on to their neighbours. Higher keeps the grid smoother. */
const STIFFNESS = 0.004

/**
 * Lets every crossing of the grid slide a little to sit on the print.
 *
 * Real pages have dents and curls that no short formula covers. Each crossing is judged by
 * the four stretches of line that meet in it, and is held back by its neighbours, so a
 * digit beside a line cannot drag one crossing away by itself.
 */
function settleCrossings(
  map: Float32Array,
  width: number,
  base: (u: number, v: number) => Point,
  { cols, rows }: GridDims,
): (u: number, v: number) => Point {
  const height = map.length / width
  const n = cols + 1
  const home: Point[] = []
  for (let r = 0; r <= rows; r++) for (let c = 0; c < n; c++) home.push(base(c / cols, r / rows))
  const shift: Point[] = home.map(() => ({ x: 0, y: 0 }))

  const neighbours = home.map((_, i) => {
    const r = Math.floor(i / n)
    const c = i % n
    return [r > 0 ? i - n : -1, r < rows ? i + n : -1, c > 0 ? i - 1 : -1, c < cols ? i + 1 : -1].filter((k) => k >= 0)
  })
  const inkBetween = (a: Point, b: Point) => {
    let sum = 0
    for (let s = 0; s < 12; s++) {
      const t = (s + 0.5) / 12
      const x = Math.round(a.x + (b.x - a.x) * t)
      const y = Math.round(a.y + (b.y - a.y) * t)
      if (x >= 0 && y >= 0 && x < width && y < height) sum += map[y * width + x]
    }
    return sum / 12
  }
  const worth = (i: number, dx: number, dy: number) => {
    const p = { x: home[i].x + dx, y: home[i].y + dy }
    let total = 0
    for (const k of neighbours[i]) {
      total += inkBetween(p, { x: home[k].x + shift[k].x, y: home[k].y + shift[k].y })
      total -= STIFFNESS * ((dx - shift[k].x) ** 2 + (dy - shift[k].y) ** 2)
    }
    return total
  }

  for (let round = 0; round < 25; round++) {
    let moved = false
    for (let i = 0; i < home.length; i++) {
      let score = worth(i, shift[i].x, shift[i].y)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = shift[i].x + dx
        const y = shift[i].y + dy
        if (Math.abs(x) > MAX_SETTLE || Math.abs(y) > MAX_SETTLE) continue
        const next = worth(i, x, y)
        if (next > score + 1e-6) {
          shift[i] = { x, y }
          score = next
          moved = true
        }
      }
    }
    if (!moved) break
  }

  return (u, v) => {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(u * cols)))
    const r = Math.max(0, Math.min(rows - 1, Math.floor(v * rows)))
    const fx = u * cols - c
    const fy = v * rows - r
    const i = r * n + c
    const blend = (key: 'x' | 'y') =>
      (shift[i][key] * (1 - fx) + shift[i + 1][key] * fx) * (1 - fy) +
      (shift[i + n][key] * (1 - fx) + shift[i + n + 1][key] * fx) * fy
    const p = base(u, v)
    return { x: p.x + blend('x'), y: p.y + blend('y') }
  }
}

/** Which corners (TL, TR, BR, BL) move together: all, each side, and each one alone. */
const CORNER_MOVES = [[0, 1, 2, 3], [0, 1], [1, 2], [2, 3], [3, 0], [0], [1], [2], [3]]
/** Which bends change together: opposite bows, then every number alone. */
const BEND_MOVES = [[TOP, BOTTOM], [LEFT, RIGHT], ...FLAT.map((_, i) => [i])]

/**
 * Finds the grid that is actually printed near four tapped corners.
 *
 * A fingertip covers more of the preview than a grid line does, and a puzzle often has a
 * second frame around it, so taps land a few millimetres off. That is enough to put a grid
 * line through the middle of a cell, where it reads as a digit or hides one. A page curving
 * into the spine of a book does the same even when the taps are perfect.
 *
 * Only the printed lines are used, and all of them at once, so a doubled border does not
 * mislead it. With no lines to find, as in many word searches, the taps are kept.
 *
 * Returns a map from grid position (0..1, 0..1) to a point in `src`.
 */
export function alignGrid(
  src: PixelBuffer,
  tapped: Quad,
  size: number | GridDims,
  hasBlackCells = false,
  mostlyEmpty = false,
): (u: number, v: number) => Point {
  const cells: GridDims = typeof size === 'number' ? { cols: size, rows: size } : size
  const longest = Math.max(cells.cols, cells.rows)
  const width = cells.cols * CELL
  const height = cells.rows * CELL
  const margin = MARGIN_CELLS * CELL
  const full = width + 2 * margin
  const fullHeight = height + 2 * margin

  // The search picture: the tapped quad with a margin all round, straightened and evenly lit.
  const toSource = computeHomography(rectOf(width, height), tapped)
  const outer = rectOf(full, fullHeight).map((p) => applyHomography(toSource, p.x - margin, p.y - margin)) as Quad
  const picture = flattenLighting(halve(warpToRect(src, outer, full * 2, fullHeight * 2)), hasBlackCells ? undefined : CELL)

  const start = rectOf(width, height).map((p) => ({ x: p.x + margin, y: p.y + margin })) as Quad
  const maxShift = MAX_SHIFT_CELLS * CELL
  const maxBend = MAX_BEND_CELLS * CELL
  const maps = STEPS.map((step) => inkMap(picture, Math.round(step * 1.5)))
  const exact = inkMap(picture, 2)

  /** Climbs from `from` to the nearest best fit, in steps starting at `STEPS[first]`. */
  function climb(from: Shape, first: number, last = STEPS.length - 1): Shape {
    let best = from
    for (let level = first; level <= last; level++) {
      const step = STEPS[level]
      let score = lineCoverage(maps[level], full, best, cells)
      const attempt = (next: Shape) => {
        const nextScore = lineCoverage(maps[level], full, next, cells)
        if (nextScore <= score + 1e-6) return false
        best = next
        score = nextScore
        return true
      }
      for (let improved = true, round = 0; improved && round < 20; round++) {
        improved = false
        for (const move of CORNER_MOVES) {
          for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
            const corners = best.corners.map((p, i) => (move.includes(i) ? { x: p.x + dx, y: p.y + dy } : p)) as Quad
            if (corners.some((p, i) => Math.abs(p.x - start[i].x) > maxShift || Math.abs(p.y - start[i].y) > maxShift)) continue
            if (attempt({ corners, bend: best.bend })) improved = true
          }
        }
        for (const move of BEND_MOVES) {
          for (const d of [step, -step]) {
            const bend = best.bend.map((b, i) => (move.includes(i) ? b + d : b))
            if (bend.some((b) => Math.abs(b) > maxBend)) continue
            if (attempt({ corners: best.corners, bend })) improved = true
          }
        }
      }
    }
    return best
  }

  const quality = (shape: Shape) => lineCoverage(exact, full, shape, cells)
  let best = climb({ corners: start, bend: FLAT }, 0)

  if (quality(best) < GOOD_COVERAGE) {
    // Climbing goes wrong when the start is over half a cell out, because the nearest line
    // is then the wrong one. So start again from a spread of bent pages and shifted taps,
    // and carry on from the few that look most promising.
    const starts: Shape[] = []
    // Crowding runs in the direction the page curls, which is across the bowed sides.
    for (const [a, b, crowd] of [[TOP, BOTTOM, CROWD_X], [LEFT, RIGHT, CROWD_Y]]) {
      for (const first of [-1, -0.67, -0.33, 0, 0.33, 0.67, 1]) {
        for (const second of [-1, -0.67, -0.33, 0, 0.33, 0.67, 1]) {
          for (const third of [-0.4, 0, 0.4]) {
            const bend = [...FLAT]
            bend[a] = first * CELL
            bend[b] = second * CELL
            bend[crowd] = third * CELL
            starts.push({ corners: start, bend })
          }
        }
      }
    }
    for (let i = 0; i < 16; i++) {
      const sign = (bit: number) => ((i >> bit) & 1 ? 1 : -1) * maxShift * 0.7
      starts.push({ corners: [
        { x: start[0].x + sign(0), y: start[0].y + sign(1) },
        { x: start[1].x + sign(2), y: start[1].y + sign(1) },
        { x: start[2].x + sign(2), y: start[2].y + sign(3) },
        { x: start[3].x + sign(0), y: start[3].y + sign(3) },
      ], bend: FLAT })
    }
    // Rough climbs are cheap, so many are tried; only the leaders are worth finishing.
    const rank = (shapes: Shape[], map: Float32Array, keep: number) =>
      shapes
        .map((shape) => ({ shape, score: lineCoverage(map, full, shape, cells) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, keep)
        .map((entry) => entry.shape)
    const rough = rank(starts, maps[0], Math.round(270 / longest)).map((shape) => climb(shape, 0, 1))
    const finished = rank(rough, maps[1], 5).map((shape) => climb(shape, 2))
    best = rank([best, ...finished], exact, 1)[0]

    // What is left is usually right except for one side, stuck on a neighbouring line.
    // Shaking the grid and climbing again frees it. The generator is seeded, so scanning
    // the same photo twice gives the same answer.
    let seed = 1
    const random = () => {
      seed = (seed * 48271) % 2147483647
      return (seed / 2147483647) * 2 - 1
    }
    for (let i = 0; i < (SHAKES * 9) / longest && quality(best) < GOOD_COVERAGE; i++) {
      const reach = CELL * (i % 3 === 0 ? 0.6 : 0.3)
      const shaken: Shape = {
        corners: best.corners.map((p, k) => ({
          x: Math.max(start[k].x - maxShift, Math.min(start[k].x + maxShift, p.x + random() * reach)),
          y: Math.max(start[k].y - maxShift, Math.min(start[k].y + maxShift, p.y + random() * reach)),
        })) as Quad,
        bend: best.bend.map((b) => Math.max(-maxBend, Math.min(maxBend, b + random() * reach))),
      }
      const found = climb(shaken, 0, 2)
      if (quality(found) > quality(best)) best = climb(found, 3)
    }
  }

  // Each direction has to hold up by itself. When a shaken photo has smeared one of them
  // away, the search lines up on columns of digits instead, and the taps are better.
  const weakest = Math.min(lineCoverage(exact, full, best, cells, 'across'), lineCoverage(exact, full, best, cells, 'down'))
  if (weakest < (mostlyEmpty ? MIN_EMPTY_COVERAGE : MIN_COVERAGE)) return (u, v) => applyHomography(toSource, u * width, v * height)
  // Coarse first, for crossings that are well off, then fine.
  const at = [maps[1], maps[2], exact].reduce((grid, map) => settleCrossings(map, full, grid, cells), shapeMapper(best))
  return (u, v) => {
    const p = at(u, v)
    return applyHomography(toSource, p.x - margin, p.y - margin)
  }
}
