import { lazy, Suspense, useEffect, useState } from 'react'
import { Home } from './pages/Home.tsx'
import { Login } from './pages/Login.tsx'
import { loadMe, useMe } from './lib/auth.ts'
import { AppSkeleton, BuilderSkeleton } from './components/ui.tsx'

// The sheet editor is loaded when a sheet is opened, so the first screen comes up sooner.
const Builder = lazy(() => import('./pages/Builder.tsx').then((m) => ({ default: m.Builder })))
// Client reviewers get their own, read-only screens.
const ReviewerApp = lazy(() => import('./pages/ReviewerApp.tsx').then((m) => ({ default: m.ReviewerApp })))

export type Route = { page: 'home'; client?: string } | { page: 'library' } | { page: 'clients' } | { page: 'users' } | { page: 'resolve' } | { page: 'qa'; id: string }

function parse(hash: string): Route {
  const m = hash.match(/^#\/qa\/([\w-]+)/)
  if (m) return { page: 'qa', id: m[1]! }
  if (hash.startsWith('#/library')) return { page: 'library' }
  if (hash.startsWith('#/clients')) return { page: 'clients' }
  if (hash.startsWith('#/users')) return { page: 'users' }
  if (hash.startsWith('#/resolve')) return { page: 'resolve' }
  const client = new URLSearchParams(hash.split('?')[1] ?? '').get('client') ?? undefined
  return { page: 'home', client }
}

export const go = (r: Route) => {
  location.hash =
    r.page === 'qa' ? `#/qa/${r.id}`
    : r.page === 'library' ? '#/library'
    : r.page === 'clients' ? '#/clients'
    : r.page === 'users' ? '#/users'
    : r.page === 'resolve' ? '#/resolve'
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
    return startError ? <div className="grid h-full place-items-center text-sm text-muted">{startError}</div> : <AppSkeleton />
  }
  if (me === null) return <Login />
  if (me.role === 'reviewer') return <Suspense fallback={<AppSkeleton />}><ReviewerApp route={route} /></Suspense>
  if (route.page === 'qa') return <Suspense fallback={<BuilderSkeleton />}><Builder key={route.id} id={route.id} /></Suspense>
  return <Home key={route.page === 'home' ? `home:${route.client ?? ''}` : route.page} view={route.page} initialClient={route.page === 'home' ? route.client : undefined} />
}
