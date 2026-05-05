import { useRef, useState, useEffect, useCallback } from 'react'
import type { CropParams } from '@/types'

interface DisplayRect { x: number; y: number; w: number; h: number }
interface CropBox { x: number; y: number; size: number }

type DragAction = 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se'
interface DragState {
  action: DragAction
  startX: number
  startY: number
  origBox: CropBox
}

const HANDLE_HIT = 18
const MIN_SIZE = 40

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

function hitTest(px: number, py: number, box: CropBox): DragAction | null {
  const { x, y, size } = box
  // corners take priority
  if (px <= x + HANDLE_HIT && py <= y + HANDLE_HIT) return 'resize-nw'
  if (px >= x + size - HANDLE_HIT && py <= y + HANDLE_HIT) return 'resize-ne'
  if (px <= x + HANDLE_HIT && py >= y + size - HANDLE_HIT) return 'resize-sw'
  if (px >= x + size - HANDLE_HIT && py >= y + size - HANDLE_HIT) return 'resize-se'
  if (px >= x && px <= x + size && py >= y && py <= y + size) return 'move'
  return null
}

function applyDrag(action: DragAction, px: number, py: number, drag: DragState, dr: DisplayRect): CropBox {
  const { origBox } = drag

  if (action === 'move') {
    const dx = px - drag.startX
    const dy = py - drag.startY
    return {
      ...origBox,
      x: Math.max(dr.x, Math.min(dr.x + dr.w - origBox.size, origBox.x + dx)),
      y: Math.max(dr.y, Math.min(dr.y + dr.h - origBox.size, origBox.y + dy)),
    }
  }

  // For each corner: identify the fixed anchor (opposite corner), compute new size
  if (action === 'resize-se') {
    const fx = origBox.x, fy = origBox.y
    const size = Math.max(MIN_SIZE, Math.min(px - fx, py - fy, dr.x + dr.w - fx, dr.y + dr.h - fy))
    return { x: fx, y: fy, size }
  }
  if (action === 'resize-nw') {
    const fx = origBox.x + origBox.size, fy = origBox.y + origBox.size
    const size = Math.max(MIN_SIZE, Math.min(fx - px, fy - py, fx - dr.x, fy - dr.y))
    return { x: fx - size, y: fy - size, size }
  }
  if (action === 'resize-ne') {
    const fx = origBox.x, fy = origBox.y + origBox.size
    const size = Math.max(MIN_SIZE, Math.min(px - fx, fy - py, dr.x + dr.w - fx, fy - dr.y))
    return { x: fx, y: fy - size, size }
  }
  // resize-sw
  const fx = origBox.x + origBox.size, fy = origBox.y
  const size = Math.max(MIN_SIZE, Math.min(fx - px, py - fy, fx - dr.x, dr.y + dr.h - fy))
  return { x: fx - size, y: fy, size }
}

const CURSORS: Record<DragAction, string> = {
  move: 'move',
  'resize-nw': 'nw-resize',
  'resize-ne': 'ne-resize',
  'resize-sw': 'sw-resize',
  'resize-se': 'se-resize',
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
  const [cursor, setCursor] = useState('default')

  const [videoDuration, setVideoDuration] = useState(0)
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(3)

  const dragRef = useRef<DragState | null>(null)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    objectURL.current = url
    return () => { URL.revokeObjectURL(url) }
  }, [file])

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

  function pointerCoords(e: React.PointerEvent<HTMLDivElement>): { px: number; py: number } {
    const rect = containerRef.current!.getBoundingClientRect()
    return { px: e.clientX - rect.left, py: e.clientY - rect.top }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!cropBox) return
    e.preventDefault()
    const { px, py } = pointerCoords(e)
    const action = hitTest(px, py, cropBox)
    if (!action) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { action, startX: px, startY: py, origBox: { ...cropBox } }
    setCursor(CURSORS[action])
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const { px, py } = pointerCoords(e)

    if (dragRef.current && cropBox) {
      const dr = getDisplayRect()
      if (!dr) return
      const newBox = applyDrag(dragRef.current.action, px, py, dragRef.current, dr)
      setCropBox(newBox)
      notifyCrop(newBox)
    } else if (cropBox) {
      // update cursor on hover
      const action = hitTest(px, py, cropBox)
      setCursor(action ? CURSORS[action] : 'default')
    }
  }

  function handlePointerUp() {
    dragRef.current = null
    // reset cursor based on current cropBox position via next move
  }

  function handleTrimStartChange(v: number) {
    const newEnd = Math.max(Math.min(trimEnd, v + 3), v + 0.1)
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
      <div
        ref={containerRef}
        className="relative w-full aspect-square bg-black overflow-hidden rounded-lg select-none"
        style={{ cursor }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {isVideo ? (
          <video
            ref={videoRef}
            src={url}
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            onLoadedMetadata={handleVideoLoad}
            autoPlay
            muted
            loop
            playsInline
          />
        ) : (
          <img
            ref={imgRef}
            src={url}
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            onLoad={handleImageLoad}
            draggable={false}
            alt="source"
          />
        )}

        {cropBox && dr && (
          <>
            {/* Darkened areas outside crop */}
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: 0, width: '100%', height: cropBox.y }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: cropBox.y + cropBox.size, width: '100%', height: `calc(100% - ${cropBox.y + cropBox.size}px)` }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: cropBox.y, width: cropBox.x, height: cropBox.size }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: cropBox.x + cropBox.size, top: cropBox.y, right: 0, height: cropBox.size }} />

            {/* Crop border + handles */}
            <div
              className="absolute border-2 border-white pointer-events-none"
              style={{ left: cropBox.x, top: cropBox.y, width: cropBox.size, height: cropBox.size }}
            >
              {/* Rule-of-thirds guides */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className="border border-white/20" />
                ))}
              </div>
              {/* Corner handles */}
              <div className="absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 border-white -translate-x-0.5 -translate-y-0.5" />
              <div className="absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 border-white translate-x-0.5 -translate-y-0.5" />
              <div className="absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 border-white -translate-x-0.5 translate-y-0.5" />
              <div className="absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 border-white translate-x-0.5 translate-y-0.5" />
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
