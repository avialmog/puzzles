import type { Point } from '../imageProcessing/imageProcessing'

/** Which scan screen a photo belongs to. */
export type ScanMode = 'sudoku' | 'wordSearch' | 'crossword' | 'arrowCrossword' | 'codeword' | 'hiddenCrossword'

/** The photo a scan screen is working on. `id` is set once it has been saved. */
export interface LoadedPhoto {
  blob: Blob
  id?: number
}

/**
 * A photo kept for testing, with everything needed to repeat the same scan.
 *
 * Corners are stored as fractions of the image rather than preview pixels, so they still
 * fit if the preview size changes.
 */
export interface SavedPhoto {
  id: number
  mode: ScanMode
  savedAt: number
  blob: Blob
  corners: Point[]
  /** Cells across; also down, unless `gridRows` says otherwise. */
  gridSize?: number
  gridRows?: number
  /** Small data URL for the list; empty when the photo could not be decoded. */
  thumbnail: string
}

export function toFractions(corners: Point[], size: { width: number; height: number }): Point[] {
  return corners.map((p) => ({ x: p.x / size.width, y: p.y / size.height }))
}

export function fromFractions(corners: Point[], size: { width: number; height: number }): Point[] {
  return corners.map((p) => ({ x: p.x * size.width, y: p.y * size.height }))
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
}

/** A name that says what the photo is, e.g. `sudoku-2026-12-26-085503.jpg` (local time). */
export function photoFileName(photo: Pick<SavedPhoto, 'mode' | 'savedAt' | 'blob'>): string {
  const d = new Date(photo.savedAt)
  const two = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  const time = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  return `${photo.mode}-${date}-${time}.${EXTENSIONS[photo.blob.type] ?? 'img'}`
}

// --- storage ---------------------------------------------------------------
// IndexedDB rather than localStorage, which holds only text and about 5 MB of it: two
// phone photos would fill it and take the player's progress down with them.

const DB_NAME = 'puzzles.photos'
const STORE = 'photos'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(access: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, access)
      const request = action(transaction.objectStore(STORE))
      // Completion of the transaction, not of the request: running out of space is only
      // reported when the transaction tries to commit.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

/** Saves a photo and returns its id. Passing an existing `id` replaces that photo. */
export async function savePhoto(photo: Omit<SavedPhoto, 'id'> & { id?: number }): Promise<number> {
  const { id, ...rest } = photo
  return (await run('readwrite', (store) => store.put(id === undefined ? rest : { ...rest, id }))) as number
}

/** Saved photos for one scan screen, newest first. */
export async function listPhotos(mode: ScanMode): Promise<SavedPhoto[]> {
  const all = await run<SavedPhoto[]>('readonly', (store) => store.getAll())
  return all.filter((p) => p.mode === mode).sort((a, b) => b.savedAt - a.savedAt)
}

export async function deletePhoto(id: number): Promise<void> {
  await run('readwrite', (store) => store.delete(id))
}
