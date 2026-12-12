import { describe, expect, it } from 'vitest'
import { binarize, cropMargin, inkRatio, otsuThreshold, type PixelBuffer } from './imageProcessing'

/** Builds a buffer from rows of grey values, one character per pixel. */
function buffer(rows: number[][]): PixelBuffer {
  const height = rows.length
  const width = rows[0].length
  const data = new Uint8ClampedArray(width * height * 4)
  rows.forEach((row, y) =>
    row.forEach((v, x) => {
      const i = (y * width + x) * 4
      data[i] = data[i + 1] = data[i + 2] = v
      data[i + 3] = 255
    }),
  )
  return { width, height, data }
}

const grey = (v: number, n: number) => Array(n).fill(v)

describe('cropMargin', () => {
  it('removes the same border from every side', () => {
    const b = buffer(Array.from({ length: 10 }, () => grey(200, 10)))
    const cropped = cropMargin(b, 0.2)
    expect(cropped.width).toBe(6)
    expect(cropped.height).toBe(6)
  })

  it('keeps the middle of the cell, which is where the glyph is', () => {
    // A 5x5 cell whose border is black and whose centre is white.
    const rows = Array.from({ length: 5 }, (_, y) =>
      Array.from({ length: 5 }, (_, x) => (y === 0 || x === 0 || y === 4 || x === 4 ? 0 : 255)),
    )
    const cropped = cropMargin(buffer(rows), 0.2)
    expect(cropped.width).toBe(3)
    for (let i = 0; i < cropped.data.length; i += 4) expect(cropped.data[i]).toBe(255)
  })

  it('this is the bug it exists for: OCR saw a border that inkRatio did not', () => {
    // A cell that is empty apart from a 2px grid line down its left edge, which is just
    // inside the 12% margin inkRatio skips on a 20px cell.
    const rows = Array.from({ length: 20 }, () =>
      Array.from({ length: 20 }, (_, x) => (x < 2 ? 0 : 255)),
    )
    const cell = buffer(rows)

    // inkRatio already skipped the margin, so it correctly called this empty...
    expect(inkRatio(cell)).toBe(0)
    // ...while the raw cell handed to OCR was 10% black bar.
    const rawDark = [...Array(400).keys()].filter((p) => cell.data[p * 4] === 0).length
    expect(rawDark / 400).toBeCloseTo(0.1)
    // Cropping makes the two agree.
    const cropped = cropMargin(cell)
    const croppedDark = [...Array(cropped.width * cropped.height).keys()].filter(
      (p) => cropped.data[p * 4] === 0,
    ).length
    expect(croppedDark).toBe(0)
  })

  it('never returns an empty buffer, however small the input', () => {
    const tiny = cropMargin(buffer([[128]]), 0.4)
    expect(tiny.width).toBeGreaterThanOrEqual(1)
    expect(tiny.height).toBeGreaterThanOrEqual(1)
  })
})

describe('otsuThreshold', () => {
  it('lands between the two groups', () => {
    const b = buffer([grey(40, 5).concat(grey(210, 5))])
    const cut = otsuThreshold(b)
    expect(cut).toBeGreaterThan(40)
    expect(cut).toBeLessThanOrEqual(210)
  })

  it('separates a dark glyph on a dark background, which a fixed 128 cut cannot', () => {
    // A photograph in shadow: "white" paper at 90, ink at 20. Both are below 128, so a
    // global threshold would blacken the whole cell and lose the glyph entirely.
    const rows = Array.from({ length: 10 }, (_, y) =>
      Array.from({ length: 10 }, (_, x) => (y >= 4 && y <= 6 && x >= 4 && x <= 6 ? 20 : 90)),
    )
    const shadowed = buffer(rows)

    const fixed = binarize(shadowed, 128)
    const everythingBlack = [...Array(100).keys()].every((p) => fixed.data[p * 4] === 0)
    expect(everythingBlack).toBe(true)

    const adaptive = binarize(shadowed)
    const black = [...Array(100).keys()].filter((p) => adaptive.data[p * 4] === 0).length
    expect(black).toBe(9) // exactly the 3x3 glyph
  })
})

describe('binarize', () => {
  it('produces only pure black and pure white', () => {
    const b = buffer([[0, 60, 127, 128, 200, 255]])
    const out = binarize(b, 128)
    for (let i = 0; i < out.data.length; i += 4) {
      expect([0, 255]).toContain(out.data[i])
      expect(out.data[i + 3]).toBe(255)
    }
  })

  it('strips a colour cast, so a tinted puzzle reads like black ink on white', () => {
    // Slate-blue digit on pale blue, as in the screenshot that prompted this.
    const width = 4
    const data = new Uint8ClampedArray(width * 4)
    const px = [
      [219, 231, 243],
      [219, 231, 243],
      [59, 90, 122],
      [219, 231, 243],
    ]
    px.forEach(([r, g, bl], i) => {
      data[i * 4] = r
      data[i * 4 + 1] = g
      data[i * 4 + 2] = bl
      data[i * 4 + 3] = 255
    })

    const out = binarize({ width, height: 1, data })
    expect([out.data[0], out.data[4], out.data[8], out.data[12]]).toEqual([255, 255, 0, 255])
  })

  it('leaves a blank cell blank instead of inventing a glyph in the noise', () => {
    const flat = buffer(Array.from({ length: 8 }, () => grey(240, 8)))
    const out = binarize(flat)
    const black = [...Array(64).keys()].filter((p) => out.data[p * 4] === 0).length
    expect(black).toBe(0)
  })
})
