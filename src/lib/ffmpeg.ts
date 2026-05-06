import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'
import { Muxer, ArrayBufferTarget } from 'webm-muxer'
import type { CropParams } from '@/types'

let ffmpeg: FFmpeg | null = null
const ffmpegLog: string[] = []

export async function loadFFmpeg(): Promise<FFmpeg> {
  if (ffmpeg?.loaded) return ffmpeg
  ffmpeg = new FFmpeg()
  ffmpeg.on('log', ({ message }) => {
    ffmpegLog.push(message)
    console.log('[FFmpeg]', message)
  })
  // Single-threaded core: no pthreads/SharedArrayBuffer, avoids WASM OOB
  // crashes in libvpx-vp9 that occur with the multi-threaded (core-mt) build.
  const base = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm'
  await ffmpeg.load({
    coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
  })
  return ffmpeg
}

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

async function exec(ff: FFmpeg, args: string[]): Promise<void> {
  ffmpegLog.length = 0
  console.log('[FFmpeg args]', args.join(' '))
  let code: number
  try {
    code = await ff.exec(args)
  } catch (e) {
    const last = ffmpegLog.slice(-10).join('\n')
    const base = toError(e).message
    throw new Error(`${base}\n---\n${last}`)
  }
  if (code !== 0) {
    const relevant = ffmpegLog
      .filter(l => /error|invalid|unable|failed|no such/i.test(l))
      .slice(-5)
      .join('\n')
    throw new Error(relevant || `FFmpeg exited with code ${code}`)
  }
}

export async function transcodeStatic(file: File, crop: CropParams): Promise<Blob> {
  const ff = await loadFFmpeg()
  const ext = file.name.split('.').pop() ?? 'png'
  const inName = `input.${ext}`
  await ff.writeFile(inName, await fetchFile(file))

  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h)

  await exec(ff, [
    '-i', inName,
    '-vf', `crop=${w}:${h}:${crop.x}:${crop.y},scale=${outW}:${outH}`,
    '-frames:v', '1',
    'out.png',
  ])

  const data = await ff.readFile('out.png') as Uint8Array
  await ff.deleteFile(inName)
  await ff.deleteFile('out.png')
  return new Blob([new Uint8Array(data)], { type: 'image/png' })
}

// Video pipeline: WebCodecs VideoEncoder + webm-muxer.
//
// Why not FFmpeg WASM:
//   The libvpx-vp9 encoder in every tested ffmpeg.wasm build crashes with
//   "RuntimeError: index out of bounds" during encoding — a WASM heap bug
//   in libvpx that no encoder flag combination can work around.
//
// Why not plain MediaRecorder:
//   Firefox's MediaRecorder silently encodes VP8 even when
//   `video/webm;codecs=vp9` is requested, and Telegram rejects VP8 WebM
//   with STICKER_VIDEO_NOWEBM. Chrome's MediaRecorder does produce VP9 but
//   the output is a live/streaming WebM (no Duration, no SeekHead) that
//   Telegram's parser also rejects.
//
// WebCodecs VideoEncoder + webm-muxer:
//   Encodes directly to VP9 bitstream via the browser's native codec
//   (available Chrome 94+, Edge 94+). webm-muxer wraps it in a fully
//   standards-compliant seekable WebM container with Duration and SeekHead.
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

  // VP9 profile 0, level 4.1, 8-bit — supports up to 2048×1152 @30 fps.
  // Bitrate is derived from the trim duration so the output always fits in
  // Telegram's 256 KB limit (targeting 90% to leave room for container overhead).
  // Capped at 2 Mbps for very short clips (no need for higher quality).
  const bitrate = Math.min(2_000_000, Math.floor(256 * 1024 * 8 * 0.9 / trimDuration))
  encoder.configure({
    codec: 'vp09.00.41.08',
    width: outW,
    height: outH,
    bitrate,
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

    // Play video and encode frames at 30 fps output.
    // RAF fires at up to 60 fps; we only encode when video.currentTime
    // has advanced past the next target frame position.
    await new Promise<void>((resolve, reject) => {
      let rafId: number

      function draw() {
        if (encoderError) { cancelAnimationFrame(rafId); reject(encoderError); return }

        const nextFrameTime = trimStart + frameCount / 30
        if (video.currentTime >= deadline || video.ended) {
          cancelAnimationFrame(rafId)
          video.pause()
          resolve()
          return
        }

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
