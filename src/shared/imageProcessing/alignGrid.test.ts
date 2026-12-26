import { describe, expect, it } from 'vitest'
import { alignGrid } from './alignGrid'
import type { PixelBuffer, Point } from './imageProcessing'

const SIZE = 460
const LEFT = 50
const CELL = 40

/** How far the page is lifted at a point: most in the middle of the top edge, none at the bottom. */
function bowAt(x: number, y: number, bow: number): number {
  const u = (x - LEFT) / (9 * CELL)
  const v = (y - LEFT) / (9 * CELL)
  return 4 * u * (1 - u) * bow * (1 - v)
}

/** A 9x9 grid from (50,50) to (410,410), optionally with a second frame 8px outside it. */
function page({ lines = true, frame = false, bow = 0 } = {}): PixelBuffer {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let row = 0; row < SIZE; row++) {
    for (let x = 0; x < SIZE; x++) {
      const y = row + Math.round(bowAt(x, row, bow))
      const inside = (v: number, pad = 0) => v >= LEFT - pad - 1 && v <= LEFT + 9 * CELL + pad + 1
      const onLine = (v: number) => (v - LEFT + 1 + CELL) % CELL <= 2
      const onFrame = (v: number) => Math.abs(v - (LEFT - 8)) <= 1 || Math.abs(v - (LEFT + 9 * CELL + 8)) <= 1
      const ink =
        (lines && inside(x) && inside(y) && (onLine(x) || onLine(y))) ||
        (frame && inside(x, 8) && inside(y, 8) && (onFrame(x) || onFrame(y)))
      const i = (row * SIZE + x) * 4
      data[i] = data[i + 1] = data[i + 2] = ink ? 60 : 225
      data[i + 3] = 255
    }
  }
  return { width: SIZE, height: SIZE, data }
}

type Quad = [Point, Point, Point, Point]
const TRUE: Quad = [{ x: 50, y: 50 }, { x: 410, y: 50 }, { x: 410, y: 410 }, { x: 50, y: 410 }]
const off = (d: number[]): Quad => TRUE.map((p, i) => ({ x: p.x + d[i * 2], y: p.y + d[i * 2 + 1] })) as Quad

/** Scans crop 12% off every side of a cell, so an error up to that does no harm. */
const TOLERANCE = CELL * 0.12

function expectOnGrid(map: (u: number, v: number) => Point) {
  const found = [map(0, 0), map(1, 0), map(1, 1), map(0, 1)]
  found.forEach((p, i) => {
    expect(Math.abs(p.x - TRUE[i].x)).toBeLessThan(TOLERANCE)
    expect(Math.abs(p.y - TRUE[i].y)).toBeLessThan(TOLERANCE)
  })
}

describe('alignGrid', () => {
  it('pulls taps that missed the corners onto the printed grid', () => {
    expectOnGrid(alignGrid(page(), off([-9, 7, 10, -6, 8, 9, -7, -10]), 9))
  })

  it('is not fooled by taps on an outer frame', () => {
    expectOnGrid(alignGrid(page({ frame: true }), off([-8, -8, 8, -8, 8, 8, -8, 8]), 9))
  })

  it('leaves good taps where they are', () => {
    expectOnGrid(alignGrid(page(), TRUE, 9))
  })

  it('keeps the taps when no lines are printed', () => {
    const taps = off([-9, 7, 10, -6, 8, 9, -7, -10])
    const map = alignGrid(page({ lines: false }), taps, 9)
    ;[map(0, 0), map(1, 0), map(1, 1), map(0, 1)].forEach((p, i) => {
      expect(p.x).toBeCloseTo(taps[i].x)
      expect(p.y).toBeCloseTo(taps[i].y)
    })
  })

  it('follows a page that curves by most of a cell', () => {
    const map = alignGrid(page({ bow: 32 }), TRUE, 9)
    for (const u of [1 / 3, 0.5, 2 / 3]) {
      for (const v of [0, 1 / 3, 2 / 3, 1]) {
        const p = map(u, v)
        // The printed line sits where the lift is undone.
        expect(Math.abs(p.y + bowAt(p.x, p.y, 32) - (LEFT + v * 9 * CELL))).toBeLessThan(3)
      }
    }
  })
})
