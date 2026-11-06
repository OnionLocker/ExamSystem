import { useEffect, useRef, useState } from 'react';
import { GripVertical, Play, RotateCcw, Square, SkipForward, Check } from 'lucide-react';
import { cloudGet, cloudSet } from '../cloudStorage.js';
import { useFlip } from '../moduleQueue/useFlip.js';
import DrillHistory from './DrillHistory.jsx';
import { MODULES, MODULE_MAP, REASON_LABEL, fmt, finalize, normalizeRun, segmentsOf, archiveRun } from './history.js';

const SETTINGS_KEY = 'drill_timer_settings_v1';
const RUN_KEY = 'drill_timer_run_v1';
const PRESETS = [30, 60, 90, 120];

const fmtCeil = (ms) => fmt(Math.ceil(ms / 1000) * 1000);

const loadSettings = () => {
  const s = cloudGet(SETTINGS_KEY, null) || {};
  const minutes = Number.isFinite(s.minutes) && s.minutes > 0 ? s.minutes : 120;
  const seen = new Set();
  const order = [];
  for (const o of Array.isArray(s.order) ? s.order : []) {
    if (!MODULE_MAP[o?.id] || seen.has(o.id)) continue;
    seen.add(o.id);
    order.push({ id: o.id, on: o.on !== false });
  }
  for (const m of MODULES) if (!seen.has(m.id)) order.push({ id: m.id, on: true });
  return { minutes, order };
};

const loadRun = () => {
  return finalize(normalizeRun(cloudGet(RUN_KEY, null)), Date.now());
};

const beep = () => {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.35, 0.7].forEach((t) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      const at = ctx.currentTime + t;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.3);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch { /* 无音频环境 */ }
};

const isTextField = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export default function DrillTimer({ active = true }) {
  const [settings, setSettings] = useState(loadSettings);
  const [run, setRun] = useState(loadRun);
  const [now, setNow] = useState(() => Date.now());
  const [dragId, setDragId] = useState(null);
  const runRef = useRef(run);
  const spaceRef = useRef(() => {});
  const listRef = useRef(null);
  const running = !!run && !run.endAt;

  useEffect(() => { cloudSet(SETTINGS_KEY, settings); }, [settings]);
  useEffect(() => {
    runRef.current = run;
    cloudSet(RUN_KEY, run);
    archiveRun(run);
  }, [run]);

  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      const n = Date.now();
      setNow(n);
      const r = runRef.current;
      if (r && !r.endAt && n - r.startAt >= r.totalMs) {
        setRun(finalize(r, n));
        beep();
      }
    }, 200);
    return () => clearInterval(timer);
  }, [running]);

  const enabledCount = settings.order.filter((o) => o.on).length;

  const start = () => {
    const seq = settings.order.filter((o) => o.on).map((o) => o.id);
    const totalMs = Math.round(settings.minutes * 60000);
    if (!seq.length || !(totalMs > 0)) return;
    document.activeElement?.blur?.();
    const t = Date.now();
    setNow(t);
    const id = globalThis.crypto?.randomUUID?.() || `${t}-${Math.random().toString(36).slice(2)}`;
    setRun({ id, startAt: t, totalMs, seq, marks: [], endAt: null, reason: null });
  };

  const advance = () => {
    const t = Date.now();
    setNow(t);
    setRun((r) => {
      if (!r || r.endAt) return r;
      const f = finalize(r, t);
      if (f.endAt) return f;
      const marks = [...r.marks, t];
      return marks.length >= r.seq.length ? { ...r, marks, endAt: t, reason: 'done' } : { ...r, marks };
    });
  };

  const stop = () => {
    const t = Date.now();
    setNow(t);
    setRun((r) => {
      const finished = finalize(r, t);
      return finished && !finished.endAt ? { ...finished, endAt: t, reason: 'stopped' } : finished;
    });
  };

  const reset = () => setRun(null);

  useEffect(() => {
    spaceRef.current = () => {
      if (!run) start();
      else if (!run.endAt) advance();
    };
  });

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (event.code !== 'Space' || isTextField(event.target)) return;
      if (event.target.closest?.('button, a, summary, [role="button"]')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (event.type === 'keydown' && !event.repeat) spaceRef.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, [active]);

  useFlip(listRef, settings.order.map((o) => o.id).join(','), { skipKey: dragId });

  const setMinutes = (value) => {
    const minutes = Math.min(600, Math.max(1, Math.round(Number(value) || 0)));
    setSettings((s) => ({ ...s, minutes }));
  };

  const toggle = (id) => setSettings((s) => ({
    ...s,
    order: s.order.map((o) => (o.id === id ? { ...o, on: !o.on } : o)),
  }));

  const onDragStart = (id) => (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragId(id);
  };

  const onDragMove = (event) => {
    const root = listRef.current;
    if (!dragId || !root) return;
    const y = event.clientY - root.getBoundingClientRect().top;
    const rows = [...root.querySelectorAll('[data-flip-key]')];
    const target = rows.filter((row) => row.dataset.flipKey !== dragId && row.offsetTop + row.offsetHeight / 2 < y).length;
    setSettings((s) => {
      const from = s.order.findIndex((o) => o.id === dragId);
      if (from < 0 || from === target) return s;
      const order = s.order.filter((o) => o.id !== dragId);
      order.splice(target, 0, s.order[from]);
      return { ...s, order };
    });
  };

  const onDragEnd = () => setDragId(null);

  if (!run) {
    return (
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6 space-y-4">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400">总时长</p>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={600}
                value={settings.minutes}
                onChange={(event) => setMinutes(event.target.value)}
                className="w-28 px-4 py-2.5 rounded-2xl border border-[#e8d5b0] bg-[#fffdf8] text-2xl font-black tabular-nums outline-none focus:border-[#1a1a1a]"
              />
              <span className="text-sm font-bold text-slate-500">分钟</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMinutes(m)}
                  className={`px-4 py-2 rounded-2xl text-sm font-bold transition-colors ${
                    settings.minutes === m ? 'bg-[#1a1a1a] text-white' : 'bg-black/5 hover:bg-black/10 text-[#1a1a1a]'
                  }`}
                >
                  {m} 分钟
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-5">
            做题顺序 · 拖动手柄排序，点击勾选是否参与
          </p>
          <div ref={listRef} className="relative max-w-md mx-auto flex flex-col gap-3">
            {settings.order.map((o, idx) => {
              const m = MODULE_MAP[o.id];
              const seqNo = settings.order.slice(0, idx + 1).filter((x) => x.on).length;
              return (
                <div
                  key={o.id}
                  data-flip-key={o.id}
                  className={`relative flex items-center gap-3 px-3 py-3 rounded-2xl border-2 bg-white transition-[opacity,box-shadow] ${
                    dragId === o.id ? 'shadow-xl shadow-black/15 z-10' : 'shadow-sm'
                  } ${o.on ? '' : 'opacity-45'}`}
                  style={{ borderColor: o.on ? m.color : '#e5e7eb' }}
                >
                  <span
                    onPointerDown={onDragStart(o.id)}
                    onPointerMove={onDragMove}
                    onPointerUp={onDragEnd}
                    onPointerCancel={onDragEnd}
                    className={`p-1.5 rounded-lg text-slate-400 hover:bg-black/5 touch-none ${dragId === o.id ? 'cursor-grabbing' : 'cursor-grab'}`}
                    title="拖动调整顺序"
                  >
                    <GripVertical size={20} />
                  </span>
                  <span
                    className="w-8 h-8 flex-shrink-0 rounded-xl flex items-center justify-center text-sm font-black text-white tabular-nums"
                    style={{ backgroundColor: o.on ? m.color : '#cbd5e1' }}
                  >
                    {o.on ? seqNo : '–'}
                  </span>
                  <span className="flex-1 text-lg font-black tracking-tight text-[#1a1a1a]">{m.name}</span>
                  <button
                    type="button"
                    onClick={() => toggle(o.id)}
                    title={o.on ? '本次不做' : '加入本次'}
                    className={`w-8 h-8 rounded-xl flex items-center justify-center border-2 transition-colors ${
                      o.on ? 'text-white' : 'border-slate-300 text-transparent hover:border-slate-400'
                    }`}
                    style={o.on ? { backgroundColor: m.color, borderColor: m.color } : undefined}
                  >
                    <Check size={18} strokeWidth={3} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={start}
            disabled={!enabledCount}
            className="inline-flex items-center gap-2 px-10 py-4 rounded-[1.5rem] bg-[#1a1a1a] text-white text-lg font-black shadow-lg shadow-black/10 disabled:opacity-30"
          >
            <Play size={20} fill="currentColor" />
            开始 · {settings.minutes} 分钟 / {enabledCount} 个模块
          </button>
          <p className="text-xs font-bold text-slate-400">也可以直接按 <kbd className="px-1.5 py-0.5 rounded bg-black/5">空格</kbd> 开始</p>
        </div>
        <DrillHistory active={active} />
      </div>
    );
  }

  const view = finalize(run, now);
  const t = view.endAt ?? now;
  const used = Math.min(t - view.startAt, view.totalMs);
  const remaining = view.totalMs - used;
  const segs = segmentsOf(view, now);
  const curIdx = view.marks.length;
  const cur = MODULE_MAP[view.seq[curIdx]];
  const isLast = curIdx === view.seq.length - 1;
  const warn = !view.endAt && remaining <= 5 * 60000;

  if (view.endAt) {
    return (
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="bg-[#1a1a1a] text-white rounded-[2.5rem] p-10 md:p-14 text-center">
          <p className="text-xs font-black uppercase tracking-widest opacity-60 mb-4">
            {REASON_LABEL[view.reason] || '已结束'} · 设定 {fmt(view.totalMs)}
          </p>
          <div className="text-7xl md:text-8xl font-black tabular-nums tracking-tight">{fmt(used)}</div>
          <p className="mt-4 text-sm font-bold opacity-70">
            总用时{view.reason === 'timeout' ? '（时间已用完）' : ` · 剩余 ${fmt(remaining)}`}
          </p>
        </div>

        <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6 space-y-4">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400">各模块用时</p>
          {segs.map((seg, i) => {
            const m = MODULE_MAP[seg.id];
            const pct = used > 0 ? (seg.ms / used) * 100 : 0;
            return (
              <div key={seg.id} className="space-y-1.5">
                <div className="flex items-center gap-3">
                  <span className="w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black text-white" style={{ backgroundColor: m.color }}>
                    {i + 1}
                  </span>
                  <span className="flex-1 font-black text-[#1a1a1a]">{m.name}</span>
                  {seg.status === 'cut' && <span className="text-xs font-bold text-red-500">未做完</span>}
                  {seg.status === 'pending' && <span className="text-xs font-bold text-slate-400">未开始</span>}
                  <span className="w-20 text-right font-black tabular-nums text-[#1a1a1a]">{fmt(seg.ms)}</span>
                  <span className="w-12 text-right text-xs font-bold tabular-nums text-slate-400">{pct.toFixed(0)}%</span>
                </div>
                <div className="h-2 rounded-full bg-black/5 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: m.color }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-2 px-8 py-3.5 rounded-[1.5rem] bg-[#1a1a1a] text-white font-black shadow-lg shadow-black/10"
          >
            <RotateCcw size={18} />
            再来一次
          </button>
        </div>
        <DrillHistory active={active} />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="bg-[#1a1a1a] text-white rounded-[2.5rem] p-10 md:p-14 text-center relative overflow-hidden">
        <div className="absolute inset-0 opacity-25 transition-colors duration-500" style={{ backgroundColor: cur.color }} />
        <div className="relative z-10">
          <p className="text-xs font-black uppercase tracking-widest opacity-60 mb-4">剩余时间</p>
          <div className={`text-7xl md:text-8xl font-black tabular-nums tracking-tight ${warn ? 'text-red-400' : ''}`}>
            {fmtCeil(remaining)}
          </div>
          <div className="max-w-md mx-auto mt-8 h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full bg-white/80 transition-all duration-200" style={{ width: `${(used / view.totalMs) * 100}%` }} />
          </div>
          <div className="mt-8 inline-flex items-center gap-3 px-5 py-2.5 rounded-2xl" style={{ backgroundColor: cur.color }}>
            <span className="text-xs font-black opacity-80">{curIdx + 1}/{view.seq.length}</span>
            <span className="text-xl font-black">{cur.name}</span>
            <span className="text-xl font-black tabular-nums">{fmt(segs[curIdx].ms)}</span>
          </div>
          <p className="mt-6 text-sm font-bold opacity-70">
            按 <kbd className="px-1.5 py-0.5 rounded bg-white/15">空格</kbd>
            {isLast ? ` 完成「${cur.name}」并结束` : ` 完成「${cur.name}」，进入「${MODULE_MAP[view.seq[curIdx + 1]].name}」`}
          </p>
          <div className="mt-8 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={advance}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white text-[#1a1a1a] font-black"
            >
              {isLast ? <Square size={16} fill="currentColor" /> : <SkipForward size={16} fill="currentColor" />}
              {isLast ? '完成' : '下一模块'}
            </button>
            <button
              type="button"
              onClick={stop}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white/10 hover:bg-white/20 font-bold"
            >
              提前结束
            </button>
            <button
              type="button"
              onClick={reset}
              title="放弃本次计时"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white/10 hover:bg-white/20 font-bold"
            >
              <RotateCcw size={16} />
              重置
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6 grid gap-3">
        {segs.map((seg, i) => {
          const m = MODULE_MAP[seg.id];
          return (
            <div
              key={seg.id}
              className={`flex items-center gap-3 px-4 py-3 rounded-2xl border-2 transition-colors ${seg.status === 'current' ? '' : 'border-transparent'} ${seg.status === 'pending' ? 'opacity-40' : ''}`}
              style={seg.status === 'current' ? { borderColor: m.color, backgroundColor: `${m.color}10` } : undefined}
            >
              <span className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black text-white" style={{ backgroundColor: m.color }}>
                {seg.status === 'done' ? <Check size={14} strokeWidth={3} /> : i + 1}
              </span>
              <span className="flex-1 font-black text-[#1a1a1a]">{m.name}</span>
              <span className="font-black tabular-nums text-[#1a1a1a]">{seg.status === 'pending' ? '--:--' : fmt(seg.ms)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
