import { Muxer, ArrayBufferTarget } from 'webm-muxer'
import type { CropParams } from '@/types'

function roundToEven(n: number) {
  return Math.floor(n / 2) * 2
}

function outputDims(cropW: number, cropH: number): { outW: number; outH: number } {
  if (cropW >= cropH) {
    return {
      outW: 512,
      outH: Math.max(2, Math.floor((512 * cropH / cropW) / 2) * 2),
    }
  }
  return {
    outW: Math.max(2, Math.floor((512 * cropW / cropH) / 2) * 2),
    outH: 512,
  }
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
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

// Single encode pass at a given bitrate. Seeks the video to trimStart before encoding.
async function encodeFrames(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  crop: CropParams,
  outW: number,
  outH: number,
  trimStart: number,
  trimDuration: number,
  bitrate: number,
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
    video: { codec: 'V_VP9', width: outW, height: outH, frameRate: 30 },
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
    framerate: 30,
  })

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
      const nextFrameTime = trimStart + frameCount / 30
      if (video.currentTime >= nextFrameTime) {
        ctx.drawImage(video, crop.x, crop.y, srcW, srcH, 0, 0, outW, outH)
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round(frameCount * (1_000_000 / 30)),
          duration: Math.round(1_000_000 / 30),
        })
        encoder.encode(frame, { keyFrame: frameCount % 30 === 0 })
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

// Encode a video clip to VP9 WebM using WebCodecs VideoEncoder + webm-muxer.
// Retries up to 3 times with a reduced bitrate if the output exceeds the 256 KB limit.
export async function transcodeVideo(
  file: File | Blob,
  crop: CropParams,
  trimStart: number,
  trimDuration: number,
): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      'Video sticker encoding requires WebCodecs support. Please use Chrome 94+ or Edge 94+.',
    )
  }

  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h)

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

    // Target 75% of the 256 KB budget with CBR to prevent VBR overshoot.
    let bitrate = Math.min(2_000_000, Math.floor(VIDEO_SIZE_LIMIT * 8 * 0.75 / trimDuration))
    let blob!: Blob

    for (let attempt = 0; attempt < 4; attempt++) {
      blob = await encodeFrames(video, canvas, ctx, crop, outW, outH, trimStart, trimDuration, bitrate)
      const kb = (blob.size / 1024).toFixed(1)
      const limitKb = (VIDEO_SIZE_LIMIT / 1024).toFixed(0)
      console.log(`[transcode] attempt ${attempt + 1}/4  bitrate=${(bitrate / 1000).toFixed(0)} kbps  size=${kb} KB  limit=${limitKb} KB  ${blob.size <= VIDEO_SIZE_LIMIT ? '✓ OK' : '✗ over'}`)
      if (blob.size <= VIDEO_SIZE_LIMIT) break
      if (attempt < 3) {
        const nextBitrate = attempt === 0
          ? Math.floor(bitrate * (VIDEO_SIZE_LIMIT / blob.size) * 0.85)
          : Math.floor(bitrate * 0.6)
        console.log(`[transcode] → reducing bitrate ${(bitrate / 1000).toFixed(0)} → ${(nextBitrate / 1000).toFixed(0)} kbps`)
        bitrate = nextBitrate
      }
    }

    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
