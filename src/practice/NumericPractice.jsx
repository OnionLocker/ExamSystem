import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  ChevronLeft,
  History as HistoryIcon,
  Play,
  RotateCcw,
  Trophy,
  Check,
  X,
  PictureInPicture2,
  BookOpen,
  Zap,
  PenLine,
} from 'lucide-react';
import {
  ZILIAO_DRILL_GROUPS,
  findDrillItem,
  generate,
  judge,
  BAI_HUA_FEN_TABLE,
} from './generators.js';
import PopupPractice from './PopupPractice.jsx';
import { addEntry as addStudyEntry } from '../studyLog/studyLog.js';
import { playCorrect, playWrong } from './sfx.js';
import { pickWrong, recordWrong, recordRecallCorrect } from './wrongPool.js';
import ErrorBreakdown from './ErrorBreakdown.jsx';
import { loadHistory, saveHistory } from './history.js';
import SelfReportSession from './SelfReportSession.jsx';
import { useIsPhone } from './useIsPhone.js';
import LoadingState from '../LoadingState.jsx';

const SpeedMath = lazy(() => import('../speedMath/SpeedMath.jsx'));
const RACE_SIZE_DEFAULT = 10;
const RACE_SIZE_PRESETS = [5, 10, 20, 50];
const RACE_SIZE_MIN = 1;
const RACE_SIZE_MAX = 200;

// 作答反馈展示时长（毫秒）
const FEEDBACK_CORRECT_MS = 120;
const FEEDBACK_WRONG_MS = 600;
const FEEDBACK_SKIP_MS = 300;

const fmtMs = (ms) => {
  if (ms < 1000) return `${ms} 毫秒`;
  return `${(ms / 1000).toFixed(1)} 秒`;
};

// 较长时长用 mm:ss / h:mm:ss
const fmtDuration = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
};

// 出下一题：先问错题池有没有欠着的，没有才现生成一道新的。
// 传 records 进来是为了不在同一场里把同一道错题连出两次。
const nextQuestion = (genKey, subId, records = []) =>
  pickWrong(subId, records.map((r) => r.prompt)) || generate(genKey);

// 手机键盘的「−」「/」只给真会用到的题型：抽样看该生成器的答案形态
const keypadExtras = (genKey) => {
  let neg = false;
  let frac = false;
  if (!genKey) return { neg, frac };
  for (let i = 0; i < 60 && !(neg && frac); i += 1) {
    let q;
    try {
      q = generate(genKey);
    } catch {
      break;
    }
    const a = String(q?.answer ?? '');
    if (a.startsWith('-')) neg = true;
    if (q?.answerKind === 'frac' || /[/:]/.test(a)) frac = true;
  }
  return { neg, frac };
};

const DEFAULT_SUB_ID = ZILIAO_DRILL_GROUPS[0].subs[0].id;

// ---------------- 主组件：资料速算（合并 闪电快算 + 手写演算） ----------------
const NumericPractice = ({ active = true, taskNavigation, onTaskNavigationConsumed }) => {
  const [tab, setTab] = useState('drill'); // 'drill' | 'speedMath'
  const [view, setView] = useState('home'); // 'home' | 'session' | 'result' | 'history'
  const [selectedSubId, setSelectedSubId] = useState(DEFAULT_SUB_ID);
  const [mode, setMode] = useState('train');
  const [raceSize, setRaceSize] = useState(RACE_SIZE_DEFAULT);

  const [session, setSession] = useState(null);
  const [sessionResult, setSessionResult] = useState(null);

  useEffect(() => {
    if (taskNavigation?.taskType !== 'numeric') return undefined;
    const timer = setTimeout(() => {
      const hit = findDrillItem(taskNavigation.subId);
      if (hit) {
        setTab('drill');
        setSelectedSubId(hit.id);
        setMode('race');
        setRaceSize(taskNavigation.plannedCount || RACE_SIZE_DEFAULT);
        setSession(null);
        setSessionResult(null);
        setView('home');
      }
      onTaskNavigationConsumed?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [taskNavigation, onTaskNavigationConsumed]);

  const goHome = () => {
    setView('home');
    setSession(null);
    setSessionResult(null);
  };

  const startSession = (subIdOverride = selectedSubId) => {
    const sub = findDrillItem(subIdOverride);
    if (!sub) return;
    setSelectedSubId(sub.id);
    const safeRace = Math.max(
      RACE_SIZE_MIN,
      Math.min(RACE_SIZE_MAX, Number(raceSize) || RACE_SIZE_DEFAULT),
    );
    const total = mode === 'race' ? safeRace : Infinity;
    const firstQ = nextQuestion(sub.gen, sub.id, []);
    setSession({
      catId: sub.catId,
      subId: sub.id,
      subName: sub.name,
      genKey: sub.gen,
      mode,
      total,
      index: 0,
      current: firstQ,
      input: '',
      ready: false,
      startedAt: 0,
      questionStartedAt: 0,
      records: [],
      kind: sub.kind || 'input',
    });
    setView('session');
  };

  const finishRace = (records, catId, subId, subName) => {
    const totalMs = records.reduce((s, r) => s + r.timeMs, 0);
    const correct = records.filter((r) => r.isCorrect).length;
    const wrong = records.filter((r) => !r.isCorrect && !r.skipped).length;
    const skipped = records.filter((r) => r.skipped).length;
    const result = {
      id: Date.now(),
      catId,
      subId,
      subName,
      mode: 'race',
      completedAt: new Date().toISOString(),
      total: records.length,
      correct,
      wrong,
      skipped,
      totalMs,
      avgMs: Math.round(totalMs / records.length),
      records,
      selfReport: findDrillItem(subId)?.kind === 'selfReport',
    };
    const list = loadHistory();
    list.unshift(result);
    saveHistory(list);
    addStudyEntry({
      type: 'numeric',
      id: `numeric-${result.id}`,
      ts: result.id,
      timeSegments: records.filter((r) => r.timeMs > 0).map((r) => [r.startedAt, r.startedAt + r.timeMs]),
      module: subName,
      count: result.total,
      skipped: result.skipped,
      correct: result.correct,
    });
    setSessionResult(result);
    setView('result');
  };

  if (tab === 'drill' && view === 'session') {
    const SessionCmp = session?.kind === 'selfReport' ? SelfReportSession : SessionView;
    return (
      <SessionCmp
        session={session}
        setSession={setSession}
        onExit={goHome}
        onFinishRace={finishRace}
      />
    );
  }
  if (tab === 'drill' && view === 'result') {
    return (
      <ResultView
        result={sessionResult}
        onRetry={() => startSession(sessionResult?.subId || selectedSubId)}
        onHome={goHome}
      />
    );
  }
  if (tab === 'drill' && view === 'history') {
    return <HistoryView onBack={goHome} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-2xl border border-[#e8d5b0] bg-white/80 p-1">
          <button
            type="button"
            onClick={() => setTab('drill')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-black transition-all ${
              tab === 'drill' ? 'bg-[#1a1a1a] text-white shadow-sm' : 'text-[#6b5428] hover:text-black'
            }`}
          >
            <Zap size={15} />
            <span>闪电快算</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('speedMath')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-black transition-all ${
              tab === 'speedMath' ? 'bg-[#1a1a1a] text-white shadow-sm' : 'text-[#6b5428] hover:text-black'
            }`}
          >
            <PenLine size={15} />
            <span>手写演算</span>
          </button>
        </div>

        {tab === 'drill' && (
          <button
            type="button"
            onClick={() => setView('history')}
            className="flex items-center gap-1.5 rounded-xl border border-[#e8d5b0] bg-white px-3.5 py-2 text-xs font-black text-[#6b5428] hover:border-[#1a1a1a] hover:text-[#1a1a1a] transition-colors"
          >
            <HistoryIcon size={14} />
            <span>历史记录</span>
          </button>
        )}
      </div>

      <div className={tab === 'drill' ? '' : 'hidden'}>
        <DrillHomeView
          selectedSubId={selectedSubId}
          mode={mode}
          raceSize={raceSize}
          onPickSub={setSelectedSubId}
          onPickMode={setMode}
          onPickRaceSize={setRaceSize}
          onStart={() => startSession(selectedSubId)}
        />
      </div>

      <div className={tab === 'speedMath' ? '' : 'hidden'}>
        <Suspense fallback={<LoadingState compact />}>
          <SpeedMath active={active && tab === 'speedMath'} />
        </Suspense>
      </div>
    </div>
  );
};

// ---------------- 闪电快算首页（3 组 13 项一屏直选 + PiP 悬浮小窗） ----------------
const DrillHomeView = ({
  selectedSubId,
  mode,
  raceSize,
  onPickSub,
  onPickMode,
  onPickRaceSize,
  onStart,
}) => {
  const selected = findDrillItem(selectedSubId) || ZILIAO_DRILL_GROUPS[0].subs[0];
  const canPopup = selected.kind !== 'selfReport';

  const openPopup = async () => {
    if (!canPopup) return;
    const w = 420;
    const h = 300;

    if (window.documentPictureInPicture?.requestWindow) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: w,
          height: h,
        });

        const copyStyles = () => {
          [...document.styleSheets].forEach((sheet) => {
            try {
              if (sheet.cssRules) {
                const style = pipWin.document.createElement('style');
                style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
                pipWin.document.head.appendChild(style);
              }
            } catch {
              if (sheet.href) {
                const link = pipWin.document.createElement('link');
                link.rel = 'stylesheet';
                link.href = sheet.href;
                pipWin.document.head.appendChild(link);
              }
            }
          });
          document.head.querySelectorAll('style').forEach((node) => {
            pipWin.document.head.appendChild(node.cloneNode(true));
          });
        };
        copyStyles();

        const baseStyle = pipWin.document.createElement('style');
        baseStyle.textContent = `
          html, body { margin: 0; padding: 0; height: 100%; overflow: hidden;
            font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
          #pip-root { height: 100%; }
        `;
        pipWin.document.head.appendChild(baseStyle);

        const mount = pipWin.document.createElement('div');
        mount.id = 'pip-root';
        pipWin.document.body.appendChild(mount);

        const root = createRoot(mount);
        root.render(
          <PopupPractice catId={selected.groupId} subId={selected.id} mode={mode} embedded />,
        );
        pipWin.addEventListener('pagehide', () => {
          try {
            root.unmount();
          } catch {
            // ignore
          }
        });
        return;
      } catch (err) {
        console.warn('Document PiP failed, falling back to window.open:', err);
      }
    }

    const params = new URLSearchParams({
      popup: '1',
      cat: selected.groupId,
      sub: selected.id,
      mode,
    });
    const url = `${window.location.pathname}?${params.toString()}`;
    const left =
      (window.screen.availLeft || 0) + (window.screen.availWidth || 1280) - w - 40;
    const top =
      (window.screen.availTop || 0) + (window.screen.availHeight || 800) - h - 80;
    const features = [
      `width=${w}`,
      `height=${h}`,
      `left=${Math.max(0, left)}`,
      `top=${Math.max(0, top)}`,
      'popup=yes',
      'resizable=yes',
      'scrollbars=no',
      'menubar=no',
      'toolbar=no',
      'location=no',
      'status=no',
    ].join(',');
    const winRef = window.open(url, `study_popup_${selected.id}`, features);
    if (winRef) winRef.focus();
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="space-y-4">
        {ZILIAO_DRILL_GROUPS.map((group) => (
          <section
            key={group.id}
            className="rounded-[2rem] border border-[#e8d5b0] bg-white/85 p-5 sm:p-6 space-y-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-black text-[#1a1a1a]">{group.name}</h3>
              <p className="text-xs font-medium text-slate-400">{group.desc}</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {group.subs.map((sub) => {
                const active = sub.id === selected.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onPickSub(sub.id)}
                    title={sub.hint}
                    className={`rounded-2xl border px-3.5 py-3 text-left transition-all ${
                      active
                        ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white shadow-md shadow-black/10'
                        : 'border-[#e8d5b0] bg-[#faf7f0] text-[#1a1a1a] hover:border-[#6b5428]'
                    }`}
                  >
                    <div className="text-sm font-black leading-snug">{sub.name}</div>
                    <div className={`mt-1 text-[11px] leading-snug line-clamp-2 ${active ? 'text-white/70' : 'text-slate-500'}`}>
                      {sub.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <div className="rounded-[2rem] border border-[#e8d5b0] bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">当前训练</p>
            <p className="text-lg font-black text-[#1a1a1a] mt-0.5">{selected.name}</p>
            <p className="text-xs font-medium text-slate-500 mt-0.5">{selected.hint}</p>
          </div>
          <div className="inline-flex rounded-xl border border-[#e8d5b0] bg-[#faf7f0] p-1">
            <button
              type="button"
              onClick={() => onPickMode('train')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-black transition-all ${
                mode === 'train' ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428]'
              }`}
            >
              自由训练
            </button>
            <button
              type="button"
              onClick={() => onPickMode('race')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-black transition-all ${
                mode === 'race' ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428]'
              }`}
            >
              限时挑战
            </button>
          </div>
        </div>

        {mode === 'race' && (
          <RaceSizePicker value={raceSize} onChange={onPickRaceSize} />
        )}

        <div className="flex flex-col sm:flex-row gap-3 pt-1">
          <button
            type="button"
            onClick={onStart}
            className="flex-1 bg-[#1a1a1a] text-white font-black py-4 rounded-2xl hover:bg-[#2c261c] transition-all uppercase tracking-widest text-xs flex items-center justify-center space-x-2"
          >
            <Play size={15} />
            <span>开始{mode === 'race' ? `挑战（${raceSize} 题）` : '训练'}</span>
          </button>
          {canPopup && (
            <button
              type="button"
              onClick={openPopup}
              title="悬浮小窗练习（Chrome/Edge 支持无边框置顶小窗）"
              className="hidden sm:flex px-6 bg-white border border-[#e8d5b0] text-[#1a1a1a] font-black rounded-2xl hover:border-[#1a1a1a] hover:bg-[#faf7f0] transition-all uppercase tracking-widest text-xs items-center space-x-2"
            >
              <PictureInPicture2 size={14} />
              <span>悬浮小窗</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// 冲刺模式题数选择器：预设 + 自定义输入
const RaceSizePicker = ({ value, onChange }) => {
  const isPreset = RACE_SIZE_PRESETS.includes(Number(value));
  const clamp = (n) => Math.max(RACE_SIZE_MIN, Math.min(RACE_SIZE_MAX, n));
  return (
    <div className="ml-0 sm:ml-10 mt-2 flex items-center flex-wrap gap-2">
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 mr-1">
        题数
      </span>
      {RACE_SIZE_PRESETS.map((n) => {
        const active = Number(value) === n;
        return (
          <button
            key={n}
            onClick={() => onChange(n)}
            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all border ${
              active
                ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]'
                : 'bg-white text-[#1a1a1a] border-[#e8d5b0] hover:border-[#1a1a1a]'
            }`}
          >
            {n}
          </button>
        );
      })}
      <div
        className={`flex items-center space-x-1 rounded-xl border px-2 py-1 transition-all ${
          !isPreset
            ? 'bg-[#1a1a1a] border-[#1a1a1a]'
            : 'bg-white border-[#e8d5b0] hover:border-[#1a1a1a]'
        }`}
      >
        <span
          className={`text-[10px] font-black uppercase tracking-widest ${
            !isPreset ? 'text-[#6b5428]' : 'text-slate-400'
          }`}
        >
          自定义
        </span>
        <input
          type="number"
          min={RACE_SIZE_MIN}
          max={RACE_SIZE_MAX}
          value={value}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') return onChange('');
            const n = parseInt(raw, 10);
            if (!Number.isNaN(n)) onChange(clamp(n));
          }}
          onBlur={(e) => {
            const n = parseInt(e.target.value, 10);
            if (Number.isNaN(n)) onChange(RACE_SIZE_DEFAULT);
            else onChange(clamp(n));
          }}
          className={`w-14 bg-transparent text-center text-xs font-black focus:outline-none tabular-nums ${
            !isPreset ? 'text-[#6b5428]' : 'text-[#1a1a1a]'
          }`}
        />
      </div>
      <span className="text-[10px] font-medium text-slate-400">
        ({RACE_SIZE_MIN}–{RACE_SIZE_MAX})
      </span>
    </div>
  );
};

// ---------------- Session（做题页 + 键盘输入） ----------------
const SessionView = ({ session, setSession, onExit, onFinishRace }) => {
  // 当前时刻由定时器推进。存时间戳而不是自增计数：渲染期直接读 Date.now()
  // 属于不纯（同一次渲染重跑会得到不同结果），改成渲染只消费这个 state。
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState(null); // null | { ok, skipped, answer }
  const [showTable, setShowTable] = useState(false);
  const timerRef = useRef(null);
  const pendingRef = useRef(null); // { newRecords, isLast }
  const isPhone = useIsPhone();
  const genKey = session?.genKey;
  const baseExtras = useMemo(() => keypadExtras(genKey), [genKey]);

  const ready = !!session?.ready;
  const isRace = session?.mode === 'race';

  // 蒙版按空格 → 开始
  const handleReady = () => {
    if (!session || session.ready) return;
    const now = Date.now();
    setSession((s) => (s ? { ...s, ready: true, startedAt: now, questionStartedAt: now } : s));
  };

  const handleExit = () => {
    onExit();
  };

  // 驱动"已用时"显示的定时刷新
  useEffect(() => {
    if (!ready) return undefined;
    const id = setInterval(() => setNowTs(Date.now()), 100);
    return () => clearInterval(id);
  }, [ready]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  // 键盘事件监听。
  //
  // 下面调用的 appendChar / submit / skip / flushAdvance 都定义在本组件后半段
  // （它们依赖 `if (!session) return null` 之后解构出来的 current/input/records）。
  // react-hooks 的 immutability 规则不接受"effect 引用后面声明的函数"，但这里
  // 运行时是安全的：onKey 只在用户按键时执行，那时函数早已定义。
  //
  // 试过三种改法都不可行：① 把函数上移 → 它们要用的解构变量在 early-return 之后，
  // 一起上移会让 hook 排在 early-return 后面（rules-of-hooks 报错）；
  // ② 用 ref 转发 → 赋值写在渲染期违反 refs 规则，写进 effect 又排在 early-return 之后；
  // ③ 改成函数声明靠提升 → 该规则不看提升，照样报错。
  // 真正修好需要把 SessionView 拆成"外层 guard + 内层组件"，那会动到计时与判分
  // 逻辑，风险不对等。故在此显式豁免，并留下原因。
  /* eslint-disable react-hooks/immutability */
  useEffect(() => {
    const onKey = (e) => {
      if (!session) return;
      // 对照表打开时，让弹层独占键盘（ESC 由弹层处理）
      if (showTable) return;

      // 入场蒙版状态：只响应 Space（开始）和 Esc（退出）
      if (!session.ready) {
        if (e.key === ' ') {
          e.preventDefault();
          handleReady();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          handleExit();
        }
        return;
      }

      // 反馈展示期间：按 Enter/Space 可立即进入下一题
      if (feedback) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          flushAdvance();
        }
        return;
      }

      // 忽略带修饰键的组合
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key >= '0' && e.key <= '9') {
        appendChar(e.key);
      } else if (e.key === '.') {
        appendChar('.');
      } else if (e.key === '-' && session.input === '') {
        appendChar('-');
      } else if (e.key === '/' || e.key === ':') {
        appendChar(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspace();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, feedback, showTable]);
  /* eslint-enable react-hooks/immutability */

  if (!session) return null;
  const { current, input, index, total, mode, records } = session;
  // 用定时器推进的 nowTs，而不是渲染期再读一次时钟
  const elapsed = ready ? nowTs - session.questionStartedAt : 0;
  const totalElapsed = ready ? nowTs - session.startedAt : 0;

  function appendChar(ch) {
    setSession((s) => {
      if (!s) return s;
      if (s.input.length >= 12) return s;
      if (ch === '.' && s.input.includes('.')) return s;
      if (ch === '-' && s.input !== '') return s;
      if ((ch === '/' || ch === ':') && (s.input.includes('/') || s.input.includes(':'))) return s;
      return { ...s, input: s.input + ch };
    });
  };
  function backspace() {
    setSession((s) => (s ? { ...s, input: s.input.slice(0, -1) } : s));
  }
  function clearInput() {
    setSession((s) => (s ? { ...s, input: '' } : s));
  }
  function toggleSign() {
    setSession((s) => {
      if (!s) return s;
      if (s.input.startsWith('-')) return { ...s, input: s.input.slice(1) };
      if (s.input.length >= 12) return s;
      return { ...s, input: `-${s.input}` };
    });
  }

  // 反馈展示期间点数字：直接进下一题并把这个数字记上，不吞掉手快的输入
  function pressKey(key) {
    if (!session.ready || showTable) return;
    navigator.vibrate?.(8);
    if (feedback) {
      flushAdvance();
      if (key === 'ok' || key === 'skip' || key === 'clear' || key === 'back') return;
    }
    if (key === 'ok') submit();
    else if (key === 'skip') skip();
    else if (key === 'clear') clearInput();
    else if (key === 'back') backspace();
    else if (key === 'sign') toggleSign();
    else appendChar(key);
  }

  const scheduleAdvance = (newRecords, fb) => {
    pendingRef.current = { newRecords };
    setFeedback(fb);
    const delay = fb.skipped
      ? FEEDBACK_SKIP_MS
      : fb.ok
        ? FEEDBACK_CORRECT_MS
        : FEEDBACK_WRONG_MS;
    timerRef.current = setTimeout(flushAdvance, delay);
  };

  function flushAdvance() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    setFeedback(null);
    if (!pending) return;
    const { newRecords } = pending;

    if (mode === 'race' && index + 1 >= total) {
      onFinishRace(newRecords, session.catId, session.subId, session.subName);
      return;
    }
    const nextQ = nextQuestion(session.genKey, session.subId, newRecords);
    setSession({
      ...session,
      index: index + 1,
      current: nextQ,
      input: '',
      questionStartedAt: Date.now(),
      records: newRecords,
    });
  };

  function submit() {
    if (feedback) return;
    if (input === '' || input === '-' || input === '.' || input === '/' || input === ':') return;
    const timeMs = Date.now() - session.questionStartedAt;
    const isCorrect = judge(current, input);
    if (isCorrect) playCorrect(); else playWrong();
    const rec = {
      prompt: current.prompt,
      answer: current.answer,
      userAnswer: input,
      isCorrect,
      skipped: false,
      timeMs,
      startedAt: session.questionStartedAt,
      fromWrongPool: !!current.fromWrongPool,
    };
    if (isCorrect) {
      if (current.fromWrongPool) recordRecallCorrect(session.subId, current.prompt);
    } else {
      recordWrong(session.subId, {
        prompt: current.prompt,
        answer: current.answer,
        tolerance: current.tolerance,
        userAnswer: input,
      });
    }
    const newRecords = [...records, rec];
    scheduleAdvance(newRecords, { ok: isCorrect, skipped: false, answer: typeof current.displayAnswer === 'function' ? current.displayAnswer(current.answer) : current.answer });
  };

  function skip() {
    if (feedback) return;
    const timeMs = Date.now() - session.questionStartedAt;
    const rec = {
      prompt: current.prompt,
      answer: current.answer,
      userAnswer: null,
      isCorrect: false,
      skipped: true,
      timeMs,
      startedAt: session.questionStartedAt,
      fromWrongPool: !!current.fromWrongPool,
    };
    recordWrong(session.subId, {
      prompt: current.prompt,
      answer: current.answer,
      tolerance: current.tolerance,
      userAnswer: null,
    });
    const newRecords = [...records, rec];
    scheduleAdvance(newRecords, { ok: false, skipped: true, answer: typeof current.displayAnswer === 'function' ? current.displayAnswer(current.answer) : current.answer });
  };

  const totalStr = total === Infinity ? '∞' : String(total);
  const progress = `${index + 1} / ${totalStr}`;
  const correctCount = records.filter((r) => r.isCorrect).length;

  // 反馈区域背景
  const fbBg = feedback
    ? feedback.ok
      ? 'bg-emerald-500/25 ring-2 ring-emerald-400'
      : feedback.skipped
        ? 'bg-slate-400/20 ring-2 ring-slate-400'
        : 'bg-[#ff6b6b]/20 ring-2 ring-[#ff6b6b]'
    : 'bg-white/10 ring-0';

  const hasTable =
    session.subId === 'baihuafenMix'
    || session.subId === 'pctToFrac'
    || session.subId === 'pctToFracEst';
  const tableModals = (
    <>
      {showTable && hasTable && (
        <BaiHuaFenTableModal onClose={() => setShowTable(false)} />
      )}
    </>
  );

  if (isPhone) {
    const answerStr = String(current.answer ?? '');
    const extras = {
      neg: baseExtras.neg || answerStr.startsWith('-'),
      frac: baseExtras.frac || /[/:]/.test(answerStr),
    };
    // 挂到 body：内容区的 backdrop-blur 会让 fixed 相对它定位，铺不满屏
    return createPortal(
      <>
        <PhoneSession
          session={session}
          feedback={feedback}
          ready={ready}
          isRace={isRace}
          progress={progress}
          elapsed={elapsed}
          totalElapsed={totalElapsed}
          correctCount={correctCount}
          extras={extras}
          hasTable={hasTable}
          onOpenTable={() => setShowTable(true)}
          onKey={pressKey}
          onReady={handleReady}
          onExit={handleExit}
        />
        {tableModals}
      </>,
      document.body,
    );
  }

  return (
    <div className="max-w-2xl mx-auto relative">
      {/* 顶部导航 */}
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={handleExit}
          className="flex items-center space-x-2 text-slate-400 hover:text-black transition-colors"
        >
          <ChevronLeft size={18} />
          <span className="text-xs font-black uppercase tracking-widest">退出</span>
        </button>
        <div className="text-xs font-black uppercase tracking-widest text-slate-400 flex items-center gap-2">
          <span>
            {session.subName} · {mode === 'race' ? '限时挑战' : '自由训练'}
          </span>
        </div>
        {hasTable ? (
          <button
            onClick={() => setShowTable(true)}
            title="查看百化分对照表（背诵用）"
            className="flex items-center space-x-1.5 text-slate-400 hover:text-[#6b5428] transition-colors"
          >
            <BookOpen size={14} />
            <span className="text-xs font-black uppercase tracking-widest hidden sm:inline">对照表</span>
          </button>
        ) : (
          <span className="w-16" />
        )}
      </div>

      {/* 排位模式 BOSS HP 条（纯装饰，不影响判分） */}
      {isRace && ready && total !== Infinity && (
        <BossHpBar correctCount={correctCount} total={total} />
      )}

      {/* 题目卡片（外层套一个 relative 容器以承载入场蒙版） */}
      <div className="relative">
        <div className={`bg-[#1a1a1a] text-white rounded-[2.5rem] p-10 shadow-xl shadow-black/10 relative overflow-hidden ${
          isRace && ready ? 'race-bg' : ''
        }`}>
        {/* 反馈背景淡色层 */}
        {feedback && (
          <div
            className={`absolute inset-0 pointer-events-none transition-opacity ${
              feedback.ok
                ? 'bg-emerald-500/5'
                : feedback.skipped
                  ? 'bg-slate-500/5'
                  : 'bg-[#ff6b6b]/5'
            }`}
          />
        )}

        <div className="relative z-10">
          <div className="flex items-center justify-between text-xs font-black uppercase tracking-widest opacity-60 mb-10">
            <span>{progress}</span>
            <span className="flex items-center space-x-3 tabular-nums">
              <span>本题 {fmtMs(elapsed)}</span>
              <span className="opacity-40">·</span>
              <span>总计 {fmtDuration(totalElapsed)}</span>
            </span>
          </div>

          <div className="text-center py-8">
            <p className="text-4xl md:text-5xl font-black tracking-tight break-words leading-tight">
              {current.prompt}
            </p>
          </div>

          {/* 输入/反馈区 */}
          <div
            className={`rounded-2xl h-24 flex items-center justify-center px-6 transition-all duration-150 ${fbBg}`}
          >
            <div className="flex items-center justify-center space-x-4">
              {feedback && (
                <span
                  className={`w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0 ${
                    feedback.ok
                      ? 'bg-emerald-500 text-white'
                      : feedback.skipped
                        ? 'bg-slate-400 text-white'
                        : 'bg-[#ff6b6b] text-white'
                  }`}
                  style={{ animation: 'fb-pop 180ms ease-out' }}
                >
                  {feedback.ok ? (
                    <Check size={26} strokeWidth={3.5} />
                  ) : (
                    <X size={26} strokeWidth={3.5} />
                  )}
                </span>
              )}
              <p className="text-4xl font-black tracking-tight">
                {feedback && !feedback.ok ? (
                  <>
                    {!feedback.skipped && (
                      <span className="text-white/40 mr-3 line-through">{input}</span>
                    )}
                    <span className="text-[#6b5428]">{feedback.answer}</span>
                  </>
                ) : input === '' ? (
                  <span className="opacity-30 text-2xl">输入答案后按 Enter 提交</span>
                ) : (
                  input
                )}
              </p>
            </div>
          </div>

          {/* 快捷键提示 + 计数 */}
          <div className="mt-6 flex items-center justify-between text-[10px] font-black uppercase tracking-widest opacity-40">
            <div className="flex items-center space-x-3">
              <span>Enter 提交</span>
              <span>·</span>
              <span>Backspace 删除</span>
              <span>·</span>
              <span>Esc 跳过</span>
            </div>
            <div>
              正确 {correctCount} / 已答 {records.length}
            </div>
          </div>
        </div>
      </div>

      {/* 入场蒙版：未 ready 时盖在题目卡上 */}
      {!ready && (
        <div
          className="absolute inset-0 z-30 rounded-[2.5rem] overflow-hidden flex items-center justify-center cursor-pointer"
          onClick={handleReady}
          role="button"
          tabIndex={0}
          aria-label="按空格开始"
        >
          <div className="absolute inset-0 bg-[#1a1a1a]/95 backdrop-blur-md" />
          <div className="absolute inset-0 opacity-50" style={{
            background: isRace
              ? 'radial-gradient(circle at 30% 50%, rgba(255,107,107,0.30), transparent 60%)'
              : 'radial-gradient(circle at 70% 40%, rgba(251,192,45,0.25), transparent 60%)',
          }} />
          <div className="relative text-center px-6">
            <div className="text-[10px] font-black uppercase tracking-[0.4em] text-white/50 mb-3">
              {isRace ? 'RANKED · BOSS BATTLE' : 'TRAINING · FOCUS'}
            </div>
            <div
              className="inline-block text-5xl md:text-6xl font-black italic mb-4"
              style={{
                color: isRace ? '#ff6b6b' : '#8d7348',
                animation: 'maskBreath 2.4s ease-in-out infinite',
                textShadow: isRace ? '0 0 32px rgba(255,107,107,0.5)' : '0 0 32px rgba(251,192,45,0.4)',
              }}
            >
              按 SPACE 开始
            </div>
            <div className="text-sm font-medium text-white/60 tracking-wide">
              {isRace
                ? '调整呼吸 · 限时计时即将开启'
                : '调整状态 · 进入心流 · 按空格开始计时'}
            </div>
            <div className="mt-8 inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full bg-white/10 border border-white/15 text-xs font-black tracking-widest text-white/80"
              style={{ animation: 'maskBounce 1.6s ease-in-out infinite' }}
            >
              <span>⌨</span>
              <span>SPACE</span>
            </div>
          </div>
        </div>
      )}
      </div>

      <style>{`
        @keyframes fb-pop {
          0%   { transform: scale(0.3); opacity: 0; }
          60%  { transform: scale(1.15); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes maskBreath {
          0%, 100% { transform: scale(1);    filter: brightness(1); }
          50%      { transform: scale(1.04); filter: brightness(1.2); }
        }
        @keyframes maskBounce {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-6px); }
        }
        @keyframes scanLine {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .race-bg::before {
          content: '';
          position: absolute;
          inset: 0;
          background: radial-gradient(ellipse at top, rgba(255,107,107,0.08), transparent 60%);
          pointer-events: none;
        }
        .race-bg::after {
          content: '';
          position: absolute;
          top: 0; left: 0;
          width: 30%; height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255,107,107,0.06), transparent);
          animation: scanLine 4s linear infinite;
          pointer-events: none;
        }
      `}</style>

      {tableModals}
    </div>
  );
};

// ---------------- 手机做题页：全屏 + 大按键 ----------------
const promptSizeCls = (text) => {
  const n = String(text).length;
  if (n <= 12) return 'text-5xl';
  if (n <= 20) return 'text-4xl';
  if (n <= 36) return 'text-2xl';
  return 'text-xl';
};

const PhoneKey = ({ k, label, onKey, tone = 'num', className = '' }) => {
  const toneCls = {
    num: 'bg-[#f6dfa6] text-[#2c261c] text-3xl font-bold',
    fn: 'bg-[#ebc97e] text-[#5a4420] text-lg font-black',
    ok: 'bg-[#1a1a1a] text-white text-xl font-black',
  }[tone];
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        onKey(k);
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`rounded-2xl flex items-center justify-center select-none tabular-nums transition duration-75 active:scale-[0.96] active:brightness-90 ${toneCls} ${className}`}
    >
      {label}
    </button>
  );
};

const PhoneSession = ({
  session, feedback, ready, isRace, progress, elapsed, totalElapsed, correctCount,
  extras, hasTable, onOpenTable, onKey, onReady, onExit,
}) => {
  const { current, input, total, mode, records } = session;
  const fbCls = feedback
    ? feedback.ok
      ? 'bg-emerald-500/25 ring-2 ring-emerald-400'
      : feedback.skipped
        ? 'bg-slate-400/25 ring-2 ring-slate-400'
        : 'bg-[#ff6b6b]/25 ring-2 ring-[#ff6b6b]'
    : 'bg-white/10';
  const keyH = 'h-[clamp(3rem,8.2dvh,4.25rem)]';
  const extraKeys = [
    extras.neg && { k: 'sign', label: '±' },
    extras.frac && { k: '/', label: '/' },
  ].filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-[#f3e6c8] text-[#1a1a1a] select-none overscroll-none"
      style={{
        touchAction: 'manipulation',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div className="flex items-center h-12 px-1 flex-shrink-0">
        <button
          type="button"
          onClick={onExit}
          className="flex items-center gap-1 px-2 py-2 text-[#6b5428] active:opacity-60"
        >
          <ChevronLeft size={20} />
          <span className="text-sm font-black">退出</span>
        </button>
        <div className="flex-1 min-w-0 text-center text-xs font-black text-[#6b5428]/80 truncate">
          {session.subName} · {mode === 'race' ? '挑战' : '训练'}
        </div>
        {hasTable ? (
          <button
            type="button"
            onClick={onOpenTable}
            className="p-2 text-[#6b5428] active:opacity-60"
            title="对照表"
          >
            <BookOpen size={18} />
          </button>
        ) : (
          <span className="w-9" />
        )}
      </div>

      {isRace && ready && total !== Infinity && (
        <div className="px-4 flex-shrink-0">
          <BossHpBar correctCount={correctCount} total={total} />
        </div>
      )}

      <div
        className={`relative mx-3 flex-1 min-h-0 rounded-[1.75rem] bg-[#1a1a1a] text-white flex flex-col px-5 pt-4 pb-4 overflow-hidden ${
          isRace && ready ? 'race-bg' : ''
        }`}
      >
        <div className="flex items-center justify-between text-[11px] font-black tabular-nums text-white/55 relative z-10">
          <span className="text-sm text-white/80">{progress.replace(/\s/g, '')}</span>
          <span>
            本题 {fmtMs(elapsed)} · 总计 {fmtDuration(totalElapsed)}
          </span>
        </div>

        <div className="flex-1 min-h-0 flex items-center justify-center overflow-y-auto relative z-10">
          <p className={`${promptSizeCls(current.prompt)} font-black tracking-tight text-center break-words leading-tight py-2`}>
            {current.prompt}
          </p>
        </div>

        <div className={`relative z-10 rounded-2xl h-[4.5rem] flex-shrink-0 flex items-center justify-center gap-3 px-4 transition-all duration-150 ${fbCls}`}>
          {feedback && (
            <span
              className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-white ${
                feedback.ok ? 'bg-emerald-500' : feedback.skipped ? 'bg-slate-400' : 'bg-[#ff6b6b]'
              }`}
              style={{ animation: 'fb-pop 180ms ease-out' }}
            >
              {feedback.ok ? <Check size={22} strokeWidth={3.5} /> : <X size={22} strokeWidth={3.5} />}
            </span>
          )}
          <p className="text-4xl font-black tracking-tight tabular-nums truncate">
            {feedback && !feedback.ok ? (
              <>
                {!feedback.skipped && <span className="text-white/40 mr-3 line-through">{input}</span>}
                <span className="text-amber-300">{feedback.answer}</span>
              </>
            ) : input === '' ? (
              <span className="text-white/25 text-xl font-bold">点下方键盘作答</span>
            ) : (
              input
            )}
          </p>
        </div>

        <div className="relative z-10 mt-2 text-right text-[10px] font-black tabular-nums text-white/40">
          正确 {correctCount} / 已答 {records.length}
        </div>
      </div>

      <div className="px-3 pt-3 flex-shrink-0 space-y-2">
        <div className="grid grid-cols-3 gap-2">
          <PhoneKey k="skip" label="跳过" tone="fn" onKey={onKey} className={keyH} />
          <PhoneKey k="clear" label="清空" tone="fn" onKey={onKey} className={keyH} />
          <PhoneKey k="back" label="退格" tone="fn" onKey={onKey} className={keyH} />
        </div>
        {extraKeys.length > 0 && (
          <div className={`grid gap-2 ${extraKeys.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {extraKeys.map((x) => (
              <PhoneKey key={x.k} k={x.k} label={x.label} tone="fn" onKey={onKey} className="h-11 text-2xl" />
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <PhoneKey key={d} k={d} label={d} onKey={onKey} className={keyH} />
          ))}
          <PhoneKey k="." label="." onKey={onKey} className={keyH} />
          <PhoneKey k="0" label="0" onKey={onKey} className={keyH} />
          <PhoneKey k="ok" label="确认" tone="ok" onKey={onKey} className={keyH} />
        </div>
      </div>

      {!ready && (
        <div
          className="absolute inset-0 z-[110] flex items-center justify-center"
          onClick={onReady}
          role="button"
          tabIndex={0}
          aria-label="点击开始"
        >
          <div className="absolute inset-0 bg-[#1a1a1a]/95 backdrop-blur-md" />
          <div className="relative text-center px-6">
            <div className="text-[10px] font-black uppercase tracking-[0.4em] text-white/50 mb-3">
              {isRace ? 'RANKED · BOSS BATTLE' : 'TRAINING · FOCUS'}
            </div>
            <div
              className="text-5xl font-black italic mb-4"
              style={{
                color: isRace ? '#ff6b6b' : '#d6b779',
                animation: 'maskBreath 2.4s ease-in-out infinite',
              }}
            >
              点击开始
            </div>
            <div className="text-sm font-medium text-white/60">
              {session.subName} · {total === Infinity ? '不限题数' : `${total} 题`}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExit();
              }}
              className="mt-10 text-xs font-black tracking-widest text-white/45 px-4 py-2"
            >
              返回
            </button>
          </div>
        </div>
      )}

      <style>{`
        @keyframes fb-pop {
          0%   { transform: scale(0.3); opacity: 0; }
          60%  { transform: scale(1.15); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes maskBreath {
          0%, 100% { transform: scale(1);    filter: brightness(1); }
          50%      { transform: scale(1.04); filter: brightness(1.2); }
        }
        @keyframes scanLine {
          0%   { transform: translateX(-100%); }
          100% { transform: translateX(100%); }
        }
        .race-bg::before {
          content: '';
          position: absolute;
          inset: 0;
          background: radial-gradient(ellipse at top, rgba(255,107,107,0.08), transparent 60%);
          pointer-events: none;
        }
        .race-bg::after {
          content: '';
          position: absolute;
          top: 0; left: 0;
          width: 30%; height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255,107,107,0.06), transparent);
          animation: scanLine 4s linear infinite;
          pointer-events: none;
        }
      `}</style>
    </div>
  );
};

// ---------------- BOSS HP 条（排位模式装饰） ----------------
const BossHpBar = ({ correctCount, total }) => {
  const hpPct = Math.max(0, 100 - (correctCount / total) * 100);
  const dead = hpPct <= 0;
  return (
    <div className="mb-3 px-1">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest mb-1.5">
        <span className="flex items-center gap-1.5 text-[#ff6b6b]">
          <span className="text-base leading-none" style={{ animation: dead ? 'none' : 'maskBreath 1.6s ease-in-out infinite' }}>
            {dead ? '💀' : '👹'}
          </span>
          <span>BOSS HP</span>
        </span>
        <span className="tabular-nums text-slate-400">
          {Math.round(hpPct)} / 100
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full transition-all duration-500"
          style={{
            width: `${hpPct}%`,
            background: dead
              ? '#94a3b8'
              : 'linear-gradient(90deg,#ff6b6b 0%,#8d7348 80%,#facc15 100%)',
            boxShadow: dead ? 'none' : '0 0 8px rgba(255,107,107,0.5)',
          }}
        />
      </div>
    </div>
  );
};

// ---------------- 百化分对照表弹层 ----------------
const BaiHuaFenTableModal = ({ onClose }) => {
  // ESC 关闭
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-[2rem] p-5 sm:p-8 max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-2xl font-black italic">百化分对照表</h3>
            <p className="text-xs font-medium text-slate-400 mt-1">
              1/3 ~ 1/19，小数与百分比均保留 2 位
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#e8d5b0] hover:bg-[#1a1a1a] hover:text-white transition-colors flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {BAI_HUA_FEN_TABLE.map((f) => (
            <div
              key={f.den}
              className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#e8d5b0]/60 border border-[#e8d5b0] hover:border-[#1a1a1a] hover:bg-white transition-all"
            >
              <span className="font-black text-xl italic text-[#1a1a1a]">
                1/{f.den}
              </span>
              <div className="text-right leading-tight">
                <div className="text-lg font-black tabular-nums text-[#1a1a1a]">
                  {f.dec.toFixed(2)}
                </div>
                <div className="text-sm font-bold tabular-nums text-[#6b5428] mt-0.5">
                  {f.pct.toFixed(2)}%
                </div>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mt-6 text-center">
          按 ESC 或点击空白处关闭
        </p>
      </div>
    </div>
  );
};

// ---------------- Result ----------------
const ResultView = ({ result, onRetry, onHome }) => {
  if (!result) return null;
  const accuracy = Math.round((result.correct / result.total) * 100);

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <div className="bg-[#1a1a1a] text-white rounded-[2.5rem] p-6 sm:p-10 text-center relative overflow-hidden">
        <div className="absolute top-8 right-8 w-40 h-40 bg-[#2c261c] rounded-full blur-[50px] opacity-40" />
        <div className="relative">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[#2c261c] text-white flex items-center justify-center mb-4">
            <Trophy size={28} />
          </div>
          <p className="text-xs font-black uppercase tracking-widest opacity-60 mb-1">
            {result.subName} · 挑战结果
          </p>
          <p className="text-5xl font-black italic">{accuracy}%</p>
          <p className="text-sm font-medium opacity-60 mt-1">
            共 {result.total} 题 · 正确 {result.correct} · 错误 {result.wrong} · 跳过{' '}
            {result.skipped}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 mt-8">
          <StatCell label="总用时" value={fmtMs(result.totalMs)} />
          <StatCell label="平均用时" value={fmtMs(result.avgMs)} />
        </div>
      </div>

      {result.selfReport ? (
        <p className="text-xs font-medium text-slate-500 text-center">
          本场对错为自觉申报，不计键盘错因。
        </p>
      ) : (
        <ErrorBreakdown records={result.records} />
      )}

      <div className="bg-white rounded-[2rem] p-6 border border-[#e8d5b0]">
        <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-4">答题明细</p>
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {result.records.map((r, i) => (
            <div
              key={i}
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-0 py-2 border-b border-[#e8d5b0] last:border-0 text-sm"
            >
              <div className="flex items-center space-x-3 flex-1 min-w-0">
                <span className="text-[10px] font-black text-slate-400 w-6">#{i + 1}</span>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${
                    r.isCorrect
                      ? 'bg-emerald-500 text-white'
                      : r.skipped
                        ? 'bg-slate-300 text-white'
                        : 'bg-[#ff6b6b] text-white'
                  }`}
                >
                  {r.isCorrect ? <Check size={12} /> : <X size={12} />}
                </span>
                <span className="font-bold truncate">{r.prompt}</span>
              </div>
              <div className="flex items-center space-x-3 flex-shrink-0 ml-[4.25rem] sm:ml-3">
                <span className="text-xs text-slate-400">
                  {r.skipped ? '已跳过' : `你的答案: ${r.userAnswer}`}
                </span>
                {!r.isCorrect && (
                  <span className="text-xs font-black text-[#6b5428]">= {r.answer}</span>
                )}
                <span className="text-[10px] font-black text-slate-400 w-12 text-right">
                  {fmtMs(r.timeMs)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          onClick={onRetry}
          className="flex-1 basis-full sm:basis-0 bg-[#1a1a1a] text-white font-black py-4 rounded-2xl hover:bg-[#2c261c] hover:text-white transition-all uppercase tracking-widest text-xs flex items-center justify-center space-x-2"
        >
          <RotateCcw size={14} />
          <span>再来一组</span>
        </button>
        <button
          onClick={onHome}
          className="flex-1 sm:flex-none py-3.5 sm:py-0 px-6 bg-white border border-[#e8d5b0] text-[#1a1a1a] font-black rounded-2xl hover:border-[#1a1a1a] transition-all uppercase tracking-widest text-xs"
        >
          返回
        </button>
      </div>
    </div>
  );
};

const StatCell = ({ label, value }) => (
  <div className="bg-white/10 rounded-2xl p-4">
    <p className="text-[10px] font-black uppercase tracking-widest opacity-60">{label}</p>
    <p className="text-xl font-black italic mt-1">{value}</p>
  </div>
);

// ---------------- History ----------------
const HistoryView = ({ onBack }) => {
  const [list, setList] = useState(() => loadHistory());

  const clearAll = () => {
    if (list.length === 0) return;
    if (confirm('确定要清空所有历史记录吗？该操作不可恢复。')) {
      saveHistory([]);
      setList([]);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="flex items-center space-x-2 text-slate-400 hover:text-black transition-colors"
        >
          <ChevronLeft size={18} />
          <span className="text-xs font-black uppercase tracking-widest">返回</span>
        </button>
        <h2 className="text-2xl font-black italic">历史记录</h2>
        <button
          onClick={clearAll}
          disabled={list.length === 0}
          className="text-xs font-black uppercase tracking-widest text-slate-400 hover:text-[#ff6b6b] disabled:opacity-30 transition-colors"
        >
          清空
        </button>
      </div>

      {list.length === 0 ? (
        <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-16 text-center">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[#e8d5b0] flex items-center justify-center mb-4 text-slate-400">
            <HistoryIcon size={28} />
          </div>
          <p className="text-sm font-bold text-slate-400">暂无历史记录</p>
          <p className="text-xs text-slate-400 mt-1">完成一次「限时挑战」后会在此留下成绩</p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((r) => {
            const accuracy = Math.round((r.correct / r.total) * 100);
            return (
              <div
                key={r.id}
                className="bg-white rounded-2xl border border-[#e8d5b0] p-4 sm:p-5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-black italic truncate">{r.subName}</p>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mt-1">
                    {new Date(r.completedAt).toLocaleString('zh-CN')}
                  </p>
                </div>
                <div className="flex items-center space-x-3 sm:space-x-6 flex-shrink-0">
                  <HistoryStat label="正确率" value={`${accuracy}%`} accent />
                  <HistoryStat label="总用时" value={fmtMs(r.totalMs)} />
                  <HistoryStat label="平均" value={fmtMs(r.avgMs)} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const HistoryStat = ({ label, value, accent }) => (
  <div className="text-right">
    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</p>
    <p className={`text-sm font-black italic ${accent ? 'text-[#1a1a1a]' : 'text-slate-600'}`}>
      {value}
    </p>
  </div>
);

export default NumericPractice;
