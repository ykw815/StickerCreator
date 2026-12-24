import { convertWholeAnimation, convertWholeImage, getAnimationDuration, isAnimatedImage } from './transcode'
import type { StickerType } from '@/types'

export interface BatchFile {
  file: File
  type: StickerType
}

export interface SkippedCounts {
  tooLong: number
  unsupported: number
}

const STILL_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_ANIMATION_SECONDS = 3
// A 3 s clip at 29.97 fps really lasts 3.003 s; the encoder cuts the excess
const ROUNDING_SECONDS = 0.01

/** Picks the files batch upload can take: still images, and GIF / WebP / WebM animations of up to 3 s. */
export async function sortBatchFiles(files: File[]): Promise<{ accepted: BatchFile[]; skipped: SkippedCounts }> {
  const accepted: BatchFile[] = []
  const skipped: SkippedCounts = { tooLong: 0, unsupported: 0 }
  // One at a time, as checking a GIF or WebP decodes its frames
  for (const file of files) {
    try {
      if (file.type === 'video/webm' || await isAnimatedImage(file)) {
        const seconds = await getAnimationDuration(file, MAX_ANIMATION_SECONDS + ROUNDING_SECONDS)
        if (seconds > MAX_ANIMATION_SECONDS + ROUNDING_SECONDS) skipped.tooLong++
        else accepted.push({ file, type: 'video' })
      } else if (STILL_TYPES.includes(file.type)) {
        accepted.push({ file, type: 'static' })
      } else {
        skipped.unsupported++
      }
    } catch (e) {
      console.warn(`[batch] could not read ${file.name}`, e)
      skipped.unsupported++
    }
  }
  return { accepted, skipped }
}

export function skippedMessages({ tooLong, unsupported }: SkippedCounts): string[] {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? ' was' : 's were'} skipped`
  const messages: string[] = []
  if (tooLong > 0) {
    messages.push(`${count(tooLong, 'animation')} for being longer than ${MAX_ANIMATION_SECONDS} seconds. Add longer ones one at a time to trim them.`)
  }
  if (unsupported > 0) {
    messages.push(`${count(unsupported, 'file')}: unsupported or unreadable. Batch upload takes JPG, PNG, WebP, GIF and WebM.`)
  }
  return messages
}

export function convertBatchFile({ file, type }: BatchFile): Promise<Blob> {
  return type === 'video' ? convertWholeAnimation(file, MAX_ANIMATION_SECONDS) : convertWholeImage(file)
}
