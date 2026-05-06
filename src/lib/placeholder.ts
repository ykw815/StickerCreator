import { createNewStickerSet, getStickerSet, getFileURL } from './telegram'
import { getMe } from './telegram'
import { getBotUsername, setBotUsername } from './storage'
import type { StickerType } from '@/types'

export async function getPlaceholderBlob(type: StickerType): Promise<Blob> {
  const url = import.meta.env.BASE_URL + (type === 'video' ? 'placeholder.webm' : 'placeholder.png')
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to load placeholder asset')
  return res.blob()
}

// Render a blob to a tiny canvas and return its pixel data for comparison.
async function blobToPixels(blob: Blob, size = 16): Promise<Uint8ClampedArray> {
  const url = URL.createObjectURL(blob)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = c.height = size
      c.getContext('2d')!.drawImage(img, 0, 0, size, size)
      URL.revokeObjectURL(url)
      resolve(c.getContext('2d')!.getImageData(0, 0, size, size).data)
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error()) }
    img.src = url
  })
}

// Check whether a sticker (by file_id) looks identical to our local placeholder.
// Returns the sticker's file_unique_id if it matches, undefined otherwise.
export async function detectPlaceholderFileUniqueId(
  token: string,
  fileId: string,
  fileUniqueId: string,
  type: StickerType,
): Promise<string | undefined> {
  try {
    const [fileUrl, placeholderBlob] = await Promise.all([
      getFileURL(token, fileId),
      getPlaceholderBlob(type),
    ])
    const stickerBlob = await fetch(fileUrl).then(r => r.blob())
    const [a, b] = await Promise.all([blobToPixels(stickerBlob), blobToPixels(placeholderBlob)])
    let diff = 0
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - b[i]!)
    return diff / a.length < 10 ? fileUniqueId : undefined
  } catch {
    return undefined
  }
}

export async function createPackWithPlaceholder(
  token: string,
  userId: string,
  shortName: string,
  title: string,
  type: StickerType,
): Promise<{ fullName: string; placeholderFileUniqueId: string }> {
  let botUsername = getBotUsername()
  if (!botUsername) {
    const me = await getMe(token)
    botUsername = me.username ?? me.first_name
    setBotUsername(botUsername)
  }
  const fullName = `${shortName}_by_${botUsername}`
  const format = type === 'video' ? 'video' : 'static'
  const placeholder = await getPlaceholderBlob(type)
  await createNewStickerSet(token, userId, fullName, title, placeholder, '⭐', format)
  const set = await getStickerSet(token, fullName)
  const placeholderFileUniqueId = set.stickers[0]!.file_unique_id
  return { fullName, placeholderFileUniqueId }
}
