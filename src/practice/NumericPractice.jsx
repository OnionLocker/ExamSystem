import { useEffect, useMemo, useRef, useState } from 'react';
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
  Sparkles,
  ArrowRight,
  Clock,
  Target,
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
import {
  pickWrong,
  recordWrong,
  recordRecallCorrect,
  wrongCountsBySub,
  totalWrong,
} from './wrongPool.js';
import ErrorBreakdown from './ErrorBreakdown.jsx';
import { loadHistory, saveHistory } from './history.js';
import SelfReportSession from './SelfReportSession.jsx';
import { useIsPhone } from './useIsPhone.js';

const RACE_SIZE_DEFAULT = 10;
const RACE_SIZE_PRESETS = [5, 10, 20, 50];
const RACE_SIZE_MIN = 1;
const RACE_SIZE_MAX = 200;

// 作答反馈展示时长（毫秒）
const FEEDBACK_CORRECT_MS = 160;
const FEEDBACK_CHOICE_CORRECT_MS = 260;
const FEEDBACK_WRONG_MS = 700;
const FEEDBACK_SKIP_MS = 320;

const CHOICE_LETTERS = ['A', 'B', 'C', 'D'];

const fmtMs = (ms) => {
  if (ms == null || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${ms} 毫秒`;
  return `${(ms / 1000).toFixed(1)} 秒`;
};

const fmtDuration = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
};

// 出下一题：先问错题池有没有欠着的，没有才现生成一道新的
const nextQuestion = (genKey, subId, records = []) =>
  pickWrong(subId, records.map((r) => r.prompt)) || generate(genKey);

// 手机键盘的「−」「/」只给真会用到的输入题型
const keypadExtras = (genKey, kind) => {
  let neg = false;
  let frac = false;
  if (!genKey || kind === 'choice' || kind === 'selfReport') return { neg, frac };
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

// 按子项汇总最近本地挑战成绩，直接显示在首页卡片和启动台
const buildSubStats = (historyList) => {
  const map = {};
  for (const r of historyList || []) {
    if (!r?.subId || !r.total) continue;
    if (!map[r.subId]) {
      map[r.subId] = { sessions: 0, total: 0, correct: 0, totalMs: 0, lastAcc: null, lastAvgMs: null };
    }
    const st = map[r.subId];
    if (st.sessions === 0) {
      st.lastAcc = Math.round((r.correct / r.total) * 100);
      st.lastAvgMs = r.avgMs;
    }
    // 汇总最近 5 场作为稳定参考
    if (st.sessions < 5) {
      st.total += r.total;
      st.correct += r.correct;
      st.totalMs += r.totalMs || 0;
    }
    st.sessions += 1;
  }
  const out = {};
  for (const [id, st] of Object.entries(map)) {
    out[id] = {
      sessions: st.sessions,
      acc: st.total > 0 ? Math.round((st.correct / st.total) * 100) : st.lastAcc,
      avgMs: st.total > 0 ? Math.round(st.totalMs / st.total) : st.lastAvgMs,
    };
  }
  return out;
};

const DEFAULT_SUB_ID = ZILIAO_DRILL_GROUPS[0].subs[0].id;

const KIND_LABEL = {
  choice: '四选一',
  selfReport: '长文找数',
  input: '快算填空',
};

// ---------------- 主组件：资料分析快训 ----------------
const NumericPractice = ({ taskNavigation, onTaskNavigationConsumed }) => {
  const [view, setView] = useState('home'); // 'home' | 'session' | 'result' | 'history'
  const [selectedSubId, setSelectedSubId] = useState(DEFAULT_SUB_ID);
  const [mode, setMode] = useState('race');
  const [raceSize, setRaceSize] = useState(RACE_SIZE_DEFAULT);
  const [showHomeTable, setShowHomeTable] = useState(false);

  const [session, setSession] = useState(null);
  const [sessionResult, setSessionResult] = useState(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  const historyList = useMemo(() => {
    void historyVersion;
    return loadHistory();
  }, [historyVersion]);

  const subStats = useMemo(() => buildSubStats(historyList), [historyList]);
  const wrongCounts = useMemo(() => {
    void historyVersion;
    return wrongCountsBySub();
  }, [historyVersion]);
  const wrongTotalCount = useMemo(() => {
    void historyVersion;
    return totalWrong();
  }, [historyVersion]);

  useEffect(() => {
    if (taskNavigation?.taskType !== 'numeric') return undefined;
    const timer = setTimeout(() => {
      const hit = findDrillItem(taskNavigation.subId);
      if (hit) {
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
    setHistoryVersion((v) => v + 1);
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
    const item = findDrillItem(subId);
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
      avgMs: records.length > 0 ? Math.round(totalMs / records.length) : 0,
      records,
      selfReport: item?.kind === 'selfReport',
      isChoice: item?.kind === 'choice',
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
    setHistoryVersion((v) => v + 1);
    setSessionResult(result);
    setView('result');
  };

  if (view === 'session') {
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
  if (view === 'result') {
    return (
      <ResultView
        result={sessionResult}
        onRetry={() => startSession(sessionResult?.subId || selectedSubId)}
        onHome={goHome}
      />
    );
  }
  if (view === 'history') {
    return (
      <HistoryView
        onBack={() => {
          setHistoryVersion((v) => v + 1);
          setView('home');
        }}
      />
    );
  }

  return (
    <div className="w-full max-w-[1280px] mx-auto space-y-6">
      <DrillHomeView
        selectedSubId={selectedSubId}
        mode={mode}
        raceSize={raceSize}
        subStats={subStats}
        wrongCounts={wrongCounts}
        wrongTotalCount={wrongTotalCount}
        totalSessions={historyList.length}
        onPickSub={setSelectedSubId}
        onPickMode={setMode}
        onPickRaceSize={setRaceSize}
        onStart={startSession}
        onOpenHistory={() => setView('history')}
        onOpenTable={() => setShowHomeTable(true)}
      />

      {showHomeTable && (
        <BaiHuaFenTableModal onClose={() => setShowHomeTable(false)} />
      )}
    </div>
  );
};

// ---------------- 首页：顶部启动台 + 3 组 × 4 列均匀卡片网格 ----------------
const DrillHomeView = ({
  selectedSubId,
  mode,
  raceSize,
  subStats,
  wrongCounts,
  wrongTotalCount,
  totalSessions,
  onPickSub,
  onPickMode,
  onPickRaceSize,
  onStart,
  onOpenHistory,
  onOpenTable,
}) => {
  const selected = findDrillItem(selectedSubId) || ZILIAO_DRILL_GROUPS[0].subs[0];
  const selectedStats = subStats[selected.id];
  const selectedWrong = wrongCounts[selected.id] || 0;
  const canPopup = selected.kind !== 'selfReport';

  const openPopup = async () => {
    if (!canPopup) return;
    const w = 440;
    const h = selected.kind === 'choice' ? 380 : 300;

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
    <div className="space-y-6">
      {/* 顶栏轻量工具行：统计胶囊 + 百化分速查 + 历史记录 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#6b5428]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d6c29b] bg-[#fbf5e8] px-3 py-1.5">
            <Target size={13} className="text-[#8c6a2b]" />
            <span>已完成 {totalSessions} 场挑战</span>
          </span>
          {wrongTotalCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ddb8a9] bg-[#f9ebe4] px-3 py-1.5 text-[#9c3f2e]">
              <span>错题池待清 {wrongTotalCount} 题</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenTable}
            className="flex items-center gap-1.5 rounded-xl border border-[#d6c29b] bg-[#fbf5e8] px-3.5 py-2 text-xs font-black text-[#4d3b1b] hover:border-[#1c1914] hover:text-[#1c1914] transition-colors"
          >
            <BookOpen size={14} />
            <span>百化分速查</span>
          </button>
          <button
            type="button"
            onClick={onOpenHistory}
            className="flex items-center gap-1.5 rounded-xl border border-[#d6c29b] bg-[#fbf5e8] px-3.5 py-2 text-xs font-black text-[#4d3b1b] hover:border-[#1c1914] hover:text-[#1c1914] transition-colors"
          >
            <HistoryIcon size={14} />
            <span>历史记录</span>
          </button>
        </div>
      </div>

      {/* 顶部启动台：选中即开练，无需滑到底部 */}
      <div className="rounded-[2rem] bg-[#1c1914] text-[#f5ead4] p-5 sm:p-7 shadow-lg shadow-black/10 relative overflow-hidden">
        <div
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #c89d4c 0%, transparent 70%)' }}
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-black tracking-wider px-2.5 py-0.5 rounded-full bg-white/10 text-[#ebd29a]">
                {selected.groupName}
              </span>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full border border-white/15 text-[#f5ead4]/75">
                {KIND_LABEL[selected.kind] || '快算'}
              </span>
              {selected.recommended && (
                <span className="inline-flex items-center gap-1 text-[11px] font-black px-2.5 py-0.5 rounded-full bg-[#c89d4c]/25 text-[#f3d48c]">
                  <Sparkles size={11} />
                  <span>高优先提分</span>
                </span>
              )}
            </div>

            <h3 className="text-2xl sm:text-3xl font-black tracking-tight text-[#fbf5e8]">
              {selected.name}
            </h3>
            <p className="text-xs sm:text-sm text-[#f5ead4]/70 leading-relaxed max-w-2xl">
              {selected.hint}
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs font-bold text-[#f5ead4]/60">
              {selectedStats ? (
                <>
                  <span>近期正确率 <strong className="text-[#f0cf85]">{selectedStats.acc}%</strong></span>
                  <span>·</span>
                  <span>单题均时 <strong className="text-[#fbf5e8]">{fmtMs(selectedStats.avgMs)}</strong></span>
                  <span>·</span>
                  <span>累计 {selectedStats.sessions} 场</span>
                </>
              ) : (
                <span>本项暂无挑战记录，建议先做 10 题摸底</span>
              )}
              {selectedWrong > 0 && (
                <>
                  <span>·</span>
                  <span className="text-[#ff9c8a]">待清错题 {selectedWrong} 道</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col items-stretch sm:items-end gap-3 shrink-0">
            {/* 模式与题数 */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded-xl bg-white/10 p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => onPickMode('race')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-black transition-all ${
                    mode === 'race' ? 'bg-[#ebd29a] text-[#1c1914]' : 'text-[#f5ead4]/75 hover:text-[#fbf5e8]'
                  }`}
                >
                  限时挑战
                </button>
                <button
                  type="button"
                  onClick={() => onPickMode('train')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-black transition-all ${
                    mode === 'train' ? 'bg-[#ebd29a] text-[#1c1914]' : 'text-[#f5ead4]/75 hover:text-[#fbf5e8]'
                  }`}
                >
                  自由训练
                </button>
              </div>

              {mode === 'race' && (
                <RaceSizePicker value={raceSize} onChange={onPickRaceSize} dark />
              )}
            </div>

            {/* 开始与小窗 */}
            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => onStart(selected.id)}
                className="flex-1 sm:flex-initial sm:min-w-[200px] bg-[#ebd29a] text-[#1c1914] font-black px-6 py-3.5 rounded-2xl hover:bg-[#f4dfb0] active:scale-[0.99] transition-all text-sm flex items-center justify-center gap-2 shadow-md shadow-black/20"
              >
                <Play size={16} fill="currentColor" />
                <span>开始{mode === 'race' ? `挑战（${raceSize} 题）` : '训练'}</span>
              </button>
              {canPopup && (
                <button
                  type="button"
                  onClick={openPopup}
                  title="悬浮小窗练习（支持置顶小窗）"
                  className="hidden sm:inline-flex items-center gap-1.5 px-4 py-3.5 rounded-2xl border border-white/15 bg-white/8 text-[#f5ead4] hover:bg-white/15 text-xs font-black transition-colors"
                >
                  <PictureInPicture2 size={14} />
                  <span>小窗</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 3 组 × 4 列卡片矩阵：每行严格铺满 4 张，无缺口 */}
      <div className="space-y-5">
        {ZILIAO_DRILL_GROUPS.map((group, idx) => (
          <section
            key={group.id}
            className="rounded-[1.75rem] border border-[#d8c49e] bg-[#f5ebd5]/95 p-5 sm:p-6 shadow-sm shadow-[#4a3918]/[0.04]"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-[#1c1914] text-[#ebd29a] text-[11px] font-black tabular-nums">
                  0{idx + 1}
                </span>
                <h3 className="text-base font-black text-[#1c1914]">{group.name}</h3>
              </div>
              <p className="text-xs font-medium text-[#7b6640]">{group.desc}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {group.subs.map((sub) => {
                const isSelected = sub.id === selected.id;
                const st = subStats[sub.id];
                const wrongN = wrongCounts[sub.id] || 0;

                return (
                  <div
                    key={sub.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onPickSub(sub.id)}
                    onDoubleClick={() => onStart(sub.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onPickSub(sub.id);
                      }
                    }}
                    className={`group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all cursor-pointer select-none ${
                      isSelected
                        ? 'border-[#1c1914] bg-[#1c1914] text-[#fbf5e8] shadow-md shadow-black/15'
                        : 'border-[#d8c49e] bg-[#fcf7eb] text-[#1c1914] hover:border-[#8c6a2b] hover:shadow-sm'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[15px] font-black leading-snug">{sub.name}</div>
                        {sub.recommended ? (
                          <span
                            className={`shrink-0 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-black ${
                              isSelected
                                ? 'bg-[#ebd29a]/20 text-[#f3d48c]'
                                : 'bg-[#efe1be] text-[#7c5818]'
                            }`}
                          >
                            <Sparkles size={10} />
                            <span>推荐</span>
                          </span>
                        ) : (
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isSelected
                                ? 'bg-white/10 text-[#f5ead4]/70'
                                : 'bg-[#f1e5ca] text-[#7b6640]'
                            }`}
                          >
                            {KIND_LABEL[sub.kind] || '快算'}
                          </span>
                        )}
                      </div>

                      <p
                        className={`mt-2 text-xs leading-relaxed line-clamp-2 ${
                          isSelected ? 'text-[#f5ead4]/70' : 'text-[#6c5a3b]'
                        }`}
                      >
                        {sub.hint}
                      </p>
                    </div>

                    <div
                      className={`mt-4 pt-3 border-t flex items-center justify-between gap-2 ${
                        isSelected ? 'border-white/12' : 'border-[#eadbc0]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums min-w-0 truncate">
                        {st ? (
                          <>
                            <span className={isSelected ? 'text-[#f0cf85]' : 'text-[#2e6f4e]'}>
                              {st.acc}%
                            </span>
                            <span className={isSelected ? 'text-[#f5ead4]/55' : 'text-[#8a7652]'}>
                              均 {fmtMs(st.avgMs)}
                            </span>
                          </>
                        ) : (
                          <span className={isSelected ? 'text-[#f5ead4]/45' : 'text-[#9b8764]'}>
                            待摸底
                          </span>
                        )}
                        {wrongN > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                              isSelected
                                ? 'bg-[#ff6b6b]/25 text-[#ffb4a8]'
                                : 'bg-[#f9e4dc] text-[#a53e2b]'
                            }`}
                          >
                            欠 {wrongN}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        title={`直接开始「${sub.name}」`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onStart(sub.id);
                        }}
                        className={`shrink-0 w-7 h-7 rounded-xl flex items-center justify-center transition-all ${
                          isSelected
                            ? 'bg-[#ebd29a] text-[#1c1914] hover:bg-[#f5e4bc]'
                            : 'bg-[#efe2c4] text-[#4d3b1b] group-hover:bg-[#1c1914] group-hover:text-[#ebd29a]'
                        }`}
                      >
                        <Play size={12} fill="currentColor" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

// 挑战题数选择器（紧凑深浅双主题）
const RaceSizePicker = ({ value, onChange, dark = false }) => {
  const isPreset = RACE_SIZE_PRESETS.includes(Number(value));
  const clamp = (n) => Math.max(RACE_SIZE_MIN, Math.min(RACE_SIZE_MAX, n));
  return (
    <div className="flex items-center flex-wrap gap-1.5">
      {RACE_SIZE_PRESETS.map((n) => {
        const active = Number(value) === n;
        return (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-black transition-all border tabular-nums ${
              dark
                ? active
                  ? 'bg-[#ebd29a] text-[#1c1914] border-[#ebd29a]'
                  : 'bg-white/8 text-[#f5ead4]/80 border-white/15 hover:border-white/35'
                : active
                  ? 'bg-[#1c1914] text-white border-[#1c1914]'
                  : 'bg-[#fcf7eb] text-[#1c1914] border-[#d6c29b] hover:border-[#1c1914]'
            }`}
          >
            {n}题
          </button>
        );
      })}
      <div
        className={`flex items-center rounded-lg border px-2 py-1 transition-all ${
          dark
            ? !isPreset
              ? 'bg-[#ebd29a] border-[#ebd29a] text-[#1c1914]'
              : 'bg-white/8 border-white/15 text-[#f5ead4]/80'
            : !isPreset
              ? 'bg-[#1c1914] border-[#1c1914] text-white'
              : 'bg-[#fcf7eb] border-[#d6c29b] text-[#1c1914]'
        }`}
      >
        <input
          type="number"
          min={RACE_SIZE_MIN}
          max={RACE_SIZE_MAX}
          value={isPreset ? '' : value}
          placeholder="自定"
          aria-label="自定义题数"
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') return onChange('');
            const n = parseInt(raw, 10);
            if (!Number.isNaN(n)) onChange(clamp(n));
          }}
          onBlur={(e) => {
            if (e.target.value === '') return;
            const n = parseInt(e.target.value, 10);
            if (Number.isNaN(n)) onChange(RACE_SIZE_DEFAULT);
            else onChange(clamp(n));
          }}
          className="w-12 bg-transparent text-center text-xs font-black focus:outline-none tabular-nums placeholder:text-current placeholder:opacity-45"
        />
      </div>
    </div>
  );
};

// ---------------- 做题页（同时支持四选一快捷按键 & 键盘数值填空） ----------------
const SessionView = ({ session, setSession, onExit, onFinishRace }) => {
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState(null); // null | { ok, skipped, answer, chosenIdx, explain, waitManual }
  const [showTable, setShowTable] = useState(false);
  const timerRef = useRef(null);
  const pendingRef = useRef(null);
  const isPhone = useIsPhone();
  const genKey = session?.genKey;
  const kind = session?.kind;
  const baseExtras = useMemo(() => keypadExtras(genKey, kind), [genKey, kind]);

  const ready = !!session?.ready;
  const isRace = session?.mode === 'race';
  const isChoice = Array.isArray(session?.current?.choices) && session.current.choices.length > 0;

  const handleReady = () => {
    if (!session || session.ready) return;
    const now = Date.now();
    setSession((s) => (s ? { ...s, ready: true, startedAt: now, questionStartedAt: now } : s));
  };

  const handleExit = () => {
    onExit();
  };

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

  useEffect(() => {
    const onKey = (e) => {
      if (!session) return;
      if (showTable) return;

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

      if (feedback) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          flushAdvance();
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (isChoice) {
        const lower = e.key.toLowerCase();
        if (e.key >= '1' && e.key <= '4') {
          e.preventDefault();
          submitChoice(Number(e.key));
        } else if (lower === 'a' || lower === 'b' || lower === 'c' || lower === 'd') {
          e.preventDefault();
          submitChoice(lower.charCodeAt(0) - 96);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          skip();
        }
        return;
      }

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
  }, [session, feedback, showTable, isChoice]);

  if (!session) return null;
  const { current, input, index, total, mode, records } = session;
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
  }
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
    if (fb.waitManual) return;
    const delay = fb.skipped
      ? FEEDBACK_SKIP_MS
      : fb.ok
        ? (isChoice ? FEEDBACK_CHOICE_CORRECT_MS : FEEDBACK_CORRECT_MS)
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
  }

  function submitChoice(choiceNum) {
    if (feedback || !isChoice) return;
    const timeMs = Date.now() - session.questionStartedAt;
    const isCorrect = judge(current, String(choiceNum));
    if (isCorrect) playCorrect();
    else playWrong();

    const chosenLabel = current.choices?.[choiceNum - 1] ?? String(choiceNum);
    const correctLabel = current.choices?.[Number(current.answer) - 1] ?? String(current.answer);
    const chosenLetter = CHOICE_LETTERS[choiceNum - 1] || String(choiceNum);
    const correctLetter = CHOICE_LETTERS[Number(current.answer) - 1] || String(current.answer);

    const rec = {
      prompt: current.prompt,
      answer: `${correctLetter}. ${correctLabel}`,
      userAnswer: `${chosenLetter}. ${chosenLabel}`,
      explain: current.explain || '',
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
        choices: current.choices,
        explain: current.explain,
        badge: current.badge,
        userAnswer: String(choiceNum),
      });
    }

    const newRecords = [...records, rec];
    scheduleAdvance(newRecords, {
      ok: isCorrect,
      skipped: false,
      chosenIdx: choiceNum,
      answer: `${correctLetter}. ${correctLabel}`,
      explain: current.explain || '',
      waitManual: !isCorrect && Boolean(current.explain),
    });
  }

  function submit() {
    if (feedback) return;
    if (input === '' || input === '-' || input === '.' || input === '/' || input === ':') return;
    const timeMs = Date.now() - session.questionStartedAt;
    const isCorrect = judge(current, input);
    if (isCorrect) playCorrect();
    else playWrong();

    const rec = {
      prompt: current.prompt,
      answer: current.answer,
      userAnswer: input,
      explain: current.explain || '',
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
        explain: current.explain,
        answerKind: current.answerKind,
        userAnswer: input,
      });
    }

    const newRecords = [...records, rec];
    scheduleAdvance(newRecords, {
      ok: isCorrect,
      skipped: false,
      answer:
        typeof current.displayAnswer === 'function'
          ? current.displayAnswer(current.answer)
          : current.answer,
      explain: current.explain || '',
      waitManual: !isCorrect && Boolean(current.explain),
    });
  }

  function skip() {
    if (feedback) return;
    const timeMs = Date.now() - session.questionStartedAt;
    const correctAnswerText = isChoice
      ? `${CHOICE_LETTERS[Number(current.answer) - 1] || current.answer}. ${current.choices?.[Number(current.answer) - 1] ?? ''}`
      : typeof current.displayAnswer === 'function'
        ? current.displayAnswer(current.answer)
        : current.answer;

    const rec = {
      prompt: current.prompt,
      answer: correctAnswerText,
      userAnswer: null,
      explain: current.explain || '',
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
      choices: current.choices,
      explain: current.explain,
      badge: current.badge,
      answerKind: current.answerKind,
      userAnswer: null,
    });
    const newRecords = [...records, rec];
    scheduleAdvance(newRecords, {
      ok: false,
      skipped: true,
      answer: correctAnswerText,
      explain: current.explain || '',
      waitManual: isChoice && Boolean(current.explain),
    });
  }

  const totalStr = total === Infinity ? '∞' : String(total);
  const progress = `${index + 1} / ${totalStr}`;
  const correctCount = records.filter((r) => r.isCorrect).length;

  const fbBg = feedback
    ? feedback.ok
      ? 'bg-emerald-500/20 ring-2 ring-emerald-400'
      : feedback.skipped
        ? 'bg-slate-400/20 ring-2 ring-slate-400'
        : 'bg-[#ff6b6b]/20 ring-2 ring-[#ff6b6b]'
    : 'bg-white/10 ring-0';

  const hasTable =
    session.subId === 'baihuafenMix'
    || session.subId === 'pctToFrac'
    || session.subId === 'pctToFracEst'
    || session.subId === 'growthAmtChoice'
    || session.subId === 'baseQtyChoice';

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
      neg: baseExtras.neg || (!isChoice && answerStr.startsWith('-')),
      frac: baseExtras.frac || (!isChoice && /[/:]/.test(answerStr)),
    };
    return createPortal(
      <>
        <PhoneSession
          session={session}
          feedback={feedback}
          ready={ready}
          isRace={isRace}
          isChoice={isChoice}
          progress={progress}
          elapsed={elapsed}
          totalElapsed={totalElapsed}
          correctCount={correctCount}
          extras={extras}
          hasTable={hasTable}
          onOpenTable={() => setShowTable(true)}
          onKey={pressKey}
          onPickChoice={submitChoice}
          onAdvance={flushAdvance}
          onSkip={skip}
          onReady={handleReady}
          onExit={handleExit}
        />
        {tableModals}
      </>,
      document.body,
    );
  }

  return (
    <div className="max-w-3xl mx-auto relative">
      {/* 顶部导航 */}
      <div className="flex items-center justify-between mb-5">
        <button
          type="button"
          onClick={handleExit}
          className="flex items-center space-x-1.5 text-[#6b5428] hover:text-[#1c1914] transition-colors"
        >
          <ChevronLeft size={18} />
          <span className="text-xs font-black tracking-wider">返回首页</span>
        </button>
        <div className="text-xs font-black tracking-wider text-[#6b5428] flex items-center gap-2">
          <span>
            {session.subName} · {mode === 'race' ? '限时挑战' : '自由训练'}
          </span>
        </div>
        {hasTable ? (
          <button
            type="button"
            onClick={() => setShowTable(true)}
            title="查看百化分对照表"
            className="flex items-center space-x-1.5 text-[#6b5428] hover:text-[#1c1914] transition-colors"
          >
            <BookOpen size={14} />
            <span className="text-xs font-black hidden sm:inline">百化分表</span>
          </button>
        ) : (
          <span className="w-16" />
        )}
      </div>

      {/* 限时挑战进度条 */}
      {isRace && ready && total !== Infinity && (
        <ProgressBar current={index} correctCount={correctCount} total={total} />
      )}

      {/* 题目卡片 */}
      <div className="relative">
        <div className="bg-[#1c1914] text-[#fbf5e8] rounded-[2rem] p-7 sm:p-10 shadow-xl shadow-black/15 relative overflow-hidden">
          {feedback && (
            <div
              className={`absolute inset-0 pointer-events-none transition-opacity ${
                feedback.ok
                  ? 'bg-emerald-500/8'
                  : feedback.skipped
                    ? 'bg-slate-400/8'
                    : 'bg-[#ff6b6b]/8'
              }`}
            />
          )}

          <div className="relative z-10">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black tracking-wider text-[#f5ead4]/60 mb-6">
              <div className="flex items-center gap-2.5">
                <span className="tabular-nums text-[#f0cf85]">{progress}</span>
                {current.badge && (
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-[#f5ead4]/85">
                    {current.badge}
                  </span>
                )}
                {current.fromWrongPool && (
                  <span className="rounded-full bg-[#ff6b6b]/20 px-2 py-0.5 text-[10px] font-black text-[#ffb4a8]">
                    错题重测
                  </span>
                )}
              </div>
              <span className="flex items-center space-x-3 tabular-nums">
                <span>本题 {fmtMs(elapsed)}</span>
                <span className="opacity-40">·</span>
                <span>总计 {fmtDuration(totalElapsed)}</span>
              </span>
            </div>

            <div className={`text-center ${isChoice ? 'py-5 sm:py-7' : 'py-8'}`}>
              <p
                className={`font-black tracking-tight break-words leading-snug ${
                  isChoice
                    ? current.prompt.length > 36
                      ? 'text-xl sm:text-2xl text-left'
                      : 'text-2xl sm:text-3xl'
                    : 'text-4xl md:text-5xl'
                }`}
              >
                {current.prompt}
              </p>
            </div>

            {/* 四选一选项网格 OR 键盘数值输入区 */}
            {isChoice ? (
              <div className="space-y-4 mt-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {current.choices.map((opt, idx) => {
                    const num = idx + 1;
                    const letter = CHOICE_LETTERS[idx];
                    const isRightOpt = Number(current.answer) === num;
                    const isPicked = feedback?.chosenIdx === num;

                    let cardCls =
                      'border-white/15 bg-white/[0.06] text-[#fbf5e8] hover:border-[#ebd29a] hover:bg-white/[0.12]';
                    if (feedback) {
                      if (isRightOpt) {
                        cardCls =
                          'border-emerald-400 bg-emerald-500/20 text-white ring-1 ring-emerald-400/60';
                      } else if (isPicked && !feedback.ok) {
                        cardCls =
                          'border-[#ff6b6b] bg-[#ff6b6b]/20 text-white ring-1 ring-[#ff6b6b]/60';
                      } else {
                        cardCls = 'border-white/8 bg-white/[0.03] text-white/40';
                      }
                    }

                    return (
                      <button
                        key={letter}
                        type="button"
                        disabled={Boolean(feedback)}
                        onClick={() => submitChoice(num)}
                        className={`flex items-center gap-3.5 rounded-2xl border px-4 py-4 text-left transition-all ${cardCls}`}
                      >
                        <span
                          className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm font-black shrink-0 ${
                            feedback && isRightOpt
                              ? 'bg-emerald-500 text-white'
                              : feedback && isPicked && !feedback.ok
                                ? 'bg-[#ff6b6b] text-white'
                                : 'bg-white/10 text-[#ebd29a]'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="text-base sm:text-lg font-bold leading-snug break-words flex-1">
                          {opt}
                        </span>
                        <span className="text-[11px] font-black opacity-35 tabular-nums hidden sm:inline">
                          {num}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 错题/跳过时的考场速解面板 */}
                {feedback && feedback.explain && !feedback.ok && (
                  <div className="rounded-2xl border border-[#ebd29a]/35 bg-[#2a2419] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="text-xs sm:text-sm text-[#f5ead4] leading-relaxed">
                      <span className="font-black text-[#f0cf85] mr-2">考场速解</span>
                      <span>{feedback.explain}</span>
                    </div>
                    <button
                      type="button"
                      onClick={flushAdvance}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ebd29a] text-[#1c1914] px-4 py-2 text-xs font-black hover:bg-[#f5e3b6] transition-colors"
                    >
                      <span>下一题</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  className={`rounded-2xl h-24 flex items-center justify-center px-6 transition-all duration-150 ${fbBg}`}
                >
                  <div className="flex items-center justify-center space-x-4">
                    {feedback && (
                      <span
                        className={`w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 ${
                          feedback.ok
                            ? 'bg-emerald-500 text-white'
                            : feedback.skipped
                              ? 'bg-slate-400 text-white'
                              : 'bg-[#ff6b6b] text-white'
                        }`}
                        style={{ animation: 'fb-pop 180ms ease-out' }}
                      >
                        {feedback.ok ? (
                          <Check size={24} strokeWidth={3.5} />
                        ) : (
                          <X size={24} strokeWidth={3.5} />
                        )}
                      </span>
                    )}
                    <p className="text-3xl sm:text-4xl font-black tracking-tight">
                      {feedback && !feedback.ok ? (
                        <>
                          {!feedback.skipped && (
                            <span className="text-white/40 mr-3 line-through">{input}</span>
                          )}
                          <span className="text-[#f0cf85]">{feedback.answer}</span>
                        </>
                      ) : input === '' ? (
                        <span className="opacity-30 text-xl sm:text-2xl">输入答案后按回车提交</span>
                      ) : (
                        input
                      )}
                    </p>
                  </div>
                </div>

                {feedback && feedback.explain && !feedback.ok && (
                  <div className="rounded-2xl border border-[#ebd29a]/35 bg-[#2a2419] px-4 py-3 flex items-center justify-between gap-3">
                    <p className="text-xs sm:text-sm text-[#f5ead4] leading-relaxed">
                      <span className="font-black text-[#f0cf85] mr-2">提示</span>
                      {feedback.explain}
                    </p>
                    <button
                      type="button"
                      onClick={flushAdvance}
                      className="shrink-0 inline-flex items-center gap-1 rounded-xl bg-[#ebd29a] text-[#1c1914] px-3.5 py-2 text-xs font-black"
                    >
                      <span>下一题</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 底部快捷键提示 + 计数 */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#f5ead4]/45">
              <div className="flex items-center space-x-3">
                {isChoice ? (
                  <>
                    <span>按 1–4 或 A–D 秒选</span>
                    <span>·</span>
                    <span>Esc 跳过</span>
                    {feedback?.waitManual && (
                      <>
                        <span>·</span>
                        <span className="text-[#f0cf85]">回车 / 空格进下一题</span>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <span>回车提交</span>
                    <span>·</span>
                    <span>退格删除</span>
                    <span>·</span>
                    <span>Esc 跳过</span>
                  </>
                )}
              </div>
              <div className="tabular-nums">
                正确 {correctCount} / 已答 {records.length}
              </div>
            </div>
          </div>
        </div>

        {/* 入场蒙版 */}
        {!ready && (
          <div
            className="absolute inset-0 z-30 rounded-[2rem] overflow-hidden flex items-center justify-center cursor-pointer"
            onClick={handleReady}
            role="button"
            tabIndex={0}
            aria-label="按空格开始"
          >
            <div className="absolute inset-0 bg-[#1c1914]/95 backdrop-blur-md" />
            <div
              className="absolute inset-0 opacity-45"
              style={{
                background: isRace
                  ? 'radial-gradient(circle at 30% 50%, rgba(235,210,154,0.28), transparent 60%)'
                  : 'radial-gradient(circle at 70% 40%, rgba(200,157,76,0.25), transparent 60%)',
              }}
            />
            <div className="relative text-center px-6">
              <div className="text-xs font-black tracking-[0.25em] text-[#ebd29a]/75 mb-3">
                {isRace ? `限时挑战 · ${total} 题` : '自由训练 · 心流模式'}
              </div>
              <div className="text-4xl sm:text-5xl font-black text-[#fbf5e8] mb-3">
                按空格开始
              </div>
              <div className="text-sm font-medium text-[#f5ead4]/60">
                {isChoice ? '先扫选项间距与陷阱，按 1–4 或 A–D 直接作答' : '调整呼吸，按空格开始计时'}
              </div>
              <div className="mt-7 inline-flex items-center justify-center gap-2 px-5 py-2 rounded-full bg-white/10 border border-white/15 text-xs font-black tracking-widest text-[#ebd29a]">
                <span>点击卡片或按空格键</span>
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
      `}</style>

      {tableModals}
    </div>
  );
};

// ---------------- 手机做题页（支持四选一 & 大数字键盘） ----------------
const promptSizeCls = (text, isChoice) => {
  const n = String(text).length;
  if (isChoice) {
    if (n <= 18) return 'text-2xl';
    if (n <= 40) return 'text-xl';
    return 'text-base';
  }
  if (n <= 12) return 'text-5xl';
  if (n <= 20) return 'text-4xl';
  if (n <= 36) return 'text-2xl';
  return 'text-xl';
};

const PhoneKey = ({ k, label, onKey, tone = 'num', className = '' }) => {
  const toneCls = {
    num: 'bg-[#f6dfa6] text-[#2c261c] text-3xl font-bold',
    fn: 'bg-[#ebc97e] text-[#5a4420] text-lg font-black',
    ok: 'bg-[#1c1914] text-[#fbf5e8] text-xl font-black',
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
  session,
  feedback,
  ready,
  isRace,
  isChoice,
  progress,
  elapsed,
  totalElapsed,
  correctCount,
  extras,
  hasTable,
  onOpenTable,
  onKey,
  onPickChoice,
  onAdvance,
  onSkip,
  onReady,
  onExit,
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
      className="fixed inset-0 z-[100] flex flex-col bg-[#f3e6c8] text-[#1c1914] select-none overscroll-none"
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
        <div className="flex-1 min-w-0 text-center text-xs font-black text-[#6b5428]/85 truncate">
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
          <ProgressBar current={session.index} correctCount={correctCount} total={total} />
        </div>
      )}

      <div className="relative mx-3 flex-1 min-h-0 rounded-[1.75rem] bg-[#1c1914] text-[#fbf5e8] flex flex-col px-5 pt-4 pb-4 overflow-hidden">
        <div className="flex items-center justify-between text-[11px] font-black tabular-nums text-[#f5ead4]/60 relative z-10">
          <span className="text-sm text-[#f0cf85]">{progress.replace(/\s/g, '')}</span>
          <span>
            本题 {fmtMs(elapsed)} · 总计 {fmtDuration(totalElapsed)}
          </span>
        </div>

        <div className="flex-1 min-h-0 flex items-center justify-center overflow-y-auto relative z-10 py-2">
          <p className={`${promptSizeCls(current.prompt, isChoice)} font-black tracking-tight text-center break-words leading-snug`}>
            {current.prompt}
          </p>
        </div>

        {!isChoice && (
          <div className={`relative z-10 rounded-2xl h-[4.5rem] flex-shrink-0 flex items-center justify-center gap-3 px-4 transition-all duration-150 ${fbCls}`}>
            {feedback && (
              <span
                className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-white ${
                  feedback.ok ? 'bg-emerald-500' : feedback.skipped ? 'bg-slate-400' : 'bg-[#ff6b6b]'
                }`}
              >
                {feedback.ok ? <Check size={22} strokeWidth={3.5} /> : <X size={22} strokeWidth={3.5} />}
              </span>
            )}
            <p className="text-3xl font-black tracking-tight tabular-nums truncate">
              {feedback && !feedback.ok ? (
                <>
                  {!feedback.skipped && <span className="text-white/40 mr-3 line-through">{input}</span>}
                  <span className="text-[#f0cf85]">{feedback.answer}</span>
                </>
              ) : input === '' ? (
                <span className="text-white/25 text-lg font-bold">点下方键盘作答</span>
              ) : (
                input
              )}
            </p>
          </div>
        )}

        {feedback && feedback.explain && !feedback.ok && (
          <div className="relative z-10 mt-2 rounded-xl bg-[#2a2419] border border-[#ebd29a]/35 px-3 py-2 text-xs text-[#f5ead4] leading-relaxed">
            <span className="font-black text-[#f0cf85] mr-1.5">速解</span>
            {feedback.explain}
          </div>
        )}

        <div className="relative z-10 mt-2 text-right text-[10px] font-black tabular-nums text-[#f5ead4]/45">
          正确 {correctCount} / 已答 {records.length}
        </div>
      </div>

      {/* 下方交互区：四选一大按钮 OR 数字键盘 */}
      {isChoice ? (
        <div className="px-3 pt-3 flex-shrink-0 space-y-2">
          <div className="grid grid-cols-1 gap-2">
            {current.choices.map((opt, idx) => {
              const num = idx + 1;
              const letter = CHOICE_LETTERS[idx];
              const isRightOpt = Number(current.answer) === num;
              const isPicked = feedback?.chosenIdx === num;
              let cls = 'bg-[#fcf7eb] border-[#d6c29b] text-[#1c1914] active:scale-[0.99]';
              if (feedback) {
                if (isRightOpt) cls = 'bg-emerald-600 border-emerald-600 text-white';
                else if (isPicked && !feedback.ok) cls = 'bg-[#d9534f] border-[#d9534f] text-white';
                else cls = 'bg-[#efe4cc] border-[#dfd0b1] text-[#8a7652]';
              }
              return (
                <button
                  key={letter}
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => onPickChoice(num)}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 text-left transition-all ${cls}`}
                >
                  <span className="w-7 h-7 rounded-lg bg-black/10 flex items-center justify-center text-xs font-black shrink-0">
                    {letter}
                  </span>
                  <span className="text-sm font-black leading-snug break-words">{opt}</span>
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            {feedback?.waitManual ? (
              <button
                type="button"
                onClick={onAdvance}
                className="flex-1 py-3 rounded-2xl bg-[#1c1914] text-[#ebd29a] text-sm font-black"
              >
                下一题
              </button>
            ) : (
              <button
                type="button"
                onClick={onSkip}
                className="flex-1 py-2.5 rounded-2xl bg-[#e7d3aa] text-[#5a4420] text-xs font-black"
              >
                跳过此题
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3 flex-shrink-0 space-y-2">
          {feedback?.waitManual ? (
            <button
              type="button"
              onClick={onAdvance}
              className="w-full py-4 rounded-2xl bg-[#1c1914] text-[#ebd29a] text-base font-black"
            >
              下一题
            </button>
          ) : (
            <>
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
            </>
          )}
        </div>
      )}

      {!ready && (
        <div
          className="absolute inset-0 z-[110] flex items-center justify-center"
          onClick={onReady}
          role="button"
          tabIndex={0}
          aria-label="点击开始"
        >
          <div className="absolute inset-0 bg-[#1c1914]/95 backdrop-blur-md" />
          <div className="relative text-center px-6">
            <div className="text-xs font-black tracking-[0.25em] text-[#ebd29a]/75 mb-3">
              {isRace ? `限时挑战 · ${total} 题` : '自由训练'}
            </div>
            <div className="text-4xl font-black text-[#fbf5e8] mb-3">点击开始</div>
            <div className="text-sm font-medium text-[#f5ead4]/60">
              {session.subName} · {total === Infinity ? '不限题数' : `${total} 题`}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExit();
              }}
              className="mt-10 text-xs font-black tracking-widest text-white/50 px-4 py-2"
            >
              返回
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------- 简洁进度条 ----------------
const ProgressBar = ({ current, correctCount, total }) => {
  const pct = Math.min(100, Math.round((current / total) * 100));
  return (
    <div className="mb-4 px-1">
      <div className="flex items-center justify-between text-[11px] font-black text-[#6b5428] mb-1.5 tabular-nums">
        <span>挑战进度 · 第 {Math.min(current + 1, total)} / {total} 题</span>
        <span>已答对 {correctCount} 题</span>
      </div>
      <div className="h-2 rounded-full bg-[#dcc8a0] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300 bg-[#1c1914]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};

// ---------------- 百化分对照表弹层 ----------------
const BaiHuaFenTableModal = ({ onClose }) => {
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
        className="bg-[#fcf7eb] rounded-[2rem] border border-[#d6c29b] p-5 sm:p-8 max-w-2xl w-full max-h-[85vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-2xl font-black text-[#1c1914]">百化分对照表</h3>
            <p className="text-xs font-medium text-[#7b6640] mt-1">
              1/3 ~ 1/19，高频速算背诵与误差方向对照
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#efe2c4] hover:bg-[#1c1914] hover:text-[#fbf5e8] transition-colors flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
          {BAI_HUA_FEN_TABLE.map((f) => (
            <div
              key={f.den}
              className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#f4ead4] border border-[#dcc8a0] hover:border-[#1c1914] transition-all"
            >
              <span className="font-black text-xl text-[#1c1914]">1/{f.den}</span>
              <div className="text-right leading-tight">
                <div className="text-base font-black tabular-nums text-[#1c1914]">
                  {f.pct.toFixed(1)}%
                </div>
                <div className="text-xs font-bold tabular-nums text-[#7b6640] mt-0.5">
                  {f.dec.toFixed(2)}
                </div>
              </div>
            </div>
          ))}
        </div>

        <p className="text-[11px] font-bold text-[#8a7652] mt-6 text-center">
          按 Esc 或点击空白处关闭
        </p>
      </div>
    </div>
  );
};

// ---------------- 结算页 ----------------
const ResultView = ({ result, onRetry, onHome }) => {
  if (!result) return null;
  const accuracy = result.total > 0 ? Math.round((result.correct / result.total) * 100) : 0;

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="bg-[#1c1914] text-[#fbf5e8] rounded-[2rem] p-6 sm:p-10 text-center relative overflow-hidden shadow-lg">
        <div
          className="absolute -top-12 -right-12 w-48 h-48 rounded-full blur-[60px] opacity-30"
          style={{ background: '#c89d4c' }}
        />
        <div className="relative">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-white/10 text-[#ebd29a] flex items-center justify-center mb-4">
            <Trophy size={26} />
          </div>
          <p className="text-xs font-black tracking-wider text-[#ebd29a]/80 mb-1">
            {result.subName} · 挑战结算
          </p>
          <p className="text-5xl font-black tabular-nums">{accuracy}%</p>
          <p className="text-sm font-medium text-[#f5ead4]/65 mt-1.5">
            共 {result.total} 题 · 正确 {result.correct} · 错误 {result.wrong} · 跳过 {result.skipped}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 mt-7">
          <StatCell label="总用时" value={fmtMs(result.totalMs)} />
          <StatCell label="单题均时" value={fmtMs(result.avgMs)} />
        </div>
      </div>

      {result.selfReport ? (
        <p className="text-xs font-medium text-[#7b6640] text-center">
          本场对错为自觉申报，不计键盘错因。
        </p>
      ) : !result.isChoice ? (
        <ErrorBreakdown records={result.records} />
      ) : null}

      <div className="bg-[#fcf7eb] rounded-[1.75rem] p-6 border border-[#d8c49e]">
        <p className="text-xs font-black tracking-wider text-[#7b6640] mb-4">答题明细</p>
        <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
          {result.records.map((r, i) => (
            <div
              key={i}
              className="py-2.5 border-b border-[#eadbc0] last:border-0 text-sm space-y-1.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                <div className="flex items-start sm:items-center space-x-2.5 flex-1 min-w-0">
                  <span className="text-[11px] font-black text-[#8a7652] w-6 shrink-0">#{i + 1}</span>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 sm:mt-0 ${
                      r.isCorrect
                        ? 'bg-emerald-600 text-white'
                        : r.skipped
                          ? 'bg-slate-400 text-white'
                          : 'bg-[#d9534f] text-white'
                    }`}
                  >
                    {r.isCorrect ? <Check size={12} /> : <X size={12} />}
                  </span>
                  <span className="font-bold text-[#1c1914] break-words">{r.prompt}</span>
                </div>
                <div className="flex items-center space-x-3 flex-shrink-0 ml-8 sm:ml-3">
                  <span className="text-xs text-[#7b6640]">
                    {r.skipped ? '已跳过' : `你选：${r.userAnswer}`}
                  </span>
                  {!r.isCorrect && (
                    <span className="text-xs font-black text-[#2e6f4e]">正解：{r.answer}</span>
                  )}
                  <span className="text-[11px] font-bold text-[#8a7652] tabular-nums">
                    {fmtMs(r.timeMs)}
                  </span>
                </div>
              </div>
              {!r.isCorrect && r.explain && (
                <p className="ml-8 text-xs text-[#6c5a3b] bg-[#f4ead4] rounded-xl px-3 py-2 leading-relaxed">
                  <strong className="text-[#4d3b1b] mr-1">速解：</strong>
                  {r.explain}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onRetry}
          className="flex-1 basis-full sm:basis-0 bg-[#1c1914] text-[#ebd29a] font-black py-4 rounded-2xl hover:bg-[#2c261c] transition-all text-xs tracking-wider flex items-center justify-center space-x-2"
        >
          <RotateCcw size={14} />
          <span>再来一组</span>
        </button>
        <button
          type="button"
          onClick={onHome}
          className="flex-1 sm:flex-none py-3.5 sm:py-0 px-6 bg-[#fcf7eb] border border-[#d6c29b] text-[#1c1914] font-black rounded-2xl hover:border-[#1c1914] transition-all text-xs tracking-wider"
        >
          返回首页
        </button>
      </div>
    </div>
  );
};

const StatCell = ({ label, value }) => (
  <div className="bg-white/10 rounded-2xl p-4">
    <p className="text-[11px] font-bold text-[#f5ead4]/60">{label}</p>
    <p className="text-xl font-black tabular-nums mt-1 text-[#fbf5e8]">{value}</p>
  </div>
);

// ---------------- 历史记录 ----------------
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
          type="button"
          onClick={onBack}
          className="flex items-center space-x-1.5 text-[#6b5428] hover:text-[#1c1914] transition-colors"
        >
          <ChevronLeft size={18} />
          <span className="text-xs font-black tracking-wider">返回</span>
        </button>
        <h2 className="text-xl font-black text-[#1c1914]">历史记录</h2>
        <button
          type="button"
          onClick={clearAll}
          disabled={list.length === 0}
          className="text-xs font-black text-[#8a7652] hover:text-[#c94a38] disabled:opacity-30 transition-colors"
        >
          清空
        </button>
      </div>

      {list.length === 0 ? (
        <div className="bg-[#fcf7eb] rounded-[2rem] border border-[#d8c49e] p-16 text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#efe2c4] flex items-center justify-center mb-4 text-[#7b6640]">
            <Clock size={26} />
          </div>
          <p className="text-sm font-bold text-[#6c5a3b]">暂无历史记录</p>
          <p className="text-xs text-[#8a7652] mt-1">完成一次「限时挑战」后会在此留下成绩</p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((r) => {
            const accuracy = r.total > 0 ? Math.round((r.correct / r.total) * 100) : 0;
            return (
              <div
                key={r.id}
                className="bg-[#fcf7eb] rounded-2xl border border-[#d8c49e] p-4 sm:p-5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-black text-[#1c1914] truncate">{r.subName}</p>
                  <p className="text-[11px] font-bold text-[#8a7652] mt-1 tabular-nums">
                    {new Date(r.completedAt).toLocaleString('zh-CN')} · {r.total} 题
                  </p>
                </div>
                <div className="flex items-center space-x-4 sm:space-x-6 flex-shrink-0">
                  <HistoryStat label="正确率" value={`${accuracy}%`} accent />
                  <HistoryStat label="总用时" value={fmtMs(r.totalMs)} />
                  <HistoryStat label="均时" value={fmtMs(r.avgMs)} />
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
    <p className="text-[10px] font-bold text-[#8a7652]">{label}</p>
    <p className={`text-sm font-black tabular-nums ${accent ? 'text-[#1c1914]' : 'text-[#5a4a2e]'}`}>
      {value}
    </p>
  </div>
);

export default NumericPractice;
