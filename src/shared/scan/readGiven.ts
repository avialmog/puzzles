import type { Board } from '../../domain/crossword/hiddenBlack'
import { firstLetterOf, normalizeLetter, type PuzzleLanguage } from '../../domain/crossword/letters'
import type { GridDims } from '../imageProcessing/alignGrid'
import { pixelBufferToCanvas, upscaleCanvas } from '../imageProcessing/canvasHelpers'
import { binarize, cropMargin, extractCell, isolateInk } from '../imageProcessing/imageProcessing'
import type { PixelBuffer } from '../imageProcessing/imageProcessing'
import { createLetterWorker } from './ocr'

export const GIVEN_CELL_PX = 60
/** Darker than this counts as ink. Print showing through from the back of the page is paler. */
const INK = 150
/** Ink that takes up less of a square than this, in either direction, is a speck. */
const MIN_EXTENT = 0.15
/** How full of ink its own outline a mark must be to be a black square and not a letter. */
const SOLID = 0.85
/** White left around a letter, in pixels. */
const PAD = 10
/** A letter that comes back empty at one size is often read at another. */
const LETTER_SCALES = [0.85, 1.3, 2]

/**
 * Reads what little a puzzle without black squares prints in its grid: a few letters, and
 * small black marks where a black square is given away. `grid` is as photographed; the
 * board is in reading order.
 */
export async function readGivenSquares(grid: PixelBuffer, { rows, cols }: GridDims, language: PuzzleLanguage): Promise<Board> {
  const board: Board = Array.from({ length: rows }, () => Array<string>(cols).fill(''))
  const letters: { row: number; col: number; ink: PixelBuffer }[] = []

  for (let row = 0; row < rows; row++) {
    for (let c = 0; c < cols; c++) {
      const cell = cropMargin(extractCell(grid, { x: c * GIVEN_CELL_PX, y: row * GIVEN_CELL_PX, size: GIVEN_CELL_PX }), 0.14)
      const ink = isolateInk(binarize(cell, INK), 0)
      const least = GIVEN_CELL_PX * MIN_EXTENT
      if (!ink || (ink.width < least && ink.height < least)) continue
      const col = language === 'he' ? cols - 1 - c : c
      let dark = 0
      for (let i = 0; i < ink.data.length; i += 4) if (ink.data[i] < 128) dark++
      const square = ink.width > least * 1.5 && ink.height > least * 1.5
      if (square && dark / (ink.width * ink.height) > SOLID) board[row][col] = '#'
      else letters.push({ row, col, ink: isolateInk(binarize(cell, INK), PAD) ?? ink })
    }
  }

  if (letters.length === 0) return board
  const heights = letters.map((letter) => letter.ink.height - 2 * PAD).sort((a, b) => a - b)
  const tall = heights[heights.length >> 1]
  const worker = await createLetterWorker(language)
  try {
    for (const { row, col, ink } of letters) {
      for (const scale of LETTER_SCALES) {
        const { data } = await worker.recognize(upscaleCanvas(pixelBufferToCanvas(ink), scale))
        board[row][col] = normalizeLetter(firstLetterOf(data.text, language), language) ?? ''
        if (board[row][col]) break
      }
      if (language !== 'he') continue
      // By itself a yod looks like a larger letter to the reader; beside the others it is half
      // their height. A bare stroke it cannot place at all is a vav.
      const [width, height] = [ink.width - 2 * PAD, ink.height - 2 * PAD]
      if (height < tall * 0.65) board[row][col] = 'י'
      else if (!board[row][col] && width < height * 0.5) board[row][col] = 'ו'
    }
  } finally {
    await worker.terminate()
  }
  return board
}
