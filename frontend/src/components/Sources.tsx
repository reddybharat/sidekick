import { cn } from 'cn'
import { FileText, Globe } from 'lucide-react'
import { skillLabel, type Turn } from '@/components/Chat'
import type { LibraryDocument } from '@/lib/api'
import { parseCitations, parseWebLinks, type WebLink } from '@/lib/citations'

// Up to NUMBERED_PAGES each page is a numbered tile; up to MAX_PAGE_STRIP a thin tick; beyond that only the cited page numbers.
const NUMBERED_PAGES = 12
const MAX_PAGE_STRIP = 60
const CARD = 'rounded-2xl border bg-card p-4'
const LABEL = 'mb-2 text-[10px] tracking-[0.12em] text-muted-foreground uppercase'

interface Cited {
  pages: Set<number>
  count: number
}

interface Props {
  turns: Turn[]
  documents: LibraryDocument[]
}

export function Sources({ turns, documents }: Props) {
  const cited = new Map<string, Cited>()
  const web = new Map<string, WebLink>()
  const used = new Map<string, number>()
  for (const t of turns) {
    if (t.role !== 'assistant') continue
    for (const c of parseCitations(t.text)) {
      const entry = cited.get(c.filename) ?? { pages: new Set<number>(), count: 0 }
      for (const p of c.pages) entry.pages.add(p)
      entry.count += 1
      cited.set(c.filename, entry)
    }
    for (const link of parseWebLinks(t.text)) if (!web.has(link.url)) web.set(link.url, link)
    for (const s of t.skills) used.set(s, (used.get(s) ?? 0) + 1)
  }
  const pageCounts = new Map(documents.map((d) => [d.filename, d.page_count]))
  const uncited = documents.filter((d) => d.status === 'ready' && !cited.has(d.filename))

  return (
    <aside className="flex min-h-0 w-full flex-col gap-3 overflow-y-auto" aria-label="This session">
      <section className={CARD}>
        <h2 className={LABEL}>Used so far</h2>
        {used.size === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {[...used].map(([skill, n]) => (
              <li key={skill} className="flex items-center justify-between gap-2" title={skill}>
                {skillLabel(skill)}
                <span className="rounded-md bg-accent px-1.5 text-xs text-primary-ink tabular-nums">{n}×</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={cn(CARD, 'flex flex-col gap-4')}>
        <h2 className={cn(LABEL, 'mb-0')}>Sources</h2>
        {cited.size === 0 && web.size === 0 && (
          <p className="text-sm text-muted-foreground">
            No sources yet. Pages and links appear here as answers cite them.
          </p>
        )}
        {[...cited].map(([filename, c]) => (
          <Source key={filename} filename={filename} pageCount={pageCounts.get(filename) ?? null} cited={c} />
        ))}
        {web.size > 0 && (
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5 text-sm font-bold">
              <Globe className="size-3.5" aria-hidden="true" /> The web
            </span>
            {[...web.values()].map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="block rounded-lg px-2 py-1.5 text-sm outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="line-clamp-2">{l.title}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{l.url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0]}</span>
              </a>
            ))}
          </div>
        )}
        {uncited.length > 0 && (
          <div className="flex flex-col gap-1.5 border-t pt-4">
            <span className="text-xs text-muted-foreground">Also in your library</span>
            {uncited.map((d) => (
              <div key={d.id} className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="truncate" title={d.filename}>
                  {d.filename}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{d.page_count ?? '—'} pp.</span>
              </div>
            ))}
          </div>
        )}
        <p className="border-t pt-3 text-xs text-muted-foreground">
          Every question searches all ready documents in your library.
        </p>
      </section>
    </aside>
  )
}

function Source({
  filename,
  pageCount,
  cited,
}: {
  filename: string
  pageCount: number | null
  cited: Cited
}) {
  const pages = [...cited.pages].sort((a, b) => a - b)
  const strip = pageCount !== null && pageCount <= MAX_PAGE_STRIP
  const numbered = strip && pageCount <= NUMBERED_PAGES
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-bold" title={filename}>
          <FileText className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{filename}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {pageCount === null ? 'not in library' : `${pageCount} pages`}
        </span>
      </div>
      {strip && (
        <div
          className="flex flex-wrap gap-0.75"
          role="img"
          aria-label={`${pageCount} pages${pages.length ? `, cited: ${pages.join(', ')}` : ''}`}
        >
          {Array.from({ length: pageCount }, (_, i) => i + 1).map((p) => (
            <span
              key={p}
              className={cn(
                'rounded-sm border border-input bg-background text-[10px] text-muted-foreground tabular-nums',
                numbered ? 'flex h-7 w-5.5 items-end justify-center pb-0.5' : 'h-5.5 w-2.25',
                cited.pages.has(p) && 'border-primary bg-primary font-bold text-primary-foreground',
              )}
            >
              {numbered && p}
            </span>
          ))}
        </div>
      )}
      <p className="text-[12.5px] text-muted-foreground tabular-nums">
        Cited {cited.count} {cited.count === 1 ? 'time' : 'times'} · {pages.length === 1 ? 'p.' : 'pp.'}{' '}
        {pages.join(', ')}
      </p>
    </div>
  )
}
