import { useId, type ReactNode } from 'react'
import { AVATARS, avatarFor, type AvatarId } from '../lib/avatars.ts'

/** Vertical sky gradient. */
function Sky({ id, top, bottom }: { id: string; top: string; bottom: string }) {
  return (
    <>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={bottom} /></linearGradient></defs>
      <rect width="64" height="64" fill={`url(#${id})`} />
    </>
  )
}

/** The scenes: drawn on a 64×64 square, shown round. */
const SCENES: Record<AvatarId, (g: string) => ReactNode> = {
  sunrise: (g) => (<>
    <Sky id={g} top="#ffd6a5" bottom="#ff8fab" />
    <circle cx="32" cy="38" r="11" fill="#fff3b0" />
    <path d="M0 46 L16 32 L28 42 L42 28 L64 46 V64 H0Z" fill="#9d4edd" opacity=".55" />
    <path d="M0 52 L14 42 L30 52 L46 40 L64 52 V64 H0Z" fill="#5a189a" opacity=".8" />
  </>),
  waves: (g) => (<>
    <Sky id={g} top="#a2d2ff" bottom="#e0f4ff" />
    <circle cx="44" cy="20" r="7" fill="#fff8d6" />
    <path d="M0 38 Q8 33 16 38 T32 38 T48 38 T64 38 V64 H0Z" fill="#4ea8de" />
    <path d="M0 46 Q8 41 16 46 T32 46 T48 46 T64 46 V64 H0Z" fill="#0077b6" />
    <path d="M0 54 Q8 49 16 54 T32 54 T48 54 T64 54 V64 H0Z" fill="#023e8a" />
  </>),
  night: (g) => (<>
    <Sky id={g} top="#0b132b" bottom="#3a506b" />
    <circle cx="42" cy="20" r="9" fill="#f8f4e3" />
    <circle cx="46" cy="17" r="8" fill="#16213e" />
    {[[12, 12], [22, 22], [8, 30], [30, 10], [54, 32], [20, 8]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 2 ? 0.9 : 1.3} fill="#fff" opacity=".9" />)}
    <path d="M0 50 Q16 40 32 48 T64 46 V64 H0Z" fill="#1c2541" />
  </>),
  forest: (g) => (<>
    <Sky id={g} top="#d8f3dc" bottom="#b7e4c7" />
    <circle cx="16" cy="18" r="6" fill="#fefae0" />
    {([[10, 52, 14], [24, 56, 18], [40, 54, 16], [54, 56, 14], [32, 60, 12]] as const).map(([x, base, h], i) => (
      <path key={i} d={`M${x} ${base - h * 2} L${x + h * 0.6} ${base} H${x - h * 0.6}Z`} fill={i % 2 ? '#2d6a4f' : '#40916c'} />
    ))}
    <rect y="56" width="64" height="8" fill="#1b4332" />
  </>),
  dunes: (g) => (<>
    <Sky id={g} top="#ffe8d6" bottom="#ffb4a2" />
    <circle cx="22" cy="24" r="8" fill="#fff1c1" />
    <path d="M0 42 Q20 30 40 42 T64 38 V64 H0Z" fill="#f4a261" />
    <path d="M0 52 Q24 40 46 52 T64 50 V64 H0Z" fill="#e76f51" />
  </>),
  aurora: (g) => (<>
    <Sky id={g} top="#03045e" bottom="#023047" />
    <path d="M-4 30 C10 10 24 34 36 16 S58 20 68 8" stroke="#80ffdb" strokeWidth="6" fill="none" opacity=".7" strokeLinecap="round" />
    <path d="M-4 38 C12 20 26 40 40 24 S60 28 68 18" stroke="#c77dff" strokeWidth="4" fill="none" opacity=".6" strokeLinecap="round" />
    {[[10, 8], [50, 30], [28, 6], [58, 12]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1" fill="#fff" />)}
    <path d="M0 52 L14 44 L26 50 L40 42 L64 52 V64 H0Z" fill="#001d3d" />
  </>),
  lake: (g) => (<>
    <Sky id={g} top="#caf0f8" bottom="#90e0ef" />
    <path d="M4 38 L22 16 L34 30 L44 20 L62 38Z" fill="#577590" />
    <path d="M22 16 L27 22 L22 21 L18 21Z" fill="#fff" />
    <rect y="38" width="64" height="26" fill="#48cae4" />
    <path d="M4 38 L22 56 L34 46 L44 54 L62 38Z" fill="#577590" opacity=".35" />
  </>),
  clouds: (g) => (<>
    <Sky id={g} top="#bde0fe" bottom="#e7f2ff" />
    <g fill="#fff">
      <ellipse cx="22" cy="26" rx="12" ry="7" /><ellipse cx="30" cy="22" rx="9" ry="8" /><ellipse cx="14" cy="28" rx="7" ry="5" />
      <ellipse cx="44" cy="44" rx="13" ry="7" /><ellipse cx="50" cy="40" rx="8" ry="7" /><ellipse cx="36" cy="46" rx="7" ry="5" />
    </g>
  </>),
  lavender: (g) => (<>
    <Sky id={g} top="#fde2e4" bottom="#e2ece9" />
    <circle cx="46" cy="20" r="7" fill="#fff" opacity=".9" />
    <path d="M0 40 Q20 32 40 40 T64 38 V64 H0Z" fill="#cdb4db" />
    <path d="M0 48 Q22 40 44 48 T64 46 V64 H0Z" fill="#a78bfa" />
    <path d="M0 56 Q18 50 36 56 T64 54 V64 H0Z" fill="#7c3aed" opacity=".8" />
  </>),
  snow: (g) => (<>
    <Sky id={g} top="#e0fbfc" bottom="#c2dfe3" />
    <path d="M-2 50 L18 22 L30 36 L42 18 L66 50Z" fill="#9db4c0" />
    <path d="M18 22 L23 29 L19 28 L15 30Z M42 18 L48 26 L43 25 L37 26Z" fill="#fff" />
    <path d="M0 50 Q32 42 64 50 V64 H0Z" fill="#fff" />
  </>),
  island: (g) => (<>
    <Sky id={g} top="#ffd6e0" bottom="#ffef9f" />
    <circle cx="20" cy="24" r="7" fill="#fff6" />
    <rect y="40" width="64" height="24" fill="#00b4d8" />
    <ellipse cx="38" cy="41" rx="12" ry="3.5" fill="#e9c46a" />
    <path d="M38 40 Q37 32 40 26" stroke="#6b4f2a" strokeWidth="1.6" fill="none" />
    <path d="M40 26 Q46 24 50 28 M40 26 Q34 23 30 27 M40 26 Q44 20 48 20 M40 26 Q36 20 32 21" stroke="#2a9d8f" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    <path d="M0 50 Q8 47 16 50 T32 50 T48 50 T64 50" stroke="#90e0ef" strokeWidth="1.5" fill="none" />
  </>),
  planet: (g) => (<>
    <Sky id={g} top="#240046" bottom="#5a189a" />
    {[[10, 12], [52, 10], [14, 48], [54, 50], [30, 8]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1" fill="#fff" opacity=".85" />)}
    <circle cx="32" cy="32" r="12" fill="#ffb703" />
    <path d="M24 28 Q32 26 40 30" stroke="#fb8500" strokeWidth="2" fill="none" />
    <ellipse cx="32" cy="34" rx="21" ry="5" fill="none" stroke="#ffd8a8" strokeWidth="2.2" transform="rotate(-14 32 34)" />
  </>),
}

/** A person's picture: their chosen scene, or one picked from their email. */
export function Avatar({ who, id, size = 'h-8 w-8', className, title }: {
  who?: { email?: string; name?: string; avatar?: string | null }
  /** Draw this scene instead (e.g. in the picker). */
  id?: AvatarId
  size?: string
  className?: string
  title?: string
}) {
  const g = `av${useId().replace(/[^\w]/g, '')}`
  const scene = id ?? avatarFor(who ?? {})
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={title ?? AVATARS.find((a) => a.id === scene)?.label} className={[size, 'shrink-0 overflow-hidden rounded-full ring-1 ring-black/5', className].filter(Boolean).join(' ')}>
      <clipPath id={`${g}c`}><circle cx="32" cy="32" r="32" /></clipPath>
      <g clipPath={`url(#${g}c)`}>{SCENES[scene](g)}</g>
    </svg>
  )
}
