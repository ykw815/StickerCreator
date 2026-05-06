import { useRef, useState, useEffect, useCallback } from 'react'
import type { CropParams } from '@/types'

interface DisplayRect { x: number; y: number; w: number; h: number }
interface CropBox { x: number; y: number; w: number; h: number }

type DragAction = 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se'
interface DragState {
  action: DragAction
  startX: number
  startY: number
  origBox: CropBox
}

const HANDLE_HIT = 18
const MIN_DIM = 40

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
    w: Math.round(box.w / scale),
    h: Math.round(box.h / scale),
  }
}

function hitTest(px: number, py: number, box: CropBox): DragAction | null {
  const { x, y, w, h } = box
  if (px <= x + HANDLE_HIT && py <= y + HANDLE_HIT) return 'resize-nw'
  if (px >= x + w - HANDLE_HIT && py <= y + HANDLE_HIT) return 'resize-ne'
  if (px <= x + HANDLE_HIT && py >= y + h - HANDLE_HIT) return 'resize-sw'
  if (px >= x + w - HANDLE_HIT && py >= y + h - HANDLE_HIT) return 'resize-se'
  if (px >= x && px <= x + w && py >= y && py <= y + h) return 'move'
  return null
}

function applyDrag(action: DragAction, px: number, py: number, drag: DragState, dr: DisplayRect): CropBox {
  const o = drag.origBox

  if (action === 'move') {
    const dx = px - drag.startX
    const dy = py - drag.startY
    return {
      ...o,
      x: Math.max(dr.x, Math.min(dr.x + dr.w - o.w, o.x + dx)),
      y: Math.max(dr.y, Math.min(dr.y + dr.h - o.h, o.y + dy)),
    }
  }

  if (action === 'resize-se') {
    const fx = o.x, fy = o.y
    return {
      x: fx, y: fy,
      w: Math.max(MIN_DIM, Math.min(px - fx, dr.x + dr.w - fx)),
      h: Math.max(MIN_DIM, Math.min(py - fy, dr.y + dr.h - fy)),
    }
  }
  if (action === 'resize-nw') {
    const fx = o.x + o.w, fy = o.y + o.h
    const nx = Math.max(dr.x, Math.min(px, fx - MIN_DIM))
    const ny = Math.max(dr.y, Math.min(py, fy - MIN_DIM))
    return { x: nx, y: ny, w: fx - nx, h: fy - ny }
  }
  if (action === 'resize-ne') {
    const fx = o.x, fy = o.y + o.h
    const ny = Math.max(dr.y, Math.min(py, fy - MIN_DIM))
    return {
      x: fx, y: ny,
      w: Math.max(MIN_DIM, Math.min(px - fx, dr.x + dr.w - fx)),
      h: fy - ny,
    }
  }
  // resize-sw
  const fx = o.x + o.w, fy = o.y
  const nx = Math.max(dr.x, Math.min(px, fx - MIN_DIM))
  return {
    x: nx, y: fy,
    w: fx - nx,
    h: Math.max(MIN_DIM, Math.min(py - fy, dr.y + dr.h - fy)),
  }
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
  const [url, setUrl] = useState('')

  const [mediaSize, setMediaSize] = useState<{ w: number; h: number } | null>(null)
  const [containerSize, setContainerSize] = useState<{ w: number; h: number } | null>(null)
  const [cropBox, setCropBox] = useState<CropBox | null>(null)
  const [cursor, setCursor] = useState('default')

  const [videoDuration, setVideoDuration] = useState(0)
  const [trimStart, setTrimStart] = useState(0)
  const [trimDuration, setTrimDuration] = useState(3)

  const dragRef = useRef<DragState | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => { URL.revokeObjectURL(u) }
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
    // Default: full display area
    const box: CropBox = { x: dr.x, y: dr.y, w: dr.w, h: dr.h }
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
    if (!img.naturalWidth || !img.naturalHeight) return
    const ms = { w: img.naturalWidth, h: img.naturalHeight }
    setMediaSize(ms)
    if (containerSize) initCropBox(ms, containerSize)
  }

  function handleVideoLoad() {
    const v = videoRef.current!
    if (!v.videoWidth || !v.videoHeight) return
    const ms = { w: v.videoWidth, h: v.videoHeight }
    setMediaSize(ms)
    setVideoDuration(v.duration)
    const dur = Math.min(3, v.duration)
    setTrimStart(0)
    setTrimDuration(dur)
    v.currentTime = 0
    if (containerSize) initCropBox(ms, containerSize)
    if (onTrimChange) onTrimChange(0, dur)
  }

  function handleTimeUpdate() {
    const v = videoRef.current
    if (!v) return
    if (v.currentTime >= trimStart + trimDuration) {
      v.currentTime = trimStart
    }
  }

  function handleEnded() {
    const v = videoRef.current
    if (!v) return
    v.currentTime = trimStart
    void v.play()
  }

  function getDisplayRect() {
    if (!mediaSize || !containerSize) return null
    return getContainRect(containerSize.w, containerSize.h, mediaSize.w, mediaSize.h)
  }

  function notifyCrop(box: CropBox) {
    const dr = getDisplayRect()
    if (!dr || !mediaSize) return
    onCropChange(toCropParams(box, dr, mediaSize.w))
  }

  function pointerCoords(e: React.PointerEvent<HTMLDivElement>) {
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
      const action = hitTest(px, py, cropBox)
      setCursor(action ? CURSORS[action] : 'default')
    }
  }

  function handlePointerUp() {
    dragRef.current = null
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!cropBox) return
    const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
    if (!arrows.includes(e.key)) return
    e.preventDefault()
    const dr = getDisplayRect()
    if (!dr) return
    const step = e.shiftKey ? 10 : 1
    let { x, y, w, h } = cropBox
    if (e.key === 'ArrowLeft')  x = Math.max(dr.x, x - step)
    if (e.key === 'ArrowRight') x = Math.min(dr.x + dr.w - w, x + step)
    if (e.key === 'ArrowUp')    y = Math.max(dr.y, y - step)
    if (e.key === 'ArrowDown')  y = Math.min(dr.y + dr.h - h, y + step)
    const newBox = { x, y, w, h }
    setCropBox(newBox)
    notifyCrop(newBox)
  }

  function handleTrimStartChange(v: number) {
    const maxDur = Math.min(3, videoDuration - v)
    const dur = Math.min(trimDuration, maxDur)
    setTrimStart(v)
    setTrimDuration(dur)
    if (videoRef.current) {
      videoRef.current.currentTime = v
      void videoRef.current.play()
    }
    if (onTrimChange) onTrimChange(v, dur)
  }

  function handleTrimDurationChange(v: number) {
    const maxDur = Math.min(3, videoDuration - trimStart)
    const dur = Math.max(0.1, Math.min(v, maxDur))
    setTrimDuration(dur)
    if (onTrimChange) onTrimChange(trimStart, dur)
  }

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        tabIndex={0}
        className="relative w-full aspect-square bg-black overflow-hidden rounded-lg select-none focus:outline-none"
        style={{ cursor }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onKeyDown={handleKeyDown}
      >
        {url && (isVideo ? (
          <video
            ref={videoRef}
            src={url}
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            onLoadedMetadata={handleVideoLoad}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handleEnded}
            autoPlay
            muted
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
        ))}

        {cropBox && (
          <>
            {/* Darkened areas outside crop */}
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: 0, width: '100%', height: cropBox.y }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: cropBox.y + cropBox.h, width: '100%', height: `calc(100% - ${cropBox.y + cropBox.h}px)` }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: 0, top: cropBox.y, width: cropBox.x, height: cropBox.h }} />
            <div className="absolute pointer-events-none bg-black/60" style={{ left: cropBox.x + cropBox.w, top: cropBox.y, right: 0, height: cropBox.h }} />

            {/* Crop border */}
            <div
              className="absolute border-2 border-white pointer-events-none"
              style={{ left: cropBox.x, top: cropBox.y, width: cropBox.w, height: cropBox.h }}
            >
              {/* Rule-of-thirds */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className="border border-white/20" />
                ))}
              </div>
              {/* L-shaped corner handles */}
              <div className="absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 border-white -translate-x-0.5 -translate-y-0.5" />
              <div className="absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 border-white translate-x-0.5 -translate-y-0.5" />
              <div className="absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 border-white -translate-x-0.5 translate-y-0.5" />
              <div className="absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 border-white translate-x-0.5 translate-y-0.5" />
            </div>
          </>
        )}
      </div>

      <p className="text-xs text-muted-foreground text-right">Click crop area · Arrow keys to nudge · Shift+Arrow ×10</p>

      {/* Trim sliders for video */}
      {isVideo && videoDuration > 0 && (
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <span className="w-14 text-muted-foreground">Start</span>
            <input
              type="range"
              min={0}
              max={parseFloat((Math.max(0, videoDuration - 0.1)).toFixed(1))}
              step={0.1}
              value={trimStart}
              onChange={e => handleTrimStartChange(parseFloat(e.target.value))}
              className="flex-1 accent-primary"
            />
            <span className="w-12 text-right tabular-nums">{trimStart.toFixed(1)}s</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 text-muted-foreground">Length</span>
            <input
              type="range"
              min={0.1}
              max={parseFloat((Math.min(3, videoDuration - trimStart)).toFixed(1))}
              step={0.1}
              value={trimDuration}
              onChange={e => handleTrimDurationChange(parseFloat(e.target.value))}
              className="flex-1 accent-primary"
            />
            <span className="w-12 text-right tabular-nums">{trimDuration.toFixed(1)}s</span>
          </div>
        </div>
      )}
    </div>
  )
}
