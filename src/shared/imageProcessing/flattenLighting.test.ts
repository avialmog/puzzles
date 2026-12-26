import { describe, expect, it } from 'vitest'
import { cellBounds, extractCell, flattenLighting, inkRatio, type PixelBuffer } from './imageProcessing'

const CELL = 40
const CELLS = 9
const SIZE = CELL * CELLS

/** A 9x9 grid; `reflect` is how much light the print returns, `light` how much falls on it. */
function photo(reflect: (r: number, c: number, x: number, y: number) => number, light: (x: number, y: number) => number): PixelBuffer {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4
      const v = reflect(Math.floor(y / CELL), Math.floor(x / CELL), x % CELL, y % CELL) * light(x, y)
      data[i] = data[i + 1] = data[i + 2] = v
      data[i + 3] = 255
    }
  }
  return { width: SIZE, height: SIZE, data }
}

const ink = (b: PixelBuffer, r: number, c: number, margin?: number) =>
  inkRatio(extractCell(b, cellBounds(SIZE, CELLS, r, c)), 128, margin)

/** A stroke in every cell on the diagonal, blank paper elsewhere. */
const digits = (r: number, c: number, x: number, y: number) => (r === c && x > 15 && x < 24 && y > 8 && y < 32 ? 30 : 230)

function expectOnlyDiagonal(b: PixelBuffer) {
  for (let r = 0; r < CELLS; r++) {
    for (let c = 0; c < CELLS; c++) {
      if (r === c) expect(ink(b, r, c)).toBeGreaterThan(0.025)
      else expect(ink(b, r, c)).toBeLessThan(0.025)
    }
  }
}

describe('flattenLighting', () => {
  it('this is the bug it exists for: dim paper counted as ink', () => {
    const dim = photo(digits, () => 0.45)
    expect(ink(dim, 0, 5)).toBe(1)
    expectOnlyDiagonal(flattenLighting(dim))
  })

  it('leaves a well-lit photo readable', () => {
    expectOnlyDiagonal(flattenLighting(photo(digits, () => 1)))
  })

  it('finds print that is grey rather than black, and ignores print showing through', () => {
    // Levels measured on a real photo: digits at about 55% of the paper, show-through at 85%.
    const pale = (r: number, c: number, x: number, y: number) =>
      x < 2 || y < 2 ? 110 : digits(r, c, x, y) === 30 ? 135 : r === c + 1 && x > 15 && x < 24 ? 205 : 240
    const photographed = photo(pale, () => 1)
    expect(ink(photographed, 0, 0)).toBe(0)
    expectOnlyDiagonal(flattenLighting(photographed, CELL))
  })

  it('copes with light falling off across the page', () => {
    expectOnlyDiagonal(flattenLighting(photo(digits, (x, y) => 0.3 + (0.7 * (x + y)) / (2 * SIZE))))
  })

  it('copes with a sharp shadow edge cutting through cells', () => {
    const shadow = (x: number, y: number) => (x + y * 0.4 > SIZE * 0.75 ? 0.45 : 1)
    expectOnlyDiagonal(flattenLighting(photo(digits, shadow), CELL))
  })

  it.each([undefined, CELL])('keeps black crossword cells black, even side by side (cellPx %s)', (cellPx) => {
    const black = (r: number, c: number) => (r + c) % 2 === 0 || r === 4
    const flat = flattenLighting(photo((r, c) => (black(r, c) ? 25 : 230), () => 0.45), cellPx)
    for (let r = 0; r < CELLS; r++) {
      for (let c = 0; c < CELLS; c++) expect(ink(flat, r, c, 0.05) > 0.5).toBe(black(r, c))
    }
  })
})
