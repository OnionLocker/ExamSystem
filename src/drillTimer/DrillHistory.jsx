import { useEffect, useState } from 'react';
import { History, TrendingDown } from 'lucide-react';
import { watchCloudStorage } from '../cloudStorage.js';
import { HISTORY_PREFIX, MODULES, MODULE_MAP, REASON_LABEL, fmt, loadHistory, segmentsOf, historyPoints } from './history.js';

const date = (timestamp, short = false) => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  ...(short ? {} : { year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
}).format(timestamp);
const runId = (run) => run.id || String(run.startAt);
const panel = 'rounded-[2rem] border border-[#e8d5b0] bg-white p-5 sm:p-6';
const selectStyle = 'max-w-full rounded-xl border border-[#e8d5b0] bg-[#fffdf8] px-3 py-2 text-sm font-bold text-[#1a1a1a]';

function TrendChart({ points, color, selected, onSelect, label }) {
  const width = 760;
  const height = 280;
  const left = 48;
  const right = width - 24;
  const top = 24;
  const bottom = height - 36;
  const max = Math.max(5, Math.ceil(Math.max(...points.map((p) => p.ms / 60000)) / 5) * 5);
  const coords = points.map((point, i) => ({
    ...point,
    x: points.length === 1 ? (left + right) / 2 : left + i / (points.length - 1) * (right - left),
    y: bottom - point.ms / 60000 / max * (bottom - top),
  }));
  const completed = coords.filter((p) => p.complete);
  const mean = completed.length ? completed.reduce((sum, p) => sum + p.ms, 0) / completed.length / 60000 : null;
  const ticks = new Set(Array.from({ length: Math.min(points.length, 6) }, (_, i) =>
    Math.round(i * (points.length - 1) / Math.max(1, Math.min(points.length, 6) - 1))));

  return (
    <div>
      <p className="mb-2 text-xs text-slate-500 sm:hidden">左右滑动查看完整曲线</p>
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[640px]" role="group" aria-label={`${label}历史用时曲线，单位分钟。可点击或用键盘选择场次。`}>
        {[0, 1, 2, 3, 4].map((step) => {
          const value = max * step / 4;
          const y = bottom - step / 4 * (bottom - top);
          return (
            <g key={step}>
              <line x1={left} y1={y} x2={right} y2={y} stroke="#e8d5b0" strokeDasharray="3 6" />
              <text x={left - 10} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b">{Number(value.toFixed(1))}</text>
            </g>
          );
        })}
        <text x={left} y={12} fontSize="11" fill="#64748b">分钟</text>
        {mean != null && (
          <line x1={left} y1={bottom - mean / max * (bottom - top)} x2={right} y2={bottom - mean / max * (bottom - top)} stroke={color} strokeOpacity="0.3" strokeDasharray="7 5">
            <title>已完成均时：{fmt(mean * 60000)}</title>
          </line>
        )}
        <polyline points={completed.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
        {coords.map((point, i) => {
          const chosen = runId(point.run) === selected;
          const pointColor = point.complete ? color : '#c2410c';
          const title = `${date(point.run.startAt)} · ${fmt(point.ms)} · ${point.complete ? '已完成' : '未完成'} · ${REASON_LABEL[point.run.reason]}`;
          return (
            <g key={runId(point.run)}>
              {chosen && <line x1={point.x} y1={top} x2={point.x} y2={bottom} stroke={color} strokeOpacity="0.2" />}
              <g role="button" tabIndex={0} aria-label={title} aria-pressed={chosen}
                className="cursor-pointer outline-none focus:stroke-[#1a1a1a] focus:stroke-2"
                onClick={() => onSelect(runId(point.run))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelect(runId(point.run));
                  }
                }}>
                <title>{title}</title>
                <circle cx={point.x} cy={point.y} r="14" fill="transparent" />
                {chosen && <circle cx={point.x} cy={point.y} r="10" fill={pointColor} fillOpacity="0.15" />}
                <circle cx={point.x} cy={point.y} r={chosen ? 5 : 4} stroke={pointColor} strokeWidth="2" fill={point.complete ? pointColor : '#fffdf8'} />
              </g>
              {ticks.has(i) && <text x={point.x} y={height - 10} textAnchor="middle" fontSize="11" fill="#64748b">{date(point.run.startAt, true)}</text>}
            </g>
          );
        })}
      </svg>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold text-slate-500">
        <span>● 已完成用时</span><span className="text-orange-700">○ 未完成用时</span><span>虚线：已完成均时</span>
        <span className="sm:ml-auto">按练习顺序排列 · 点选查看明细</span>
      </div>
    </div>
  );
}

function Distribution({ segments }) {
  const total = segments.reduce((sum, s) => sum + s.ms, 0);
  return (
    <div className="space-y-4">
      <div className="flex h-3 overflow-hidden rounded-full bg-black/5" aria-hidden="true">
        {segments.map((s) => <div key={s.id} style={{ width: `${total ? s.ms / total * 100 : 0}%`, backgroundColor: MODULE_MAP[s.id].color }} />)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {segments.map((s) => (
          <div key={s.id} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: MODULE_MAP[s.id].color }} />
            <span className="flex-1 font-bold">{MODULE_MAP[s.id].name}</span>
            {s.status === 'cut' && <span className="text-xs text-orange-700">未做完</span>}
            {s.status === 'pending' && <span className="text-xs text-slate-500">未开始</span>}
            <span className="font-black tabular-nums">{fmt(s.ms)}</span>
            <span className="w-10 text-right text-xs tabular-nums text-slate-500">{total ? (s.ms / total * 100).toFixed(0) : 0}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DrillHistory({ active }) {
  const [runs, setRuns] = useState(loadHistory);
  const [dimension, setDimension] = useState('full');
  const [limit, setLimit] = useState(10);
  const [completedOnly, setCompletedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    const reload = () => setRuns(loadHistory());
    window.addEventListener('drill-history-change', reload);
    const unwatch = active ? watchCloudStorage([HISTORY_PREFIX], reload) : () => {};
    return () => { unwatch(); window.removeEventListener('drill-history-change', reload); };
  }, [active]);

  const available = historyPoints(runs, dimension, 0).filter((p) => !completedOnly || p.complete);
  const points = limit ? available.slice(-limit) : available;
  const selected = points.find((p) => runId(p.run) === selectedId) || points.at(-1);
  const completed = points.filter((p) => p.complete);
  const total = points.reduce((sum, p) => sum + p.ms, 0);
  const mean = completed.length ? completed.reduce((sum, p) => sum + p.ms, 0) / completed.length : null;
  const latest = completed.at(-1);
  const previous = latest && completed.slice(0, -1).findLast((p) => dimension !== 'total'
    || [...p.run.seq].sort().join(',') === [...latest.run.seq].sort().join(','));
  const delta = previous ? latest.ms - previous.ms : null;
  const module = MODULE_MAP[dimension];
  const label = module?.name || (dimension === 'full' ? '全卷（五模块）' : '本场总用时');
  const color = module?.color || '#1a1a1a';
  const totals = MODULES.map((m) => ({ id: m.id, ms: points.reduce((sum, p) => sum + (segmentsOf(p.run, p.run.endAt).find((s) => s.id === m.id)?.ms || 0), 0) }));

  return (
    <section className="space-y-5 text-[#1a1a1a]" aria-label="刷题历史表现">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-5">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-black"><History size={22} />历史表现</h2>
          <p className="mt-1 text-xs font-bold text-slate-500">每场结束自动记录 · 全卷与单模块用时趋势</p>
        </div>
        <span className="text-xs font-bold text-slate-500">累计 {runs.length} 场 · {fmt(runs.reduce((sum, r) => sum + r.endAt - r.startAt, 0))}</span>
      </div>

      <div className={`${panel} space-y-5`}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1.5 text-xs font-bold text-slate-500">查看维度
            <select value={dimension} onChange={(event) => setDimension(event.target.value)} className={selectStyle}>
              <option value="full">全卷（五模块）</option>
              <option value="total">本场总用时（任意组合）</option>
              {MODULES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-xs font-bold text-slate-500">记录范围
            <select value={limit} onChange={(event) => setLimit(Number(event.target.value))} className={selectStyle}>
              <option value={10}>最近 10 场</option><option value={30}>最近 30 场</option><option value={0}>全部记录</option>
            </select>
          </label>
          <label className="flex items-center gap-2 py-2 text-sm font-bold sm:ml-auto">
            <input type="checkbox" checked={completedOnly} onChange={(event) => setCompletedOnly(event.target.checked)} className="accent-[#1a1a1a]" />
            仅看已完成
          </label>
        </div>

        {!points.length ? (
          <div className="rounded-2xl bg-black/[0.025] px-5 py-12 text-center">
            <TrendingDown size={32} className="mx-auto text-slate-400" />
            <p className="mt-3 font-black">{runs.length ? '这个维度暂时没有记录' : '完成第一场，就能看到你的用时曲线'}</p>
            <p className="mt-2 text-sm text-slate-500">{runs.length ? '可切换到单个模块或任意组合查看已有练习。' : '完成、超时和提前结束都会保留；重置放弃的计时不计入历史。'}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ['记录场次', `${points.length} 场`, `${completed.length} 场已完成所选维度`],
                ['累计用时', fmt(total), label],
                ['已完成均时', mean == null ? '—' : fmt(mean), '不含未完成的用时'],
                ['较上次同组合', delta == null ? '—' : delta === 0 ? '持平' : `${delta < 0 ? '−' : '+'}${fmt(Math.abs(delta))}`, '最近两次可比的已完成记录'],
              ].map(([title, value, subtitle]) => (
                <div key={title} className="min-w-0 rounded-2xl bg-black/[0.035] p-4">
                  <p className="text-xs font-bold text-slate-500">{title}</p>
                  <p className="mt-2 text-xl font-black tabular-nums sm:text-2xl">{value}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{subtitle}</p>
                </div>
              ))}
            </div>
            <h3 className="text-sm font-black">{label} · 用时曲线</h3>
            <TrendChart points={points} color={color} selected={runId(selected.run)} onSelect={setSelectedId} label={label} />
            <p className="text-xs leading-relaxed text-slate-500">单模块完成后，即使本场提前结束，该模块仍计为已完成。题量与难度不同，用时仅供对照。</p>
          </>
        )}
      </div>

      {selected && (
        <>
          <div className={`${panel} space-y-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-black">选中场次 · {date(selected.run.startAt)}</h3>
                <p className="mt-1 text-xs font-bold text-slate-500">{selected.run.seq.map((id) => MODULE_MAP[id].name).join(' → ')}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${selected.run.reason === 'done' ? 'bg-emerald-700/10 text-emerald-800' : 'bg-orange-700/10 text-orange-800'}`}>{REASON_LABEL[selected.run.reason]}</span>
            </div>
            <p className="text-sm font-bold">总用时 {fmt(selected.run.endAt - selected.run.startAt)}<span className="ml-4 text-slate-500">设定 {fmt(selected.run.totalMs)}</span></p>
            <Distribution segments={segmentsOf(selected.run, selected.run.endAt)} />
          </div>

          <details className={panel}>
            <summary className="cursor-pointer font-black">所选记录 · 累计模块分布与场次明细</summary>
            <div className="mt-5 space-y-5">
              <Distribution segments={totals} />
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-slate-500"><tr><th className="py-2">日期 / 本场状态</th><th className="py-2 text-right">{label}用时</th><th className="py-2 text-right">明细</th></tr></thead>
                  <tbody>
                    {[...points].reverse().map((p) => (
                      <tr key={runId(p.run)} className="border-t border-[#e8d5b0]/60">
                        <td className="py-3"><span className="font-bold">{date(p.run.startAt)}</span><p className="mt-1 text-xs text-slate-500">{REASON_LABEL[p.run.reason]} · {p.run.seq.length} 个模块{!p.complete && ' · 所选维度未完成'}</p></td>
                        <td className="py-3 text-right font-black tabular-nums">{fmt(p.ms)}</td>
                        <td className="py-3 text-right"><button type="button" onClick={() => setSelectedId(runId(p.run))} aria-pressed={runId(p.run) === runId(selected.run)} className="rounded-lg bg-black/5 px-3 py-2 text-xs font-bold hover:bg-black/10">查看</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
