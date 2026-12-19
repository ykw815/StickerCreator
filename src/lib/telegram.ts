import type { TelegramUser, TelegramStickerSet } from '@/types'

/** Telegram's cap for regular sticker sets, whatever the formats. The hidden placeholder counts towards it. */
export const MAX_STICKERS_PER_SET = 120

function apiUrl(token: string, method: string) {
  return `https://api.telegram.org/bot${token}/${method}`
}

async function call<T>(token: string, method: string, body?: FormData): Promise<T> {
  const res = await fetch(apiUrl(token, method), { method: 'POST', body })
  const json = await res.json() as { ok: boolean; result: T; description?: string }
  if (!json.ok) throw new Error(json.description ?? 'Telegram API error')
  return json.result
}

export async function getMe(token: string): Promise<TelegramUser> {
  return call<TelegramUser>(token, 'getMe')
}

export async function getStickerSet(token: string, name: string): Promise<TelegramStickerSet> {
  const fd = new FormData()
  fd.append('name', name)
  return call<TelegramStickerSet>(token, 'getStickerSet', fd)
}

export async function getFileURL(token: string, fileId: string): Promise<string> {
  const fd = new FormData()
  fd.append('file_id', fileId)
  const result = await call<{ file_path: string }>(token, 'getFile', fd)
  return `https://api.telegram.org/file/bot${token}/${result.file_path}`
}

export async function createNewStickerSet(
  token: string,
  userId: string,
  name: string,
  title: string,
  stickerBlob: Blob,
  emoji: string,
  format: 'static' | 'video',
): Promise<void> {
  const fd = new FormData()
  fd.append('user_id', userId)
  fd.append('name', name)
  fd.append('title', title)
  fd.append('sticker_type', 'regular')
  fd.append('stickers', JSON.stringify([{ sticker: 'attach://sticker_file', format, emoji_list: [emoji] }]))
  fd.append('sticker_file', stickerBlob, format === 'video' ? 'sticker.webm' : 'sticker.png')
  await call<boolean>(token, 'createNewStickerSet', fd)
}

export async function addStickerToSet(
  token: string,
  userId: string,
  name: string,
  stickerBlob: Blob,
  emoji: string,
  format: 'static' | 'video',
): Promise<void> {
  const fd = new FormData()
  fd.append('user_id', userId)
  fd.append('name', name)
  fd.append('sticker', JSON.stringify({ sticker: 'attach://sticker_file', format, emoji_list: [emoji] }))
  fd.append('sticker_file', stickerBlob, format === 'video' ? 'sticker.webm' : 'sticker.png')
  await call<boolean>(token, 'addStickerToSet', fd)
}

export async function deleteStickerFromSet(token: string, fileId: string): Promise<void> {
  const fd = new FormData()
  fd.append('sticker', fileId)
  await call<boolean>(token, 'deleteStickerFromSet', fd)
}

export async function setStickerPositionInSet(token: string, fileId: string, position: number): Promise<void> {
  const fd = new FormData()
  fd.append('sticker', fileId)
  fd.append('position', String(position))
  await call<boolean>(token, 'setStickerPositionInSet', fd)
}

export async function setStickerSetTitle(token: string, name: string, title: string): Promise<void> {
  const fd = new FormData()
  fd.append('name', name)
  fd.append('title', title)
  await call<boolean>(token, 'setStickerSetTitle', fd)
}

export async function setStickerEmojiList(token: string, fileId: string, emojiList: string[]): Promise<void> {
  const fd = new FormData()
  fd.append('sticker', fileId)
  fd.append('emoji_list', JSON.stringify(emojiList))
  await call<boolean>(token, 'setStickerEmojiList', fd)
}
