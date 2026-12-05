import { cn } from 'cn'
import { FileText, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDelete } from '@/components/ConfirmDelete'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api, type DocumentStatus, type LibraryDocument } from '@/lib/api'

interface Props {
  documents: LibraryDocument[]
  onChanged: () => void
}

/** A file on its way to the library; `fraction` is null while it waits its turn. */
interface UploadRow {
  key: string
  name: string
  fraction: number | null
  error?: string
}

const STATUS: Record<DocumentStatus, { label: string; pill: string }> = {
  ready: { label: 'Ready', pill: 'bg-accent text-primary-ink' },
  pending: { label: 'Reading…', pill: 'border motion-safe:animate-pulse' },
  failed: { label: 'Failed', pill: 'bg-foreground text-background' },
}

const ADDED_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
}

const HEAD = 'text-[10px] font-normal tracking-[0.12em] text-muted-foreground uppercase'
const DELETE_DESCRIPTION =
  'Sidekick can no longer search it. Answers that cite it keep their text, but their page links stop working.'

const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'failed')

export function Library({ documents, onChanged }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [deleting, setDeleting] = useState<LibraryDocument | null>(null)
  // Files go up one at a time, across drops too: bounded server memory and meaningful progress.
  const queue = useRef<Promise<void>>(Promise.resolve())

  function upload(files: FileList | null) {
    if (!files) return
    const batch = [...files].map((file) => ({ file, key: crypto.randomUUID() }))
    setUploads((u) => [...u, ...batch.map(({ file, key }) => ({ key, name: file.name, fraction: null }))])
    const patch = (key: string, change: Partial<UploadRow>) =>
      setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...change } : x)))
    queue.current = queue.current.then(async () => {
      for (const { file, key } of batch) {
        try {
          patch(key, { fraction: 0 })
          await api.uploadDocument(file, (fraction) => patch(key, { fraction }))
          setUploads((u) => u.filter((x) => x.key !== key))
          onChanged()
        } catch (e) {
          patch(key, { error: errorText(e) })
        }
      }
    })
  }

  async function remove(d: LibraryDocument) {
    try {
      await api.deleteDocument(d.id)
    } catch (e) {
      toast.error(`${d.filename}: ${errorText(e)}`)
    }
    onChanged()
  }

  const ready = documents.filter((d) => d.status === 'ready').length
  const pending = documents.filter((d) => d.status === 'pending').length

  return (
    <div className="mx-auto flex max-w-[880px] flex-col gap-3 px-4 pt-2 pb-6">
      <p className="mb-3 text-muted-foreground">PDFs Sidekick can read. They stay on this machine.</p>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          upload(e.dataTransfer.files)
        }}
        className={cn(
          'flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
          over ? 'border-primary bg-accent' : 'bg-card hover:border-primary',
        )}
      >
        <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
          <Upload className="size-5" aria-hidden="true" />
        </span>
        <span className="font-bold">
          Drop PDFs here or <span className="text-primary-ink underline underline-offset-2">browse</span>
        </span>
        <span className="text-xs text-muted-foreground">PDF only · pages are read on this machine</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="application/pdf"
        multiple
        hidden
        onChange={(e) => {
          upload(e.target.files)
          e.target.value = ''
        }}
      />
      {uploads.length > 0 && (
        <ul aria-label="Uploads" className="flex flex-col gap-2">
          {uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-3 rounded-xl border bg-card p-3">
              {!u.error && <Ring fraction={u.fraction} name={u.name} />}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-bold" title={u.name}>
                  {u.name}
                </span>
                {u.error ? (
                  <span role="alert" className="text-xs text-destructive">
                    {u.error}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {u.fraction === null
                      ? 'Queued'
                      : u.fraction < 1
                        ? `Uploading · ${Math.round(u.fraction * 100)}%`
                        : 'Reading pages…'}
                  </span>
                )}
              </span>
              {u.error && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:bg-background"
                  aria-label={`Dismiss ${u.name}`}
                  onClick={() => setUploads((all) => all.filter((x) => x.key !== u.key))}
                >
                  <X />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {documents.length === 0 ? (
        <p className="mt-5 text-sm text-muted-foreground">
          No documents yet. Add a PDF to start asking questions about it.
        </p>
      ) : (
        <>
          <Table className="mt-5 tabular-nums">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={HEAD}>Document</TableHead>
                <TableHead className={cn(HEAD, 'text-right')}>Pages</TableHead>
                <TableHead className={cn(HEAD, 'hidden sm:table-cell')}>Added</TableHead>
                <TableHead className={HEAD}>Status</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((d) => {
                const s = STATUS[d.status]
                return (
                  <TableRow key={d.id} className="hover:bg-transparent">
                    <TableCell className="max-w-80 py-3 align-top whitespace-normal">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate" title={d.filename}>
                          {d.filename}
                        </span>
                      </span>
                      {d.status === 'failed' && d.error && (
                        <span className="mt-1 block pl-6 text-xs text-destructive">{d.error}</span>
                      )}
                    </TableCell>
                    <TableCell className="py-3 text-right align-top">{d.page_count ?? '—'}</TableCell>
                    <TableCell className="hidden py-3 align-top text-muted-foreground sm:table-cell">
                      {new Date(d.created_at).toLocaleString(undefined, ADDED_FORMAT)}
                    </TableCell>
                    <TableCell className="py-3 align-top">
                      <span className={cn('rounded-full px-2 py-0.5 text-[11px]', s.pill)}>{s.label}</span>
                    </TableCell>
                    <TableCell className="py-2 text-right align-top">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        aria-label={`Delete ${d.filename}`}
                        onClick={() => setDeleting(d)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <p className="text-[13px] text-muted-foreground tabular-nums">
            Questions search the {ready} ready {ready === 1 ? 'document' : 'documents'}.
            {pending > 0 && ` ${pending} still reading.`}
          </p>
        </>
      )}
      <ConfirmDelete
        name={deleting?.filename ?? null}
        description={DELETE_DESCRIPTION}
        onConfirm={() => deleting && void remove(deleting)}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}

const RING_RADIUS = 15
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/** Upload progress as a ring; an empty ring while queued, a full one while the server reads the pages. */
function Ring({ fraction, name }: { fraction: number | null; name: string }) {
  const value = fraction ?? 0
  return (
    <svg
      viewBox="0 0 36 36"
      className="size-9 shrink-0 -rotate-90"
      role="progressbar"
      aria-label={`Uploading ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      <circle cx="18" cy="18" r={RING_RADIUS} fill="none" stroke="var(--border)" strokeWidth="3" />
      <circle
        cx="18"
        cy="18"
        r={RING_RADIUS}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - value)}
        className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-300"
      />
    </svg>
  )
}
