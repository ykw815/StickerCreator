import { createNewStickerSet, getStickerSet, setStickerPositionInSet } from './telegram'
import { getMe } from './telegram'
import { getBotUsername, setBotUsername } from './storage'
import type { StickerType } from '@/types'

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

export async function getPlaceholderBlob(type: StickerType): Promise<Blob> {
  const url = import.meta.env.BASE_URL + (type === 'video' ? 'placeholder.webm' : 'placeholder.png')
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to load placeholder asset')
  return res.blob()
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
  await createNewStickerSet(token, userId, fullName, title, placeholder, PLACEHOLDER_EMOJI, format)
  const set = await getStickerSet(token, fullName)
  const placeholderFileUniqueId = set.stickers[0]!.file_unique_id
  return { fullName, placeholderFileUniqueId }
}
