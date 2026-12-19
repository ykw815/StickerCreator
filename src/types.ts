/** Format of a single sticker. Packs can mix formats. */
export type StickerType = 'static' | 'video'

export interface Pack {
  shortName: string
  title: string
  placeholderFileUniqueId?: string
  /** Fingerprint of the placeholder.png this pack was given. Missing when unknown (older or imported packs). */
  placeholderHash?: string
}

export interface TelegramUser {
  id: number
  is_bot: boolean
  first_name: string
  username?: string
}

export interface TelegramSticker {
  file_id: string
  file_unique_id: string
  type: string
  width: number
  height: number
  is_animated: boolean
  is_video: boolean
  emoji?: string
  file_size?: number
}

export interface TelegramStickerSet {
  name: string
  title: string
  sticker_type: string
  stickers: TelegramSticker[]
}

export interface CropParams {
  x: number
  y: number
  w: number
  h: number
}
