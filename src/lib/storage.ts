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

// Storage order: bottom of the list first, so a new pack is appended and shows on top. Mutations must use this, not getPacks(), or the order flips on every save.
function readPacks(): Pack[] {
  try {
    return JSON.parse(localStorage.getItem('createdPacks') ?? '[]') as Pack[]
  } catch {
    return []
  }
}
/** Packs in display order: the user's own order, with new packs on top. */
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
/** Saves the display order. Packs not named (e.g. added in another browser tab) stay on top. */
export function savePackOrder(shortNames: string[]) {
  const rank = (p: Pack) => shortNames.indexOf(p.shortName)
  savePacks(getPacks().sort((a, b) => rank(a) - rank(b)).reverse())
}
export function removePack(shortName: string) {
  savePacks(readPacks().filter(p => p.shortName !== shortName))
}
export function updatePack(shortName: string, changes: Partial<Omit<Pack, 'shortName'>>) {
  savePacks(readPacks().map(p => p.shortName === shortName ? { ...p, ...changes } : p))
}
