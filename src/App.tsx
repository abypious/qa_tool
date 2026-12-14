import { useEffect, useState } from 'react'
import { Home } from './pages/Home.tsx'
import { Builder } from './pages/Builder.tsx'

export type Route = { page: 'home' } | { page: 'library' } | { page: 'qa'; id: string }

function parse(hash: string): Route {
  const m = hash.match(/^#\/qa\/([\w-]+)/)
  if (m) return { page: 'qa', id: m[1]! }
  if (hash.startsWith('#/library')) return { page: 'library' }
  return { page: 'home' }
}

export const go = (r: Route) => {
  location.hash = r.page === 'qa' ? `#/qa/${r.id}` : r.page === 'library' ? '#/library' : '#/'
}

export function App() {
  const [route, setRoute] = useState(() => parse(location.hash))
  useEffect(() => {
    const f = () => setRoute(parse(location.hash))
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  if (route.page === 'qa') return <Builder key={route.id} id={route.id} />
  return <Home view={route.page} />
}
