import { cn } from 'cn'
import { Activity, Library as LibraryIcon, MessageSquare, PanelLeft, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { MotionConfig } from 'motion/react'
import { toast } from 'sonner'
import { Chat, type Turn } from '@/components/Chat'
import { ConfirmDelete } from '@/components/ConfirmDelete'
import { Landing, type Start } from '@/components/Landing'
import { Library } from '@/components/Library'
import { Sources } from '@/components/Sources'
import { needsAttention, Status } from '@/components/Status'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Toaster } from '@/components/ui/sonner'
import { api, type LibraryDocument, type ModelInfo, type Session, type Status as StatusData } from '@/lib/api'

const POLL_MS = 2000
// Backend domain/models.py: MAX_TITLE_CHARS.
const MAX_TITLE_CHARS = 200
const MS_PER_DAY = 86_400_000
const DAY_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
// Landing → app: the app grows as a circle from the click point.
const REVEAL_MS = 850
const REVEAL_EASE = 'cubic-bezier(.16,1,.3,1)'
const DELETE_SESSION_DESCRIPTION = 'Its questions and answers are deleted. Your documents stay in the library.'

type View = 'chat' | 'library' | 'status'
type LandingState = 'shown' | 'leaving' | 'gone'

const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'Request failed')

function dayLabel(iso: string): string {
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / MS_PER_DAY,
  )
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Date(iso).toLocaleDateString(undefined, DAY_FORMAT)
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [documents, setDocuments] = useState<LibraryDocument[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [view, setView] = useState<View>('chat')
  const [turns, setTurns] = useState<Record<string, Turn[]>>({})
  const [models, setModels] = useState<ModelInfo[]>([])
  const [modelId, setModelId] = useState('')
  const [status, setStatus] = useState<StatusData | null>(null)
  const [checking, setChecking] = useState(true)
  const [railOpen, setRailOpen] = useState(false)
  // The session whose title is being edited, and where: its rail row or the header.
  const [renaming, setRenaming] = useState<{ id: string; place: 'rail' | 'header' } | null>(null)
  const [deleting, setDeleting] = useState<Session | null>(null)
  // A question picked on the landing page, waiting in its new session's composer.
  const [draft, setDraft] = useState<{ sessionId: string; text: string } | null>(null)
  const [landing, setLanding] = useState<LandingState>('shown')
  const [reveal, setReveal] = useState({ x: 0, y: 0, open: false })
  const revealTimer = useRef<number>(undefined)

  const refreshSessions = useCallback(
    () => api.listSessions().then(setSessions).catch((e: unknown) => toast.error(errorText(e))),
    [],
  )
  const refreshDocuments = useCallback(
    () => api.listDocuments().then(setDocuments).catch((e: unknown) => toast.error(errorText(e))),
    [],
  )
  // Callers set `checking` first; the first check starts with it already true.
  const refreshStatus = useCallback(
    () =>
      api
        .getStatus()
        .then(setStatus)
        .catch((e: unknown) => toast.error(errorText(e)))
        .finally(() => setChecking(false)),
    [],
  )
  function recheckStatus() {
    setChecking(true)
    void refreshStatus()
  }

  useEffect(() => {
    void refreshSessions()
    void refreshDocuments()
    void refreshStatus()
    api
      .listModels()
      .then((list) => {
        setModels(list)
        setModelId(list[0]?.id ?? '')
      })
      .catch((e: unknown) => toast.error(errorText(e)))
  }, [refreshSessions, refreshDocuments, refreshStatus])

  useEffect(() => () => clearTimeout(revealTimer.current), [])

  const anyPending = documents.some((d) => d.status === 'pending')
  useEffect(() => {
    if (!anyPending) return
    const timer = setInterval(() => void refreshDocuments(), POLL_MS)
    return () => clearInterval(timer)
  }, [anyPending, refreshDocuments])

  // Turns are loaded from the backend once per page load; after that this tab's state is current.
  useEffect(() => {
    if (!active || turns[active]) return
    api
      .listTurns(active)
      .then((loaded) => setTurns((all) => ({ ...all, [active]: all[active] ?? loaded })))
      .catch((e: unknown) => toast.error(errorText(e)))
  }, [active, turns])

  async function newSession(question?: string) {
    try {
      const s = await api.createSession()
      setSessions((list) => [s, ...list])
      setTurns((all) => ({ ...all, [s.id]: [] }))
      setDraft(question ? { sessionId: s.id, text: question } : null)
      setActive(s.id)
      setView('chat')
      setRailOpen(false)
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  const start: Start = (x, y, question) => {
    if (landing !== 'shown') return
    if (question) void newSession(question)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLanding('gone')
      return
    }
    setReveal({ x, y, open: false })
    setLanding('leaving')
    // Two frames, so the closed circle is painted before it transitions open.
    requestAnimationFrame(() => requestAnimationFrame(() => setReveal({ x, y, open: true })))
    revealTimer.current = window.setTimeout(() => setLanding('gone'), REVEAL_MS)
  }

  async function rename(s: Session, title: string | null) {
    setRenaming(null)
    if (title === null) return
    try {
      await api.renameSession(s.id, title)
      await refreshSessions()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  async function remove(s: Session) {
    try {
      await api.deleteSession(s.id)
      if (active === s.id) setActive(null)
      await refreshSessions()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  function openStatus() {
    setView('status')
    setRailOpen(false)
    recheckStatus()
  }

  const session = sessions.find((s) => s.id === active)
  const activeTurns = active ? (turns[active] ?? []) : []
  const questions = activeTurns.filter((t) => t.role === 'user').length
  const pages = documents.reduce((n, d) => n + (d.page_count ?? 0), 0)
  const showChat = view === 'chat' && active !== null

  const rail = (
    <Rail
      view={view}
      sessions={sessions}
      active={active}
      documents={documents}
      status={status}
      onLibrary={() => {
        setView('library')
        setRailOpen(false)
      }}
      onStatus={openStatus}
      onOpen={(id) => {
        setActive(id)
        setView('chat')
        setRailOpen(false)
      }}
      onNew={() => void newSession()}
      renamingId={renaming?.place === 'rail' ? renaming.id : null}
      onStartRename={(id) => setRenaming({ id, place: 'rail' })}
      onRename={(s, title) => void rename(s, title)}
      onDelete={setDeleting}
    />
  )

  return (
    <MotionConfig reducedMotion="user">
      {landing !== 'gone' && <Landing leaving={landing === 'leaving'} onStart={start} />}
      <div
        inert={landing === 'shown'}
        className="flex h-svh gap-3 p-2 md:p-3"
        style={
          landing === 'gone'
            ? undefined
            : {
                clipPath: `circle(${reveal.open ? '150%' : '0px'} at ${reveal.x}px ${reveal.y}px)`,
                transition: `clip-path ${REVEAL_MS}ms ${REVEAL_EASE}`,
              }
        }
      >
        <div className="hidden w-62 shrink-0 md:flex">{rail}</div>
        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 items-center gap-3 px-2 py-2 sm:px-4 sm:py-3">
            <Sheet open={railOpen} onOpenChange={setRailOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open sessions">
                  <PanelLeft />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 gap-0 bg-background p-2">
                <SheetTitle className="sr-only">Sessions and library</SheetTitle>
                {rail}
              </SheetContent>
            </Sheet>
            {view === 'chat' && session && renaming?.id === session.id && renaming.place === 'header' ? (
              <TitleEditor
                title={session.title}
                onDone={(title) => void rename(session, title)}
                className="-ml-2 w-75 px-2 py-1 text-lg font-bold"
              />
            ) : (
              <h1 className="flex min-w-0 text-lg font-bold tracking-tight">
                {view === 'library' ? (
                  'Library'
                ) : view === 'status' ? (
                  'Status'
                ) : session ? (
                  <button
                    type="button"
                    title="Rename session"
                    onClick={() => setRenaming({ id: session.id, place: 'header' })}
                    className="-mx-1.5 min-w-0 truncate rounded-lg px-1.5 py-0.5 outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {session.title}
                  </button>
                ) : (
                  'Sidekick'
                )}
              </h1>
            )}
            <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
              {view === 'library'
                ? `${plural(documents.length, 'document')} · ${plural(pages, 'page')}`
                : view === 'status'
                  ? checking
                    ? 'Checking…'
                    : 'Checked just now'
                  : session && plural(questions, 'question')}
            </span>
            {view === 'status' && (
              <Button
                variant="outline"
                size="sm"
                className="ml-auto bg-transparent hover:bg-card active:scale-[.97]"
                disabled={checking}
                onClick={recheckStatus}
              >
                <RefreshCw className={cn(checking && 'motion-safe:animate-spin')} aria-hidden="true" />
                Refresh
              </Button>
            )}
            {view === 'chat' && session && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto text-muted-foreground hover:bg-card"
                aria-label="Delete session"
                onClick={() => setDeleting(session)}
              >
                <Trash2 />
              </Button>
            )}
          </header>
          <div className="min-h-0 flex-1 overflow-auto">
            {view === 'library' ? (
              <Library documents={documents} onChanged={() => void refreshDocuments()} />
            ) : view === 'status' ? (
              <Status status={status} />
            ) : showChat ? (
              <Chat
                key={active}
                sessionId={active}
                turns={activeTurns}
                onTurns={(fn) => setTurns((all) => ({ ...all, [active]: fn(all[active] ?? []) }))}
                documents={documents}
                models={models}
                modelId={modelId}
                onModelChange={setModelId}
                onTurnEnded={() => void refreshSessions()}
                onOpenStatus={openStatus}
                draft={draft?.sessionId === active ? draft.text : undefined}
              />
            ) : (
              <div className="mx-auto flex h-full max-w-[640px] flex-col items-start justify-center gap-4 px-4">
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">What do you need?</h2>
                <p className="text-muted-foreground">
                  Ask about your documents, the web or the weather. Every answer shows where it came from.
                </p>
                <Button size="lg" className="rounded-xl font-bold" onClick={() => void newSession()}>
                  New session <Plus />
                </Button>
              </div>
            )}
          </div>
        </main>
        {showChat && (
          <div className="hidden w-70 shrink-0 xl:flex">
            <Sources turns={activeTurns} documents={documents} />
          </div>
        )}
      </div>
      <ConfirmDelete
        name={deleting?.title ?? null}
        description={DELETE_SESSION_DESCRIPTION}
        onConfirm={() => deleting && void remove(deleting)}
        onClose={() => setDeleting(null)}
      />
      <Toaster theme="light" />
    </MotionConfig>
  )
}

const DOC_STATES = [
  { status: 'ready', label: 'ready', dot: 'bg-success' },
  { status: 'pending', label: 'reading', dot: 'bg-warning' },
  { status: 'failed', label: 'failed', dot: 'bg-destructive' },
] as const

function Rail({
  view,
  sessions,
  active,
  documents,
  status,
  onLibrary,
  onStatus,
  onOpen,
  onNew,
  renamingId,
  onStartRename,
  onRename,
  onDelete,
}: {
  view: View
  sessions: Session[]
  active: string | null
  documents: LibraryDocument[]
  status: StatusData | null
  onLibrary: () => void
  onStatus: () => void
  onOpen: (id: string) => void
  onNew: () => void
  renamingId: string | null
  onStartRename: (id: string) => void
  onRename: (session: Session, title: string | null) => void
  onDelete: (session: Session) => void
}) {
  const library = view === 'library'
  return (
    <nav
      className="flex h-full w-full min-w-0 flex-col rounded-2xl border bg-sidebar p-3 text-sidebar-foreground"
      aria-label="Main"
    >
      <div className="mb-4 flex items-center gap-2 px-2 pt-1 text-lg font-bold tracking-tight">
        <span className="size-2.5 rounded-full bg-primary" aria-hidden="true" />
        Sidekick
      </div>
      <Button className="h-9 justify-between rounded-xl px-3 font-bold active:scale-[.98]" onClick={onNew}>
        New session <Plus />
      </Button>
      <p className="mt-6 mb-1 px-2 text-[10px] tracking-[0.12em] text-muted-foreground uppercase">Sessions</p>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 py-0.5">
        {sessions.length === 0 && <p className="px-2 py-1.5 text-[13px] text-muted-foreground">No sessions yet.</p>}
        {sessions.map((s) => {
          const on = view === 'chat' && active === s.id
          if (renamingId === s.id)
            return (
              <div key={s.id} className="py-0.5">
                <TitleEditor title={s.title} onDone={(title) => onRename(s, title)} className="w-full px-2 py-1 text-sm" />
              </div>
            )
          // Rename and delete show on the active row, and on others while hovered or focused.
          return (
            <div
              key={s.id}
              className={cn(
                'group flex items-center rounded-lg transition-colors',
                on ? 'bg-background shadow-[0_0_0_1px_var(--border)]' : 'hover:bg-background',
              )}
            >
              <button
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => onOpen(s.id)}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  !on && 'text-muted-foreground group-hover:text-foreground',
                )}
              >
                <MessageSquare className={cn('size-3.5 shrink-0', on && 'text-primary-ink')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate" title={s.title}>
                  {s.title}
                </span>
                <span
                  className={cn(
                    'shrink-0 text-[11px] text-muted-foreground tabular-nums',
                    on ? 'hidden' : 'group-focus-within:hidden group-hover:hidden',
                  )}
                >
                  {dayLabel(s.updated_at)}
                </span>
              </button>
              <span
                className={cn(
                  'shrink-0 pr-1 text-muted-foreground',
                  on ? 'flex' : 'hidden group-focus-within:flex group-hover:flex',
                )}
              >
                <Button variant="ghost" size="icon-xs" className="hover:bg-card" aria-label={`Rename ${s.title}`} onClick={() => onStartRename(s.id)}>
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-xs" className="hover:bg-card" aria-label={`Delete ${s.title}`} onClick={() => onDelete(s)}>
                  <Trash2 />
                </Button>
              </span>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        onClick={onLibrary}
        aria-current={library ? 'page' : undefined}
        className={cn(
          'mt-2 flex flex-col gap-1 rounded-lg px-2 py-2 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
          library ? 'bg-background shadow-[0_0_0_1px_var(--border)]' : 'hover:bg-background',
        )}
      >
        <span className="flex items-center gap-2 text-sm font-bold">
          <LibraryIcon className="size-4" aria-hidden="true" /> Library
          <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{documents.length}</span>
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-1 pl-6 text-[11px] text-muted-foreground tabular-nums">
          {documents.length === 0
            ? 'No documents yet'
            : DOC_STATES.map(({ status, label, dot }) => {
                const n = documents.filter((d) => d.status === status).length
                return (
                  n > 0 && (
                    <span key={status}>
                      <span className={cn('mr-1.5 inline-block size-1.75 rounded-full align-[1px]', dot)} />
                      {n} {label}
                    </span>
                  )
                )
              })}
        </span>
      </button>
      <button
        type="button"
        onClick={onStatus}
        aria-current={view === 'status' ? 'page' : undefined}
        className={cn(
          'mt-0.5 flex flex-col gap-1 rounded-lg px-2 py-2 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
          view === 'status' ? 'bg-background shadow-[0_0_0_1px_var(--border)]' : 'hover:bg-background',
        )}
      >
        <span className="flex items-center gap-2 text-sm font-bold">
          <Activity className="size-4" aria-hidden="true" /> Status
        </span>
        <span className="pl-6 text-[11px] text-muted-foreground">
          {status === null ? (
            'Checking…'
          ) : (
            <span className={needsAttention(status) ? 'text-warning' : undefined}>
              <span
                className={cn(
                  'mr-1.5 inline-block size-1.75 rounded-full align-[1px]',
                  needsAttention(status) ? 'bg-warning' : 'bg-success',
                )}
              />
              {needsAttention(status) ? 'Needs attention' : 'Everything working'}
            </span>
          )}
        </span>
      </button>
    </nav>
  )
}

/** An inline session title box: Enter saves a changed, non-empty title; Esc or leaving it cancels. */
function TitleEditor({
  title,
  onDone,
  className,
}: {
  title: string
  onDone: (title: string | null) => void
  className: string
}) {
  const [value, setValue] = useState(title)
  // Enter then blur would otherwise report twice.
  const finished = useRef(false)

  function finish(save: boolean) {
    if (finished.current) return
    finished.current = true
    const next = value.trim()
    onDone(save && next && next !== title ? next : null)
  }

  return (
    <input
      autoFocus
      aria-label="Session title"
      value={value}
      maxLength={MAX_TITLE_CHARS}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(true)
        } else if (e.key === 'Escape') {
          // Keeps the mobile rail sheet open.
          e.stopPropagation()
          finish(false)
        }
      }}
      onBlur={() => finish(false)}
      className={cn('min-w-0 rounded-lg border border-primary bg-background text-foreground ring-3 ring-accent outline-none', className)}
    />
  )
}
