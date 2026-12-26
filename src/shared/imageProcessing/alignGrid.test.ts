import { describe, expect, it } from 'vitest'
import { alignGrid } from './alignGrid'
import type { PixelBuffer, Point } from './imageProcessing'

const SIZE = 460
const LEFT = 50
const CELL = 40

/** A 9x9 grid from (50,50) to (410,410), optionally with a second frame 8px outside it. */
function page({ lines = true, frame = false } = {}): PixelBuffer {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const inside = (v: number, pad = 0) => v >= LEFT - pad - 1 && v <= LEFT + 9 * CELL + pad + 1
      const onLine = (v: number) => (v - LEFT + 1 + CELL) % CELL <= 2
      const onFrame = (v: number) => Math.abs(v - (LEFT - 8)) <= 1 || Math.abs(v - (LEFT + 9 * CELL + 8)) <= 1
      const ink =
        (lines && inside(x) && inside(y) && (onLine(x) || onLine(y))) ||
        (frame && inside(x, 8) && inside(y, 8) && (onFrame(x) || onFrame(y)))
      const i = (y * SIZE + x) * 4
      data[i] = data[i + 1] = data[i + 2] = ink ? 60 : 225
      data[i + 3] = 255
    }
  }
  return { width: SIZE, height: SIZE, data }
}

type Quad = [Point, Point, Point, Point]
const TRUE: Quad = [{ x: 50, y: 50 }, { x: 410, y: 50 }, { x: 410, y: 410 }, { x: 50, y: 410 }]
const off = (d: number[]): Quad => TRUE.map((p, i) => ({ x: p.x + d[i * 2], y: p.y + d[i * 2 + 1] })) as Quad

function expectOnGrid(found: Quad) {
  found.forEach((p, i) => {
    expect(Math.abs(p.x - TRUE[i].x)).toBeLessThan(2.5)
    expect(Math.abs(p.y - TRUE[i].y)).toBeLessThan(2.5)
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
    expect(alignGrid(page({ lines: false }), taps, 9)).toEqual(taps)
  })
})
