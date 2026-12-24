import { Muxer, ArrayBufferTarget } from 'webm-muxer'
import type { CropParams } from '@/types'

function roundToEven(n: number) {
  return Math.floor(n / 2) * 2
}

function outputDims(cropW: number, cropH: number, maxPx = 512): { outW: number; outH: number } {
  if (cropW >= cropH) {
    return {
      outW: maxPx,
      outH: Math.max(2, Math.floor((maxPx * cropH / cropW) / 2) * 2),
    }
  }
  return {
    outW: Math.max(2, Math.floor((maxPx * cropW / cropH) / 2) * 2),
    outH: maxPx,
  }
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
}

/** True for GIFs and for WebPs whose header has the animation flag set. */
export async function isAnimatedImage(file: File | Blob): Promise<boolean> {
  if (file.type === 'image/gif') return true
  if (file.type !== 'image/webp') return false
  // "RIFF" <size> "WEBP" "VP8X" <chunk size> <flags>; only the VP8X format can be animated
  const header = new Uint8Array(await file.slice(0, 21).arrayBuffer())
  if (header.length < 21) return false
  const ANIMATION_FLAG = 0x02
  return String.fromCharCode(...header.subarray(8, 16)) === 'WEBPVP8X' && (header[20]! & ANIMATION_FLAG) !== 0
}

// Converts a GIF or animated WebP to a high-quality WebM so it can be treated as a normal video.
export async function convertAnimationToVideo(file: File | Blob): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined' || typeof ImageDecoder === 'undefined') {
    throw new Error(
      'Video sticker encoding requires WebCodecs support. Please use Chrome 94+ or Edge 94+.',
    )
  }

  const arrayBuffer = await file.arrayBuffer()
  const decoder = new ImageDecoder({ data: arrayBuffer, type: file.type })
  // `completed` can resolve before the track list is filled in, which would read as a single frame
  await Promise.all([decoder.completed, decoder.tracks.ready])

  const count = decoder.tracks.selectedTrack?.frameCount ?? 1
  const srcFrames: { frame: VideoFrame; durationMs: number }[] = []
  for (let i = 0; i < count; i++) {
    const result = await decoder.decode({ frameIndex: i })
    const durationMs = (result.image.duration ?? 100_000) / 1000
    srcFrames.push({ frame: result.image, durationMs })
  }

  const totalMs = srcFrames.reduce((sum, f) => sum + f.durationMs, 0)
  const firstFrame = srcFrames[0]!.frame
  const srcW = roundToEven(firstFrame.codedWidth || firstFrame.displayWidth)
  const srcH = roundToEven(firstFrame.codedHeight || firstFrame.displayHeight)
  const { outW, outH } = outputDims(srcW, srcH, 512)

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')!

  const FPS = 25
  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'V_VP9', width: outW, height: outH, frameRate: FPS },
    firstTimestampBehavior: 'offset',
  })

  let encoderError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encoderError = toError(e) },
  })

  encoder.configure({
    codec: 'vp09.00.41.08',
    width: outW,
    height: outH,
    bitrate: 8_000_000,
    bitrateMode: 'constant',
    framerate: FPS,
  })

  // Build cumulative frame start times for lookup
  const frameCumTimes: number[] = []
  let cum = 0
  for (const { durationMs } of srcFrames) {
    frameCumTimes.push(cum)
    cum += durationMs
  }

  const outputFrameCount = Math.max(1, Math.round((totalMs / 1000) * FPS))
  for (let i = 0; i < outputFrameCount; i++) {
    if (encoderError) throw encoderError
    const sourceTimeMs = (i / FPS) * 1000
    let frameIdx = srcFrames.length - 1
    for (let j = 1; j < srcFrames.length; j++) {
      if (frameCumTimes[j]! > sourceTimeMs) { frameIdx = j - 1; break }
    }
    // Frames can be transparent, so clear the previous one first
    ctx.clearRect(0, 0, outW, outH)
    ctx.drawImage(srcFrames[frameIdx]!.frame, 0, 0, outW, outH)
    const vf = new VideoFrame(canvas, {
      timestamp: Math.round(i * (1_000_000 / FPS)),
      duration: Math.round(1_000_000 / FPS),
    })
    encoder.encode(vf, { keyFrame: i % FPS === 0 })
    vf.close()
  }

  if (encoderError) throw encoderError
  try {
    await encoder.flush()
    muxer.finalize()
    return new Blob([target.buffer], { type: 'video/webm' })
  } finally {
    encoder.close()
    srcFrames.forEach(f => f.frame.close())
  }
}

/** Draws the image, or just `crop` of it, onto a canvas at sticker size. */
async function drawStatic(file: File, crop?: CropParams): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('Failed to load image'))
      i.src = url
    })

    const w = crop ? roundToEven(crop.w) : img.naturalWidth
    const h = crop ? roundToEven(crop.h) : img.naturalHeight
    const { outW, outH } = outputDims(w, h)

    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, crop?.x ?? 0, crop?.y ?? 0, w, h, 0, 0, outW, outH)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to encode image'))
    }, type, quality)
  })
}

export async function transcodeStatic(file: File, crop: CropParams): Promise<Blob> {
  return encodeCanvas(await drawStatic(file, crop), 'image/png')
}

/** Converts an uncropped image for batch upload: PNG, or WebP when the PNG is over the size limit. */
export async function convertWholeImage(file: File): Promise<Blob> {
  const canvas = await drawStatic(file)
  const png = await encodeCanvas(canvas, 'image/png')
  if (png.size <= STATIC_SIZE_LIMIT) return png
  for (const quality of [0.95, 0.85, 0.7]) {
    const webp = await encodeCanvas(canvas, 'image/webp', quality)
    // Browsers that can't encode WebP return a PNG instead
    if (webp.type === 'image/webp' && webp.size <= STATIC_SIZE_LIMIT) return webp
  }
  throw new Error('Too large: over 512 KB after conversion')
}

async function encodeFrames(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  crop: CropParams,
  outW: number,
  outH: number,
  trimStart: number,
  trimDuration: number,
  fps: number,
  bitrate: number,
  speed: number = 1,
): Promise<Blob> {
  const srcW = roundToEven(crop.w)
  const srcH = roundToEven(crop.h)

  await new Promise<void>(resolve => {
    video.addEventListener('seeked', () => resolve(), { once: true })
    video.currentTime = trimStart
  })

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'V_VP9', width: outW, height: outH, frameRate: fps },
    firstTimestampBehavior: 'offset',
  })

  let encoderError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encoderError = toError(e) },
  })

  encoder.configure({
    codec: 'vp09.00.41.08',
    width: outW,
    height: outH,
    bitrate,
    bitrateMode: 'constant',
    framerate: fps,
  })

  // Playing at `speed` rate means the source deadline is reached in trimDuration/speed real seconds.
  // Each output frame i maps to source time trimStart + (i/fps)*speed.
  video.playbackRate = speed
  const deadline = trimStart + trimDuration
  let frameCount = 0

  await new Promise<void>((resolve, reject) => {
    let rafId: number
    function draw() {
      if (encoderError) { cancelAnimationFrame(rafId); reject(encoderError); return }
      if (video.currentTime >= deadline || video.ended) {
        cancelAnimationFrame(rafId)
        video.pause()
        resolve()
        return
      }
      const nextFrameTime = trimStart + (frameCount / fps) * speed
      if (video.currentTime >= nextFrameTime) {
        ctx.drawImage(video, crop.x, crop.y, srcW, srcH, 0, 0, outW, outH)
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round(frameCount * (1_000_000 / fps)),
          duration: Math.round(1_000_000 / fps),
        })
        encoder.encode(frame, { keyFrame: frameCount % fps === 0 })
        frame.close()
        frameCount++
      }
      rafId = requestAnimationFrame(draw)
    }
    video.play().then(() => { rafId = requestAnimationFrame(draw) }).catch(reject)
  })

  if (encoderError) throw encoderError
  try {
    await encoder.flush()
    muxer.finalize()
    return new Blob([target.buffer], { type: 'video/webm' })
  } finally {
    encoder.close()
  }
}

export const VIDEO_SIZE_LIMIT = 256 * 1024
export const STATIC_SIZE_LIMIT = 512 * 1024

const MAX_RETRIES = 10
const INITIAL_FPS = 30
const INITIAL_BITRATE = 2_000_000
export const TRANSCODE_TOTAL_ATTEMPTS = MAX_RETRIES

export async function transcodeVideo(
  file: File | Blob,
  crop: CropParams,
  trimStart: number,
  trimDuration: number,
  speed: number = 1,
  onAttempt?: (attempt: number, total: number) => void,
): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      'Video sticker encoding requires WebCodecs support. Please use Chrome 94+ or Edge 94+.',
    )
  }

  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h, 512)

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')!

  const url = URL.createObjectURL(file)
  try {
    const video = await new Promise<HTMLVideoElement>((resolve, reject) => {
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.src = url
      v.addEventListener('loadedmetadata', () => resolve(v), { once: true })
      v.addEventListener('error', () => reject(new Error('Failed to load video')), { once: true })
    })

    let blob!: Blob

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const fps = INITIAL_FPS - attempt * 2                          // 30 → 12
      const bitrate = Math.floor(INITIAL_BITRATE * Math.pow(0.75, attempt))
      onAttempt?.(attempt + 1, TRANSCODE_TOTAL_ATTEMPTS)
      blob = await encodeFrames(video, canvas, ctx, crop, outW, outH, trimStart, trimDuration, fps, bitrate, speed)
      const kb = (blob.size / 1024).toFixed(1)
      const ok = blob.size <= VIDEO_SIZE_LIMIT
      console.log(`[transcode] attempt ${attempt + 1}/${TRANSCODE_TOTAL_ATTEMPTS}  fps=${fps}  bitrate=${(bitrate / 1000).toFixed(0)} kbps  speed=${speed}x  outDur=${(trimDuration / speed).toFixed(2)}s  size=${kb} KB / ${(VIDEO_SIZE_LIMIT / 1024).toFixed(0)} KB  ${ok ? '✓ OK' : '✗ over'}`)
      if (ok) return blob
      if (attempt < MAX_RETRIES - 1) {
        console.log(`[transcode] → next: fps=${fps - 2}  bitrate=${(Math.floor(bitrate * 0.75) / 1000).toFixed(0)} kbps`)
      }
    }

    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
