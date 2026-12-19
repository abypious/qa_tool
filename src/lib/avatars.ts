/**
 * Profile pictures: small calm scenes drawn in the app (components/Avatar.tsx), nothing fetched from
 * outside. Everyone gets one picked from their email until they choose their own on the Profile page.
 */

export const AVATARS = [
  { id: 'sunrise', label: 'Sunrise' },
  { id: 'waves', label: 'Ocean waves' },
  { id: 'night', label: 'Moonlit night' },
  { id: 'forest', label: 'Pine forest' },
  { id: 'dunes', label: 'Desert dunes' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'lake', label: 'Mountain lake' },
  { id: 'clouds', label: 'Soft clouds' },
  { id: 'lavender', label: 'Lavender hills' },
  { id: 'snow', label: 'Snowy peaks' },
  { id: 'island', label: 'Island' },
  { id: 'planet', label: 'Ringed planet' },
] as const

export type AvatarId = (typeof AVATARS)[number]['id']

export const isAvatarId = (v: unknown): v is AvatarId => AVATARS.some((a) => a.id === v)

/** The person's own choice, or one picked from their email (the same every time). */
export function avatarFor(who: { email?: string; name?: string; avatar?: string | null }): AvatarId {
  if (isAvatarId(who.avatar)) return who.avatar
  const key = (who.email || who.name || '').trim().toLowerCase()
  let h = 2166136261
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  return AVATARS[(h >>> 0) % AVATARS.length]!.id
}
