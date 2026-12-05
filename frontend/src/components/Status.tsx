import { cn } from 'cn'
import { providerLabel, skillLabel } from '@/components/Chat'
import type { Status as StatusData } from '@/lib/api'

type Tone = 'up' | 'warn' | 'off'

interface Row {
  key: string
  name: string
  detail?: string
  state: string
  tone: Tone
  fix?: string
}

const DOT: Record<Tone, string> = { up: 'bg-success', warn: 'bg-warning', off: 'bg-input' }
const TEXT: Record<Tone, string> = { up: 'text-success', warn: 'text-warning', off: 'text-muted-foreground' }
// Backend config.py: Settings fields read from these variables.
const PROVIDER_KEYS: Record<string, string> = { gemini: 'GOOGLE_API_KEY', groq: 'GROQ_API_KEY' }
const SERVICES: Record<string, { name: string; detail: string; up: string; down: string; fix: string }> = {
  database: {
    name: 'Database',
    detail: 'Postgres',
    up: 'Running',
    down: 'Down',
    fix: "Can't reach Postgres. Start it, then refresh.",
  },
  ollama: {
    name: 'Ollama',
    detail: 'Local embeddings',
    up: 'Running',
    down: 'Down',
    fix: "Can't reach Ollama. Start it, then refresh.",
  },
  embeddings: {
    name: 'Embeddings',
    detail: 'Library vectors match the model',
    up: 'Ready',
    down: 'Mismatch',
    fix: 'Some documents were read with another embedding model. Add them again.',
  },
}

const noModel = (s: StatusData) => !s.models.some((m) => m.available)
const toolsDown = (s: StatusData) => s.mcp_servers.some((m) => m.error)
const servicesDown = (s: StatusData) => Object.values(s.services).some((up) => !up)

/** Anything the user should fix; tracing that is not set up is a choice, not a problem. */
export function needsAttention(s: StatusData): boolean {
  return noModel(s) || toolsDown(s) || servicesDown(s)
}

function banner(s: StatusData): { title: string; line: string; ok: boolean } {
  if (noModel(s))
    return {
      title: 'Chat is unavailable',
      line: 'No Gemini or Groq API key is set. You can still add and read documents in the Library.',
      ok: false,
    }
  if (servicesDown(s))
    return {
      title: 'A service is down',
      line: 'Sidekick needs every service below. Start the one that is down, then refresh.',
      ok: false,
    }
  if (toolsDown(s))
    return {
      title: 'Some skills are off',
      line: "The tools server wasn't reachable when Sidekick started. Documents and chat work as usual.",
      ok: false,
    }
  return { title: 'Everything is working', line: 'Services, chat models and tools are all ready.', ok: true }
}

function sections(s: StatusData): { title: string; note: string; rows: Row[] }[] {
  const defaultId = s.models.find((m) => m.available)?.id
  return [
    {
      title: 'Services',
      note: 'Checked live',
      rows: [
        ...Object.entries(s.services).map(([key, up]): Row => {
          const svc = SERVICES[key] ?? { name: key, detail: '', up: 'Running', down: 'Down', fix: '' }
          return { key, name: svc.name, detail: svc.detail, state: up ? svc.up : svc.down, tone: up ? 'up' : 'warn', fix: up ? undefined : svc.fix }
        }),
        s.tracing
          ? { key: 'tracing', name: 'Tracing', detail: 'Langfuse', state: 'On', tone: 'up' }
          : { key: 'tracing', name: 'Tracing', detail: 'Langfuse', state: 'Not set up', tone: 'off', fix: 'Add both Langfuse keys to trace each chat.' },
      ],
    },
    {
      title: 'Chat models',
      note: 'Set by API keys',
      rows: s.models.map((m) => ({
        key: m.id,
        name: m.id,
        detail: providerLabel(m.provider) + (m.id === defaultId ? ' · default' : ''),
        state: m.available ? 'Ready' : 'Needs key',
        tone: m.available ? 'up' : 'warn',
        fix: m.available
          ? undefined
          : `Add ${PROVIDER_KEYS[m.provider] ?? 'its API key'} to backend/.env, then restart the backend.`,
      })),
    },
    {
      title: 'Tools',
      note: 'Connected at startup',
      rows:
        s.mcp_servers.length === 0
          ? [{ key: 'none', name: 'No tools server', detail: 'MCP_SERVERS is empty', state: 'Not set up', tone: 'off' }]
          : s.mcp_servers.map((m) => ({
              key: m.name,
              name: m.name,
              detail: m.error ? undefined : `${m.tools.length} ${m.tools.length === 1 ? 'tool' : 'tools'}`,
              state: m.error ? 'Not connected' : 'Connected',
              tone: m.error ? 'warn' : 'up',
              fix: m.error
                ? "Couldn't connect when Sidekick started. Start the tools server, then restart the backend."
                : undefined,
            })),
    },
    {
      title: 'Skills',
      note: 'Each needs its tools',
      rows: s.skills.map((k) => ({
        key: k.name,
        name: skillLabel(k.name),
        state: k.missing_tools.length ? 'Off' : 'Ready',
        tone: k.missing_tools.length ? 'warn' : 'up',
        fix: k.missing_tools.length ? 'Turns on when the tools server is connected.' : undefined,
      })),
    },
  ]
}

export function Status({ status }: { status: StatusData | null }) {
  if (!status) return <p className="px-4 pt-2 text-muted-foreground">Checking…</p>
  const b = banner(status)
  return (
    <div className="mx-auto grid max-w-[1040px] gap-x-12 gap-y-9 px-4 pt-2 pb-12 xl:grid-cols-2">
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-2xl px-4 py-3.5 xl:col-span-2',
          b.ok ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning',
        )}
      >
        <span aria-hidden="true" className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', b.ok ? 'bg-success' : 'bg-warning')} />
        <div>
          <p className="font-bold">{b.title}</p>
          <p className="mt-0.5 text-sm">{b.line}</p>
        </div>
      </div>
      {sections(status).map((sec) => (
        <section key={sec.title} aria-labelledby={`status-${sec.title}`}>
          <div className="flex items-baseline gap-3 border-b px-1 pb-2">
            <h2 id={`status-${sec.title}`} className="text-[15px] font-bold tracking-tight">
              {sec.title}
            </h2>
            <span className="ml-auto text-xs text-muted-foreground">{sec.note}</span>
          </div>
          <ul>
            {sec.rows.map((r) => (
              <li key={r.key} className="flex items-start gap-3 border-b border-border/60 px-1 py-2.5">
                <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT[r.tone])} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="font-bold break-all">{r.name}</span>
                    {r.detail && <span className="text-xs text-muted-foreground">{r.detail}</span>}
                  </div>
                  {r.fix && <p className="mt-0.5 text-[13px] text-muted-foreground">{r.fix}</p>}
                </div>
                <span className={cn('shrink-0 text-[13px] font-bold', TEXT[r.tone])}>{r.state}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
