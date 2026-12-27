import { alignGrid, type GridDims } from './alignGrid'
import { estimateGridDims, estimateGridSize, flattenLighting, resample, scalePoints, warpToRect, warpToSquare, type Point, type PixelBuffer } from './imageProcessing'

const DETECT_WARP_SIZE = 400
const DETECT_DIMS_SIZE = 600

/**
 * Safari caps a canvas at roughly 16.7M pixels and silently yields a blank one past that,
 * so a 48MP phone photo has to be scaled down. Everything below this goes in untouched.
 */
const MAX_SOURCE_PIXELS = 12_000_000

type Quad = [Point, Point, Point, Point]

/**
 * Reads the original image at full resolution, off-screen.
 *
 * The on-screen canvas is capped at a display width and has the corner markers painted
 * over it, so reading pixels from it meant OCR saw a downscaled photo with purple lines
 * drawn across the puzzle border. This reads from the image itself instead.
 */
function fullResBuffer(img: HTMLImageElement): { buffer: PixelBuffer; scale: number } {
  const pixels = img.naturalWidth * img.naturalHeight
  const scale = pixels > MAX_SOURCE_PIXELS ? Math.sqrt(MAX_SOURCE_PIXELS / pixels) : 1

  const width = Math.max(1, Math.round(img.naturalWidth * scale))
  const height = Math.max(1, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(img, 0, 0, width, height)

  const imageData = ctx.getImageData(0, 0, width, height)
  return { buffer: imageDataToPixelBuffer(imageData), scale }
}

/**
 * Perspective-corrects the tapped quad out of the ORIGINAL image.
 *
 * `displayWidth` is the width of the preview canvas the corners were tapped on; the
 * corners are rescaled from it into image space. Warping costs one pass per *output*
 * pixel, so a sharper source is no slower — only the one-time read of the image is.
 *
 * The lighting is evened out here, so every scan screen gets it.
 * Pass `cellPx`, the size of one cell in the output, to handle sharp shadows as well
 * and to have the grid follow the printed lines, even on a curved page.
 *
 * Set `hasBlackCells` for puzzles with solid squares. In washed-out print those are no
 * darker than paper in a sharp shadow, so the per-pixel measure would erase them.
 */
export function warpFromImage(
  img: HTMLImageElement,
  displayCorners: Quad,
  displayWidth: number,
  outputSize: number,
  cellPx?: number,
  hasBlackCells = false,
): PixelBuffer {
  const { buffer, tapped } = sourceQuad(img, displayCorners, displayWidth)
  if (!cellPx) return flattenLighting(warpToSquare(buffer, tapped, outputSize))
  const cells = Math.round(outputSize / cellPx)
  return warpGrid(buffer, tapped, { cols: cells, rows: cells }, cellPx, hasBlackCells).grid
}

/**
 * Like `warpFromImage`, for a grid whose sides differ. Every cell comes out `cellPx` square.
 *
 * Also returns where the grid's corners really are, which is closer than they were tapped.
 */
export function warpGridFromImage(
  img: HTMLImageElement,
  displayCorners: Quad,
  displayWidth: number,
  dims: GridDims,
  cellPx: number,
  hasBlackCells = false,
  /** For a grid that is still blank but for a few marks. */
  mostlyEmpty = false,
): { grid: PixelBuffer; corners: Quad } {
  const { buffer, tapped, factor } = sourceQuad(img, displayCorners, displayWidth)
  const { grid, at } = warpGrid(buffer, tapped, dims, cellPx, hasBlackCells, mostlyEmpty)
  return { grid, corners: scalePoints<Quad>([at(0, 0), at(1, 0), at(1, 1), at(0, 1)], 1 / factor) }
}

/** The original image and the tapped corners in it, ready for reading pixels. */
export function sourceQuad(img: HTMLImageElement, displayCorners: Quad, displayWidth: number): { buffer: PixelBuffer; tapped: Quad; factor: number } {
  const { buffer, scale } = fullResBuffer(img)
  const factor = (img.naturalWidth / displayWidth) * scale
  return { buffer, tapped: scalePoints(displayCorners, factor), factor }
}

function warpGrid(buffer: PixelBuffer, tapped: Quad, dims: GridDims, cellPx: number, hasBlackCells: boolean, mostlyEmpty = false) {
  const width = dims.cols * cellPx
  const height = dims.rows * cellPx
  const gridToImage = alignGrid(buffer, tapped, dims, hasBlackCells, mostlyEmpty)
  const warped = resample(buffer, width, height, (x, y) => gridToImage(x / width, y / height))
  // Small black marks inside a cell must not be evened out as if they were shadows.
  const patch = hasBlackCells ? undefined : mostlyEmpty ? cellPx * 3 : cellPx
  return { grid: flattenLighting(warped, patch), at: gridToImage }
}

/** Best-effort auto-detect of a square grid's cell count, read from the original image. */
export function detectGridSizeFromImage(
  img: HTMLImageElement | null,
  displayCorners: Quad,
  displayWidth: number,
  minSize: number,
  maxSize: number,
): number | null {
  if (!img || displayWidth <= 0) return null
  try {
    return estimateGridSize(warpFromImage(img, displayCorners, displayWidth, DETECT_WARP_SIZE), minSize, maxSize)
  } catch {
    return null
  }
}

const side = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Best-effort count of a grid's columns and rows, read from the original image. */
export function detectGridDimsFromImage(
  img: HTMLImageElement | null,
  displayCorners: Quad,
  displayWidth: number,
  minSize: number,
  maxSize: number,
): GridDims | null {
  if (!img || displayWidth <= 0) return null
  try {
    const { buffer, tapped } = sourceQuad(img, displayCorners, displayWidth)
    const [tl, tr, br, bl] = tapped
    const aspect = (side(tl, tr) + side(bl, br)) / (side(tl, bl) + side(tr, br))
    const width = Math.round(DETECT_DIMS_SIZE * Math.sqrt(aspect))
    const height = Math.round(DETECT_DIMS_SIZE / Math.sqrt(aspect))
    return estimateGridDims(flattenLighting(warpToRect(buffer, tapped, width, height)), aspect, minSize, maxSize)
  } catch {
    return null
  }
}

export function imageDataToPixelBuffer(imageData: ImageData): PixelBuffer {
  return { width: imageData.width, height: imageData.height, data: imageData.data }
}

export function pixelBufferToCanvas(buffer: PixelBuffer): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = buffer.width
  canvas.height = buffer.height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height), 0, 0)
  return canvas
}

export function upscaleCanvas(source: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = source.width * factor
  canvas.height = source.height * factor
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

