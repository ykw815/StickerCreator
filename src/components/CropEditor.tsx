import { useRef, useState, useEffect, useCallback } from 'react'
import type { CropParams } from '@/types'

interface DisplayRect { x: number; y: number; w: number; h: number }
interface CropBox { x: number; y: number; size: number }

function getContainRect(cw: number, ch: number, mw: number, mh: number): DisplayRect {
  const ca = cw / ch
  const ma = mw / mh
  if (ma > ca) {
    const w = cw; const h = cw / ma
    return { x: 0, y: (ch - h) / 2, w, h }
  } else {
    const h = ch; const w = ch * ma
    return { x: (cw - w) / 2, y: 0, w, h }
  }
}

function toCropParams(box: CropBox, display: DisplayRect, mw: number): CropParams {
  const scale = display.w / mw
  return {
    x: Math.round((box.x - display.x) / scale),
    y: Math.round((box.y - display.y) / scale),
    w: Math.round(box.size / scale),
    h: Math.round(box.size / scale),
  }
}

interface Props {
  file: File | Blob
  isVideo: boolean
  onCropChange: (crop: CropParams) => void
  onTrimChange?: (start: number, duration: number) => void
}

export function CropEditor({ file, isVideo, onCropChange, onTrimChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const objectURL = useRef<string | null>(null)

  const [mediaSize, setMediaSize] = useState<{ w: number; h: number } | null>(null)
  const [containerSize, setContainerSize] = useState<{ w: number; h: number } | null>(null)
  const [cropBox, setCropBox] = useState<CropBox | null>(null)

  const [videoDuration, setVideoDuration] = useState(0)
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(3)

  // pointer drag state
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  // create object URL
  useEffect(() => {
    const url = URL.createObjectURL(file)
    objectURL.current = url
    return () => { URL.revokeObjectURL(url) }
  }, [file])

  // observe container size
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const { width, height } = entries[0]!.contentRect
      setContainerSize({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // initialise crop box when both sizes are known
  const initCropBox = useCallback((ms: { w: number; h: number }, cs: { w: number; h: number }) => {
    const dr = getContainRect(cs.w, cs.h, ms.w, ms.h)
    const size = Math.min(dr.w, dr.h)
    const x = dr.x + (dr.w - size) / 2
    const y = dr.y + (dr.h - size) / 2
    const box = { x, y, size }
    setCropBox(box)
    onCropChange(toCropParams(box, dr, ms.w))
  }, [onCropChange])

  useEffect(() => {
    if (mediaSize && containerSize && !cropBox) {
      initCropBox(mediaSize, containerSize)
    }
  }, [mediaSize, containerSize, cropBox, initCropBox])

  function handleImageLoad() {
    const img = imgRef.current!
    const ms = { w: img.naturalWidth, h: img.naturalHeight }
    setMediaSize(ms)
    if (containerSize) initCropBox(ms, containerSize)
  }

  function handleVideoLoad() {
    const v = videoRef.current!
    const ms = { w: v.videoWidth, h: v.videoHeight }
    setMediaSize(ms)
    setVideoDuration(v.duration)
    setTrimStart(0)
    setTrimEnd(Math.min(3, v.duration))
    if (containerSize) initCropBox(ms, containerSize)
    if (onTrimChange) onTrimChange(0, Math.min(3, v.duration))
  }

  function getDisplayRect(): DisplayRect | null {
    if (!mediaSize || !containerSize) return null
    return getContainRect(containerSize.w, containerSize.h, mediaSize.w, mediaSize.h)
  }

  function notifyCrop(box: CropBox) {
    const dr = getDisplayRect()
    if (!dr || !mediaSize) return
    onCropChange(toCropParams(box, dr, mediaSize.w))
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!cropBox) return
    const rect = containerRef.current!.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    // only start drag if pointer is inside crop box
    if (px < cropBox.x || px > cropBox.x + cropBox.size || py < cropBox.y || py > cropBox.y + cropBox.size) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { startX: px, startY: py, origX: cropBox.x, origY: cropBox.y }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current || !cropBox) return
    const dr = getDisplayRect()
    if (!dr) return
    const rect = containerRef.current!.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const dx = px - dragRef.current.startX
    const dy = py - dragRef.current.startY
    const newX = Math.max(dr.x, Math.min(dr.x + dr.w - cropBox.size, dragRef.current.origX + dx))
    const newY = Math.max(dr.y, Math.min(dr.y + dr.h - cropBox.size, dragRef.current.origY + dy))
    const newBox = { ...cropBox, x: newX, y: newY }
    setCropBox(newBox)
    notifyCrop(newBox)
  }

  function handlePointerUp() {
    dragRef.current = null
  }

  function handleTrimStartChange(v: number) {
    const end = Math.min(v + 3, videoDuration)
    const newEnd = Math.max(end, Math.min(trimEnd, v + 3))
    setTrimStart(v)
    setTrimEnd(newEnd)
    if (onTrimChange) onTrimChange(v, newEnd - v)
  }

  function handleTrimEndChange(v: number) {
    const clamped = Math.max(trimStart + 0.1, Math.min(trimStart + 3, v))
    setTrimEnd(clamped)
    if (onTrimChange) onTrimChange(trimStart, clamped - trimStart)
  }

  const url = objectURL.current ?? ''
  const dr = getDisplayRect()

  return (
    <div className="space-y-3">
      {/* Media + crop overlay */}
      <div
        ref={containerRef}
        className="relative w-full aspect-square bg-black overflow-hidden rounded-lg select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {isVideo ? (
          <video
            ref={videoRef}
            src={url}
            className="absolute inset-0 w-full h-full object-contain"
            onLoadedMetadata={handleVideoLoad}
            controls
            playsInline
          />
        ) : (
          <img
            ref={imgRef}
            src={url}
            className="absolute inset-0 w-full h-full object-contain"
            onLoad={handleImageLoad}
            alt="source"
          />
        )}

        {cropBox && dr && (
          <>
            {/* Overlays outside crop */}
            <div className="absolute bg-black/60 pointer-events-none" style={{ left: 0, top: 0, width: '100%', height: cropBox.y }} />
            <div className="absolute bg-black/60 pointer-events-none" style={{ left: 0, top: cropBox.y + cropBox.size, width: '100%', bottom: 0, height: `calc(100% - ${cropBox.y + cropBox.size}px)` }} />
            <div className="absolute bg-black/60 pointer-events-none" style={{ left: 0, top: cropBox.y, width: cropBox.x, height: cropBox.size }} />
            <div className="absolute bg-black/60 pointer-events-none" style={{ left: cropBox.x + cropBox.size, top: cropBox.y, right: 0, height: cropBox.size }} />
            {/* Crop border */}
            <div
              className="absolute border-2 border-white cursor-move pointer-events-none"
              style={{ left: cropBox.x, top: cropBox.y, width: cropBox.size, height: cropBox.size }}
            >
              {/* Corner handles */}
              {([['top-0 left-0', 'nw'], ['top-0 right-0', 'ne'], ['bottom-0 left-0', 'sw'], ['bottom-0 right-0', 'se']] as const).map(([pos]) => (
                <div key={pos} className={`absolute ${pos} w-3 h-3 bg-white`} />
              ))}
              {/* Rule-of-thirds guides */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className="border border-white/20" />
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Trim sliders for video */}
      {isVideo && videoDuration > 0 && (
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <span className="w-16 text-muted-foreground">Start</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, videoDuration - 0.1)}
              step={0.1}
              value={trimStart}
              onChange={e => handleTrimStartChange(parseFloat(e.target.value))}
              className="flex-1 accent-primary"
            />
            <span className="w-12 text-right tabular-nums">{trimStart.toFixed(1)}s</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-16 text-muted-foreground">End</span>
            <input
              type="range"
              min={trimStart + 0.1}
              max={Math.min(trimStart + 3, videoDuration)}
              step={0.1}
              value={trimEnd}
              onChange={e => handleTrimEndChange(parseFloat(e.target.value))}
              className="flex-1 accent-primary"
            />
            <span className="w-12 text-right tabular-nums">{trimEnd.toFixed(1)}s</span>
          </div>
          <p className="text-muted-foreground text-xs">
            Duration: {(trimEnd - trimStart).toFixed(1)}s / 3.0s max
          </p>
        </div>
      )}
    </div>
  )
}
