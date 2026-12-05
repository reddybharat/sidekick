import { cn } from 'cn'
import { ArrowUp, Check, ChevronDown, ExternalLink, LoaderCircle, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { toast } from 'sonner'
import { QUESTIONS } from '@/components/Landing'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { documentFileUrl, type LibraryDocument, type ModelInfo, streamMessage } from '@/lib/api'
import { CITATION, parsePages } from '@/lib/citations'

const MAX_MESSAGE_CHARS = 8000
// Skills reach the agent as read_skill_file calls (pre-reads included) with args.path = '<name>/SKILL.md'.
const READ_SKILL_FILE = 'read_skill_file'
const SKILL_FILE_SUFFIX = /\/SKILL\.md$/
// Link target that marks a rewritten citation; never navigated to.
const CITE_HREF = '#cite'
// Backend services/chat.py: SESSION_BUSY_CODE, another tab is answering this session.
const SESSION_BUSY_CODE = 'session_busy'
const SUGGESTIONS = 4
const CHIP =
  'mx-0.5 inline-flex items-baseline gap-1 rounded-md border bg-card px-1.5 text-[11px] leading-5 whitespace-nowrap align-[1px]'
const NOT_STORED_TITLE = 'Original not stored. Delete and upload again to open it.'
const NOT_IN_LIBRARY_TITLE = 'This document is no longer in the library.'

// Plain-language names for the backend skills (backend/app/agent/skills/<name>) and their tools
// (allowed-tools); ids show only in tooltips. Unknown ones fall back to their id or a generic label.
const SKILL_LABELS: Record<string, string> = {
  'checking-the-weather': 'Weather',
  'retrieving-from-documents': 'Your documents',
  'searching-the-web': 'The web',
}
const TOOL_LABELS: Record<string, { done: string; live: string }> = {
  [READ_SKILL_FILE]: { done: 'Picked a skill', live: 'Picking a skill…' },
  retrieve_from_documents: { done: 'Searched your documents', live: 'Searching your documents…' },
  web_search: { done: 'Searched the web', live: 'Searching the web…' },
  get_weather: { done: 'Checked the weather', live: 'Checking the weather…' },
}
const OTHER_TOOL = { done: 'Used a tool', live: 'Working…' }

export interface ToolStep {
  id: string
  name: string
  ok?: boolean
  args?: Record<string, unknown>
}

export interface Turn {
  id: string
  role: 'user' | 'assistant'
  text: string
  tools: ToolStep[]
  skills: string[]
  error?: string
}

interface Props {
  sessionId: string
  turns: Turn[]
  onTurns: (update: (turns: Turn[]) => Turn[]) => void
  documents: LibraryDocument[]
  models: ModelInfo[]
  modelId: string
  onModelChange: (id: string) => void
  onTurnEnded: () => void
  onOpenStatus: () => void
  /** Text to start the composer with, such as an example question picked on the landing page. */
  draft?: string
}

export function skillLabel(name: string): string {
  return SKILL_LABELS[name] ?? name
}

export function Chat({
  sessionId,
  turns,
  onTurns,
  documents,
  models,
  modelId,
  onModelChange,
  onTurnEnded,
  onOpenStatus,
  draft = '',
}: Props) {
  const [input, setInput] = useState(draft)
  const [busy, setBusy] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [turns])

  async function send() {
    const text = input.trim()
    if (!text || busy || !modelId) return
    setInput('')
    setBusy(true)
    const questionId = crypto.randomUUID()
    const answerId = crypto.randomUUID()
    onTurns((t) => [
      ...t,
      { id: questionId, role: 'user', text, tools: [], skills: [] },
      { id: answerId, role: 'assistant', text: '', tools: [], skills: [] },
    ])
    const patch = (fn: (turn: Turn) => Turn) =>
      onTurns((t) => t.map((x) => (x.id === answerId ? fn(x) : x)))
    try {
      for await (const e of streamMessage(sessionId, text, modelId)) {
        if (e.type === 'token') patch((x) => ({ ...x, text: x.text + e.text }))
        else if (e.type === 'tool_start')
          patch((x) => ({
            ...x,
            tools: [...x.tools, { id: e.id, name: e.name, args: e.args }],
            skills: e.name === READ_SKILL_FILE ? addSkill(x.skills, e.args.path) : x.skills,
          }))
        else if (e.type === 'tool_end')
          patch((x) => ({ ...x, tools: x.tools.map((s) => (s.id === e.id ? { ...s, ok: e.ok } : s)) }))
        else if (e.type === 'error' && e.code === SESSION_BUSY_CODE) {
          // The backend saved nothing for this turn, so the view drops it too and the text returns.
          onTurns((t) => t.filter((x) => x.id !== questionId && x.id !== answerId))
          setInput(text)
          toast.error(e.message)
        } else if (e.type === 'error') patch((x) => ({ ...x, error: e.message }))
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connection lost'
      patch((x) => ({ ...x, error: message }))
      toast.error(message)
    } finally {
      setBusy(false)
      onTurnEnded()
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {turns.length === 0 ? (
          <div className="mx-auto flex min-h-full max-w-[640px] flex-col justify-center px-4 py-8">
            <h2 className="mb-6 text-3xl font-bold tracking-tight sm:text-4xl">What do you need?</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {QUESTIONS.slice(0, SUGGESTIONS).map((x) => (
                <button
                  key={x.q}
                  type="button"
                  onClick={() => {
                    setInput(x.q)
                    box.current?.focus()
                  }}
                  className="rounded-xl border bg-card p-3 text-left text-sm outline-none transition-colors hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="mb-1 block text-[10px] tracking-[0.12em] text-primary-ink uppercase">{x.tag}</span>
                  {x.q}
                </button>
              ))}
            </div>
            {documents.length === 0 && (
              <p className="mt-4 text-sm text-muted-foreground">
                Your library is empty. Add PDFs in Library to ask about them.
              </p>
            )}
          </div>
        ) : (
          <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-4 pt-2 pb-6" aria-live="polite">
            {turns.map((t) =>
              t.role === 'user' ? (
                <Question key={t.id} turn={t} />
              ) : (
                <Answer key={t.id} turn={t} documents={documents} />
              ),
            )}
            <div ref={bottom} />
          </div>
        )}
      </div>
      <div className="px-2 pb-1 sm:px-4">
        <form
          className="mx-auto w-full max-w-[760px] rounded-2xl border bg-card p-3 transition-colors focus-within:border-primary"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <Textarea
            ref={box}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            placeholder="Ask Sidekick anything…"
            aria-label="Message Sidekick"
            maxLength={MAX_MESSAGE_CHARS}
            className="max-h-48 min-h-12 resize-none border-0 bg-transparent px-1 py-0 text-[15px] shadow-none focus-visible:ring-0"
            rows={2}
          />
          <div className="mt-1 flex items-center gap-2">
            <ModelPicker models={models} modelId={modelId} onChange={onModelChange} disabled={busy} />
            <span className="ml-auto hidden text-[11px] text-muted-foreground sm:inline">
              Enter to send · Shift+Enter new line
            </span>
            <Button
              type="submit"
              size="icon"
              aria-label="Send"
              className="ml-auto rounded-full active:scale-95 sm:ml-0"
              disabled={busy || !modelId || !input.trim()}
            >
              <ArrowUp />
            </Button>
          </div>
        </form>
        {models.length === 0 && (
          <p className="mx-auto mt-2 w-full max-w-[760px] px-3 text-[13px] text-muted-foreground">
            Chat needs a model.{' '}
            <button
              type="button"
              onClick={onOpenStatus}
              className="rounded text-primary-ink underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              See Status
            </button>
          </p>
        )}
      </div>
    </div>
  )
}

export function providerLabel(provider: string): string {
  return provider === 'groq' ? 'Groq' : 'Google'
}

function ModelPicker({
  models,
  modelId,
  onChange,
  disabled,
}: {
  models: ModelInfo[]
  modelId: string
  onChange: (id: string) => void
  disabled: boolean
}) {
  const current = models.find((m) => m.id === modelId)
  if (models.length === 0) return <span className="px-1 text-xs text-muted-foreground">No model available</span>
  if (!current) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label={`Model: ${current.id}`}
          title={`${current.id} · ${providerLabel(current.provider)}`}
          className="min-w-0 bg-transparent"
        >
          <span className="max-w-48 truncate">{current.id}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={modelId} onValueChange={onChange}>
          {models.map((m) => (
            <DropdownMenuRadioItem key={m.id} value={m.id}>
              {m.id}
              <span className="ml-auto pl-4 text-xs text-muted-foreground">{providerLabel(m.provider)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function skillName(path: unknown): string {
  return String(path ?? '').trim().replace(SKILL_FILE_SUFFIX, '')
}

function addSkill(skills: string[], path: unknown): string[] {
  const name = skillName(path)
  return !name || skills.includes(name) ? skills : [...skills, name]
}

function Question({ turn }: { turn: Turn }) {
  return (
    <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-accent px-4 py-2.5 whitespace-pre-wrap sm:max-w-[75%]">
      {turn.text}
    </div>
  )
}

/** Rewrites "(file.pdf, p. N)" as a markdown link the renderer turns into a page chip; this also
 * catches citations whose filename the model wrapped in backticks. Consecutive citations of one file
 * merge into the last one, so a list drawn from one PDF shows a single chip. */
function markCitations(text: string): string {
  const cites = [...text.matchAll(CITATION)]
  let out = ''
  let end = 0
  let run: RegExpExecArray[] = []
  cites.forEach((m, i) => {
    const file = m[1].trim()
    const before = text.slice(end, m.index)
    end = m.index + m[0].length
    run.push(m)
    if (cites[i + 1]?.[1].trim() === file) {
      out += before.trimEnd()
      return
    }
    const list =
      run.length === 1
        ? m[2].replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ')
        : [...new Set(run.flatMap((c) => parsePages(c[2])))].sort((a, b) => a - b).join(', ')
    out += `${before}[${file}](${CITE_HREF} "${list}")`
    run = []
  })
  return out + text.slice(end)
}

function CitationChip({
  file,
  pages,
  documents,
}: {
  file: string
  pages: string
  documents: LibraryDocument[]
}) {
  // shortcut: matches by filename, first match; two library PDFs with the same name → cite by document id
  const doc = documents.find((d) => d.status === 'ready' && d.filename === file)
  const cited = `${/[-–,]/.test(pages) ? 'pp.' : 'p.'} ${pages}`
  if (!doc?.has_file)
    return (
      <span
        className={cn(CHIP, 'text-muted-foreground')}
        title={doc ? NOT_STORED_TITLE : NOT_IN_LIBRARY_TITLE}
      >
        {file} · {cited}
      </span>
    )
  const page = Number.parseInt(pages, 10)
  return (
    <a
      href={documentFileUrl(doc.id, page)}
      target="_blank"
      rel="noreferrer"
      title={`Open ${file} at page ${page}`}
      aria-label={`Open ${file} at page ${page} (new tab)`}
      className={cn(CHIP, 'text-foreground! no-underline! transition-colors hover:border-primary hover:text-primary-ink!')}
    >
      {file} · {cited}
      <ExternalLink className="size-2.75 self-center text-primary-ink" aria-hidden="true" />
    </a>
  )
}

function Answer({ turn, documents }: { turn: Turn; documents: LibraryDocument[] }) {
  return (
    <article className="flex max-w-full gap-3 self-start sm:max-w-[92%]">
      <span
        className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-foreground text-[11px] font-bold text-background"
        aria-hidden="true"
      >
        S
      </span>
      <div className="flex min-w-0 flex-col gap-2 leading-relaxed">
        <Steps turn={turn} />
        {turn.text && (
          <div className="max-w-[66ch] space-y-3 [&_a]:text-primary-ink [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-card [&_code]:px-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-card [&_pre]:p-3 [&_ul]:list-disc [&_ul]:pl-5">
            <Markdown
              skipHtml
              components={{
                a: ({ href, title, children }) =>
                  href === CITE_HREF ? (
                    <CitationChip file={[children].flat().join('')} pages={title ?? ''} documents={documents} />
                  ) : (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  ),
              }}
            >
              {markCitations(turn.text)}
            </Markdown>
          </div>
        )}
        {turn.error && <p className="text-sm text-destructive">{turn.error}</p>}
      </div>
    </article>
  )
}

function StepState({ ok }: { ok?: boolean }) {
  if (ok === undefined)
    return <LoaderCircle className="size-3 motion-safe:animate-spin" aria-label="running" />
  return ok ? (
    <Check className="size-3 text-success" aria-label="succeeded" />
  ) : (
    <X className="size-3 text-destructive" aria-label="failed" />
  )
}

/** What a step worked on: the skill it read, or the query or city it was given. */
function stepDetail(step: ToolStep): string {
  if (step.name === READ_SKILL_FILE) return skillLabel(skillName(step.args?.path))
  return Object.values(step.args ?? {})
    .filter((v) => typeof v === 'string')
    .join(', ')
}

/** The agent's steps as one collapsed line ("3 steps", or what it is doing now) that opens into a list. */
function Steps({ turn }: { turn: Turn }) {
  const [open, setOpen] = useState(false)
  const running = turn.tools.find((s) => s.ok === undefined)
  const waiting = !turn.text && !turn.error
  const live = running ? (TOOL_LABELS[running.name] ?? OTHER_TOOL).live : waiting ? 'Thinking…' : null
  if (turn.tools.length === 0)
    return live && <p className="shimmer text-xs">{live}</p>
  const count = `${turn.tools.length} ${turn.tools.length === 1 ? 'step' : 'steps'}`
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {live ? <span className="shimmer">{live}</span> : count}
        <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <ol className="mt-2 ml-1 space-y-1 border-l-2 border-primary pl-3 text-xs text-muted-foreground">
          {turn.tools.map((s) => {
            const detail = stepDetail(s)
            return (
              <li key={s.id} className="flex min-w-0 items-center gap-1.5" title={s.name}>
                <span className="shrink-0">{(TOOL_LABELS[s.name] ?? OTHER_TOOL).done}</span>
                {detail && (
                  <span className="truncate text-foreground" title={detail}>
                    · {detail}
                  </span>
                )}
                <StepState ok={s.ok} />
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
