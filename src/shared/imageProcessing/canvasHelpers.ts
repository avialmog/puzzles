import { alignGrid } from './alignGrid'
import { estimateGridSize, flattenLighting, resample, scalePoints, warpToSquare, type Point, type PixelBuffer } from './imageProcessing'

const DETECT_WARP_SIZE = 400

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
  const { buffer, scale } = fullResBuffer(img)
  const factor = (img.naturalWidth / displayWidth) * scale
  const tapped = scalePoints(displayCorners, factor)
  if (!cellPx) return flattenLighting(warpToSquare(buffer, tapped, outputSize))
  const gridToImage = alignGrid(buffer, tapped, Math.round(outputSize / cellPx), hasBlackCells)
  const warped = resample(buffer, outputSize, (x, y) => gridToImage(x / outputSize, y / outputSize))
  return flattenLighting(warped, hasBlackCells ? undefined : cellPx)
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

