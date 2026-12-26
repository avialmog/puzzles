import { describe, expect, it } from 'vitest'
import type { PixelBuffer } from '../imageProcessing/imageProcessing'
import { levelLines, splitColumns } from './cluePage'

/** Paper with ink wherever `ink` says so. */
function paint(width: number, height: number, ink: (x: number, y: number) => boolean): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4).fill(235)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ink(x, y)) data.fill(60, (y * width + x) * 4, (y * width + x) * 4 + 3)
  return { width, height, data }
}
const dark = (b: PixelBuffer, x: number, y: number) => b.data[(y * b.width + x) * 4] < 150

describe('splitColumns', () => {
  // Two columns of text lines with a ruled line between them.
  const page = paint(600, 480, (x, y) => (x === 300 ? true : y % 24 < 8 && x % 7 < 4 && ((x > 40 && x < 260) || (x > 340 && x < 560))))

  it('finds both columns and ignores the ruled line', () => {
    expect(splitColumns(page, false)).toHaveLength(2)
  })

  it('starts from the right for Hebrew', () => {
    const marked = paint(600, 480, (x, y) => y % 24 < 8 && x % 7 < 4 && ((x > 40 && x < 200) || (x > 340 && x < 560)))
    const [first, second] = splitColumns(marked, true)
    expect(first.width).toBeGreaterThan(second.width)
  })
})

describe('levelLines', () => {
  it('levels lines that climb and bend', () => {
    const path = (x: number) => { const t = (2 * x) / 400 - 1; return (-0.1 * t + 0.03 * t * t) * 400 }
    const level = levelLines(paint(400, 600, (x, y) => (((y - path(x)) % 40) + 40) % 40 < 10))
    // Along a row in the middle of the column, all ink or all paper.
    let mixed = 0
    for (let y = 200; y < 400; y++) {
      const share = Array.from({ length: 36 }, (_, i) => dark(level, 20 + i * 10, y)).filter(Boolean).length / 36
      if (share > 0.15 && share < 0.85) mixed++
    }
    expect(mixed).toBeLessThan(30)
  })
})
