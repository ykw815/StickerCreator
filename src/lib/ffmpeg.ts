import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'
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
// All arithmetic is in JS so the FFmpeg filter string contains only literals.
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
  return new Blob([data], { type: 'image/png' })
}

export async function transcodeVideo(
  file: File | Blob,
  crop: CropParams,
  trimStart: number,
  trimDuration: number,
): Promise<Blob> {
  const ff = await loadFFmpeg()
  const ext = file instanceof File ? (file.name.split('.').pop() ?? 'webm') : 'webm'
  const inName = `input.${ext}`
  await ff.writeFile(inName, await fetchFile(file))

  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  const { outW, outH } = outputDims(w, h)

  // -ss after -i: accurate seek, works with non-seekable screen-captured WebM.
  // yuv420p instead of yuva420p: VP9 alpha encoding is not available in this
  // WASM build of libvpx and causes a RuntimeError crash.
  await exec(ff, [
    '-i', inName,
    '-ss', String(trimStart),
    '-t', String(trimDuration),
    '-vf', `crop=${w}:${h}:${crop.x}:${crop.y},scale=${outW}:${outH}`,
    '-c:v', 'libvpx-vp9',
    '-pix_fmt', 'yuv420p',
    '-an',
    '-r', '30',
    '-crf', '32',
    '-b:v', '0',
    'out.webm',
  ])

  const data = await ff.readFile('out.webm') as Uint8Array
  await ff.deleteFile(inName)
  await ff.deleteFile('out.webm')
  return new Blob([data], { type: 'video/webm' })
}
