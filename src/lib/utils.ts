import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function titleToShortName(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
  ) || 'pack'
}

export function trimShortName(slug: string, botUsername: string): string {
  const maxLen = Math.max(1, 64 - 4 - botUsername.length) // 4 = "_by_".length
  return slug.slice(0, maxLen)
}
