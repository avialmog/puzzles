/** Turns a photo a quarter turn to the left, for one taken with the phone on its side. */
export async function rotatePhoto(img: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalHeight
  canvas.height = img.naturalWidth
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas available')
  ctx.translate(0, canvas.height)
  ctx.rotate(-Math.PI / 2)
  ctx.drawImage(img, 0, 0)
  return new Promise((resolve, reject) => {
    // High quality: this is what gets read, and it may be turned up to three times.
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not turn the photo'))), 'image/jpeg', 0.95)
  })
}
