import { useMemo, useState } from 'react'
import { addDays, parseISO } from 'date-fns'
import { Badge, Button, Card, ConfirmSheet, Empty, Page, SectionTitle, Segmented, Stepper } from '../components/ui'
import { BodyweightChart, timeDomain } from '../components/charts'
import { useBodyweights, useSettings } from '../db/hooks'
import { deleteBodyweight, saveBodyweight } from '../db/actions'
import { addDaysISO, fmtLong, fmtShort, todayISO } from '../lib/dates'
import { fmtNum } from '../lib/format'
import { convertBody, weeklyAverages, weighInStatus, WEIGH_INS_PER_WEEK } from '../lib/bodyweight'

type Range = 30 | 90 | 365 | 0

export default function Bodyweight() {
  const settings = useSettings()
  const entries = useBodyweights()
  const unit = settings.bodyweightUnit
  const today = todayISO()
  const latest = entries?.at(-1)
  const [date, setDate] = useState(today)
  const existing = entries?.find((e) => e.date === date)
  const [weight, setWeight] = useState<number | null>(null)
  const shownWeight = weight ?? (existing ? convertBody(existing.weight, existing.unit, unit) : latest ? convertBody(latest.weight, latest.unit, unit) : null)
  const [range, setRange] = useState<Range>(90)
  const [saved, setSaved] = useState(false)
  const [del, setDel] = useState<string | null>(null)

  const status = weighInStatus(entries ?? [], today, settings.weekStartsOn)
  const from = range ? addDaysISO(today, -range) : '0000-00-00'
  const inRange = (entries ?? []).filter((e) => e.date >= from)
  const weekly = useMemo(() => weeklyAverages(inRange, settings.weekStartsOn, unit), [inRange, settings.weekStartsOn, unit])
  const daily = inRange.map((e) => ({ t: parseISO(e.date).getTime() + 12 * 3600_000, w: Math.round(convertBody(e.weight, e.unit, unit) * 10) / 10 }))
  const weeklyPts = weekly.map((w) => ({ t: addDays(parseISO(w.weekStart), 3).getTime() + 12 * 3600_000, w: w.avg, n: w.n }))
  const domain = timeDomain(daily.map((d) => d.t))

  const lastTwo = weekly.slice(-2)
  const trend = lastTwo.length === 2 ? Math.round((lastTwo[1].avg - lastTwo[0].avg) * 10) / 10 : null

  const save = async () => {
    if (shownWeight == null || !(shownWeight > 0)) return
    await saveBodyweight(date, Math.round(shownWeight * 10) / 10, unit)
    setWeight(null)
    setSaved(true)
    setTimeout(() => setSaved(false), 1500)
  }

  return (
    <Page title="Bodyweight" subtitle={`${status.count}/${WEIGH_INS_PER_WEEK} weigh-ins this week`}>
      {status.nudge && (
        <Card className="border-warn/50 bg-warn/5 p-4 text-sm">
          <div className="font-semibold text-warn">Weigh in {status.needed} more time{status.needed === 1 ? '' : 's'} this week</div>
          <div className="text-muted">The week ends in {status.daysLeft} day{status.daysLeft === 1 ? '' : 's'}. Three weigh-ins make the weekly average meaningful.</div>
        </Card>
      )}

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">{existing ? 'Update weigh-in' : 'Log weigh-in'}</div>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => {
              setDate(e.target.value || today)
              setWeight(null)
            }}
            className="rounded-lg border border-line bg-bg px-2 py-1 text-sm"
            aria-label="Weigh-in date"
          />
        </div>
        <Stepper label={`Weight (${unit})`} value={shownWeight} onChange={setWeight} step={0.2} decimal />
        <Button variant="primary" size="lg" className="w-full" onClick={save} disabled={shownWeight == null}>
          {saved ? '✓ Saved' : existing ? `Update ${fmtShort(date)}` : date === today ? 'Log today' : `Log ${fmtShort(date)}`}
        </Button>
      </Card>

      <Card className="space-y-3 p-3">
        <div className="flex items-end justify-between gap-2 px-1">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-muted">This week's average</div>
            <div className="tabular text-2xl font-bold">
              {weekly.at(-1) ? fmtNum(weekly.at(-1)!.avg) : '—'} <span className="text-sm font-normal text-muted">{unit}</span>
            </div>
          </div>
          {trend != null && (
            <div className={`tabular text-sm ${trend > 0 ? 'text-accent' : trend < 0 ? 'text-warn' : 'text-muted'}`}>
              {trend > 0 ? '▲ +' : trend < 0 ? '▼ ' : ''}
              {fmtNum(trend)} {unit} vs last week
            </div>
          )}
        </div>
        <Segmented
          size="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: 30 as Range, label: '1M' },
            { value: 90 as Range, label: '3M' },
            { value: 365 as Range, label: '1Y' },
            { value: 0 as Range, label: 'All' },
          ]}
        />
        {daily.length ? <BodyweightChart daily={daily} weekly={weeklyPts} unit={unit} domain={domain} /> : <Empty>No weigh-ins in this range.</Empty>}
      </Card>

      {weekly.length > 0 && (
        <>
          <SectionTitle>Weekly averages</SectionTitle>
          <Card className="divide-y divide-line">
            {[...weekly].reverse().slice(0, 12).map((w, i, arr) => {
              const prev = arr[i + 1]
              const d = prev ? Math.round((w.avg - prev.avg) * 10) / 10 : null
              return (
                <div key={w.weekStart} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="flex-1">Week of {fmtShort(w.weekStart)}</span>
                  {w.n < WEIGH_INS_PER_WEEK && <Badge tone="warn">{w.n} weigh-in{w.n === 1 ? '' : 's'}</Badge>}
                  <span className="tabular w-20 text-right font-semibold">
                    {fmtNum(w.avg)} {unit}
                  </span>
                  <span className="tabular w-12 text-right text-xs text-muted">{d == null ? '' : `${d > 0 ? '+' : ''}${fmtNum(d)}`}</span>
                </div>
              )
            })}
          </Card>
        </>
      )}

      {entries && entries.length > 0 && (
        <>
          <SectionTitle>Entries</SectionTitle>
          <Card className="divide-y divide-line">
            {[...entries].reverse().slice(0, 60).map((e) => (
              <div key={e.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <button className="flex-1 text-left" onClick={() => setDate(e.date)}>
                  {fmtLong(e.date)}
                </button>
                <span className="tabular font-semibold">
                  {fmtNum(Math.round(convertBody(e.weight, e.unit, unit) * 10) / 10)} {unit}
                </span>
                <button aria-label={`Delete ${e.date}`} className="h-8 w-8 rounded-full text-muted active:bg-surface-2" onClick={() => setDel(e.id)}>
                  ×
                </button>
              </div>
            ))}
          </Card>
        </>
      )}

      <ConfirmSheet
        open={!!del}
        onClose={() => setDel(null)}
        title="Delete weigh-in?"
        message="This entry will be removed from the chart and weekly average."
        actions={[{ label: 'Delete', variant: 'danger', onClick: () => deleteBodyweight(del!) }]}
      />
    </Page>
  )
}
