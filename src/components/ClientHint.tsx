import { AlertTriangle } from 'lucide-react'
import type { Client } from '../lib/clients.ts'
import { suggestClient } from '../lib/issues.ts'

/**
 * Under the Client field: when the client list knows this client by another spelling, or maps the
 * interface to another client, says so and offers that name. Nothing is changed without a click.
 */
export function ClientHint({ client, interfaceName, clients, onUse }: { client: string; interfaceName: string; clients: Client[]; onUse: (name: string) => void }) {
  const s = suggestClient(client, interfaceName, clients)
  const offer = s.why ? [s.name] : s.similar
  if (!offer.length || (s.why && s.name === client.trim())) {
    if (client.trim() && clients.length && !clients.some((c) => c.name.trim().toLowerCase() === client.trim().toLowerCase())) {
      return <p className="flex items-center gap-1.5 text-xs text-muted"><AlertTriangle size={14} className="text-part" /> “{client.trim()}” is not in the client list. It will show up in the Resolver.</p>
    }
    return null
  }
  const text = s.why === 'interface' ? `The client list maps ${interfaceName.trim()} to` : s.why === 'spelling' ? 'The client list writes this client as' : 'Did you mean'
  return (
    <p className="flex flex-wrap items-center gap-1.5 rounded-lg bg-part-soft/60 px-3 py-2 text-xs text-ink">
      <AlertTriangle size={14} className="text-part" /> {text}
      {offer.map((n) => (
        <button key={n} type="button" onClick={() => onUse(n)} className="rounded-full bg-white px-2.5 py-0.5 font-medium text-primary shadow-sm hover:bg-primary-soft">Use “{n}”</button>
      ))}
    </p>
  )
}
