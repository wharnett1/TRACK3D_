import type { ReactNode } from 'react'
import { format } from 'date-fns'
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'
import type { JointDef, JointFlags, SessionType, Unit } from '../db/types'
import { jointShort } from '../lib/muscles'
import { fmtNum } from '../lib/format'

// Validated categorical slots for the dark surface (dataviz reference palette).
export const SERIES = ['#3987e5', '#d95926', '#199e70'] as const
// Status palette for joint flags; always drawn with the number as a label.
export const STATUS = { 1: '#fab219', 2: '#ec835a', 3: '#d03b3b' } as const

const AXIS = { stroke: '#2a2a31', tick: { fill: '#8b8b96', fontSize: 11 }, tickLine: false }
const DAY = 86_400_000

export function timeDomain(ts: number[]): [number, number] {
  if (!ts.length) return [Date.now() - 7 * DAY, Date.now()]
  const min = Math.min(...ts)
  const max = Math.max(...ts)
  const pad = Math.max(DAY, (max - min) * 0.04)
  return [min - pad, max + pad]
}

const tickDate = (t: number) => format(t, 'MMM d')

function TooltipBox({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs shadow-lg">{children}</div>
}

function LegendItem({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <svg width="18" height="8" aria-hidden>
        <line x1="1" y1="4" x2="17" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '4 3' : undefined} strokeLinecap="round" />
      </svg>
      {label}
    </span>
  )
}

// ---------------------------------------------------------------- exercise progress

export interface ProgressPoint {
  t: number
  date: string
  type: SessionType
  deload: boolean
  top: number
  topReps: number
  e1rm: number
  volume: number
  sets: string
  joints: JointFlags
  recovery?: number | null
}

export function ExerciseProgressChart({
  points,
  metric,
  unit,
  domain,
}: {
  points: ProgressPoint[]
  metric: 'e1rm' | 'volume'
  unit: Unit
  domain: [number, number]
}) {
  const u = unit === 'plate' ? '' : ` ${unit}`
  const lines =
    metric === 'e1rm'
      ? [
          { key: 'top', color: SERIES[0], label: 'Top-set weight', dashed: false },
          { key: 'e1rm', color: SERIES[1], label: 'Estimated 1RM', dashed: true },
        ]
      : [{ key: 'volume', color: SERIES[0], label: `Total volume (${unit === 'plate' ? 'plate' : unit} × reps)`, dashed: false }]
  // Pad the y-range so lines never sit on the chart edge.
  const vals = points.flatMap((p) => lines.map((l) => p[l.key as 'top' | 'e1rm' | 'volume']))
  const lo = vals.length ? Math.min(...vals) : 0
  const hi = vals.length ? Math.max(...vals) : 1
  const pad = Math.max((hi - lo) * 0.12, hi * 0.04, 1)
  const yDomain: [number, number] = [Math.max(0, Math.floor(lo - pad)), Math.ceil(hi + pad)]
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-3">
        {lines.length > 1 ? lines.map((l) => <LegendItem key={l.key} color={l.color} label={l.label} dashed={l.dashed} />) : <span className="text-xs text-muted">{lines[0].label}</span>}
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="#2a2a31" strokeDasharray="0" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={domain} tickFormatter={tickDate} {...AXIS} minTickGap={24} />
            <YAxis {...AXIS} width={48} domain={yDomain} allowDecimals={false} tickFormatter={(v) => fmtNum(Number(v))} />
            <Tooltip
              cursor={{ stroke: '#8b8b96', strokeWidth: 1 }}
              content={({ active, payload }) => {
                const p = active && payload?.[0]?.payload as ProgressPoint | undefined
                if (!p) return null
                return (
                  <TooltipBox>
                    <div className="mb-1 font-semibold text-ink">
                      {format(p.t, 'EEE MMM d')} · {p.type}
                      {p.deload && ' · deload'}
                    </div>
                    <div className="tabular text-ink/90">{p.sets}</div>
                    <div className="tabular text-muted">
                      Top {fmtNum(p.top)}
                      {u} × {p.topReps} · e1RM {fmtNum(p.e1rm)} · vol {fmtNum(p.volume)}
                    </div>
                    {p.recovery != null && <div className="tabular text-muted">WHOOP recovery {Math.round(p.recovery)}%</div>}
                  </TooltipBox>
                )
              }}
            />
            {lines.map((l) => (
              <Line
                key={l.key}
                dataKey={l.key}
                stroke={l.color}
                strokeWidth={2}
                strokeDasharray={l.dashed ? '5 4' : undefined}
                dot={{ r: 4, fill: l.color, stroke: '#141417', strokeWidth: 2 }}
                activeDot={{ r: 6, stroke: '#141417', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/** Joint flags as a strip aligned to the same time axis as the chart above. */
export function JointStrip({ points, domain, joints }: { points: { t: number; joints: JointFlags }[]; domain: [number, number]; joints: JointDef[] }) {
  const rows = joints.map((j, i) => ({
    key: j.id,
    label: j.label,
    short: jointShort(j.label),
    y: joints.length - i,
    data: points.filter((p) => (p.joints[j.id] ?? 0) > 0).map((p) => ({ t: p.t, y: joints.length - i, v: p.joints[j.id]! })),
  }))
  if (!rows.some((r) => r.data.length)) return <div className="px-1 text-xs text-muted">No joint flags recorded in this range.</div>
  // Smaller dots when sessions are dense so neighbours don't overlap.
  const dotR = points.length > 30 ? 5.5 : points.length > 15 ? 6.5 : 8
  return (
    <div className="h-20">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
          <XAxis dataKey="t" type="number" scale="time" domain={domain} hide />
          <YAxis
            dataKey="y"
            type="number"
            domain={[0.5, joints.length + 0.5]}
            ticks={rows.map((r) => r.y)}
            tickFormatter={(y) => rows.find((r) => r.y === y)?.short ?? ''}
            {...AXIS}
            width={48}
          />
          <ZAxis range={[160, 160]} />
          <Tooltip
            cursor={false}
            content={({ active, payload }) => {
              const p = active && (payload?.[0]?.payload as { t: number; y: number; v: number } | undefined)
              if (!p) return null
              const j = rows.find((r) => r.y === p.y)
              return (
                <TooltipBox>
                  {format(p.t, 'MMM d')} · {j?.label} {p.v}/3
                </TooltipBox>
              )
            }}
          />
          {rows.map((r) => (
            <Scatter
              key={r.key}
              data={r.data}
              isAnimationActive={false}
              shape={(props: { cx?: number; cy?: number; payload?: { v: number } }) => {
                const v = (props.payload?.v ?? 1) as 1 | 2 | 3
                return (
                  <g>
                    <circle cx={props.cx} cy={props.cy} r={dotR} fill={STATUS[v]} stroke="#141417" strokeWidth={1.5} />
                    <text x={props.cx} y={(props.cy ?? 0) + dotR * 0.42} textAnchor="middle" fontSize={dotR * 1.25} fontWeight={700} fill="#141417">
                      {v}
                    </text>
                  </g>
                )
              }}
            />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  )
}

// ---------------------------------------------------------------- bodyweight

export function BodyweightChart({
  daily,
  weekly,
  unit,
  domain,
}: {
  daily: { t: number; w: number }[]
  weekly: { t: number; w: number; n: number }[]
  unit: string
  domain: [number, number]
}) {
  const ws = daily.map((d) => d.w)
  const yDomain: [number, number] = ws.length ? [Math.floor(Math.min(...ws) - 0.5), Math.ceil(Math.max(...ws) + 0.5)] : [0, 1]
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-muted">
          <svg width="10" height="10" aria-hidden>
            <circle cx="5" cy="5" r="4" fill={SERIES[0]} />
          </svg>
          Daily weigh-in
        </span>
        <LegendItem color={SERIES[1]} label="Weekly average" />
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="#2a2a31" vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={domain} tickFormatter={tickDate} {...AXIS} minTickGap={24} allowDuplicatedCategory={false} />
            <YAxis dataKey="w" {...AXIS} width={48} domain={yDomain} allowDecimals={false} tickFormatter={(v) => fmtNum(Math.round(Number(v) * 10) / 10)} />
            <Tooltip
              cursor={{ stroke: '#8b8b96', strokeWidth: 1 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const p = payload[0].payload as { t: number; w: number; n?: number }
                return (
                  <TooltipBox>
                    <div className="font-semibold text-ink">{p.n != null ? `Week of ${format(p.t - 3 * DAY, 'MMM d')}` : format(p.t, 'EEE MMM d')}</div>
                    <div className="tabular text-muted">
                      {p.n != null ? `Avg ${fmtNum(p.w)} ${unit} (${p.n} weigh-in${p.n === 1 ? '' : 's'})` : `${fmtNum(p.w)} ${unit}`}
                    </div>
                  </TooltipBox>
                )
              }}
            />
            <Scatter data={daily} dataKey="w" fill={SERIES[0]} isAnimationActive={false} shape={(p: { cx?: number; cy?: number }) => <circle cx={p.cx} cy={p.cy} r={4} fill={SERIES[0]} stroke="#141417" strokeWidth={2} />} />
            <Line data={weekly} dataKey="w" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 4, fill: SERIES[1], stroke: '#141417', strokeWidth: 2 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
