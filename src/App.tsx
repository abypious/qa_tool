import { useEffect, useState } from 'react'
import { Home } from './pages/Home.tsx'
import { Builder } from './pages/Builder.tsx'
import { Login } from './pages/Login.tsx'
import { loadMe, useMe } from './lib/auth.ts'

export type Route = { page: 'home'; client?: string } | { page: 'library' } | { page: 'clients' } | { page: 'users' } | { page: 'qa'; id: string }

function parse(hash: string): Route {
  const m = hash.match(/^#\/qa\/([\w-]+)/)
  if (m) return { page: 'qa', id: m[1]! }
  if (hash.startsWith('#/library')) return { page: 'library' }
  if (hash.startsWith('#/clients')) return { page: 'clients' }
  if (hash.startsWith('#/users')) return { page: 'users' }
  const client = new URLSearchParams(hash.split('?')[1] ?? '').get('client') ?? undefined
  return { page: 'home', client }
}

export const go = (r: Route) => {
  location.hash =
    r.page === 'qa' ? `#/qa/${r.id}`
    : r.page === 'library' ? '#/library'
    : r.page === 'clients' ? '#/clients'
    : r.page === 'users' ? '#/users'
    : r.client ? `#/?client=${encodeURIComponent(r.client)}` : '#/'
}

export function App() {
  const [route, setRoute] = useState(() => parse(location.hash))
  const me = useMe()
  const [startError, setStartError] = useState('')
  useEffect(() => { loadMe().catch((e: Error) => setStartError(e.message)) }, [])
  useEffect(() => {
    const f = () => setRoute(parse(location.hash))
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  if (me === undefined) {
    return <div className="grid h-full place-items-center text-sm text-muted">{startError || 'Loading…'}</div>
  }
  if (me === null) return <Login />
  if (route.page === 'qa') return <Builder key={route.id} id={route.id} />
  return <Home key={route.page === 'home' ? `home:${route.client ?? ''}` : route.page} view={route.page as 'home' | 'library' | 'clients' | 'users'} initialClient={route.page === 'home' ? route.client : undefined} />
}
