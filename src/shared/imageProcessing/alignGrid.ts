import { applyHomography, computeHomography, flattenLighting, warpToSquare } from './imageProcessing'
import type { PixelBuffer, Point } from './imageProcessing'

type Quad = [Point, Point, Point, Point]

/** Size of one cell in the small picture the search runs on. */
const CELL = 30
/** How far around the tapped quad to look, in cells. */
const MARGIN_CELLS = 1
/** A corner is never moved further than this, in cells, so the grid cannot slip a row. */
const MAX_SHIFT_CELLS = 0.45
/** Share of the predicted lines that must be printed before the result is believed. */
const MIN_COVERAGE = 0.5
const SAMPLES_PER_CELL = 6

const squareOf = (size: number): Quad => [
  { x: 0, y: 0 },
  { x: size, y: 0 },
  { x: size, y: size },
  { x: 0, y: size },
]

/** 1 where there is ink, faded out over `radius` pixels so that a near miss still scores. */
function inkMap(buffer: PixelBuffer, radius: number): Float32Array {
  const { width, height, data } = buffer
  let map = new Float32Array(width * height)
  for (let i = 0; i < map.length; i++) map[i] = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 128 * 3 ? 1 : 0

  for (let pass = 0; pass < radius; pass++) {
    const fade = 1 - (pass + 1) / (radius + 1)
    const next = map.slice()
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x
        if (map[i] === 0 && (map[i - 1] || map[i + 1] || map[i - width] || map[i + width])) next[i] = fade
      }
    }
    map = next
  }
  return map
}

/** Average ink under the lines of a `cells` x `cells` grid drawn between `corners`. */
function lineCoverage(map: Float32Array, width: number, corners: Quad, cells: number): number {
  const h = computeHomography(squareOf(cells), corners)
  const steps = cells * SAMPLES_PER_CELL
  let sum = 0
  let count = 0
  const add = (u: number, v: number) => {
    const p = applyHomography(h, u, v)
    const x = Math.round(p.x)
    const y = Math.round(p.y)
    if (x >= 0 && y >= 0 && x < width && y < width) sum += map[y * width + x]
    count++
  }
  for (let line = 0; line <= cells; line++) {
    for (let s = 0; s < steps; s++) {
      // Half-steps, so no sample sits on a crossing, where both directions have ink.
      const t = (s + 0.5) / SAMPLES_PER_CELL
      add(line, t)
      add(t, line)
    }
  }
  return sum / count
}

/** Which corners (TL, TR, BR, BL) move together: all, each side, and each one alone. */
const MOVES = [[0, 1, 2, 3], [0, 1], [1, 2], [2, 3], [3, 0], [0], [1], [2], [3]]

/**
 * Moves tapped corners onto the grid that is actually printed there.
 *
 * A fingertip covers more of the preview than a grid line does, and a puzzle often has a
 * second frame around it, so taps land a few millimetres off. That is enough to put a grid
 * line through the middle of a cell, where it reads as a digit or hides one.
 *
 * Only the printed lines are used, and all of them at once, so a doubled border does not
 * mislead it. With no lines to find, as in many word searches, the taps are kept.
 */
export function alignGrid(src: PixelBuffer, tapped: Quad, cells: number, hasBlackCells = false): Quad {
  const size = cells * CELL
  const margin = MARGIN_CELLS * CELL
  const full = size + 2 * margin

  // The search picture: the tapped quad with a margin all round, straightened and evenly lit.
  const toSource = computeHomography(squareOf(size), tapped)
  const outer = squareOf(full).map((p) => applyHomography(toSource, p.x - margin, p.y - margin)) as Quad
  const picture = flattenLighting(warpToSquare(src, outer, full), hasBlackCells ? undefined : CELL)

  const start = squareOf(size).map((p) => ({ x: p.x + margin, y: p.y + margin })) as Quad
  const limit = MAX_SHIFT_CELLS * CELL
  let best = start

  for (const step of [6, 3, 1.5, 0.75]) {
    const map = inkMap(picture, Math.round(step * 1.5))
    let score = lineCoverage(map, full, best, cells)
    for (let improved = true, round = 0; improved && round < 20; round++) {
      improved = false
      for (const move of MOVES) {
        for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
          const next = best.map((p, i) => (move.includes(i) ? { x: p.x + dx, y: p.y + dy } : p)) as Quad
          if (next.some((p, i) => Math.abs(p.x - start[i].x) > limit || Math.abs(p.y - start[i].y) > limit)) continue
          const nextScore = lineCoverage(map, full, next, cells)
          if (nextScore > score + 1e-6) {
            best = next
            score = nextScore
            improved = true
          }
        }
      }
    }
  }

  if (lineCoverage(inkMap(picture, 1), full, best, cells) < MIN_COVERAGE) return tapped
  return best.map((p) => applyHomography(toSource, p.x - margin, p.y - margin)) as Quad
}
