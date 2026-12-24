import { BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Output, Quality, WEBM, WebMOutputFormat } from 'mediabunny'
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

/**
 * Encodes successive states of a canvas to VP9 WebM. With `keepAlpha`, transparency is stored as a second
 * VP9 stream, which costs extra bytes, so only ask for it when the source has some.
 */
async function createWebmEncoder(canvas: HTMLCanvasElement, fps: number, bitrate: number, keepAlpha: boolean) {
  const target = new BufferTarget()
  const output = new Output({ format: new WebMOutputFormat(), target })
  const source = new CanvasSource(canvas, {
    codec: 'vp9',
    fullCodecString: 'vp09.00.41.08',
    quality: new Quality({ bitrate, bitrateMode: 'constant' }),
    keyFrameInterval: 1,
    alpha: keepAlpha ? 'keep' : 'discard',
  })
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()

  // Whole milliseconds, rounded down, so rounding can't push a 3 s sticker over Telegram's limit
  const frameDuration = Math.floor(1000 / fps) / 1000
  return {
    /** Captures the canvas at once; the promise settles when the encoder can take more frames. */
    addFrame: (index: number) => source.add(index / fps, frameDuration),
    finish: async () => {
      await output.finalize()
      return new Blob([target.buffer!], { type: 'video/webm' })
    },
    cancel: () => output.cancel(),
  }
}

function hasTransparentPixel(ctx: CanvasRenderingContext2D): boolean {
  const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return true
  return false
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

async function openImageDecoder(file: File | Blob): Promise<ImageDecoder> {
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type })
  // `completed` can resolve before the track list is filled in, which would read as a single frame
  await Promise.all([decoder.completed, decoder.tracks.ready])
  return decoder
}

function frameDurationMs(frame: VideoFrame): number {
  return (frame.duration ?? 100_000) / 1000
}

async function openWebmTrack(file: File | Blob) {
  const input = new Input({ source: new BlobSource(file), formats: [WEBM] })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('No video found in the file')
  return { input, track }
}

/**
 * Length in seconds of a GIF, animated WebP or WebM. Counting stops once it passes `limit`, so a long
 * GIF or WebP isn't decoded in full just to be turned down.
 */
export async function getAnimationDuration(file: File | Blob, limit: number): Promise<number> {
  if (file.type === 'video/webm') {
    const { input, track } = await openWebmTrack(file)
    try {
      return await track.computeDuration() - await track.getFirstTimestamp()
    } finally {
      input.dispose()
    }
  }
  const decoder = await openImageDecoder(file)
  try {
    const count = decoder.tracks.selectedTrack?.frameCount ?? 1
    let ms = 0
    for (let i = 0; i < count && ms <= limit * 1000; i++) {
      const { image } = await decoder.decode({ frameIndex: i })
      ms += frameDurationMs(image)
      image.close()
    }
    return ms / 1000
  } finally {
    decoder.close()
  }
}

// Converts a GIF or animated WebP to a high-quality WebM so it can be treated as a normal video.
export async function convertAnimationToVideo(file: File | Blob): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined' || typeof ImageDecoder === 'undefined') {
    throw new Error(
      'Video sticker encoding requires WebCodecs support. Please use Chrome 94+ or Edge 94+.',
    )
  }

  const decoder = await openImageDecoder(file)

  const count = decoder.tracks.selectedTrack?.frameCount ?? 1
  const srcFrames: { frame: VideoFrame; durationMs: number }[] = []
  for (let i = 0; i < count; i++) {
    const result = await decoder.decode({ frameIndex: i })
    srcFrames.push({ frame: result.image, durationMs: frameDurationMs(result.image) })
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

  const drawFrame = (index: number) => {
    // Frames can be transparent, so clear the previous one first
    ctx.clearRect(0, 0, outW, outH)
    ctx.drawImage(srcFrames[index]!.frame, 0, 0, outW, outH)
  }
  const isTransparent = srcFrames.some((_, i) => {
    drawFrame(i)
    return hasTransparentPixel(ctx)
  })

  const FPS = 25
  const encoder = await createWebmEncoder(canvas, FPS, 8_000_000, isTransparent)

  // Build cumulative frame start times for lookup
  const frameCumTimes: number[] = []
  let cum = 0
  for (const { durationMs } of srcFrames) {
    frameCumTimes.push(cum)
    cum += durationMs
  }

  const outputFrameCount = Math.max(1, Math.round((totalMs / 1000) * FPS))
  try {
    for (let i = 0; i < outputFrameCount; i++) {
      const sourceTimeMs = (i / FPS) * 1000
      let frameIdx = srcFrames.length - 1
      for (let j = 1; j < srcFrames.length; j++) {
        if (frameCumTimes[j]! > sourceTimeMs) { frameIdx = j - 1; break }
      }
      drawFrame(frameIdx)
      await encoder.addFrame(i)
    }
    return await encoder.finish()
  } catch (e) {
    await encoder.cancel()
    throw e
  } finally {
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

/** Whether the video's current frame was decoded with an alpha channel. */
async function videoHasAlpha(video: HTMLVideoElement): Promise<boolean> {
  // The browser can report a video as ready slightly before it has a frame to read, which throws
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const frame = new VideoFrame(video)
      const hasAlpha = frame.format?.includes('A') ?? false
      frame.close()
      return hasAlpha
    } catch {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  return false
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

  const encoder = await createWebmEncoder(canvas, fps, bitrate, await videoHasAlpha(video))

  // Playing at `speed` rate means the source deadline is reached in trimDuration/speed real seconds.
  // Each output frame i maps to source time trimStart + (i/fps)*speed.
  video.playbackRate = speed
  const deadline = trimStart + trimDuration
  // Frames are numbered by the video's clock, so a slow browser skips some instead of shortening the clip.
  let lastFrame = 0

  try {
    await new Promise<void>((resolve, reject) => {
      let rafId: number
      let failed = false
      const frameAt = (sourceTime: number) => (sourceTime - trimStart) / speed * fps
      function drawVideo() {
        ctx.clearRect(0, 0, outW, outH)
        ctx.drawImage(video, crop.x, crop.y, srcW, srcH, 0, 0, outW, outH)
      }
      function addFrame(index: number) {
        lastFrame = index
        // Not awaited: the video keeps playing, so waiting would skip frames
        encoder.addFrame(index).catch(e => { failed = true; video.pause(); reject(e) })
      }
      function draw() {
        if (failed) return
        if (video.currentTime >= deadline || video.ended) {
          cancelAnimationFrame(rafId)
          video.pause()
          // If the last frames were skipped, repeat the final image so the clip keeps its full length
          const finalFrame = Math.ceil(frameAt(Math.min(video.currentTime, deadline)) - 1e-6) - 1
          if (finalFrame > lastFrame) addFrame(finalFrame)
          resolve()
          return
        }
        const frame = Math.floor(frameAt(video.currentTime))
        if (frame > lastFrame) {
          drawVideo()
          addFrame(frame)
        }
        rafId = requestAnimationFrame(draw)
      }
      drawVideo()
      addFrame(0)
      video.play().then(() => { rafId = requestAnimationFrame(draw) }).catch(reject)
    })
    return await encoder.finish()
  } catch (e) {
    await encoder.cancel()
    throw e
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

/**
 * Converts an uncropped GIF, animated WebP or WebM for batch upload, cutting anything past `maxSeconds`.
 * Unlike transcodeVideo, frames are decoded directly rather than captured during playback, so this is
 * faster and keeps working while the browser tab is in the background.
 */
export async function convertWholeAnimation(file: File, maxSeconds: number): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('Video stickers require WebCodecs support. Please use Chrome 94+ or Edge 94+.')
  }
  const { input, track } = await openWebmTrack(await isAnimatedImage(file) ? await convertAnimationToVideo(file) : file)
  try {
    const { outW, outH } = outputDims(await track.getDisplayWidth(), await track.getDisplayHeight())
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')!

    const keepAlpha = await track.canBeTransparent()
    const sink = new CanvasSink(track, { width: outW, height: outH, fit: 'fill', alpha: keepAlpha, poolSize: 2 })
    const start = await track.getFirstTimestamp()
    const duration = Math.min(await track.computeDuration() - start, maxSeconds)

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const fps = INITIAL_FPS - attempt * 2
      const frameCount = Math.max(1, Math.ceil(duration * fps - 1e-6))
      const timestamps = Array.from({ length: frameCount }, (_, i) => start + i / fps)
      const encoder = await createWebmEncoder(canvas, fps, Math.floor(INITIAL_BITRATE * Math.pow(0.75, attempt)), keepAlpha)
      let blob: Blob
      try {
        let index = 0
        for await (const frame of sink.canvasesAtTimestamps(timestamps)) {
          // No frame for this moment: the canvas still holds the previous one
          if (frame) {
            ctx.clearRect(0, 0, outW, outH)
            ctx.drawImage(frame.canvas, 0, 0)
          }
          await encoder.addFrame(index++)
        }
        blob = await encoder.finish()
      } catch (e) {
        await encoder.cancel()
        throw e
      }
      if (blob.size <= VIDEO_SIZE_LIMIT) return blob
    }
    throw new Error('Too large: over 256 KB after conversion')
  } finally {
    input.dispose()
  }
}
