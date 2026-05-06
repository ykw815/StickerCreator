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

export function getPacks(): Pack[] {
  try {
    const packs = JSON.parse(localStorage.getItem('createdPacks') ?? '[]') as Pack[]
    return packs.slice().reverse()
  } catch {
    return []
  }
}
export function savePacks(packs: Pack[]) {
  localStorage.setItem('createdPacks', JSON.stringify(packs))
}
export function addPack(pack: Pack) {
  const packs = getPacks()
  if (!packs.find(p => p.shortName === pack.shortName)) {
    savePacks([...packs, pack])
  }
}
export function removePack(shortName: string) {
  savePacks(getPacks().filter(p => p.shortName !== shortName))
}
export function updatePackTitle(shortName: string, title: string) {
  savePacks(getPacks().map(p => p.shortName === shortName ? { ...p, title } : p))
}
