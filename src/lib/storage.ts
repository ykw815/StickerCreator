import type { Pack } from '@/types'

export function getBotToken(): string {
  return localStorage.getItem('botToken') ?? ''
}
export function setBotToken(v: string) {
  localStorage.setItem('botToken', v)
}

export function getUserId(): string {
  return localStorage.getItem('userId') ?? ''
}
export function setUserId(v: string) {
  localStorage.setItem('userId', v)
}

export function getBotUsername(): string {
  return localStorage.getItem('botUsername') ?? ''
}
export function setBotUsername(v: string) {
  localStorage.setItem('botUsername', v)
}

// Storage order: oldest first. Mutations must use this, not getPacks(), or the order flips on every save.
function readPacks(): Pack[] {
  try {
    return JSON.parse(localStorage.getItem('createdPacks') ?? '[]') as Pack[]
  } catch {
    return []
  }
}
/** Packs for display, newest first. */
export function getPacks(): Pack[] {
  return readPacks().reverse()
}
function savePacks(packs: Pack[]) {
  localStorage.setItem('createdPacks', JSON.stringify(packs))
}
export function addPack(pack: Pack) {
  const packs = readPacks()
  if (!packs.find(p => p.shortName === pack.shortName)) {
    savePacks([...packs, pack])
  }
}
export function removePack(shortName: string) {
  savePacks(readPacks().filter(p => p.shortName !== shortName))
}
export function updatePack(shortName: string, changes: Partial<Omit<Pack, 'shortName'>>) {
  savePacks(readPacks().map(p => p.shortName === shortName ? { ...p, ...changes } : p))
}
