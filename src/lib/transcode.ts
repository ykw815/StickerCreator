import { Muxer, ArrayBufferTarget } from 'webm-muxer'
import type { CropParams } from '@/types'

// Round DOWN to nearest even — never exceed image bounds.
function roundToEven(n: number) {
  return Math.floor(n / 2) * 2
}

// Scale the crop so its longer side is 512px; both output dims are even.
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

// Crop and scale a static image to PNG using Canvas — no external library needed.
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

// Encode a video clip to VP9 WebM using WebCodecs VideoEncoder + webm-muxer.
//
// Why WebCodecs instead of FFmpeg WASM:
//   libvpx-vp9 in every tested ffmpeg.wasm build crashes with
//   "RuntimeError: index out of bounds" during encoding.
//
// Why webm-muxer instead of plain MediaRecorder:
//   MediaRecorder emits live WebM (no Duration/SeekHead) → STICKER_VIDEO_NOWEBM.
//   Firefox MediaRecorder also silently falls back to VP8 → same error.
//   webm-muxer produces a fully seekable, standards-compliant WebM container.
//
// Requires Chrome 94+ or Edge 94+ (VideoEncoder API).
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

  // Target 75% of 256 KB so there is headroom for container overhead.
  // CBR enforces the rate as a hard constraint rather than a target, preventing
  // VBR overshoot (20–40% typical) from pushing complex scenes over 256 KB.
  const bitrate = Math.min(2_000_000, Math.floor(256 * 1024 * 8 * 0.75 / trimDuration))
  encoder.configure({
    codec: 'vp09.00.41.08', // VP9 profile 0, level 4.1, 8-bit
    width: outW,
    height: outH,
    bitrate,
    bitrateMode: 'constant',
    framerate: 30,
  })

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

    await new Promise<void>((resolve) => {
      video.addEventListener('seeked', () => resolve(), { once: true })
      video.currentTime = trimStart
    })

    const deadline = trimStart + trimDuration
    let frameCount = 0

    // Play video and encode at 30 fps output.
    // RAF fires at ≤60 fps; we only encode when video.currentTime has
    // advanced past the next target frame position.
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
          ctx.drawImage(video, crop.x, crop.y, w, h, 0, 0, outW, outH)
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

      video.play()
        .then(() => { rafId = requestAnimationFrame(draw) })
        .catch(reject)
    })

    if (encoderError) throw encoderError
    await encoder.flush()
    encoder.close()
    muxer.finalize()

    return new Blob([target.buffer], { type: 'video/webm' })
  } finally {
    URL.revokeObjectURL(url)
  }
}
