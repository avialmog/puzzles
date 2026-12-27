import { useEffect, useRef } from 'react'
import type { Point } from '../imageProcessing/imageProcessing'
import scanStyles from './ScanUpload.module.css'

interface Props {
  image: HTMLImageElement
  size: { width: number; height: number }
  corners: Point[]
  onTap: (point: Point) => void
}

/** The photo, with the corners tapped so far drawn on it. */
export default function CornerPicker({ image, size, corners, onTap }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    canvas.width = size.width
    canvas.height = size.height
    ctx.drawImage(image, 0, 0, size.width, size.height)
    ctx.strokeStyle = '#6a3bff'
    ctx.fillStyle = '#6a3bff'
    ctx.lineWidth = 2
    corners.forEach((p, i) => {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillText(String(i + 1), p.x + 8, p.y - 8)
    })
    if (corners.length > 1) {
      ctx.beginPath()
      corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
      if (corners.length === 4) ctx.closePath()
      ctx.stroke()
    }
  }, [image, size, corners])

  function handleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    onTap({ x: ((e.clientX - rect.left) / rect.width) * size.width, y: ((e.clientY - rect.top) / rect.height) * size.height })
  }

  return (
    <div className={scanStyles.canvasWrap}>
      <canvas ref={canvasRef} className={scanStyles.canvas} onClick={handleClick} />
    </div>
  )
}
