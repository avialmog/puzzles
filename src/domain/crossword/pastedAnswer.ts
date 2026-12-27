import { cleanHiddenGrid } from './hiddenBlack'
import { cleanSolvedGrid } from './letters'
import { buildCipherPrompt, buildCrosswordPrompt, buildHiddenPrompt } from './promptBuilder'
import type { SolveCrosswordRequest } from './types'

export function buildPrompt(request: SolveCrosswordRequest): string {
  if (request.mode === 'hidden') return buildHiddenPrompt(request)
  return request.mode === 'cipher' ? buildCipherPrompt(request) : buildCrosswordPrompt(request)
}

/** The question as pasted into a chat, where the answer comes back as text and not as data. */
export function buildChatPrompt(request: SolveCrosswordRequest): string {
  return [
    buildPrompt(request),
    '',
    'Work it out yourself; do not search for it and do not make a document or a file.',
    `End your reply with the solved grid in a code block: exactly ${request.rows} lines of exactly ${request.cols} characters, with # for a black square, ? for a square you could not solve, and no spaces, numbers or other marks.`,
  ].join('\n')
}

/** One line of a pasted reply as grid squares, or null when it is not a row of the grid. */
function asRow(line: string, cols: number): string | null {
  const cells = line
    .replace(/[■⬛█▪]\uFE0F?/gu, '#')
    // Direction marks, spaces, and the quotes, commas and bars of lists and tables.
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\s"'`,|[\]]/g, '')
    .toUpperCase()
  return cells.length === cols && /^[A-Zא-ת#?.]+$/.test(cells) ? cells : null
}

/**
 * Finds the solved grid in a pasted reply. The last one counts, because a reply may show
 * attempts on the way. Null when there is none of the right size.
 */
export function readPastedGrid(text: string, request: SolveCrosswordRequest): string[] | null {
  const { rows, cols } = request
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => asRow(line, cols))
  let found: string[] | null = null
  for (let end = lines.length; end >= rows && !found; end--) {
    const run = lines.slice(end - rows, end)
    if (run.every((row) => row !== null)) found = run as string[]
  }
  if (!found) return null
  if (request.mode === 'hidden') return cleanHiddenGrid(rows, cols, found, request.given, request.language)

  // A right-to-left puzzle is sometimes answered left to right; its black squares give that away.
  const agreement = (grid: string[]) =>
    grid.reduce((sum, row, r) => sum + [...row].filter((cell, c) => (cell === '#') === request.black[r][c]).length, 0)
  const mirrored = found.map((row) => [...row].reverse().join(''))
  return cleanSolvedGrid(request.black, agreement(mirrored) > agreement(found) ? mirrored : found, request.language)
}
