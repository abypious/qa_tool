/**
 * Turns what is pasted from OIP into what belongs in the QA sheet's API USED column.
 * OIP settings (FreeMarker <#setting>, query parameters, ${…} expressions) are left out.
 */

/**
 * "<#setting …>https://host/http/bizom/pricing_master?Page=${startSequence}&…" → "https://host/http/bizom/pricing_master"
 * Path parts built from ${…} are dropped too: ".../fetchs3URL/${a}/${b}?x" → ".../fetchs3URL".
 */
export function cleanApiUrl(raw: string): string {
  return raw
    .split('\n')
    .map((line) => {
      let s = line.replace(/<\/?#[^>]*>/g, '').trim() // FreeMarker directives
      if (!/^https?:\/\//i.test(s)) return s
      s = s.split('?')[0]! // query string
      const t = s.indexOf('${')
      if (t >= 0) s = s.slice(0, t) // template-built path parts
      return s.replace(/\/+$/, '')
    })
    .filter((l, i, all) => l !== '' || (i > 0 && i < all.length - 1))
    .join('\n')
}

export interface SftpParts {
  username: string
  password: string
  host: string
  port: string
  path: string
  folders: string[]
}

/** "user|password|host|port|/path|Folder|Folder…" → its parts, or null when the text is not in that form. */
export function parseSftp(raw: string): SftpParts | null {
  const s = raw.trim()
  if (s.includes('\n') || !s.includes('|')) return null
  const p = s.split('|').map((x) => x.trim())
  if (p.length < 4 || !/^\d{1,5}$/.test(p[3]!) || !p[0] || !p[2]) return null
  return { username: p[0]!, password: p[1] ?? '', host: p[2]!, port: p[3]!, path: p[4] ?? '', folders: p.slice(5).filter(Boolean) }
}

/** The labelled form used in the sheet. The password is never shown. */
export function formatSftp(raw: string): string | null {
  const x = parseSftp(raw)
  if (!x) return null
  return [
    `Username: ${x.username}`,
    `Password: ********`,
    `Host: ${x.host}`,
    `Port: ${x.port}`,
    x.path && `Path: ${x.path}`,
    x.folders.length && `Folders: ${x.folders.join(', ')}`,
  ].filter(Boolean).join('\n')
}

/** Applies the right rule for a step's API USED field. */
export function normalizeApiUsed(raw: string, kind: 'API URL' | 'SFTP connection' | 'DB connection' | ''): string {
  if (kind === 'SFTP connection') return formatSftp(raw) ?? raw.trim()
  if (kind === 'API URL') return cleanApiUrl(raw).trim()
  return raw.trim()
}
