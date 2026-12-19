import type { Pack, TelegramSticker } from '@/types'
import { addStickerToSet, deleteStickerFromSet, getMe, getStickerSet, MAX_STICKERS_PER_SET } from './telegram'
import { movePlaceholderToLast } from './placeholder'
import { getBotUsername, setBotUsername } from './storage'

export async function ensureBotUsername(token: string): Promise<string> {
  const stored = getBotUsername()
  if (stored) return stored
  const me = await getMe(token)
  const username = me.username ?? me.first_name
  setBotUsername(username)
  return username
}

/** Throws a readable error unless the set has room for `count` more stickers. */
export async function assertPackHasRoom(token: string, fullName: string, title: string, count: number) {
  const set = await getStickerSet(token, fullName)
  const free = Math.max(0, MAX_STICKERS_PER_SET - set.stickers.length)
  if (count > free) {
    throw new Error(`"${title}" has ${free} free ${free === 1 ? 'slot' : 'slots'}, but ${count} ${count === 1 ? 'is' : 'are'} needed.`)
  }
  return set
}

interface TransferResult {
  copied: TelegramSticker[]
  /** file_ids deleted from the source pack (move only) */
  removed: string[]
  /** Things that went wrong or need explaining, ready to show to the user */
  notes: string[]
}

const message = (e: unknown) => e instanceof Error ? e.message : String(e)

/**
 * Copies stickers into another pack by file_id, so nothing is downloaded or re-encoded.
 * A move deletes the originals only after the target pack is confirmed to hold separate copies.
 */
export async function transferStickers({ token, userId, target, stickers, move, onProgress }: {
  token: string
  userId: string
  target: Pack
  stickers: TelegramSticker[]
  move: boolean
  onProgress: (done: number) => void
}): Promise<TransferResult> {
  const fullName = `${target.shortName}_by_${await ensureBotUsername(token)}`
  const before = await assertPackHasRoom(token, fullName, target.title, stickers.length)

  const result: TransferResult = { copied: [], removed: [], notes: [] }
  let lastError = ''
  for (const [i, s] of stickers.entries()) {
    onProgress(i)
    try {
      await addStickerToSet(token, userId, fullName, s.file_id, s.emoji ?? '🌟', s.is_video ? 'video' : 'static')
      result.copied.push(s)
    } catch (e) {
      lastError = message(e)
    }
  }
  if (result.copied.length === 0) throw new Error(lastError)
  const failed = stickers.length - result.copied.length
  if (failed > 0) result.notes.push(`${failed} could not be copied: ${lastError}`)

  if (target.placeholderFileUniqueId) {
    try {
      await movePlaceholderToLast(token, fullName, target.placeholderFileUniqueId)
    } catch (e) {
      result.notes.push(`Could not move the hidden placeholder to the end of "${target.title}": ${message(e)}`)
    }
  }

  // Telegram reports success without changing the set when it already has the same sticker.
  // deleteStickerFromSet takes only a file_id, so a file shared by both packs is not safe to delete.
  let separateCopies = false
  try {
    const after = await getStickerSet(token, fullName)
    const ids = new Set(after.stickers.map(s => s.file_unique_id))
    const allAdded = after.stickers.length - before.stickers.length === result.copied.length
    separateCopies = allAdded && !result.copied.some(s => ids.has(s.file_unique_id))
    if (!allAdded) result.notes.push(`Some stickers were already in "${target.title}".`)
  } catch (e) {
    result.notes.push(`Could not check "${target.title}": ${message(e)}`)
  }

  if (move && !separateCopies) {
    result.notes.push('The originals were kept, because the new copies could not be confirmed as separate stickers.')
  } else if (move) {
    for (const s of result.copied) {
      try {
        await deleteStickerFromSet(token, s.file_id)
        result.removed.push(s.file_id)
      } catch (e) {
        lastError = message(e)
      }
    }
    const kept = result.copied.length - result.removed.length
    if (kept > 0) result.notes.push(`${kept} copied, but could not be removed from this pack: ${lastError}`)
  }
  return result
}
