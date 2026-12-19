/**
 * Hides credentials before text goes into a QA sheet (sheets are shared by link).
 * Template expressions such as ${configs['0'].values['1'][0]} are not secrets and are left alone.
 */

const STARS = '********'
const SECRET_KEYS = 'token|access_token|access-token|accesstoken|refresh_token|id_token|auth_token|auth-token|authtoken|x-auth-token|x-access-token|api_token|apitoken|client|client_id|client_secret|clientsecret|secret|api_secret|app_secret|app_key|appkey|private_key|password|passwd|pwd|passkey|cookie|set-cookie|api_key|apikey|api-key|x-api-key|x-api-secret|x-access-key-secret|secret_key|subscription-key|ocp-apim-subscription-key|x-functions-key|authorization|proxy-authorization'

const isTemplate = (v: string) => v.includes('${')

export function maskSecrets(text: string): string {
  if (!text) return text
  let out = text

  // JSON: "Token":"abc"  /  'password': 'abc'
  out = out.replace(new RegExp(`(["'](?:${SECRET_KEYS})["']\\s*:\\s*)(["'])((?:\\\\.|(?!\\2).)*)\\2`, 'gi'), (m, pre: string, q: string, v: string) =>
    v === '' || v === STARS || isTemplate(v) ? m : `${pre}${q}${STARS}${q}`,
  )

  // JSON headers as OIP logs them: "Authorization":["Basic abc"]
  out = out.replace(new RegExp(`(["'](?:${SECRET_KEYS})["']\\s*:\\s*\\[)([^\\]]*)\\]`, 'gi'), (_m, pre: string, list: string) =>
    `${pre}${list.replace(/(["'])((?:\\.|(?!\1).)*)\1/g, (s: string, q: string, v: string) => (v === '' || v === STARS || isTemplate(v) ? s : `${q}${STARS}${q}`))}]`,
  )

  // Form bodies as OIP logs them: {grant_type=[client_credentials], client_secret=[abc]}
  out = out.replace(new RegExp(`((?:^|[{,\\s])(?:${SECRET_KEYS}|username)=\\[)([^\\]]*)\\]`, 'gi'), (m, pre: string, v: string) => (v === '' || v === STARS || isTemplate(v) ? m : `${pre}${STARS}]`))

  // XML: <Password>abc</Password>
  out = out.replace(new RegExp(`<((?:${SECRET_KEYS}))>([^<]+)</\\1>`, 'gi'), (m, tag: string, v: string) => (isTemplate(v) ? m : `<${tag}>${STARS}</${tag}>`))

  // Query string / form: access_token=abc&…
  out = out.replace(/([?&](?:access_token|token|auth_token|api_token|apitoken|password|pwd|client_secret|secret|api_key|apikey|api-key|key|subscription-key|signature|sig)=)([^&\s"'<]+)/gi, (m, pre: string, v: string) =>
    isTemplate(v) || v === STARS ? m : `${pre}${STARS}`,
  )

  // Header: Authorization: Bearer abc / Basic abc
  out = out.replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)([^\s"',]+)/gi, (_m, pre: string) => `${pre}${STARS}`)

  // Labelled lines: "Password: abc"
  out = out.replace(/^(\s*(?:password|passwd|pwd)\s*:\s*)(\S.*)$/gim, (m, pre: string, v: string) => (/^\*+$/.test(v.trim()) ? m : `${pre}${STARS}`))

  // SFTP connection strings used in the sheets: user|password|host|port|/path|…
  out = out.replace(/(^|\s)([^|\s]+)\|([^|\s]+)\|([\w.-]+)\|(\d{1,5})\|/gm, (_m, lead: string, user: string, pass: string, host: string, port: string) => {
    const u = user.includes('*') ? user : user.length > 4 ? `${user.slice(0, Math.min(7, user.length - 3))}***` : '***'
    const p = /^\*+$/.test(pass) ? pass : '*****'
    return `${lead}${u}|${p}|${host}|${port}|`
  })

  // DB connections used in the sheets: driver|jdbc:url|user|password|…
  out = out.replace(/(^|\s)([^|\s]*)\|(jdbc:[^|\s]+)\|([^|\s]*)\|([^|\s]+)/gm, (_m, lead: string, driver: string, url: string, user: string, pass: string) => {
    const u = !user || user.includes('*') ? user : user.length > 4 ? `${user.slice(0, Math.min(7, user.length - 3))}***` : '***'
    const p = /^\*+$/.test(pass) || /^\d{1,6}$/.test(pass) ? pass : '*****' // a lone number there is the batch size, not a password
    return `${lead}${driver}|${url}|${u}|${p}`
  })

  // Passwords inside connection strings / JDBC URLs: ;password=abc;  ?user=x&password=abc  Password=abc;
  out = out.replace(/((?:^|[;?&\s])(?:password|passwd|pwd|user password)\s*=\s*)([^;&\s|"'<]+)/gi, (m, pre: string, v: string) =>
    isTemplate(v) || /^\*+$/.test(v) ? m : `${pre}${STARS}`,
  )

  return out
}

/** True when masking would change the text, i.e. it still holds something that looks like a secret. */
export const hasSecrets = (text: string) => !!text && maskSecrets(text) !== text
