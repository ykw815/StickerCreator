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

async function decodeGifFrames(arrayBuffer: ArrayBuffer): Promise<{ frame: VideoFrame; durationMs: number }[]> {
  const decoder = new ImageDecoder({ data: arrayBuffer, type: 'image/gif' })
  await decoder.completed
  const count = decoder.tracks.selectedTrack?.frameCount ?? 1
  const frames: { frame: VideoFrame; durationMs: number }[] = []
  for (let i = 0; i < count; i++) {
    const result = await decoder.decode({ frameIndex: i })
    const durationMs = (result.image.duration ?? 100_000) / 1000
    frames.push({ frame: result.image, durationMs })
  }
  return frames
}

async function encodeGifFrames(
  gifFrames: { frame: VideoFrame; durationMs: number }[],
  totalMs: number,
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

  // Build cumulative frame start times (ms) for fast lookup
  const frameCumTimes: number[] = []
  let cum = 0
  for (const { durationMs } of gifFrames) {
    frameCumTimes.push(cum)
    cum += durationMs
  }

  const outputFrameCount = Math.max(1, Math.round((trimDuration / speed) * fps))

  for (let i = 0; i < outputFrameCount; i++) {
    if (encoderError) throw encoderError
    const sourceTimeMs = ((trimStart * 1000 + (i / fps) * speed * 1000) % totalMs + totalMs) % totalMs
    let frameIdx = gifFrames.length - 1
    for (let j = 1; j < gifFrames.length; j++) {
      if (frameCumTimes[j]! > sourceTimeMs) { frameIdx = j - 1; break }
    }
    ctx.drawImage(gifFrames[frameIdx]!.frame, crop.x, crop.y, srcW, srcH, 0, 0, outW, outH)
    const frame = new VideoFrame(canvas, {
      timestamp: Math.round(i * (1_000_000 / fps)),
      duration: Math.round(1_000_000 / fps),
    })
    encoder.encode(frame, { keyFrame: i % fps === 0 })
    frame.close()
  }

  if (encoderError) throw encoderError
  try {
    await encoder.flush()
    muxer.finalize()
    return new Blob([target.buffer], { type: 'video/webm' })
  } finally {
    encoder.close()
  }
}

async function transcodeGif(
  file: File | Blob,
  crop: CropParams,
  trimStart: number,
  trimDuration: number,
  speed: number = 1,
  onAttempt?: (attempt: number, total: number) => void,
): Promise<Blob> {
  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h, 512)

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')!

  const arrayBuffer = await file.arrayBuffer()
  const gifFrames = await decodeGifFrames(arrayBuffer)
  const totalMs = gifFrames.reduce((sum, f) => sum + f.durationMs, 0)

  let blob!: Blob

  try {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const fps = INITIAL_FPS - attempt * 2
      const bitrate = Math.floor(INITIAL_BITRATE * Math.pow(0.75, attempt))
      onAttempt?.(attempt + 1, TRANSCODE_TOTAL_ATTEMPTS)
      blob = await encodeGifFrames(gifFrames, totalMs, canvas, ctx, crop, outW, outH, trimStart, trimDuration, fps, bitrate, speed)
      const kb = (blob.size / 1024).toFixed(1)
      const ok = blob.size <= VIDEO_SIZE_LIMIT
      console.log(`[transcode-gif] attempt ${attempt + 1}/${TRANSCODE_TOTAL_ATTEMPTS}  fps=${fps}  bitrate=${(bitrate / 1000).toFixed(0)} kbps  size=${kb} KB  ${ok ? '✓ OK' : '✗ over'}`)
      if (ok) return blob
    }

    const finalFps = INITIAL_FPS - (MAX_RETRIES - 1) * 2
    const finalBitrate = Math.floor(INITIAL_BITRATE * Math.pow(0.75, MAX_RETRIES - 1))
    const { outW: outW256, outH: outH256 } = outputDims(w, h, 256)
    const canvas256 = document.createElement('canvas')
    canvas256.width = outW256
    canvas256.height = outH256
    const ctx256 = canvas256.getContext('2d')!
    onAttempt?.(TRANSCODE_TOTAL_ATTEMPTS, TRANSCODE_TOTAL_ATTEMPTS)
    blob = await encodeGifFrames(gifFrames, totalMs, canvas256, ctx256, crop, outW256, outH256, trimStart, trimDuration, finalFps, finalBitrate, speed)
    const kb = (blob.size / 1024).toFixed(1)
    const ok = blob.size <= VIDEO_SIZE_LIMIT
    console.log(`[transcode-gif] attempt ${TRANSCODE_TOTAL_ATTEMPTS}/${TRANSCODE_TOTAL_ATTEMPTS}  fps=${finalFps}  size=${kb} KB  256px  ${ok ? '✓ OK' : '✗ over'}`)
    return blob
  } finally {
    gifFrames.forEach(f => f.frame.close())
  }
}

export async function transcodeStatic(file: File, crop: CropParams): Promise<Blob> {
  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h)

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('Failed to load image'))
      i.src = url
    })

    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, crop.x, crop.y, w, h, 0, 0, outW, outH)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob)
        else reject(new Error('Failed to encode PNG'))
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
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
// Total attempts = MAX_RETRIES normal + 1 final 256px fallback
export const TRANSCODE_TOTAL_ATTEMPTS = MAX_RETRIES + 1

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

  if (file.type === 'image/gif') {
    return transcodeGif(file, crop, trimStart, trimDuration, speed, onAttempt)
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

    // Final fallback: 256px at the last fps/bitrate values
    const finalFps = INITIAL_FPS - (MAX_RETRIES - 1) * 2            // = 12
    const finalBitrate = Math.floor(INITIAL_BITRATE * Math.pow(0.75, MAX_RETRIES - 1))
    const { outW: outW256, outH: outH256 } = outputDims(w, h, 256)
    const canvas256 = document.createElement('canvas')
    canvas256.width = outW256
    canvas256.height = outH256
    const ctx256 = canvas256.getContext('2d')!
    onAttempt?.(TRANSCODE_TOTAL_ATTEMPTS, TRANSCODE_TOTAL_ATTEMPTS)
    blob = await encodeFrames(video, canvas256, ctx256, crop, outW256, outH256, trimStart, trimDuration, finalFps, finalBitrate, speed)
    const kb = (blob.size / 1024).toFixed(1)
    const ok = blob.size <= VIDEO_SIZE_LIMIT
    console.log(`[transcode] attempt ${TRANSCODE_TOTAL_ATTEMPTS}/${TRANSCODE_TOTAL_ATTEMPTS}  fps=${finalFps}  bitrate=${(finalBitrate / 1000).toFixed(0)} kbps  speed=${speed}x  outDur=${(trimDuration / speed).toFixed(2)}s  size=${kb} KB / ${(VIDEO_SIZE_LIMIT / 1024).toFixed(0)} KB  256px fallback  ${ok ? '✓ OK' : '✗ over'}`)

    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
