import { useState, type ReactNode } from 'react'
import type { Muscle } from '../db/types'
import { muscleLabel, tierOf, tiersInUse } from '../lib/muscles'
import { useSettings } from '../db/hooks'
import { fmtNum } from '../lib/format'
import type { MuscleSets } from '../lib/training'

// Binned sequential ramp (one hue). On the dark surface more volume = brighter.
const BINS: { min: number; color: string; label: string }[] = [
  { min: 12, color: '#9ec5f4', label: '12+' },
  { min: 9, color: '#6da7ec', label: '9' },
  { min: 6, color: '#3987e5', label: '6' },
  { min: 3, color: '#256abf', label: '3' },
  { min: 0.01, color: '#184f95', label: '<3' },
]
const EMPTY = '#26262d'
const BODY = '#18181c'
const OUTLINE = '#34343c'

export const binColor = (v: number) => (v <= 0 ? EMPTY : (BINS.find((b) => v >= b.min) ?? BINS.at(-1)!).color)

type Shape = { m: Muscle; d: string }

// Left half of each view (x < 100); mirrored for the right side.
const FRONT: Shape[] = [
  { m: 'upper_traps', d: 'M93 55 C88 62 80 66 72 69 L84 72 C89 68 92 63 93 55 Z' },
  { m: 'side_delts', d: 'M70 70 C60 70 53 78 52 92 C52 98 54 103 56 106 C57 96 60 86 66 80 Z' },
  { m: 'front_delts', d: 'M71 71 C64 78 60 88 58 104 C64 104 70 98 73 90 C75 84 76 77 76 73 Z' },
  { m: 'chest', d: 'M98 74 L78 74 C74 82 72 94 74 104 C82 112 92 112 98 108 Z' },
  { m: 'biceps', d: 'M56 108 C52 118 51 130 53 142 C57 146 63 144 65 138 C67 126 66 114 62 106 Z' },
  { m: 'brachialis', d: 'M51 128 C49 136 49 142 51 148 C53 150 55 150 56 146 C54 140 53 134 51 128 Z' },
  { m: 'forearms', d: 'M50 150 C45 162 43 178 44 192 C47 196 52 196 54 192 C58 178 60 164 60 150 C57 148 53 148 50 150 Z' },
  { m: 'abs', d: 'M98 112 L88 112 C87 130 87 150 88 172 C91 178 95 180 98 180 Z' },
  { m: 'obliques', d: 'M86 112 L76 108 C74 124 75 144 78 162 C81 168 84 172 86 172 C85 152 85 132 86 112 Z' },
  { m: 'quads', d: 'M76 206 C70 228 70 262 76 290 C82 298 92 296 94 288 C96 262 96 236 94 214 C88 210 82 208 76 206 Z' },
  { m: 'adductors', d: 'M98 206 L95 214 C97 236 97 256 95 272 C97 268 99 252 99 230 Z' },
]

const BACK: Shape[] = [
  { m: 'upper_traps', d: 'M100 52 L93 56 C88 64 80 68 72 70 C82 76 92 86 100 98 Z' },
  { m: 'side_delts', d: 'M70 70 C60 70 53 78 52 92 C52 98 54 103 56 106 C57 96 60 86 66 80 Z' },
  { m: 'rear_delts', d: 'M71 71 C64 78 60 88 58 104 C64 104 71 98 75 90 C78 84 78 77 76 73 Z' },
  { m: 'rotator_cuff', d: 'M79 82 C76 90 77 100 82 106 C88 106 92 100 92 92 C89 86 84 82 79 82 Z' },
  { m: 'upper_back', d: 'M100 100 L93 92 C92 102 92 114 95 124 L100 130 Z' },
  { m: 'lats', d: 'M78 108 C75 124 78 142 86 160 C90 158 94 152 96 146 C92 134 91 120 92 108 C88 112 82 112 78 108 Z' },
  { m: 'lower_back', d: 'M100 134 L95 130 C94 146 94 162 96 176 L100 180 Z' },
  { m: 'triceps', d: 'M56 108 C52 118 51 130 53 144 C57 148 63 146 65 140 C67 128 66 114 62 106 Z' },
  { m: 'forearms', d: 'M50 150 C45 162 43 178 44 192 C47 196 52 196 54 192 C58 178 60 164 60 150 C57 148 53 148 50 150 Z' },
  { m: 'glutes', d: 'M98 184 L80 182 C74 192 74 206 80 214 C88 218 96 216 98 212 Z' },
  { m: 'hamstrings', d: 'M78 220 C73 240 73 266 78 290 C84 296 92 294 94 286 C96 264 96 240 95 222 C89 220 83 220 78 220 Z' },
]

/** Neutral body silhouette (left half; mirrored). */
const SILHOUETTE_HALF =
  'M100 48 C96 48 93 50 93 55 C88 63 78 67 70 69 C58 70 50 80 50 94 C49 112 50 128 49 144 C46 160 42 176 42 192 C43 202 46 208 48 212 C52 212 54 206 54 198 C58 182 62 166 63 150 C66 134 68 120 70 110 C72 126 74 146 76 166 C76 178 74 190 72 204 C68 232 68 262 74 292 C74 316 74 340 78 372 C80 386 82 398 86 404 L96 404 C96 384 96 360 97 336 C98 312 99 290 99 268 L100 236 Z'

function Figure({ shapes, values, active, onPick, label }: { shapes: Shape[]; values: MuscleSets; active: Muscle | null; onPick: (m: Muscle) => void; label: string }) {
  const paths = (mirror: boolean) =>
    shapes.map((s) => (
      <path
        key={`${s.m}-${mirror ? 'r' : 'l'}`}
        d={s.d}
        transform={mirror ? 'translate(200 0) scale(-1 1)' : undefined}
        fill={binColor(values[s.m])}
        stroke={active === s.m ? '#f4f4f5' : BODY}
        strokeWidth={active === s.m ? 1.6 : 1.2}
        strokeLinejoin="round"
        onClick={() => onPick(s.m)}
        className="cursor-pointer"
      >
        <title>{`${muscleLabel(s.m)}: ${fmtNum(values[s.m])} sets`}</title>
      </path>
    ))
  return (
    <figure className="flex-1">
      <svg viewBox="30 18 140 392" className="mx-auto block h-72 w-full" role="img" aria-label={`${label} muscle map`}>
        <circle cx="100" cy="33" r="15" fill={BODY} stroke={OUTLINE} />
        <path d={SILHOUETTE_HALF} fill={BODY} stroke={OUTLINE} />
        <path d={SILHOUETTE_HALF} transform="translate(200 0) scale(-1 1)" fill={BODY} stroke={OUTLINE} />
        {/* hide the seam where the mirrored halves meet */}
        <rect x="99" y="49" width="2" height="352" fill={BODY} />
        {paths(false)}
        {paths(true)}
      </svg>
      <figcaption className="text-center text-[11px] uppercase tracking-wide text-muted">{label}</figcaption>
    </figure>
  )
}

export function MuscleMap({ values, footer }: { values: MuscleSets; footer?: ReactNode }) {
  const [active, setActive] = useState<Muscle | null>(null)
  const settings = useSettings()
  const multiTier = tiersInUse(settings.muscleTiers).length > 1
  const tier = active ? tierOf(active, settings.muscleTiers) : null
  return (
    <div>
      <div className="flex gap-2">
        <Figure shapes={FRONT} values={values} active={active} onPick={setActive} label="Front" />
        <Figure shapes={BACK} values={values} active={active} onPick={setActive} label="Back" />
      </div>
      <div className="mt-2 h-5 text-center text-sm">
        {active ? (
          <>
            <span className="font-semibold">{muscleLabel(active)}</span>
            <span className="text-muted">
              {' '}
              · {fmtNum(values[active])} sets{multiTier ? (tier ? ` · Tier ${tier}` : ' · not tiered') : ''}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted">Tap a muscle for its set count</span>
        )}
      </div>
      <div className="mt-2 flex items-center justify-center gap-1 text-[10px] text-muted" aria-label="Legend: sets per week">
        <span className="mr-1">Sets/wk</span>
        <span className="inline-block h-3 w-5 rounded-sm" style={{ background: EMPTY }} />
        <span className="mr-1">0</span>
        {[...BINS].reverse().map((b) => (
          <span key={b.label} className="flex items-center gap-1">
            <span className="inline-block h-3 w-5 rounded-sm" style={{ background: b.color }} />
            <span className="mr-1">{b.label}</span>
          </span>
        ))}
      </div>
      {footer}
    </div>
  )
}
