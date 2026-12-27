import Anthropic from '@anthropic-ai/sdk'
import { cleanSolvedGrid } from '../../src/domain/crossword/letters'
import { cleanHiddenGrid } from '../../src/domain/crossword/hiddenBlack'
import { buildCipherPrompt, buildCrosswordPrompt, buildHiddenPrompt } from '../../src/domain/crossword/promptBuilder'
import type { SolveCrosswordRequest, SolveCrosswordResponse } from '../../src/domain/crossword/types'
import { buildVisionPrompt } from '../../src/domain/visionScan/promptBuilder'
import type { PuzzleType, ReadGridRequest } from '../../src/domain/visionScan/types'

export interface Env {
  /** Secret: npx wrangler secret put ANTHROPIC_API_KEY */
  ANTHROPIC_API_KEY: string
  /** Comma-separated origins allowed to call this. '*' allows any. */
  ALLOWED_ORIGINS: string
}

// Every answer has to fit its crossings, which takes real working out.
const SOLVE_MODEL = 'claude-opus-5-6'
// Reading a photo is where accuracy actually decides whether the feature works,
// so this one takes the stronger model.
const VISION_MODEL = 'claude-opus-5-6'

const PUZZLE_TYPES: PuzzleType[] = [
  'sudoku',
  'wordSearch',
  'crosswordGrid',
  'crosswordClues',
  'arrowCrossword',
  'codeword',
]
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const SOLVE_TIMEOUT_MS = 10 * 60 * 1000

// --- CORS ------------------------------------------------------------------
// The page is served from a different origin than this Worker, which the Netlify
// function never had to deal with: there the function sat under the site's own domain.

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)
  const origin = req.headers.get('origin') ?? ''
  const ok = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : ''

  return {
    ...(ok ? { 'access-control-allow-origin': ok } : {}),
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  }
}

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...cors },
  })
}

// --- request validation ----------------------------------------------------

function isValidSolveRequest(body: unknown): body is SolveCrosswordRequest {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  if (typeof b.rows !== 'number' || typeof b.cols !== 'number') return false
  if (b.language !== 'he' && b.language !== 'en') return false

  if (b.mode === 'hidden') {
    return (
      (b.kind === 'lines' || b.kind === 'numbers') &&
      Array.isArray(b.across) &&
      Array.isArray(b.down) &&
      Array.isArray(b.given) &&
      b.given.every((row) => typeof row === 'string')
    )
  }
  if (!Array.isArray(b.black)) return false
  if (b.mode === 'clues') return Array.isArray(b.across) && Array.isArray(b.down)
  if (b.mode === 'cipher') return Array.isArray(b.numbers) && typeof b.knownLetters === 'object' && b.knownLetters !== null
  return false
}

function isValidReadRequest(body: unknown): body is ReadGridRequest {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  return (
    typeof b.puzzleType === 'string' &&
    (PUZZLE_TYPES as string[]).includes(b.puzzleType) &&
    typeof b.image === 'string' &&
    b.image.length > 0 &&
    typeof b.mediaType === 'string' &&
    MEDIA_TYPES.includes(b.mediaType)
  )
}

/**
 * Answers at once and sends a blank every few seconds until `work` is done.
 *
 * Phones and proxies drop a connection that stays silent for minutes. Blanks before a JSON
 * document are ignored by every parser. The status is sent first, so a failure can only be
 * reported in the body, as `error`.
 */
function jsonWhenReady(work: Promise<unknown>, cors: Record<string, string>): Response {
  const encoder = new TextEncoder()
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const send = (text: string) => writer.write(encoder.encode(text)).catch(() => {})
  void send(' ')
  const timer = setInterval(() => void send(' '), 5000)
  void work
    .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) }))
    .then(async (result) => {
      clearInterval(timer)
      await send(JSON.stringify(result))
      await writer.close().catch(() => {})
    })
  return new Response(readable, { status: 200, headers: { 'content-type': 'application/json', ...cors } })
}

// --- handlers --------------------------------------------------------------

async function solveCrossword(body: SolveCrosswordRequest, client: Anthropic): Promise<SolveCrosswordResponse> {
  const prompt =
    body.mode === 'hidden' ? buildHiddenPrompt(body) : body.mode === 'cipher' ? buildCipherPrompt(body) : buildCrosswordPrompt(body)

  const tool = {
    name: 'submit_crossword_solution',
    description: 'Submit the fully solved crossword grid.',
    input_schema: {
      type: 'object' as const,
      properties: {
        grid: {
          type: 'array' as const,
          items: { type: 'string' as const },
          description: `Array of exactly ${body.rows} strings, each exactly ${body.cols} characters. Use '#' for black/blocked cells and the single uppercase solved letter for every other cell.`,
        },
      },
      required: ['grid'],
    },
  }

  // The tool is asked for rather than forced: a forced call is answered without thinking.
  // Not streamed, because reading a long stream costs CPU time, which the free plan rations.
  const message = await client.messages.create(
    {
      model: SOLVE_MODEL,
      max_tokens: 20_000,
      thinking: { type: 'adaptive' },
      tools: [tool],
      messages: [{ role: 'user', content: `${prompt}\n\nWhen you are done, submit the grid with the ${tool.name} tool.` }],
    },
    { timeout: SOLVE_TIMEOUT_MS, maxRetries: 0 },
  )

  const toolUse = message.content.find((block) => block.type === 'tool_use')
  if (!toolUse || toolUse.type !== 'tool_use') throw new Error('Model did not return a solution')

  const input = toolUse.input as { grid?: unknown }
  if (!Array.isArray(input.grid) || input.grid.some((row) => typeof row !== 'string')) {
    throw new Error('Model returned a malformed grid')
  }

  // Here the black squares are part of the answer.
  if (body.mode === 'hidden') {
    return { grid: cleanHiddenGrid(body.rows, body.cols, input.grid as string[], body.given, body.language) }
  }

  // Trust our own black-cell pattern for structure; only take letters from white cells.
  // The language decides which alphabet counts as a letter at all — see domain/letters.
  return { grid: cleanSolvedGrid(body.black, input.grid as string[], body.language) }
}

async function readGrid(body: ReadGridRequest, client: Anthropic): Promise<unknown> {
  const { text, tool } = buildVisionPrompt(body.puzzleType)

  const message = await client.messages.create({
    model: VISION_MODEL,
    max_tokens: 4096,
    tools: [tool],
    tool_choice: { type: 'tool', name: tool.name },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: body.mediaType, data: body.image } },
          { type: 'text', text },
        ],
      },
    ],
  })

  const toolUse = message.content.find((block) => block.type === 'tool_use')
  if (!toolUse || toolUse.type !== 'tool_use') throw new Error('Model did not return a reading')

  return toolUse.input
}

// --- entry point -----------------------------------------------------------

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env)

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, cors)
    if (!cors['access-control-allow-origin']) return json({ error: 'Origin not allowed' }, 403, cors)

    const path = new URL(req.url).pathname.replace(/\/+$/, '')

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return json({ error: 'Invalid JSON body' }, 400, cors)
    }

    if (!env.ANTHROPIC_API_KEY) return json({ error: 'Server is missing ANTHROPIC_API_KEY' }, 500, cors)
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })

    try {
      if (path === '/solve-crossword') {
        if (!isValidSolveRequest(body)) return json({ error: 'Invalid crossword request shape' }, 400, cors)
        return jsonWhenReady(solveCrossword(body, client), cors)
      }

      if (path === '/read-grid') {
        if (!isValidReadRequest(body)) return json({ error: 'Invalid read-grid request shape' }, 400, cors)
        return json(await readGrid(body, client), 200, cors)
      }

      return json({ error: `Unknown path ${path}` }, 404, cors)
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 502, cors)
    }
  },
}
