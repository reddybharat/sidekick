import { motion } from 'motion/react'
import { type MouseEvent, useEffect, useRef } from 'react'
import ClickSpark from '@/components/ClickSpark'
import LetterGlitch from '@/components/LetterGlitch'
import VariableProximity from '@/components/VariableProximity'

// The canvas components take colours, not CSS variables: index.css :root values.
const BONE = '#F2F1EC'
const INK = '#1D1D1F'
const VOLT = '#2F5BFF'
// INK mixed into BONE at 16% and 30%.
const GLITCH_COLORS = ['#D0CFCB', '#B2B1AE', VOLT]

const WORDMARK_SIZE = 'clamp(72px, 19vw, 280px)'
// TeX Gyre Heros Cn is static (no variable axes), so the wordmark reacts by colour, scale and lift.
const WORDMARK_SCALE = 1.14
const WORDMARK_LIFT = 0.06
const PROXIMITY_RADIUS = 240

const POP = { type: 'spring', stiffness: 420, damping: 24 } as const
const POP_PANEL_DELAY_S = 0.25
const POP_ITEM_DELAY_S = 0.35
const POP_STAGGER_S = 0.06

/** Every example is answerable by the current skills (weather is current conditions only). */
export const QUESTIONS = [
  { tag: 'Weather', q: 'Do I need an umbrella in Pune today?' },
  { tag: 'The web', q: "What's new in Python this month?" },
  { tag: 'Your documents', q: 'What does my lease say about pets?' },
  { tag: 'Two skills', q: "Weather in Tokyo right now, and what's on there this week?" },
  { tag: 'Just chat', q: 'Morning! What can you help with?' },
]

export type Start = (x: number, y: number, question?: string) => void

/** Where a click happened; keyboard clicks report 0,0, so they start from the centre. */
function clickPoint(e: MouseEvent): [number, number] {
  return e.detail === 0 ? [innerWidth / 2, innerHeight / 2] : [e.clientX, e.clientY]
}

export function Landing({ leaving, onStart }: { leaving: boolean; onStart: Start }) {
  const hero = useRef<HTMLElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && document.activeElement === document.body) onStart(innerWidth / 2, innerHeight / 2)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onStart])

  return (
    <div className="fixed inset-0 z-50" inert={leaving}>
      <ClickSpark sparkColor={VOLT} sparkCount={10} sparkRadius={26} sparkSize={12}>
      <main
        ref={hero}
        aria-label="Sidekick"
        onClick={(e) => onStart(...clickPoint(e))}
        className="relative flex h-full w-full cursor-pointer flex-col overflow-y-auto bg-background select-none motion-safe:transition-[transform,opacity] motion-safe:duration-850 motion-safe:ease-[cubic-bezier(.16,1,.3,1)] md:block md:overflow-hidden"
        style={leaving ? { transform: 'scale(.96)', opacity: 0 } : undefined}
      >
        <div className="absolute inset-0" aria-hidden="true">
          <LetterGlitch
            glitchColors={GLITCH_COLORS}
            backgroundColor={BONE}
            lightMode
            centerFade={0.9}
            baseOpacity={0.35}
          />
        </div>
        <div className="pointer-events-none relative z-10 flex min-h-[70svh] shrink-0 flex-col items-center justify-center px-6 pt-12 pb-8 md:h-full md:pb-16">
          <h1 className="pointer-events-auto text-center">
            <VariableProximity
              label="Sidekick"
              containerRef={hero}
              fromFontVariationSettings=""
              toFontVariationSettings=""
              scale={WORDMARK_SCALE}
              lift={WORDMARK_LIFT}
              radius={PROXIMITY_RADIUS}
              falloff="linear"
              fromColor={INK}
              toColor={VOLT}
              fontSize={WORDMARK_SIZE}
              style={{ fontFamily: 'var(--font-wordmark)', fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' }}
            />
          </h1>
          <div className="mt-8 flex flex-col items-center gap-2">
            <button
              type="button"
              className="pointer-events-auto rounded-lg px-4 py-1 text-2xl font-bold text-primary-ink outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="pointer-coarse:hidden">Click anywhere to start →</span>
              <span className="hidden pointer-coarse:inline">Tap anywhere to start →</span>
            </button>
            <span className="text-xs text-muted-foreground pointer-coarse:hidden">or press Enter</span>
          </div>
          <p className="mt-5 max-w-[46ch] text-center text-muted-foreground">
            A personal assistant that answers from your documents, the web and live data, and shows where every
            answer came from.
          </p>
        </div>
        <Examples onStart={onStart} />
      </main>
      </ClickSpark>
    </div>
  )
}

function Examples({ onStart }: { onStart: Start }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ ...POP, delay: POP_PANEL_DELAY_S }}
      style={{ transformOrigin: 'bottom left' }}
      className="relative z-20 mx-4 mb-6 cursor-default rounded-2xl border bg-background/90 p-4 backdrop-blur-sm md:absolute md:bottom-8 md:left-8 md:m-0 md:w-[360px]"
      onClick={(e) => e.stopPropagation()}
    >
      <p className="mb-2 text-[10px] tracking-[0.12em] text-muted-foreground uppercase">Try asking</p>
      <ol aria-label="Example questions">
        {QUESTIONS.map((x, i) => (
          <motion.li
            key={x.q}
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ ...POP, delay: POP_ITEM_DELAY_S + i * POP_STAGGER_S }}
            style={{ transformOrigin: 'left center' }}
          >
            <button
              type="button"
              onClick={(e) => onStart(...clickPoint(e), x.q)}
              className="flex w-full items-baseline gap-3 rounded-lg px-1 py-1 text-left text-sm outline-none transition-colors hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="text-[11px] text-muted-foreground tabular-nums">0{i + 1}</span>
              {x.q}
            </button>
          </motion.li>
        ))}
      </ol>
    </motion.div>
  )
}
