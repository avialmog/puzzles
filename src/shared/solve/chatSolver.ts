import type { SolveCrosswordRequest } from '../../domain/crossword/types'

/** Thrown when the user closes the dialog. Not a failure: the screen just goes back. */
export class SolveCancelled extends Error {}

export interface PendingSolve {
  request: SolveCrosswordRequest
  resolve: (grid: string[]) => void
  reject: (reason: Error) => void
}

let show: ((pending: PendingSolve) => void) | null = null

/** Called by the dialog, which is mounted once for the whole app. */
export function onChatSolve(listener: typeof show): void {
  show = listener
}

/** Has the user carry the puzzle to a chat and the answer back. Free, and needs no server. */
export function solveInChat(request: SolveCrosswordRequest): Promise<string[]> {
  return new Promise((resolve, reject) => {
    if (show) show({ request, resolve, reject })
    else reject(new Error('The solving dialog is not available'))
  })
}
