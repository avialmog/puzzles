import type { SolveCrosswordRequest } from '../../domain/crossword/types'
import { solveInChat } from '../solve/chatSolver'

/**
 * Where the server-side endpoints live.
 *
 * These used to be Netlify Functions under the site's own origin, so a relative path was
 * enough. They are now a Cloudflare Worker on a different origin, which has to be given
 * explicitly at build time:
 *
 *   VITE_API_BASE=https://puzzles-api.<subdomain>.workers.dev
 *
 * In `npm run dev` it defaults to the address `wrangler dev` listens on, so the two can
 * run side by side with no configuration.
 */
const DEV_DEFAULT = 'http://127.0.0.1:8787'

const configured = import.meta.env.VITE_API_BASE as string | undefined
const base = (configured ?? (import.meta.env.DEV ? DEV_DEFAULT : '')).replace(/\/+$/, '')

/**
 * Throws rather than falling back to a relative path: a production build with no
 * VITE_API_BASE would otherwise POST to the static host and fail with an HTML 404 that
 * says nothing about the real cause.
 */
export function apiUrl(path: string): string {
  if (!base) {
    throw new Error('VITE_API_BASE was not set when this build was made, so there is no solver address to call.')
  }
  return `${base}${path}`
}

export const SOLVE_CROSSWORD = '/solve-crossword'
export const READ_GRID = '/read-grid'

/**
 * Solves a crossword and returns the grid.
 *
 * A build without a solver address asks the user to carry the puzzle to a chat instead,
 * which costs nothing.
 *
 * Solving takes minutes, so the Worker answers at once and sends blanks until it is done.
 * That fixes the status as 200 before the outcome is known, so an error may come in the body.
 */
export async function solveCrossword(request: SolveCrosswordRequest): Promise<string[]> {
  if (!base) return solveInChat(request)
  const res = await fetch(apiUrl(SOLVE_CROSSWORD), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  const data = (await res.json()) as { grid?: string[]; error?: string }
  if (!res.ok || data.error || !data.grid) throw new Error(data.error || `Request failed with status ${res.status}`)
  return data.grid
}
