import { createNewStickerSet, getStickerSet, replaceStickerInSet, setStickerPositionInSet } from './telegram'
import { getMe } from './telegram'
import { getBotUsername, setBotUsername } from './storage'

export const PLACEHOLDER_EMOJI = '™️'

// Telegram may strip the variation selector (U+FE0F) when returning sticker.emoji
export function isPlaceholderEmoji(emoji: string | undefined): boolean {
  if (!emoji) return false
  return emoji.replace(/️/g, '') === PLACEHOLDER_EMOJI.replace(/️/g, '')
}

export async function movePlaceholderToLast(
  token: string,
  packFullName: string,
  placeholderFileUniqueId: string,
): Promise<void> {
  const set = await getStickerSet(token, packFullName)
  const lastIdx = set.stickers.length - 1
  if (set.stickers[lastIdx]?.file_unique_id === placeholderFileUniqueId) return
  const placeholder = set.stickers.find(s => s.file_unique_id === placeholderFileUniqueId)
  if (placeholder) await setStickerPositionInSet(token, placeholder.file_id, lastIdx)
}

export const PLACEHOLDER_URL = import.meta.env.BASE_URL + 'placeholder.png'

/** The placeholder image this version of the app ships, with a fingerprint of its bytes. */
export async function getCurrentPlaceholder(): Promise<{ blob: Blob; hash: string }> {
  const res = await fetch(PLACEHOLDER_URL, { cache: 'no-cache' }) // a stale copy would be recorded as current
  if (!res.ok) throw new Error('Failed to load placeholder asset')
  const blob = await res.blob()
  // FNV-1a: only detects a changed image, and unlike crypto.subtle works on plain-http dev URLs
  let h = 0x811c9dc5
  for (const byte of new Uint8Array(await blob.arrayBuffer())) h = Math.imul(h ^ byte, 0x01000193)
  return { blob, hash: (h >>> 0).toString(16) }
}

/** Replaces a pack's placeholder with the current image. Returns the new set and what to store for the pack. */
export async function updatePlaceholder(token: string, userId: string, packFullName: string, oldFileId: string) {
  const { blob, hash } = await getCurrentPlaceholder()
  await replaceStickerInSet(token, userId, packFullName, oldFileId, blob, PLACEHOLDER_EMOJI)
  const set = await getStickerSet(token, packFullName)
  const placeholder = set.stickers.find(s => isPlaceholderEmoji(s.emoji))
  if (!placeholder) throw new Error('The updated placeholder was not found in the pack')
  return { set, placeholderFileUniqueId: placeholder.file_unique_id, placeholderHash: hash }
}

export async function createPackWithPlaceholder(
  token: string,
  userId: string,
  shortName: string,
  title: string,
): Promise<{ fullName: string; placeholderFileUniqueId: string; placeholderHash: string }> {
  let botUsername = getBotUsername()
  if (!botUsername) {
    const me = await getMe(token)
    botUsername = me.username ?? me.first_name
    setBotUsername(botUsername)
  }
  const fullName = `${shortName}_by_${botUsername}`
  const { blob: placeholder, hash: placeholderHash } = await getCurrentPlaceholder()
  await createNewStickerSet(token, userId, fullName, title, placeholder, PLACEHOLDER_EMOJI, 'static')
  const set = await getStickerSet(token, fullName)
  const placeholderFileUniqueId = set.stickers[0]!.file_unique_id
  return { fullName, placeholderFileUniqueId, placeholderHash }
}
