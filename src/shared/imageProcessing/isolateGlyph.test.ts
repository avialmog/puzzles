import { describe, expect, it } from 'vitest'
import { countHoles, findInkBlobs, isolateGlyph, isolateInk, type PixelBuffer } from './imageProcessing'

/** A white buffer; `paint` darkens the pixels it is given. */
function buffer(width: number, height: number, paint: (set: (x: number, y: number) => void) => void): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const set = (x: number, y: number) => {
    const i = (y * width + x) * 4
    data[i] = 0
    data[i + 1] = 0
    data[i + 2] = 0
  }
  paint(set)
  return { width, height, data }
}

function darkCount(b: PixelBuffer): number {
  let dark = 0
  for (let i = 0; i < b.data.length; i += 4) if (b.data[i] < 128) dark++
  return dark
}

function fillRect(set: (x: number, y: number) => void, x0: number, y0: number, w: number, h: number) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) set(x, y)
}

describe('findInkBlobs', () => {
  it('finds nothing in a blank cell', () => {
    expect(findInkBlobs(buffer(20, 20, () => {}))).toEqual([])
  })

  it('separates two runs of ink that do not touch', () => {
    const b = buffer(20, 20, (set) => {
      fillRect(set, 2, 2, 3, 3)
      fillRect(set, 12, 12, 2, 2)
    })
    expect(findInkBlobs(b).map((x) => x.count).sort((a, z) => z - a)).toEqual([9, 4])
  })

  it('treats diagonally-adjacent pixels as separate, being 4-connected', () => {
    const b = buffer(10, 10, (set) => {
      set(3, 3)
      set(4, 4)
    })
    expect(findInkBlobs(b)).toHaveLength(2)
  })

  it('records the box enclosing a run', () => {
    const b = buffer(20, 20, (set) => fillRect(set, 4, 6, 5, 8))
    const [blob] = findInkBlobs(b)
    expect({ minX: blob.minX, minY: blob.minY, maxX: blob.maxX, maxY: blob.maxY }).toEqual({
      minX: 4,
      minY: 6,
      maxX: 8,
      maxY: 13,
    })
  })
})

describe('isolateGlyph', () => {
  it('returns null for a cell with no ink, so the caller can mark it empty', () => {
    expect(isolateGlyph(buffer(20, 20, () => {}))).toBeNull()
  })

  it('returns null when the only ink is a speck too small to be a digit', () => {
    expect(isolateGlyph(buffer(40, 40, (set) => set(20, 20)))).toBeNull()
  })

  it('drops a grid line flush against the edge and keeps the digit inside', () => {
    // A 2px bar down the left edge, and a 6x10 "digit" in the middle.
    const b = buffer(30, 30, (set) => {
      fillRect(set, 0, 0, 2, 30)
      fillRect(set, 12, 10, 6, 10)
    })
    const glyph = isolateGlyph(b)!
    expect(darkCount(glyph)).toBe(60)
  })

  it('keeps the digit even when the grid line has more pixels than the digit', () => {
    const b = buffer(30, 30, (set) => {
      fillRect(set, 0, 0, 4, 30) // 120 pixels of line
      fillRect(set, 14, 14, 4, 4) // 16 pixels of digit
    })
    const glyph = isolateGlyph(b)!
    expect(darkCount(glyph)).toBe(16)
  })

  it('falls back to the largest run when every run touches the edge', () => {
    const b = buffer(30, 30, (set) => {
      fillRect(set, 0, 0, 2, 30)
      fillRect(set, 10, 0, 8, 12)
    })
    expect(darkCount(isolateGlyph(b)!)).toBe(96)
  })

  it('surrounds the glyph with white, which is what Tesseract is trained on', () => {
    const b = buffer(40, 40, (set) => fillRect(set, 15, 15, 10, 10))
    const glyph = isolateGlyph(b, 0.25)!
    // 10px glyph + 25% padding either side, and nothing dark on the border.
    expect(glyph.width).toBe(10 + 2 * 3)
    expect(glyph.height).toBe(glyph.width)
    for (let x = 0; x < glyph.width; x++) {
      expect(glyph.data[x * 4]).toBe(255)
      expect(glyph.data[((glyph.height - 1) * glyph.width + x) * 4]).toBe(255)
    }
  })

  it('squares up a tall narrow glyph instead of stretching it', () => {
    // A "1" is far taller than it is wide; the output must stay square and uncropped.
    const b = buffer(40, 40, (set) => fillRect(set, 18, 8, 3, 24))
    const glyph = isolateGlyph(b)!
    expect(glyph.width).toBe(glyph.height)
    expect(glyph.width).toBeGreaterThanOrEqual(24)
    expect(darkCount(glyph)).toBe(72)
  })

  it('keeps a centred tall digit, which must not be mistaken for a grid line', () => {
    const b = buffer(40, 40, (set) => {
      fillRect(set, 0, 0, 2, 40)
      fillRect(set, 20, 2, 3, 36)
    })
    expect(darkCount(isolateGlyph(b)!)).toBe(108)
  })

  it('does not drag in a second run that crosses the glyph box', () => {
    const b = buffer(40, 40, (set) => {
      fillRect(set, 10, 10, 12, 12) // the digit
      fillRect(set, 0, 14, 8, 2) // a line stub, inside the digit's rows but not touching it
    })
    expect(darkCount(isolateGlyph(b)!)).toBe(144)
  })
})

describe('countHoles', () => {
  /** Draws `rows` of # and . at 4 pixels a character, with white around it. */
  function glyph(rows: string[]): PixelBuffer {
    const scale = 4
    const size = (Math.max(rows.length, rows[0].length) + 2) * scale
    const data = new Uint8ClampedArray(size * size * 4).fill(255)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (rows[Math.floor(y / scale) - 1]?.[Math.floor(x / scale) - 1] !== '#') continue
        const i = (y * size + x) * 4
        data[i] = data[i + 1] = data[i + 2] = 0
      }
    }
    return { width: size, height: size, data }
  }

  it('tells an 8 from a 6 and a 3', () => {
    expect(countHoles(glyph(['####', '#..#', '####', '#..#', '####']))).toBe(2)
    expect(countHoles(glyph(['####', '#...', '####', '#..#', '####']))).toBe(1)
    expect(countHoles(glyph(['####', '...#', '####', '...#', '####']))).toBe(0)
  })
})

describe('isolateInk', () => {
  it('keeps every piece of the print but not the grid line at the edge', () => {
    const size = 60
    const data = new Uint8ClampedArray(size * size * 4).fill(255)
    const ink = (x0: number, y0: number, w: number, h: number) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3)
    }
    ink(0, 0, 2, 60)
    ink(15, 20, 5, 20)
    ink(30, 20, 5, 20)
    const cut = isolateInk({ width: size, height: size, data }, 4)!
    expect([cut.width, cut.height]).toEqual([20 + 8, 20 + 8])
    expect(findInkBlobs(cut)).toHaveLength(2)
  })
})
