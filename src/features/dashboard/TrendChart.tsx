import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatTHB, signedTHB } from '../../core/money'
import { monthLabel } from '../../core/period'

const compact = new Intl.NumberFormat('th-TH', { notation: 'compact', maximumFractionDigits: 1 })
const ACCENT = '#b45309'

interface Point { period: string; total_satang: number }

/** Total-asset trend (app.js trendChart); the selected month's dot is filled and larger. */
export default function TrendChart({ data, selected }: { data: Point[]; selected: string | null }) {
  const rows = data.map((r, i) => ({
    ...r,
    baht: r.total_satang / 100,
    change: i ? r.total_satang - data[i - 1].total_satang : null,
  }))
  return (
    <div role="img" aria-label="แนวโน้มสินทรัพย์รวม" className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#e7e5e4" vertical={false} />
          <XAxis dataKey="period" tickFormatter={(p: string) => monthLabel(p)} tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis domain={['auto', 'auto']} width={48} tick={{ fontSize: 11 }} tickFormatter={(v: number) => compact.format(v)} />
          <Tooltip
            formatter={(_v, _n, item) => {
              const p = item.payload as (typeof rows)[number]
              return [`฿${formatTHB(p.total_satang)}${p.change === null ? '' : ` (${signedTHB(p.change)})`}`, 'รวม']
            }}
            labelFormatter={(p: string) => monthLabel(p, 'long')}
          />
          <Line
            type="linear" dataKey="baht" stroke={ACCENT} strokeWidth={2.2} isAnimationActive={false}
            dot={(p: { cx?: number; cy?: number; payload: Point; index?: number }) => {
              const sel = p.payload.period === selected
              return (
                <circle key={p.payload.period} cx={p.cx} cy={p.cy} r={sel ? 5.5 : 3.5} fill={sel ? ACCENT : '#fff'}
                  stroke={ACCENT} strokeWidth={2} data-selected={sel || undefined} />
              )
            }}
            activeDot={{ r: 6 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
