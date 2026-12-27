import type { ReadLine } from '../../domain/crossword/clueMatcher'
import type { PuzzleLanguage } from '../../domain/crossword/letters'
import type { Line, Worker } from 'tesseract.js'
import type { GridDims } from '../imageProcessing/alignGrid'
import { pixelBufferToCanvas, sourceQuad } from '../imageProcessing/canvasHelpers'
import { cropBuffer, flattenLighting } from '../imageProcessing/imageProcessing'
import type { PixelBuffer, Point } from '../imageProcessing/imageProcessing'
import { clueAreaBelow, levelLines, splitColumns, uprightColumns } from './cluePage'
import { createDigitWorker, createTextWorker, PSM } from './ocr'

type Quad = [Point, Point, Point, Point]

/**
 * A line counts as clear when the reader is this sure of at least one real word in it.
 *
 * Not of the line as a whole: that is only as good as its worst word, which is usually the
 * clue number. Drawings, rulings and show-through never give a word this clear.
 */
const MIN_WORD_CONFIDENCE = 70

/** Room left on a line that was broken because the next word did not fit, as a share of the column. */
const FULL_LINE_SPARE = 0.2

export interface GridOnPhoto {
  /** In reading order from the top left, in preview pixels. */
  corners: Quad
  displayWidth: number
  dims: GridDims
}

/** The number in brackets that ends a line, or undefined when there is no telling. */
async function readCount(digits: Worker, page: PixelBuffer, line: Line, language: PuzzleLanguage): Promise<number | undefined> {
  // Where the text reader saw the last word: its box is right even when its letters are not.
  const last = line.words.reduce((a, b) => ((language === 'he' ? b.bbox.x0 < a.bbox.x0 : b.bbox.x1 > a.bbox.x1) ? b : a))
  const height = line.bbox.y1 - line.bbox.y0
  const { x0, x1, y0, y1 } = last.bbox
  if (x1 - x0 > height * 2.2) return undefined
  const pad = Math.round(height * 0.15)
  const box = cropBuffer(page, x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad)
  const { data } = await digits.recognize(pixelBufferToCanvas(box))
  const match = data.text.match(/\(\s*(\d{1,2})\s*\)?/)
  return match ? Number(match[1]) : undefined
}

/** Whether anything is printed between two edges, beside a line. A ruled line does not count. */
function hasPrint({ width, height, data }: PixelBuffer, from: number, to: number, { top, bottom }: ReadLine): boolean {
  // Only the middle of the line: a curved page brings the numbers above and below close.
  const quarter = Math.round((bottom - top) / 4)
  top += quarter
  bottom -= quarter
  let printed = 0
  for (let x = Math.max(0, from + 3); x < Math.min(width, to + 3); x++) {
    let dark = 0
    for (let y = Math.max(0, top); y < Math.min(height, bottom); y++) if (data[(y * width + x) * 4] < 150) dark++
    if (dark > 1 && dark < bottom - top) printed++
  }
  return printed >= 4
}

/**
 * Reads every line of clues in a photo, on this device.
 *
 * With `grid`, the photo is the one the grid was scanned from and the clues are taken from
 * the page below it. Without, the whole photo is clues.
 *
 * `withCounts` reads the number in brackets at the end of each line a second time, with a
 * reader that knows only digits; the one for text often takes them for letters.
 */
export async function readClueLines(
  img: HTMLImageElement,
  language: PuzzleLanguage,
  grid?: GridOnPhoto,
  withCounts = false,
): Promise<ReadLine[]> {
  let page: PixelBuffer
  let under: { from: number; to: number } | undefined
  if (grid) {
    const { buffer, tapped } = sourceQuad(img, grid.corners, grid.displayWidth)
    const area = clueAreaBelow(buffer, tapped, grid.dims)
    if (!area) return []
    page = area.page
    under = area.grid
  } else {
    const origin = { x: 0, y: 0 }
    const { buffer } = sourceQuad(img, [origin, origin, origin, origin], img.naturalWidth)
    page = uprightColumns(flattenLighting(buffer, buffer.width / 40))
  }

  const columns = splitColumns(page, language === 'he', under)
  // One column may also mean that the gaps were not found; then the reader looks for itself.
  const parts = columns.length > 1 ? columns.map(levelLines) : [page]
  const worker = await createTextWorker(language, columns.length > 1 ? PSM.SINGLE_BLOCK : PSM.AUTO)
  const digits = withCounts ? await createDigitWorker('()0123456789', PSM.SINGLE_LINE) : null
  try {
    const lines: ReadLine[] = []
    for (const part of parts) {
      const inPart: (ReadLine & { left: number; right: number })[] = []
      const { data } = await worker.recognize(pixelBufferToCanvas(part), {}, { blocks: true })
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) {
            const clear = line.words.some((w) => w.confidence >= MIN_WORD_CONFIDENCE && /[א-תA-Za-z].*[א-תA-Za-z]/.test(w.text))
            const count = digits && clear ? await readCount(digits, part, line, language) : undefined
            inPart.push({ count, left: line.bbox.x0, right: line.bbox.x1, text: line.text.trim(), top: line.bbox.y0, bottom: line.bbox.y1, doubtful: !clear })
          }
        }
      }
      const clear = inPart.filter((line) => !line.doubtful)
      const left = Math.min(...clear.map((line) => line.left))
      const right = Math.max(...clear.map((line) => line.right))
      const steps = inPart.slice(1).map((line, i) => line.top - inPart[i].top).sort((a, b) => a - b)
      const step = steps[steps.length >> 1]
      inPart.forEach(({ left: from, right: to, ...line }, i) => {
        // Lines are evenly spaced, so a double step means one was skipped.
        const jump = i > 0 ? (line.top - inPart[i - 1].top) / step : 1
        if (jump > 1.65 && jump < 2.4) {
          const middle = (line.top + inPart[i - 1].top) / 2
          lines.push({ text: '', top: middle, bottom: middle + line.bottom - line.top, doubtful: true, lost: true })
        }
        const spare = language === 'he' ? from - left : right - to
        const [start, edge] = language === 'he' ? [to, right] : [left, from]
        const numbered = Math.abs(edge - start) < (line.bottom - line.top) * 0.8 || hasPrint(part, start, edge, line)
        lines.push({ ...line, numbered, full: spare < (right - left) * FULL_LINE_SPARE })
      })
    }
    return lines
  } finally {
    await worker.terminate()
    await digits?.terminate()
  }
}
