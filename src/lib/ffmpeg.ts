import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'
import type { CropParams } from '@/types'

let ffmpeg: FFmpeg | null = null

export async function loadFFmpeg(): Promise<FFmpeg> {
  if (ffmpeg?.loaded) return ffmpeg
  ffmpeg = new FFmpeg()
  const base = 'https://unpkg.com/@ffmpeg/core-mt@0.12.6/dist/esm'
  await ffmpeg.load({
    coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm'),
    workerURL: await toBlobURL(`${base}/ffmpeg-core.worker.js`, 'text/javascript'),
  })
  return ffmpeg
}

function roundToEven(n: number) {
  return Math.round(n / 2) * 2
}

export async function transcodeStatic(file: File, crop: CropParams): Promise<Blob> {
  const ff = await loadFFmpeg()
  const ext = file.name.split('.').pop() ?? 'png'
  const inName = `input.${ext}`
  await ff.writeFile(inName, await fetchFile(file))

  const w = roundToEven(crop.w)
  const h = roundToEven(crop.h)
  await ff.exec([
    '-i', inName,
    '-vf', `crop=${w}:${h}:${crop.x}:${crop.y},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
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
  await ff.exec([
    '-ss', String(trimStart),
    '-i', inName,
    '-t', String(trimDuration),
    '-vf', `crop=${w}:${h}:${crop.x}:${crop.y},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
    '-c:v', 'libvpx-vp9',
    '-pix_fmt', 'yuva420p',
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
