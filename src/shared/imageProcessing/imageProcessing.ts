export interface Point {
  x: number
  y: number
}

export interface PixelBuffer {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface Homography {
  h11: number
  h12: number
  h13: number
  h21: number
  h22: number
  h23: number
  h31: number
  h32: number
}

function solveLinearSystem(a: number[][], b: number[]): number[] {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]])

  for (let col = 0; col < n; col++) {
    let pivotRow = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivotRow][col])) pivotRow = r
    }
    ;[m[col], m[pivotRow]] = [m[pivotRow], m[col]]

    const pivot = m[col][col]
    for (let c = col; c <= n; c++) m[col][c] /= pivot

    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = m[r][col]
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c]
    }
  }

  return m.map((row) => row[n])
}

/** Computes the homography mapping each point in `from` to the corresponding point in `to`. */
export function computeHomography(from: [Point, Point, Point, Point], to: [Point, Point, Point, Point]): Homography {
  const a: number[][] = []
  const b: number[] = []

  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: X, y: Y } = to[i]
    a.push([x, y, 1, 0, 0, 0, -x * X, -y * X])
    b.push(X)
    a.push([0, 0, 0, x, y, 1, -x * Y, -y * Y])
    b.push(Y)
  }

  const [h11, h12, h13, h21, h22, h23, h31, h32] = solveLinearSystem(a, b)
  return { h11, h12, h13, h21, h22, h23, h31, h32 }
}

export function applyHomography(h: Homography, x: number, y: number): Point {
  const denom = h.h31 * x + h.h32 * y + 1
  return {
    x: (h.h11 * x + h.h12 * y + h.h13) / denom,
    y: (h.h21 * x + h.h22 * y + h.h23) / denom,
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function samplePixel(src: PixelBuffer, x: number, y: number): [number, number, number, number] {
  const sx = clamp(x, 0, src.width - 1)
  const sy = clamp(y, 0, src.height - 1)
  const x0 = Math.floor(sx)
  const y0 = Math.floor(sy)
  const x1 = Math.min(x0 + 1, src.width - 1)
  const y1 = Math.min(y0 + 1, src.height - 1)
  const fx = sx - x0
  const fy = sy - y0

  const at = (px: number, py: number, channel: number) => src.data[(py * src.width + px) * 4 + channel]

  const result: [number, number, number, number] = [0, 0, 0, 0]
  for (let c = 0; c < 4; c++) {
    const top = at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx
    const bottom = at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx
    result[c] = top * (1 - fy) + bottom * fy
  }
  return result
}

/** Perspective-corrects the quadrilateral `corners` (TL, TR, BR, BL) in `src` into an `outputSize`-square buffer. */
export function warpToSquare(src: PixelBuffer, corners: [Point, Point, Point, Point], outputSize: number): PixelBuffer {
  return warpToRect(src, corners, outputSize, outputSize)
}

/** Same as `warpToSquare`, for a grid that is wider than it is tall or the other way round. */
export function warpToRect(
  src: PixelBuffer,
  corners: [Point, Point, Point, Point],
  width: number,
  height: number,
): PixelBuffer {
  const destCorners: [Point, Point, Point, Point] = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ]
  const h = computeHomography(destCorners, corners)
  return resample(src, width, height, (x, y) => applyHomography(h, x, y))
}

/** Builds an `outputSize`-square buffer by asking `sourceOf` where in `src` each pixel comes from. */
export function resample(
  src: PixelBuffer,
  width: number,
  height: number,
  sourceOf: (x: number, y: number) => Point,
): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const { x: sx, y: sy } = sourceOf(x, y)
      const [r, g, b, a] = samplePixel(src, sx, sy)
      const i = (y * width + x) * 4
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = a
    }
  }

  return { width, height, data }
}

/**
 * Rescales points tapped on a preview canvas into the coordinate space of the full-size
 * image behind it. The preview is capped at a display width, so the corners a user taps
 * are in preview pixels while the pixels worth reading live in the original.
 */
export function scalePoints<T extends readonly Point[]>(points: T, factor: number): { [K in keyof T]: Point } {
  return points.map((p) => ({ x: p.x * factor, y: p.y * factor })) as { [K in keyof T]: Point }
}

/**
 * Sorts four tapped points into the TL, TR, BR, BL order `warpToSquare` expects.
 *
 * The warp pins its output corners to that order, so it takes whatever order the points
 * arrive in as the truth. Tapping the top-right corner first — the natural move when you
 * read right to left — handed it a quad wound the other way, and it dutifully produced a
 * mirrored grid. Tap order is a habit, not an instruction, so derive the order instead.
 *
 * Sorting by angle about the centroid imposes one winding (clockwise on screen, where y
 * grows downward), which fixes mirroring; rotating the cycle so the top-left-most point
 * comes first fixes rotation. Between them, any of the 8 ways to tap a quad lands here.
 */
export function orderCorners(points: [Point, Point, Point, Point]): [Point, Point, Point, Point] {
  const cx = (points[0].x + points[1].x + points[2].x + points[3].x) / 4
  const cy = (points[0].y + points[1].y + points[2].y + points[3].y) / 4

  const clockwise = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))

  let topLeft = 0
  for (let i = 1; i < 4; i++) {
    if (clockwise[i].x + clockwise[i].y < clockwise[topLeft].x + clockwise[topLeft].y) topLeft = i
  }

  return [
    clockwise[topLeft],
    clockwise[(topLeft + 1) % 4],
    clockwise[(topLeft + 2) % 4],
    clockwise[(topLeft + 3) % 4],
  ]
}

export interface CellBounds {
  x: number
  y: number
  size: number
}

export function cellBounds(outputSize: number, gridSize: number, row: number, col: number): CellBounds {
  const size = outputSize / gridSize
  return { x: col * size, y: row * size, size }
}

export function extractCell(buffer: PixelBuffer, bounds: CellBounds): PixelBuffer {
  const size = Math.round(bounds.size)
  const data = new Uint8ClampedArray(size * size * 4)
  const startX = Math.round(bounds.x)
  const startY = Math.round(bounds.y)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcX = clamp(startX + x, 0, buffer.width - 1)
      const srcY = clamp(startY + y, 0, buffer.height - 1)
      const srcI = (srcY * buffer.width + srcX) * 4
      const destI = (y * size + x) * 4
      data[destI] = buffer.data[srcI]
      data[destI + 1] = buffer.data[srcI + 1]
      data[destI + 2] = buffer.data[srcI + 2]
      data[destI + 3] = buffer.data[srcI + 3]
    }
  }

  return { width: size, height: size, data }
}

/** Luminance the paper is brought up to by `flattenLighting`. */
const PAPER_LEVEL = 235

/**
 * The luminance everything downstream treats as the line between ink and paper: the
 * default of `inkRatio`, and what `separateInk` maps the photo's own line onto.
 */
const INK_CUT = 128

/**
 * Where a photo's own ink-to-paper line may fall, as a share of the paper level. Above the
 * range is print showing through from the other side of the page; below it, real ink.
 */
const INK_CUT_RANGE = [0.45, 0.8] as const

/**
 * Moves the line between ink and paper to `INK_CUT`, in place.
 *
 * Print is not always black. Under a lamp the digits of a real photo came out mid-grey,
 * just on the paper side of the fixed line, and the scan reported them as empty cells
 * without a word. So the line is taken from the picture, and the levels either side of it
 * are stretched to fit.
 */
function separateInk(buffer: PixelBuffer): void {
  const lowest = PAPER_LEVEL * INK_CUT_RANGE[0]
  const highest = PAPER_LEVEL * INK_CUT_RANGE[1]
  const cut = clamp(otsuThreshold(buffer), lowest, highest)

  const levels = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) {
    levels[v] = v < cut ? (v * INK_CUT) / cut : INK_CUT + ((v - cut) * (PAPER_LEVEL - INK_CUT)) / (PAPER_LEVEL - cut)
  }
  for (let i = 0; i < buffer.data.length; i += 4) {
    buffer.data[i] = levels[buffer.data[i]]
    buffer.data[i + 1] = levels[buffer.data[i + 1]]
    buffer.data[i + 2] = levels[buffer.data[i + 2]]
  }
}

/** Sliding max or min over a square window, on a `size` x `size` grid of tiles. */
function tileFilter(tiles: number[], size: number, radius: number, pick: (...v: number[]) => number): number[] {
  return tiles.map((_, i) => {
    const cx = i % size
    const cy = (i - cx) / size
    let best = tiles[i]
    for (let y = Math.max(0, cy - radius); y <= Math.min(size - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(size - 1, cx + radius); x++) {
        best = pick(best, tiles[y * size + x])
      }
    }
    return best
  })
}

/** Sliding max or min along one axis of a single-channel image, by brute force. */
function slide(src: Uint8ClampedArray, width: number, height: number, radius: number, vertical: boolean, max: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length)
  const length = vertical ? height : width
  const lines = vertical ? width : height
  const step = vertical ? width : 1
  for (let line = 0; line < lines; line++) {
    const start = vertical ? line : line * width
    for (let p = 0; p < length; p++) {
      const to = Math.min(length - 1, p + radius)
      let i = start + Math.max(0, p - radius) * step
      let best = src[i]
      for (const end = start + to * step; i <= end; i += step) {
        if (max ? src[i] > best : src[i] < best) best = src[i]
      }
      out[start + p * step] = best
    }
  }
  return out
}

/**
 * The page with its print removed: strokes narrower than the window vanish, while broad
 * features, including the edge of a shadow, stay exactly where they are.
 */
function removeStrokes(buffer: PixelBuffer, radius: number): Uint8ClampedArray {
  const { width, height } = buffer
  let plane = new Uint8ClampedArray(width * height)
  for (let i = 0; i < plane.length; i++) plane[i] = luminanceAt(buffer, i * 4)
  for (const max of [true, false]) {
    plane = slide(plane, width, height, radius, false, max) as typeof plane
    plane = slide(plane, width, height, radius, true, max) as typeof plane
  }
  return plane
}

/** Half the stroke-removal window, as a share of a cell. Wider than any printed stroke. */
const STROKE_RADIUS = 0.15

/**
 * Below this share of the surrounding paper level, a broad dark area is a black crossword
 * cell. Above it, it is paper in shadow.
 */
const BLACK_CELL_LEVEL = 0.3

/**
 * Evens out the lighting of a photographed puzzle, so paper is bright everywhere.
 *
 * `inkRatio` calls anything under a fixed luminance ink. That holds for a screenshot, but
 * in a photo taken indoors the paper itself can sit below it, and then every empty cell
 * counts as ink: a Sudoku came back with all its blanks marked unreadable, and a crossword
 * came back solid black.
 *
 * The paper level is measured per tile, as a high percentile so print does not drag it
 * down. A max filter followed by a min filter then carries paper across black crossword
 * cells, which contain none of their own.
 *
 * Tiles are too coarse for the sharp shadow of a hand or a phone, which can cross the
 * middle of a digit. When `cellPx` is given, paper is measured again at every pixel.
 *
 * Ink is evened out as well, so that pale print still counts as ink; see `separateInk`.
 */
export function flattenLighting(buffer: PixelBuffer, cellPx?: number, tileCount = 24, radius = 3): PixelBuffer {
  const { width, height } = buffer
  const n = Math.max(1, Math.min(tileCount, width, height))

  const levels: number[] = []
  for (let ty = 0; ty < n; ty++) {
    for (let tx = 0; tx < n; tx++) {
      const x0 = Math.floor((tx * width) / n)
      const x1 = Math.floor(((tx + 1) * width) / n)
      const y0 = Math.floor((ty * height) / n)
      const y1 = Math.floor(((ty + 1) * height) / n)

      const histogram = new Array(256).fill(0)
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) histogram[Math.round(luminanceAt(buffer, (y * width + x) * 4))]++
      }

      let remaining = (x1 - x0) * (y1 - y0) * 0.2
      let level = 255
      while (level > 0 && remaining > histogram[level]) remaining -= histogram[level--]
      levels.push(level)
    }
  }

  const local = cellPx ? removeStrokes(buffer, Math.max(1, Math.round(cellPx * STROKE_RADIUS))) : null
  const paper = tileFilter(tileFilter(levels, n, radius, Math.max), n, radius, Math.min)

  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    // Tile centres are where the levels were measured; interpolate between them.
    const gy = clamp(((y + 0.5) * n) / height - 0.5, 0, n - 1)
    const gy0 = Math.floor(gy)
    const gy1 = Math.min(gy0 + 1, n - 1)
    const fy = gy - gy0
    for (let x = 0; x < width; x++) {
      const gx = clamp(((x + 0.5) * n) / width - 0.5, 0, n - 1)
      const gx0 = Math.floor(gx)
      const gx1 = Math.min(gx0 + 1, n - 1)
      const fx = gx - gx0
      const top = paper[gy0 * n + gx0] * (1 - fx) + paper[gy0 * n + gx1] * fx
      const bottom = paper[gy1 * n + gx0] * (1 - fx) + paper[gy1 * n + gx1] * fx
      let level = top * (1 - fy) + bottom * fy
      if (local && local[y * width + x] > level * BLACK_CELL_LEVEL) level = local[y * width + x]
      // Floored so that a photo of nothing but darkness is not amplified into noise.
      const gain = PAPER_LEVEL / Math.max(30, level)

      const i = (y * width + x) * 4
      data[i] = buffer.data[i] * gain
      data[i + 1] = buffer.data[i + 1] * gain
      data[i + 2] = buffer.data[i + 2] * gain
      data[i + 3] = buffer.data[i + 3]
    }
  }

  const flat = { width, height, data }
  separateInk(flat)
  return flat
}

/** Fraction of pixels darker than `threshold`, ignoring a margin around the edge where grid lines live. */
export function inkRatio(buffer: PixelBuffer, threshold = INK_CUT, marginRatio = 0.12): number {
  const margin = Math.round(buffer.width * marginRatio)
  let dark = 0
  let total = 0

  for (let y = margin; y < buffer.height - margin; y++) {
    for (let x = margin; x < buffer.width - margin; x++) {
      const i = (y * buffer.width + x) * 4
      const luminance = 0.299 * buffer.data[i] + 0.587 * buffer.data[i + 1] + 0.114 * buffer.data[i + 2]
      if (luminance < threshold) dark++
      total++
    }
  }

  return total === 0 ? 0 : dark / total
}

function luminanceAt(buffer: PixelBuffer, index: number): number {
  return 0.299 * buffer.data[index] + 0.587 * buffer.data[index + 1] + 0.114 * buffer.data[index + 2]
}

/**
 * Drops a border off every side of a cell.
 *
 * `inkRatio` has always ignored this margin, because that is where the grid lines live —
 * but OCR was being handed the whole cell, lines and all. A 3x3 box separator is a thick
 * vertical bar sitting right next to the digit, and to a single-character recogniser
 * that is a competing glyph. The two stages have to agree on which pixels are the cell.
 */
export function cropMargin(buffer: PixelBuffer, marginRatio = 0.12): PixelBuffer {
  const margin = Math.round(Math.min(buffer.width, buffer.height) * marginRatio)
  const width = Math.max(1, buffer.width - 2 * margin)
  const height = Math.max(1, buffer.height - 2 * margin)
  const data = new Uint8ClampedArray(width * height * 4)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = ((y + margin) * buffer.width + (x + margin)) * 4
      const di = (y * width + x) * 4
      data[di] = buffer.data[si]
      data[di + 1] = buffer.data[si + 1]
      data[di + 2] = buffer.data[si + 2]
      data[di + 3] = buffer.data[si + 3]
    }
  }

  return { width, height, data }
}

/**
 * Otsu's method: the luminance cut that best separates a picture into two groups.
 *
 * A fixed cut would be enough for a screenshot, where the page is white. It is not
 * enough for a photograph of newsprint, where one corner can be in shadow and an entire
 * cell would go black under a global threshold. Each cell is one background and at most
 * one glyph, which is exactly the two-peak case Otsu is for.
 */
export function otsuThreshold(buffer: PixelBuffer): number {
  const histogram = new Array(256).fill(0)
  const pixels = buffer.width * buffer.height
  for (let i = 0; i < pixels * 4; i += 4) histogram[Math.round(luminanceAt(buffer, i))]++

  let sum = 0
  for (let v = 0; v < 256; v++) sum += v * histogram[v]

  let sumBackground = 0
  let countBackground = 0
  let best = 0
  let bestVariance = -1

  for (let v = 0; v < 256; v++) {
    countBackground += histogram[v]
    if (countBackground === 0) continue
    const countForeground = pixels - countBackground
    if (countForeground === 0) break

    sumBackground += v * histogram[v]
    const meanBackground = sumBackground / countBackground
    const meanForeground = (sum - sumBackground) / countForeground
    const variance = countBackground * countForeground * (meanBackground - meanForeground) ** 2

    if (variance > bestVariance) {
      bestVariance = variance
      best = v
    }
  }

  // `best` is the last level belonging to the darker group, and callers test `lum < cut`,
  // so the cut has to sit one level above it or the darkest pixels come out white.
  return best + 1
}

/**
 * Flattens a cell to pure black on pure white, at a threshold taken from the cell itself
 * unless one is given.
 *
 * Printed and on-screen puzzles shade cells and tint their digits — the test image has
 * slate-blue numerals on pale blue. Tesseract is trained on black ink on white paper, so
 * handing it the colour costs accuracy for nothing.
 */
export function binarize(buffer: PixelBuffer, threshold?: number): PixelBuffer {
  const cut = threshold ?? otsuThreshold(buffer)
  const data = new Uint8ClampedArray(buffer.width * buffer.height * 4)

  for (let i = 0; i < data.length; i += 4) {
    const value = luminanceAt(buffer, i) < cut ? 0 : 255
    data[i] = value
    data[i + 1] = value
    data[i + 2] = value
    data[i + 3] = 255
  }

  return { width: buffer.width, height: buffer.height, data }
}

/** A run of dark pixels connected edge-to-edge, with the box that encloses it. */
export interface InkBlob {
  /** Indices into the buffer's pixel grid (not into its byte array). */
  pixels: number[]
  count: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** Every 4-connected group of pixels darker than `threshold`. */
export function findInkBlobs(buffer: PixelBuffer, threshold = 128): InkBlob[] {
  const { width, height } = buffer
  const seen = new Uint8Array(width * height)
  const blobs: InkBlob[] = []
  const stack: number[] = []

  const isDark = (index: number) => luminanceAt(buffer, index * 4) < threshold

  for (let start = 0; start < width * height; start++) {
    if (seen[start] || !isDark(start)) continue

    const blob: InkBlob = { pixels: [], count: 0, minX: width, minY: height, maxX: -1, maxY: -1 }
    seen[start] = 1
    stack.push(start)

    while (stack.length > 0) {
      const index = stack.pop()!
      const x = index % width
      const y = (index - x) / width

      blob.pixels.push(index)
      blob.count++
      if (x < blob.minX) blob.minX = x
      if (x > blob.maxX) blob.maxX = x
      if (y < blob.minY) blob.minY = y
      if (y > blob.maxY) blob.maxY = y

      const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1]
      for (const n of neighbours) {
        if (n >= 0 && !seen[n] && isDark(n)) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }

    blobs.push(blob)
  }

  return blobs
}

/** Does this blob run into the edge of the buffer it was found in? */
function touchesBorder(blob: InkBlob, buffer: PixelBuffer): boolean {
  return blob.minX === 0 || blob.minY === 0 || blob.maxX === buffer.width - 1 || blob.maxY === buffer.height - 1
}

/**
 * Pulls the glyph out of a binarized cell and re-mounts it, centred, on white.
 *
 * Cropping a fixed margin gets most of a grid line, but not a thick or a skewed one, and
 * what survives sits flush against the edge of the crop. Tesseract reads the leftover bar
 * as part of the character. So: take the connected runs of ink, prefer those that do not
 * run into the edge — a printed digit sits inside its cell, grid-line residue cannot — and
 * keep the biggest of them.
 *
 * The padding matters as much as the cropping. Tesseract is trained on characters with
 * white around them and does measurably worse on a glyph that touches the frame, which is
 * exactly what a tight crop produces.
 *
 * Returns null when there is no ink worth reading, which tells the caller to mark the cell
 * rather than quietly record an empty one.
 */
export function isolateGlyph(buffer: PixelBuffer, padRatio = 0.25, minAreaRatio = 0.004): PixelBuffer | null {
  const area = buffer.width * buffer.height
  const candidates = findInkBlobs(buffer).filter((b) => b.count >= area * minAreaRatio)
  if (candidates.length === 0) return null

  const inside = candidates.filter((b) => !touchesBorder(b, buffer))
  const pool = inside.length > 0 ? inside : candidates
  const glyph = pool.reduce((best, b) => (b.count > best.count ? b : best))

  const glyphWidth = glyph.maxX - glyph.minX + 1
  const glyphHeight = glyph.maxY - glyph.minY + 1
  const side = Math.max(glyphWidth, glyphHeight)
  const pad = Math.max(2, Math.round(side * padRatio))
  const output = side + 2 * pad

  const data = new Uint8ClampedArray(output * output * 4).fill(255)
  const offsetX = pad + Math.round((side - glyphWidth) / 2)
  const offsetY = pad + Math.round((side - glyphHeight) / 2)

  // Only the glyph's own pixels are drawn. Copying its bounding box would drag along
  // whatever else crosses that box — a grid line clipping the corner of a digit, say.
  for (const index of glyph.pixels) {
    const x = index % buffer.width
    const y = (index - x) / buffer.width
    const di = ((offsetY + y - glyph.minY) * output + (offsetX + x - glyph.minX)) * 4
    data[di] = 0
    data[di + 1] = 0
    data[di + 2] = 0
    data[di + 3] = 255
  }

  return { width: output, height: output, data }
}

/**
 * Everything printed inside a binarized cell, cut out and re-mounted on white.
 *
 * Unlike `isolateGlyph` this keeps all the pieces: a two-digit number, or a letter made of
 * separate strokes such as ה. Residue of the grid lines, which touches the edge, is
 * dropped. `pad` is in pixels, so the size of the print is left as it was.
 */
export function isolateInk(buffer: PixelBuffer, pad: number, minAreaRatio = 0.002): PixelBuffer | null {
  const area = buffer.width * buffer.height
  const pieces = findInkBlobs(buffer).filter((b) => b.count >= area * minAreaRatio && !touchesBorder(b, buffer))
  if (pieces.length === 0) return null

  const minX = Math.min(...pieces.map((b) => b.minX))
  const minY = Math.min(...pieces.map((b) => b.minY))
  const width = Math.max(...pieces.map((b) => b.maxX)) - minX + 1 + 2 * pad
  const height = Math.max(...pieces.map((b) => b.maxY)) - minY + 1 + 2 * pad
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (const piece of pieces) {
    for (const index of piece.pixels) {
      const x = index % buffer.width
      const y = (index - x) / buffer.width
      const i = ((y - minY + pad) * width + (x - minX + pad)) * 4
      data[i] = data[i + 1] = data[i + 2] = 0
    }
  }
  return { width, height, data }
}

/**
 * How many enclosed white areas a binarized glyph has: two in an 8, one in a 6 or a 9.
 *
 * Specks are ignored, as a rough print can leave pinholes in a stroke.
 */
export function countHoles(glyph: PixelBuffer, minAreaRatio = 0.004): number {
  const inverted: PixelBuffer = { ...glyph, data: glyph.data.map((v, i) => (i % 4 === 3 ? v : 255 - v)) }
  const minArea = glyph.width * glyph.height * minAreaRatio
  return findInkBlobs(inverted).filter((b) => b.count >= minArea && !touchesBorder(b, inverted)).length
}

/** Average "darkness" (255 - luminance) along each column (or row) of the buffer. */
export function axisDarknessProfile(buffer: PixelBuffer, axis: 'row' | 'col'): number[] {
  const length = axis === 'col' ? buffer.width : buffer.height
  const other = axis === 'col' ? buffer.height : buffer.width
  const profile = new Array(length).fill(0)

  for (let i = 0; i < length; i++) {
    let sum = 0
    for (let j = 0; j < other; j++) {
      const x = axis === 'col' ? i : j
      const y = axis === 'col' ? j : i
      const idx = (y * buffer.width + x) * 4
      const luminance = 0.299 * buffer.data[idx] + 0.587 * buffer.data[idx + 1] + 0.114 * buffer.data[idx + 2]
      sum += 255 - luminance
    }
    profile[i] = sum / other
  }

  return profile
}

/** How well a `size`-cell uniform grid's internal line positions line up with dark bands in `profile`. */
function scoreCandidateSize(profile: number[], size: number): number {
  const dim = profile.length
  const cellPx = dim / size
  let total = 0

  for (let k = 1; k < size; k++) {
    const pos = Math.round(k * cellPx)
    let windowSum = 0
    let windowCount = 0
    for (let dx = -1; dx <= 1; dx++) {
      const idx = pos + dx
      if (idx >= 0 && idx < dim) {
        windowSum += profile[idx]
        windowCount++
      }
    }
    total += windowCount === 0 ? 0 : windowSum / windowCount
  }

  return size <= 1 ? 0 : total / (size - 1)
}

/**
 * Best-effort estimate of a square grid's cell count from its line pattern - tries every
 * candidate size in range and picks the one whose hypothesized internal grid lines line up
 * best with actual dark bands in the image. Not infallible; callers should let the user
 * review/override the result.
 *
 * A genuine divisor of the true size (e.g. 5 when the real grid is 15) also scores well,
 * since every one of its hypothesized lines does land on a real line - it just checks fewer
 * of them. Among near-tied top scorers we therefore prefer the largest candidate, which is
 * the more specific (and correct) hypothesis.
 */
export function estimateGridSize(buffer: PixelBuffer, minSize: number, maxSize: number): number {
  const colProfile = axisDarknessProfile(buffer, 'col')
  const rowProfile = axisDarknessProfile(buffer, 'row')

  const scores = new Map<number, number>()
  let maxScore = -Infinity

  for (let size = minSize; size <= maxSize; size++) {
    const score = scoreCandidateSize(colProfile, size) + scoreCandidateSize(rowProfile, size)
    scores.set(size, score)
    if (score > maxScore) maxScore = score
  }

  const tolerance = 0.95
  let bestSize = minSize
  for (let size = minSize; size <= maxSize; size++) {
    const score = scores.get(size)!
    if (score >= maxScore * tolerance) bestSize = size
  }

  return bestSize
}

/** How many bands `estimateGridDims` cuts the grid into, across each direction. */
const DIM_BANDS = 20

/**
 * How often lines repeat along one direction, as a score per cell count.
 *
 * The grid is read in narrow bands. A line on a curved or tilted page drifts from one side
 * of the grid to the other, but within a band it is still short and sharp. In every band
 * the lines may start and end a little off, which covers the same drift from top to bottom.
 */
function repeatScores(buffer: PixelBuffer, axis: 'row' | 'col', minSize: number, maxSize: number): number[] {
  const { width, height, data } = buffer
  const length = axis === 'col' ? width : height
  const other = axis === 'col' ? height : width
  const scores = new Array<number>(maxSize + 1).fill(0)

  for (let band = 0; band < DIM_BANDS; band++) {
    const from = Math.floor((band * other) / DIM_BANDS)
    const to = Math.floor(((band + 1) * other) / DIM_BANDS)
    const dark = Array.from({ length }, (_, i) => {
      let sum = 0
      for (let j = from; j < to; j++) sum += Math.max(0, 235 - data[(axis === 'col' ? j * width + i : i * width + j) * 4])
      return sum
    })
    // Keeps thin lines and drops solid squares, whose insides are as dark as their surroundings.
    const thin = dark.map((v, i) => Math.max(0, v - (dark[Math.max(0, i - 4)] + dark[Math.min(length - 1, i + 4)]) / 2))
    const average = thin.reduce((a, b) => a + b, 0) / length
    if (average === 0) continue
    const near = thin.map((_, i) => Math.min(6, Math.max(...thin.slice(Math.max(0, i - 2), i + 3)) / average))

    for (let size = minSize; size <= maxSize; size++) {
      const reach = Math.min(20, (length / size) * 0.45)
      let best = 0
      for (let start = -reach; start <= reach; start += 2) {
        for (let end = -reach; end <= reach; end += 2) {
          let sum = 0
          for (let k = 1; k < size; k++) {
            const t = k / size
            sum += near[Math.round(t * length + start * (1 - t) + end * t)] ?? 0
          }
          best = Math.max(best, sum / (size - 1))
        }
      }
      scores[size] += best / DIM_BANDS
    }
  }
  return scores
}

/**
 * Counts the columns and rows of a straightened grid.
 *
 * The two are found together, because cells are square: `aspect` is the width of the grid
 * divided by its height, as photographed, and rules out pairs that would make them oblong.
 */
export function estimateGridDims(
  buffer: PixelBuffer,
  aspect: number,
  minSize: number,
  maxSize: number,
): { cols: number; rows: number } {
  const across = repeatScores(buffer, 'col', minSize, maxSize)
  const down = repeatScores(buffer, 'row', minSize, maxSize)

  const pairs: { cols: number; rows: number; score: number }[] = []
  for (let cols = minSize; cols <= maxSize; cols++) {
    for (let rows = minSize; rows <= maxSize; rows++) {
      if (Math.abs(Math.log(cols / rows / aspect)) < 0.2) pairs.push({ cols, rows, score: across[cols] + down[rows] })
    }
  }
  const best = pairs.reduce((a, b) => (b.score > a.score ? b : a))
  // Every other line of a grid repeats evenly too, so prefer a finer split that fits as well.
  return pairs
    .filter((p) => p.cols % best.cols === 0 && p.rows % best.rows === 0 && p.score >= best.score * 0.9)
    .reduce((a, b) => (b.cols * b.rows > a.cols * a.rows ? b : a))
}

/** Cuts a rectangle out of a buffer. Whatever lies outside it comes out white. */
export function cropBuffer(src: PixelBuffer, x0: number, y0: number, width: number, height: number): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const from = Math.max(0, -x0)
  const to = Math.min(width, src.width - x0)
  for (let y = 0; y < height; y++) {
    if (y0 + y < 0 || y0 + y >= src.height || to <= from) continue
    const row = (y0 + y) * src.width
    data.set(src.data.subarray((row + x0 + from) * 4, (row + x0 + to) * 4), (y * width + from) * 4)
  }
  return { width, height, data }
}
