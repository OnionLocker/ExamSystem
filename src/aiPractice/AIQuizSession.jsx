import FigureImage from './figureTrial/FigureImage.jsx';
// AI 练题 · 做题会话
//
// 按真考的节奏走：整卷做完再交卷，中途可以随便往前翻回去改；
// 交卷那一刻一次性判分，然后逐题对答案、看解析、回看当时的草稿纸。
//
// 三件事情跟老版本不一样：
//   1. 答案先攒在前端，不再每题即时判分 —— 否则「倒回去重做前面的题」没有意义；
//   2. 单题用时是累计停留时长（来回跳转会累加，切到后台会暂停），不是一次性的差值；
//      总时长也只加停留，熄屏/切走不算；
//   3. 草稿纸是罩在整页上的批注层，能在题干上圈划，离开该题时把整页快照存到后台。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft, ArrowRight, Check, X as XIcon, Clock, Trophy, RotateCcw,
  AlertTriangle, Lightbulb, Flag, PenTool, Loader2, Grid3x3, Eraser,
  Undo2, Trash2,
} from 'lucide-react';
import { api, getToken } from '../api.js';
import { orderLikeGd2026 } from './dailyPaperOrder.js';
import { isMockPaperBatch } from './practiceModules.js';
import { resultFromReport, submitPractice } from './practiceSubmission.js';
import { openKnowledge } from '../knowledge/nav.js';
import DraftPaper from './DraftPaper.jsx';
import { paintStrokes } from './ink.js';
import MathText from './MathText.jsx';
import { normalizeAnswer, judgeOptions } from '../answers.js';
import { scrollHost } from './scrollHost.js';
import { captureSnapshot, snapshotForCapture, warmUpCapture } from './captureNode.js';
import FavoriteButton from './FavoriteButton.jsx';
import { bindPointerPause, createDraftQueue } from './draftQueue.js';

const PEN_COLOR = '#1a1a1a';

const uploadDraft = async (sessionId, { qid, snap, strokes }, signal) => {
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  if (signal.aborted) return;
  const blob = await captureSnapshot(snap, (ctx, w, surface) => paintStrokes(
    ctx, strokes.filter(s => (s.surface || 'question') === surface), w,
  ));
  if (signal.aborted) return;
  if (!blob) throw new Error('截图失败');
  const put = () => api(`/api/practice/sessions/${sessionId}/drafts/${qid}`, {
    method: 'PUT', body: blob, headers: { 'Content-Type': blob.type || 'image/jpeg' },
  });
  try {
    await put();
  } catch (error) {
    // Safari 偶发网络错误可重试一次，服务器拒绝的请求留到交卷时再处理。
    if (signal.aborted) return;
    if (!(error instanceof TypeError) && !/load failed|failed to fetch/i.test(error?.message || '')) throw error;
    await put();
  }
};

const usesLegacyReading = strokes => (strokes || []).some(s => s.pts?.length && s.readingLayout !== 3);

export const MaterialText = ({ content = '', legacy = false }) => (
  <div className="ziliao-material quiz-material whitespace-pre-wrap break-words">
    {legacy
      ? <MathText text={content.replace(/\r?\n(?:[\t \u3000]*\r?\n)+/g, '\n')} />
      : content.split(/\r?\n\s*\r?\n/).filter(p => p.trim()).map((p, i) => <p key={i}><MathText text={p} /></p>)}
  </div>
);

// ─── 工具函数 ──────────────────────────────────────────────────

const fmtDuration = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const sessionSeconds = (spent, slot, at = Date.now()) => {
  const pending = slot?.qid && slot?.at ? Math.max(0, Math.round((at - slot.at) / 1000)) : 0;
  return Object.values(spent || {}).reduce((sum, n) => sum + (n || 0), 0) + pending;
};

const answerString = (sel) => (Array.isArray(sel) ? [...sel].sort().join('') : '');

const shuffleItems = (items) => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const withToken = (url) => `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken())}`;

const typeLabelOf = (t) => (t === 'multi' ? '多选题' : t === 'judge' ? '判断题' : '单选题');

const orderSessionItems = (items, batchId = '') => {
  const daily = String(batchId).startsWith('daily-');
  if (!daily && !items.some((q) => q.material_id)) {
    const ordered = orderLikeGd2026(items);
    if (String(batchId).startsWith('ai-ziliao5-')) return ordered;
    const families = new Set(ordered.map((q) => (q.tags?.[0] || '').split('-').slice(0, 3).join('-')));
    return families.size <= 2 ? shuffleItems(ordered) : ordered;
  }
  const figurePack = /(?:^|-)tuxing(?:-|$)|图形题目/.test(String(batchId));
  const blob = (q) => `${q.sub_category || ''}${JSON.stringify(q.tags || [])}`;
  const rank = (q) => {
    const cat = String(q.category || '');
    const text = blob(q);
    if (figurePack || cat === '图形题目') {
      if (text.includes('图形推理') || text.includes('六面体') || text.includes('空间')) return 1;
      if (cat === '科学推理' || text.includes('科学推理')) return 2;
      return 3;
    }
    if (cat === '数量关系') return text.includes('数字推理') ? 1 : 2;
    if (cat === '科学推理') return 0;
    if (cat === '判断推理') {
      if (text.includes('图形推理')) return 1;
      return 2;
    }
    if (cat === '言语理解与表达') return text.includes('逻辑填空') ? 1 : 2;
    return 0;
  };
  const sorted = [...items].sort((a, b) =>
    (daily ? rank(a) - rank(b) : 0)
    || (a.material_id || 0) - (b.material_id || 0)
    || a.id - b.id
  );
  return daily ? orderLikeGd2026(sorted) : sorted;
};

const isZhenti = (q) =>
  q?.origin === 'zhenti'
  || String(q?.external_id || '').startsWith('zhenti-');

const ZhentiMark = ({ compact = false }) => (
  <span className={`font-black tracking-widest rounded-full ${
    compact
      ? 'text-[11px] leading-none bg-[#8b1e1e] text-white px-1.5 py-0.5'
      : 'text-[14px] bg-[#8b1e1e] text-white px-3.5 py-1'
  }`}>
    {compact ? '真' : '真题'}
  </span>
);

const normalizeJudgeOptions = judgeOptions;

const optionsOf = (q) =>
  q?.question_type === 'judge' ? normalizeJudgeOptions(q.options) : q?.options || [];

const scrollToTop = (from) => {
  const host = scrollHost(from);
  if (host) host.scrollTo({ top: 0, behavior: 'smooth' });
  else window.scrollTo({ top: 0, behavior: 'smooth' });
};

// 1Hz 心跳，只在需要走秒时才起 interval
const useTick = (running) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return now;
};

// ─── 小组件 ───────────────────────────────────────────────────

// 图推的选项图是四个并排的横条，压到 420px 宽会看不清格子和线条
const isFigureQuestion = (q) => q?.sub_category === '图形推理';

// 合版题图已包含四项，按钮只显示选项字母。
const hasChoiceSheet = (q) => isFigureQuestion(q)
  && q.stem_images?.length === 1 && /(?:-question\.png|\.svg)$/.test(q.stem_images[0])
  && optionsOf(q).length === 4 && optionsOf(q).every(o => o.key === o.text && !o.images?.length);

// 只有审定版 PNG 已印上题干，合版和空间题 SVG 仍需显示题干文字。
const stemEmbeddedInImage = (q) => hasChoiceSheet(q) && /-question\.png$/.test(q.stem_images[0]);

const ImageList = ({ images, wide = false, figure = false }) => {
  if (!images || images.length === 0) return null;
  const size = wide
    ? 'max-w-full max-h-[480px]'
    : figure
      ? 'max-h-[440px]'
      : 'sm:max-w-[420px] max-h-[320px]';
  const frame = wide
    ? `block w-auto max-w-full ${size} object-contain`
    : `block w-auto max-w-full ${size} object-contain rounded-lg border border-[#e8d5b0] bg-white`;
  return (
    <div className={wide ? 'mt-4 space-y-5' : 'mt-3 space-y-2'}>
      {images.map((src, i) => (
        figure ? <FigureImage key={src} src={src} alt={`图推图片 ${i + 1}`} className={frame} />
          : <img key={i} src={src} alt="" loading="lazy" className={frame} />
      ))}
    </div>
  );
};

const OptionRow = ({ option, state, onClick, disabled, annotation, compact = false }) => {
  const stateCls = {
    idle: 'bg-white border-[#e8d5b0]',
    selected: 'bg-[#f4e6c8] border-[#6b5428] shadow-sm',
    correct: 'bg-[#f1f8f2] border-[#4caf50]',
    wrong: 'bg-[#fdf1f1] border-[#ef5350]',
    missed: 'bg-[#f1f8f2] border-[#a5d6a7] border-dashed',
  }[state] || '';
  const badgeCls = {
    idle: 'bg-[#e8d5b0] text-[#1a1a1a]',
    selected: 'bg-[#2c261c] text-white',
    correct: 'bg-[#4caf50] text-white',
    wrong: 'bg-[#ef5350] text-white',
    missed: 'bg-[#a5d6a7] text-white',
  }[state] || '';

  return (
    <button
      type="button"
      data-option-row="1"
      aria-label={compact ? `选项 ${option.key} ${annotation || ""}` : undefined}
      aria-pressed={compact && !disabled ? state === 'selected' : undefined}
      onClick={onClick}
      disabled={disabled}
      // iPad 上是手指点：整行都是热区，最小高度顶到 56px
      className={`w-full min-h-[56px] rounded-2xl border-2 transition-colors flex gap-3 ${stateCls} ${compact ? 'items-center justify-center py-2' : 'items-start text-left p-4'}`}
    >
      <span className={`shrink-0 w-10 h-10 rounded-xl font-black flex items-center justify-center text-base ${badgeCls}`}>
        {option.key}
      </span>
      {!compact && <span className="flex-1 min-w-0 pt-1.5">
        <span className="block text-[20px] leading-relaxed break-words whitespace-pre-wrap">
          <MathText text={option.text} />
        </span>
        <ImageList images={option.images} />
        {annotation && <span className="mt-1 block text-sm font-bold">{annotation}</span>}
      </span>}
      {compact && annotation && <span className="text-xs font-semibold">{annotation}</span>}
      {state === 'correct' && !compact && <Check size={20} className="shrink-0 text-[#4caf50] mt-2" />}
      {state === 'wrong' && !compact && <XIcon size={20} className="shrink-0 text-[#ef5350] mt-2" />}
    </button>
  );
};

// 答题卡：哪些做了、哪些空着、哪些标记了，点一下直达。
// 必须 portal 到 body —— 外层 <main> 带 backdrop-blur，会成为包含块，
// 在它内部写 fixed inset-0 只能铺满 main、铺不满屏幕。
const AnswerSheet = ({ questions, answers = {}, index, onJump, onClose, onSubmit, review = false, scrollRef }) => createPortal(
  <div className="fixed inset-0 z-[9998] flex justify-end" data-capture-ignore="1">
    <button
      type="button"
      aria-label="关闭答题卡"
      onClick={onClose}
      className="absolute inset-0 bg-black/30 backdrop-blur-[2px]"
    />
    <div
      className="relative w-[min(22rem,88vw)] h-full bg-[#f2e4c4] shadow-2xl flex flex-col animate-slideIn"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-[#e8d5b0]">
        <span className="text-sm font-black tracking-widest text-[#999]">{review ? '复盘答题卡' : '答题卡'}</span>
        <button onClick={onClose} className="p-2 -m-2 rounded-xl text-[#bbb] hover:text-[#1a1a1a]">
          <XIcon size={18} />
        </button>
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-5">
        <div className="grid grid-cols-5 gap-2.5">
          {questions.map((q, i) => {
            const done = review ? Boolean(q.user_answer) : (answers[q.id] || []).length > 0;
            const status = !done ? '未作答' : review ? (q.is_correct ? '答对' : '答错') : '已作答';
            const color = review && done
              ? q.is_correct ? 'bg-[#e8f5e9] text-[#2e7d32] border-[#4caf50]' : 'bg-[#fdecea] text-[#c62828] border-[#ef5350]'
              : done ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]' : 'bg-transparent text-[#aaa] border-white/70';
            return (
              <button
                key={q.id ?? q.question_id}
                aria-label={`第${i + 1}题，${status}`}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => { onJump(i); onClose(); }}
                className={`relative h-11 rounded-xl border-2 text-sm font-black tabular-nums transition-colors ${color} ${i === index ? 'ring-2 ring-[#6b5428] ring-offset-2' : ''}`}
              >
                {i + 1}
                {isZhenti(q) && (
                  <span className="absolute -top-1 -right-1">
                    <ZhentiMark compact />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="mt-6 space-y-1.5 text-sm font-bold text-[#999]">
          {review ? <>
            <p className="flex items-center gap-2"><span className="w-3 h-3 rounded bg-[#4caf50]" />答对</p>
            <p className="flex items-center gap-2"><span className="w-3 h-3 rounded bg-[#ef5350]" />答错</p>
          </> : <p className="flex items-center gap-2"><span className="w-3 h-3 rounded bg-[#1a1a1a]" />已作答</p>}
          <p className="flex items-center gap-2"><span className="w-3 h-3 rounded border-2 border-[#eee]" />还没做</p>
        </div>
      </div>
      <div className="shrink-0 p-5">
        <button
          type="button"
          onClick={review ? onClose : onSubmit}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#1a1a1a] text-sm font-black tracking-widest text-white shadow-lg hover:bg-[#2c261c]"
        >
          {review ? <><ArrowLeft size={18} /><span>返回解析</span></> : <><Flag size={18} /><span>交卷</span></>}
        </button>
      </div>
    </div>
  </div>,
  document.body,
);

// ─── 交卷后的成绩 / 复盘 ───────────────────────────────────────

const BlankSubmitConfirm = ({ blank, grading, onCancel, onConfirm }) => createPortal(
  <div className="fixed inset-0 z-[9999] flex items-center justify-center p-5" role="dialog" aria-modal="true" aria-labelledby="blank-submit-title" data-capture-ignore="1">
    <button type="button" aria-label="继续答题" onClick={onCancel} className="absolute inset-0 bg-black/35 backdrop-blur-[3px]" />
    <div className="relative w-full max-w-sm overflow-hidden rounded-[2rem] border border-white/70 bg-white shadow-2xl">
      <div className="p-6">
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#fff3e0] text-[#e87924]">
          <AlertTriangle size={21} />
        </div>
        <h3 id="blank-submit-title" className="text-xl font-black tracking-tight">还有 {blank} 题未答</h3>
        <p className="mt-2 text-sm leading-relaxed text-[#666]">空题会计入本次成绩。建议先回到答题卡补完，确认放弃后也可以直接交卷。</p>
      </div>
      <div className="flex gap-3 border-t border-black/5 bg-[#faf6ed] p-4">
        <button type="button" autoFocus disabled={grading} onClick={onCancel}
          className="flex-1 rounded-2xl border border-black/10 bg-white px-4 py-3 text-sm font-black text-[#555] disabled:opacity-50">
          继续答题
        </button>
        <button type="button" disabled={grading} onClick={onConfirm}
          className="flex-1 rounded-2xl bg-[#1a1a1a] px-4 py-3 text-sm font-black text-white disabled:opacity-60">
          {grading ? <Loader2 size={16} className="mx-auto animate-spin" /> : '仍然交卷'}
        </button>
      </div>
    </div>
  </div>,
  document.body,
);

const ScoreCard = ({ title, result, sessionId, profileReviewed }) => {
  const [coverageInfo, setCoverageInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [coverageError, setCoverageError] = useState('');
  const [coverageReload, setCoverageReload] = useState(0);

  useEffect(() => {
    if (!sessionId || profileReviewed) return;
    let cancelled = false;

    const checkCoverage = async () => {
      try {
        setLoading(true);
        setCoverageError('');
        const data = await api(`/api/practice/sessions/${sessionId}/coverage`);
        if (!cancelled) setCoverageInfo(data);
      } catch (error) {
        if (!cancelled) setCoverageError(error.message || '检查失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    const timer = setTimeout(checkCoverage, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [sessionId, profileReviewed, coverageReload]);

  const needsReview = coverageInfo && coverageInfo.missing > 0 && !profileReviewed && !coverageError;

  return (
    <div className="space-y-4">
      <div className="bg-[#1a1a1a] text-white rounded-[2.5rem] p-8 sm:p-10 relative overflow-hidden">
        <div className="absolute top-6 right-6 w-32 h-32 bg-[#2c261c] rounded-full blur-[40px] opacity-60" />
        <div className="relative z-10">
          <div className="w-14 h-14 rounded-2xl bg-[#2c261c] text-white flex items-center justify-center mb-5">
            <Trophy size={26} />
          </div>
          <p className="text-sm font-black tracking-widest opacity-60 mb-1">{title || 'AI 练题'}</p>
          <h3 className="text-3xl font-black italic">
            对了 {result.correct} / {result.total} 道
          </h3>
          <div className="mt-8 grid grid-cols-3 gap-4">
            <div>
              <p className="text-4xl font-black tabular-nums">{result.accuracy}%</p>
              <p className="text-sm font-black tracking-widest opacity-60 mt-1">正确率</p>
            </div>
            <div>
              <p className="text-4xl font-black tabular-nums">{result.total - result.correct}</p>
              <p className="text-sm font-black tracking-widest opacity-60 mt-1">错 / 空</p>
            </div>
            <div>
              <p className="text-4xl font-black tabular-nums">{fmtDuration(result.duration_sec)}</p>
              <p className="text-sm font-black tracking-widest opacity-60 mt-1">总用时</p>
            </div>
          </div>
        </div>
      </div>

      {!profileReviewed && loading && <p role="status" className="text-sm text-[#6b5428]">正在检查复盘进度…</p>}
      {!profileReviewed && coverageError && (
        <div role="alert" className="rounded-2xl border border-[#e87924] p-4 text-sm text-[#6b5428]">
          无法检查复盘进度：{coverageError}
          <button type="button" onClick={() => setCoverageReload((n) => n + 1)} className="ml-3 underline">重试</button>
        </div>
      )}
      {needsReview && (
        <div className="bg-[#fff3e0] border-2 border-[#e87924] rounded-[2rem] p-6">
          <div className="flex items-start gap-4">
            <div className="shrink-0 w-12 h-12 rounded-xl bg-[#e87924] text-white flex items-center justify-center">
              <AlertTriangle size={24} />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-lg font-black text-[#1a1a1a] mb-2">
                这场还有 {coverageInfo.missing} 道题的证据没写
              </h4>
              <p className="text-sm font-medium text-[#6b5428]">
                有作答的题需要在 AGY 中完成复盘并封存，才会写入考点画像。不复盘的话，画像只记空题，不记答对的题。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const FavoriteTipCard = ({ tip, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tip);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!tip && !editing) return null;

  const startEdit = () => {
    setDraft(tip);
    setError('');
    setEditing(true);
  };

  const commit = async () => {
    const trimmed = draft.trim();
    if (trimmed === tip) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(trimmed);
      setEditing(false);
    } catch (err) {
      setError(`保存失败：${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="收藏 Tips" className="rounded-2xl border border-[#e2ca96] bg-[#faf3e2] px-4 py-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-black text-[#6b5428]">
          <Lightbulb size={14} className="text-[#9a6a14]" aria-hidden="true" />
          收藏 Tips
        </span>
        {!editing && (
          <button
            type="button"
            onClick={startEdit}
            className="rounded-lg px-2 py-1 text-xs font-black text-[#6b5428] hover:bg-[#e8d5b0]"
          >
            编辑
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea
            aria-label="编辑收藏 Tips"
            rows={3}
            maxLength={2000}
            autoFocus
            disabled={saving}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setEditing(false);
              } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                commit();
              }
            }}
            placeholder="写下这题的亮点、你的理解或易错点…"
            className="hermes-textarea w-full resize-none rounded-xl border border-[#d6b775] bg-white p-2.5 text-sm leading-relaxed text-[#1a1a1a] outline-none focus:border-[#6b5428]"
          />
          {error && <p role="alert" className="text-xs font-bold text-red-700">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditing(false)}
              className="rounded-xl px-3 py-1.5 text-xs font-bold text-[#6b5428] hover:bg-[#e8d5b0]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={commit}
              className="flex items-center gap-1 rounded-xl bg-[#1a1a1a] px-3 py-1.5 text-xs font-black text-white hover:opacity-90 disabled:opacity-40"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} aria-hidden="true" />}
              保存
            </button>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap break-words text-[15px] font-medium leading-relaxed text-[#3b2e13]">{tip}</p>
      )}
    </section>
  );
};

const ReviewItem = ({ item, no, redo, onRedo, onSelect, onCheck, favoriteTip, onSaveTip }) => {
  const opts = optionsOf(item);
  const sheet = hasChoiceSheet(item);
  const hasAttempt = item.user_answer !== undefined;
  const revealed = !redo || redo.checked;
  const answer = redo ? redo.answer.join('') : item.user_answer;
  const mine = new Set(normalizeAnswer(answer, item.question_type).split(''));
  const right = new Set(normalizeAnswer(item.correct_answer, item.question_type).split(''));
  const correct = normalizeAnswer(answer, item.question_type) === normalizeAnswer(item.correct_answer, item.question_type);
  const stateOf = (key) => {
    if (!revealed) return mine.has(key) ? 'selected' : 'idle';
    if (mine.has(key) && right.has(key)) return 'correct';
    if (mine.has(key)) return 'wrong';
    if (right.has(key)) return 'missed';
    return 'idle';
  };

  return (
    <article className="mx-auto max-w-4xl space-y-5 p-5 sm:p-8 lg:px-10" aria-label={`第${no}题复盘`}>
      <div className="flex flex-wrap items-center gap-3 text-sm font-bold text-[#888]">
        <span className="rounded-full bg-[#1a1a1a] px-3.5 py-1 text-white">{typeLabelOf(item.question_type)}</span>
        {isZhenti(item) && <ZhentiMark />}
        <span>{item.sub_category}</span>
        {hasAttempt && <span className="ml-auto tabular-nums">本题用时 {fmtDuration(item.time_spent_sec)}</span>}
        <button type="button" onClick={onRedo} className="rounded-xl px-3 py-2 font-bold text-[#6b5428] hover:bg-[#e8d5b0]">
          {redo && !redo.checked ? '取消重做' : '原题重做'}
        </button>
      </div>
      {favoriteTip && <FavoriteTipCard key={`${item.question_id}:${favoriteTip}`} tip={favoriteTip} onSave={onSaveTip} />}
      <div className={stemEmbeddedInImage(item) ? 'sr-only' : 'text-[22px] leading-[1.8] whitespace-pre-wrap break-words font-medium'}>
        <MathText text={item.content} />
      </div>
      <ImageList images={item.stem_images} figure={isFigureQuestion(item)} />
      <div className={sheet ? 'grid grid-cols-2 sm:grid-cols-4 gap-2' : 'space-y-2.5'}>
        {opts.map((o) => (
          <OptionRow compact={sheet} key={o.key} option={o} state={stateOf(o.key)} disabled={revealed} onClick={() => onSelect(o.key)}
            annotation={!revealed ? '' : mine.has(o.key) ? (right.has(o.key) ? '你的选择 · 正确' : '你的选择 · 错误') : right.has(o.key) ? '正确答案' : ''} />
        ))}
      </div>

      {!revealed && <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onCheck} disabled={redo.answer.length < (item.question_type === 'multi' ? 2 : 1)}
          className="rounded-xl bg-[#1a1a1a] px-5 py-3 font-bold text-white disabled:opacity-30">核对答案</button>
        <span className="text-sm text-[#777]">{item.question_type === 'multi' ? '多选题，至少选两项后核对' : '重新选择后核对答案'}</span>
      </div>}

      {revealed && <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-[#e8d5b0] bg-[#faf9f5] px-5 py-4 text-base font-bold">
        {(redo || hasAttempt) && <span>{redo ? '本次重做：' : '你的答案：'}<strong className={correct ? 'text-[#2e7d32]' : 'text-[#c62828]'}>{normalizeAnswer(answer, item.question_type) || '未作答'}</strong></span>}
        <span>正确答案：<strong className="text-[#2e7d32]">{normalizeAnswer(item.correct_answer, item.question_type)}</strong></span>
        {redo && hasAttempt && <span className="text-sm text-[#777]">原作答：{normalizeAnswer(item.user_answer, item.question_type) || '未作答'}</span>}
      </div>

      <div className="rounded-2xl bg-[#f4e6c8] border border-[#f7e9b8] p-5">
        <div className="flex items-center gap-2 mb-2">
          <Lightbulb size={15} className="text-[#6b5428]" />
          <span className="text-sm font-black tracking-widest text-[#a8935a]">解析</span>
        </div>
        {item.explanation ? (
          <div className="text-[20px] leading-[1.8] whitespace-pre-wrap break-words">
            <MathText text={item.explanation} />
          </div>
        ) : (
          <p className="text-sm text-[#bbb] italic">（本题暂无解析）</p>
        )}
        <ImageList images={item.explanation_images} figure={isFigureQuestion(item)} />
        {item.source_evidence?.sources?.length > 0 && <details className="mt-4 text-sm leading-6">
          <summary className="cursor-pointer font-semibold">命题依据 · 截至 {item.source_evidence.as_of}</summary>
          <ul className="mt-2 space-y-2">{item.source_evidence.sources.map(source => <li key={source.id}>
            <a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
            <span> · 发布于 {source.published_at}</span>
          </li>)}</ul>
          {item.source_evidence.checks?.map(check => <div key={check.key} className="mt-3">
            <p>{check.key === 'statement' ? '判断句' : check.key}：{check.reason}</p>
            {check.citations?.map((citation, i) => <blockquote key={i} className="mt-1 border-l-2 border-[#a8935a] pl-3 text-[#6b5428]">
              {citation.quote}
            </blockquote>)}
          </div>)}
        </details>}
      </div>

      {item.knowledge_points?.length > 0 && (
        <button type="button" onClick={() => openKnowledge(item.knowledge_points[0])}
          className="text-sm font-bold text-[#6b5428] underline decoration-dotted underline-offset-4 hover:text-[#1a1a1a]">
          本题考察知识点：{item.knowledge_points[0]}
        </button>
      )}
      {item.draft_url && (
        <details className="rounded-2xl border border-[#e8d5b0] overflow-hidden">
          <summary className="cursor-pointer px-4 py-3 bg-[#faf9f5] text-sm font-bold text-[#777]">当时的草稿纸</summary>
          <img src={withToken(item.draft_url)} alt="当时的草稿纸" loading="lazy" className="w-full block bg-white" />
        </details>
      )}
      </>}
    </article>
  );
};

export const InlineReview = ({ items, title, onExit, summary, onFavoriteChange, onTipChange }) => {
  const [index, setIndex] = useState(0);
  const [panel, setPanel] = useState(summary ? 'summary' : null);
  const sheetScrollTop = useRef(0);
  const restoreSheetScroll = useCallback(node => {
    if (!node) return;
    node.scrollTop = sheetScrollTop.current;
    return () => { sheetScrollTop.current = node.scrollTop; };
  }, []);
  const [draftMode, setDraftMode] = useState(false);
  const [tool, setTool] = useState('pen');
  const [drafts, setDrafts] = useState({});
  const [redos, setRedos] = useState({});
  const [tipsMap, setTipsMap] = useState({});
  const [favMap, setFavMap] = useState({});
  const item = items[index];
  const qid = item?.question_id;
  const activeTip = favMap[qid] === false
    ? ''
    : (tipsMap[qid] !== undefined ? tipsMap[qid] : (item?.favorite_tip || ''));
  const handleFavoriteChange = useCallback((id, favorited, tip = '') => {
    setFavMap(previous => ({ ...previous, [id]: favorited }));
    setTipsMap(previous => ({ ...previous, [id]: favorited ? tip : '' }));
    onFavoriteChange?.(id, favorited, tip);
  }, [onFavoriteChange]);
  const handleTipSync = useCallback((id, tip, favorited) => {
    if (favorited !== undefined) setFavMap(previous => ({ ...previous, [id]: favorited }));
    setTipsMap(previous => ({ ...previous, [id]: favorited === false ? '' : tip }));
    onTipChange?.(id, favorited === false ? '' : tip);
  }, [onTipChange]);
  const saveInlineTip = useCallback(async (nextTip) => {
    const data = await api(`/api/questions/${qid}/favorite`, {
      method: 'PUT',
      body: { tip: nextTip },
    });
    const stored = data.tip || '';
    setFavMap(previous => ({ ...previous, [qid]: true }));
    setTipsMap(previous => ({ ...previous, [qid]: stored }));
    onTipChange?.(qid, stored);
  }, [qid, onTipChange]);
  const strokes = drafts[qid] || [];
  const legacyReading = usesLegacyReading(strokes);
  const redo = redos[qid];
  const hasMaterial = Boolean(item?.material?.content || item?.material?.images?.length);
  const pushStroke = useCallback(stroke => {
    stroke.readingLayout = legacyReading ? 1 : 3;
    setDrafts(previous => ({ ...previous, [qid]: [...(previous[qid] || []), stroke] }));
  }, [qid, legacyReading]);
  const mutateStrokes = fn => setDrafts(previous => ({ ...previous, [qid]: fn(previous[qid] || []) }));
  const draftTools = { active: draftMode, visible: draftMode, tool, color: PEN_COLOR, strokes, onStrokeEnd: pushStroke };
  const selectRedo = key => setRedos(previous => {
    const current = previous[qid];
    if (!current || current.checked) return previous;
    const answer = item.question_type === 'multi'
      ? current.answer.includes(key) ? current.answer.filter(value => value !== key) : [...current.answer, key].sort()
      : [key];
    return { ...previous, [qid]: { ...current, answer } };
  });

  useEffect(() => {
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target?.isContentEditable
          || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)) return;
      if (event.key === 'Escape') { setPanel(null); setDraftMode(false); return; }
      if (panel || draftMode || !items.length) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        setIndex(current => Math.max(0, Math.min(items.length - 1, current + (event.key === 'ArrowRight' ? 1 : -1))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items.length, panel, draftMode]);

  const jump = (next) => { setIndex(next); setPanel(null); };
  return (
    <div className="h-full min-h-0 flex flex-col bg-white [@media(pointer:coarse)]:pt-[max(2rem,env(safe-area-inset-top,0px))]">
      <div className="shrink-0 flex items-center gap-2 border-b border-[#e8d5b0] px-3 py-3 sm:px-5">
        <button type="button" onClick={onExit} aria-label={summary ? '返回批次' : '返回收藏列表'} title={summary ? '返回批次' : '返回收藏列表'}
          className="shrink-0 rounded-xl p-3 text-[#777] hover:bg-[#e8d5b0]">
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{title}</p>
          <p className="truncate text-sm text-[#888] tabular-nums" aria-live="polite">{panel === 'summary' ? `共 ${items.length} 题 · 成绩汇总` : items.length ? `${index + 1} / ${items.length} · ${summary ? '逐题复盘' : '收藏题目'}` : '逐题明细暂不可用'}</p>
        </div>
        {panel !== 'summary' && item && (
          <FavoriteButton
            key={qid}
            questionId={qid}
            tip={tipsMap[qid]}
            onChange={handleFavoriteChange}
            onTipChange={handleTipSync}
          />
        )}
        <div className="flex min-w-0 max-w-[75%] shrink-0 items-center overflow-x-auto [&>button]:shrink-0">
        {summary && <button type="button" onClick={() => { if (panel === 'summary') jump(0); else setPanel('summary'); setDraftMode(false); }} disabled={!items.length && panel === 'summary'}
          aria-expanded={panel === 'summary'} aria-controls="review-summary"
          className="rounded-xl px-3 py-3 text-sm font-bold hover:bg-[#e8d5b0]">
          {panel === 'summary' ? '解析' : '成绩'}
        </button>}
        {panel !== 'summary' && <>
        <button type="button" onClick={() => setDraftMode(value => !value)} disabled={!item}
          aria-label={draftMode ? '退出草稿纸模式' : '打开草稿纸模式'} aria-pressed={draftMode} title="草稿"
          className={`rounded-xl p-3 ${draftMode ? 'bg-[#1a1a1a] text-white' : 'text-[#777] hover:bg-[#e8d5b0]'}`}>
          <PenTool size={18} />
        </button>
        {draftMode && <div className="flex shrink-0 items-center" aria-label="复盘草稿工具栏" title="复盘草稿 · 退出页面后清除">
          <button type="button" onClick={() => setTool(value => value === 'eraser' ? 'pen' : 'eraser')}
            aria-label="橡皮" aria-pressed={tool === 'eraser'} className={`rounded-lg p-2 ${tool === 'eraser' ? 'bg-[#1a1a1a] text-white' : 'hover:bg-[#e8d5b0]'}`}><Eraser size={17} /></button>
          <button type="button" onClick={() => mutateStrokes(value => value.slice(0, -1))} disabled={!strokes.length} aria-label="撤销一笔" className="rounded-lg p-2 hover:bg-[#e8d5b0] disabled:opacity-30"><Undo2 size={17} /></button>
          <button type="button" onClick={() => mutateStrokes(() => [])} disabled={!strokes.length} aria-label="清空复盘草稿" className="rounded-lg p-2 hover:bg-[#e8d5b0] disabled:opacity-30"><Trash2 size={17} /></button>
        </div>}
        <button type="button" onClick={() => jump(index - 1)} disabled={index === 0 || !items.length}
          aria-label="上一题" title="上一题"
          className="flex items-center gap-1 rounded-xl p-3 text-[#777] hover:bg-[#e8d5b0] disabled:opacity-30">
          <ArrowLeft size={17} /><span className="hidden sm:inline text-sm font-bold">上一题</span>
        </button>
        <button type="button" onClick={() => jump(index + 1)} disabled={index + 1 >= items.length}
          aria-label="下一题" title="下一题"
          className="flex items-center gap-1 rounded-xl p-3 text-[#777] hover:bg-[#e8d5b0] disabled:opacity-30">
          <span className="hidden sm:inline text-sm font-bold">下一题</span><ArrowRight size={17} />
        </button>
        <button type="button" onClick={() => setPanel('sheet')} disabled={!items.length}
          aria-label="复盘答题卡" title="答题卡"
          className="flex items-center gap-1 rounded-xl p-3 text-[#777] hover:bg-[#e8d5b0] disabled:opacity-30">
          <Grid3x3 size={17} /><span className="hidden sm:inline text-sm font-bold">答题卡</span>
        </button>
        </>}
        </div>
      </div>
      {panel === 'summary' ? (
        <section id="review-summary" aria-label="成绩汇总" className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-4 sm:p-6">
          <div className="mx-auto max-w-3xl space-y-5 pb-10">{summary}
            {!items.length && <p role="status" className="text-sm text-[#777]">暂时无法读取逐题明细，请返回后重新打开本场练习。</p>}
          </div>
        </section>
      ) : item ? (
        <div className="flex-1 min-h-0 p-3 sm:p-5">
          <div className={`flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] border-2 border-black/10 lg:flex-row ${legacyReading ? '' : 'quiz-reading'}`}>
            {hasMaterial && <aside key={item.material.id ?? item.material.content} aria-label="题目材料"
              className="h-[40%] min-h-[9rem] shrink-0 overflow-y-auto overscroll-y-contain border-b border-black/10 lg:h-auto lg:min-h-0 lg:w-[46%] lg:border-b-0 lg:border-r" data-draft-scroll="1">
              <DraftPaper surface="material" {...draftTools}>
              <h3 className="px-5 py-3 text-sm font-bold">材料</h3>
              <div className="px-5 pb-8 sm:px-7">
                <MaterialText content={item.material.content || ''} legacy={legacyReading} />
                <ImageList images={item.material.images} wide />
              </div>
              </DraftPaper>
            </aside>}
            <div key={item.question_id} aria-label="原题与解析" className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain" data-draft-scroll="1">
              <DraftPaper surface="question" {...draftTools}>
                <ReviewItem item={item} no={index + 1} redo={redo} onSelect={selectRedo}
                  favoriteTip={activeTip} onSaveTip={saveInlineTip}
                  onRedo={() => { setDraftMode(false); setRedos(previous => ({ ...previous, [qid]: redo && !redo.checked ? undefined : { answer: [], checked: false } })); }}
                  onCheck={() => setRedos(previous => ({ ...previous, [qid]: { ...previous[qid], checked: true } }))} />
              </DraftPaper>
            </div>
          </div>
        </div>
      ) : <p role="status" className="p-5 text-sm text-[#777]">逐题明细暂不可用，请返回后重新打开本场练习。</p>}
      {panel === 'sheet' && <AnswerSheet review questions={items} index={index}
        scrollRef={restoreSheetScroll} onJump={jump} onClose={() => setPanel(null)} />}
    </div>
  );
};

// ─── 主组件 ───────────────────────────────────────────────────

const AIQuizSession = ({ batchId, batchName, redoPackId, reviewSessionId, auditSourceSessionId, onExit, onAuditSession }) => {
  // 界面上只出题组名；batchId 只用来请求接口
  const title = batchName || batchId;
  // 带着 reviewSessionId 进来就先铺复盘页（不新建会话），
  // 点了「重做」才真开新的一场
  const [redoing, setRedoing] = useState(false);
  const reviewing = !!reviewSessionId && !redoing;
  const [phase, setPhase] = useState('loading');     // loading|running|grading|finished|empty|error
  const [errMsg, setErrMsg] = useState('');
  const [sessionId, setSessionId] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [historyMap, setHistoryMap] = useState({});
  const [index, setIndex] = useState(0);

  const [answers, setAnswers] = useState({});        // { [qid]: ['A'] }
  const [timeSpent, setTimeSpent] = useState({});    // { [qid]: 累计秒 }
  const [drafts, setDrafts] = useState({});          // { [qid]: stroke[] }

  const [draftMode, setDraftMode] = useState(false);
  const [tool, setTool] = useState('pen');

  const [showSheet, setShowSheet] = useState(false);
  const [blankSubmitCount, setBlankSubmitCount] = useState(0);
  const [result, setResult] = useState(null);
  const [report, setReport] = useState(null);

  // enter = 「当前停留的这道题」和「这一次进来的时刻」，离开时把差值累加进 timeSpent
  const [enter, setEnter] = useState({ qid: null, at: 0 });
  const enterRef = useRef(enter);
  const timeSegmentsRef = useRef([]);
  useEffect(() => { enterRef.current = enter; }, [enter]);
  const [pageLive, setPageLive] = useState(() => typeof document === 'undefined' || !document.hidden);

  const paperRef = useRef(null);
  const dirtyDraftsRef = useRef(new Set());
  const draftQueueRef = useRef(null);
  const submittingRef = useRef(false);
  const [draftSaving, setDraftSaving] = useState(null); // 交卷时 { done, total }

  useEffect(() => {
    if (!sessionId) return;
    const queue = createDraftQueue(
      (job, signal) => uploadDraft(sessionId, job, signal),
      error => setErrMsg(`草稿纸后台保存失败，交卷时会重试：${error.message}`),
    );
    draftQueueRef.current = queue;
    const unbind = bindPointerPause(queue);
    return () => {
      unbind();
      queue.dispose();
      if (draftQueueRef.current === queue) draftQueueRef.current = null;
    };
  }, [sessionId]);

  const current = questions[index];
  const total = questions.length;
  const running = phase === 'running';
  const now = useTick(running && pageLive);

  // ── 载入 ──
  // 载入逻辑放在 effect 里的 async IIFE 里，而不是抽成 useCallback 再在 effect 体里调：
  // 后者是在 effect 体里同步触发 setState，会引起级联渲染。
  // 重刷一遍靠 runKey 自增来重跑这个 effect。
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    let aborted = false;
    (async () => {
      try {
        if (reviewing) {
          // 复盘：直接把那一场的报告拉出来，成绩卡从会话行重建
          const rep = await api(`/api/practice/sessions/${reviewSessionId}/report`);
          if (aborted) return;
          const items = rep?.items || [];
          if (items.length === 0) {
            setErrMsg('这次练习没留下作答记录');
            setPhase('error');
            return;
          }
          setSessionId(reviewSessionId);
          setReport(rep);
          setResult(resultFromReport(rep));
          setErrMsg('');
          setPhase('finished');
          return;
        }

        if (auditSourceSessionId) {
          const source = await api(`/api/practice/sessions/${auditSourceSessionId}/report`);
          const sourceItems = (source?.items || []).map((item) => ({
            ...item,
            id: item.question_id,
            tags: item.knowledge_points,
            options: item.options || [],
          }));
          if (!sourceItems.length) throw new Error('原复盘没有题目');
          const audit = await api(`/api/practice/sessions/${auditSourceSessionId}/audit`, { method: 'POST' });
          setQuestions(sourceItems);
          setSessionId(audit.id);
          setIndex(0);
          setAnswers({});
          setTimeSpent({});
          timeSegmentsRef.current = [];
          setDrafts({});
          setResult(null);
          setReport(null);
          setErrMsg('');
          dirtyDraftsRef.current = new Set();
          setEnter({ qid: sourceItems[0].id, at: document.hidden ? 0 : Date.now() });
          setPageLive(!document.hidden);
          setPhase('running');
          return;
        }

        if (redoPackId) {
          const pack = await api(`/api/practice/redo-packs/${redoPackId}`);
          if (aborted) return;
          const items = (pack.items || []).map((item) => ({
            ...item,
            id: item.id,
            tags: item.tags || item.knowledge_tags || [],
          }));
          if (!items.length) throw new Error('这套复盘重做题集没有可用题目');
          const s = await api(`/api/practice/redo-packs/${redoPackId}/session`, { method: 'POST' });
          if (aborted) return;
          setQuestions(items);
          setHistoryMap({});
          setSessionId(s.id);
          setIndex(0);
          setAnswers({});
          setTimeSpent({});
          timeSegmentsRef.current = [];
          setDrafts({});
          setResult(null);
          setReport(null);
          setErrMsg('');
          dirtyDraftsRef.current = new Set();
          setEnter({ qid: items[0].id, at: document.hidden ? 0 : Date.now() });
          setPageLive(!document.hidden);
          setPhase('running');
          return;
        }

        const mockPaper = isMockPaperBatch(batchId);
        const params = new URLSearchParams({ batch_id: batchId, limit: mockPaper ? '200' : '50' });
        const [qres, hist] = await Promise.all([
          api('/api/questions?' + params.toString()),
          api('/api/questions/meta/history?batch_id=' + encodeURIComponent(batchId)).catch(() => ({})),
        ]);
        if (aborted) return;
        // 外采整卷沿用接口按 external_id 原题号排好的次序。
        const incoming = qres?.items || [];
        const items = mockPaper ? incoming : orderSessionItems(incoming, batchId);
        if (items.length === 0) { setPhase('empty'); return; }
        const s = await api('/api/practice/sessions', { method: 'POST', body: { category: batchId } });
        if (aborted) return;

        setQuestions(items);
        setHistoryMap(hist && typeof hist === 'object' ? hist : {});
        setSessionId(s.id);
        setIndex(0);
        setAnswers({});
        setTimeSpent({});
        timeSegmentsRef.current = [];
        setDrafts({});
        setResult(null);
        setReport(null);
        setErrMsg('');
        dirtyDraftsRef.current = new Set();
        setEnter({ qid: items[0].id, at: document.hidden ? 0 : Date.now() });
        setPageLive(!document.hidden);
        setPhase('running');
      } catch (e) {
        if (aborted) return;
        setErrMsg(e?.message || '加载失败');
        setPhase('error');
      }
    })();
    return () => { aborted = true; };
  }, [batchId, redoPackId, runKey, reviewing, reviewSessionId, auditSourceSessionId]);

  // 重做 / 再刷一遍：都是开全新的一场。redoing 一旦置上，上面那个 effect
  // 就不再走复盘分支。旧成绩在库里原封不动，新这一场交了卷才会取代它
  const restart = () => { setRedoing(true); setPhase('loading'); setRunKey((k) => k + 1); };

  // ── 计时 ──
  // 把某一段停留结算进 timeSpent。只从事件处理器 / 回调里调，不在 render 里调。
  const settle = useCallback((slot) => {
    if (!slot?.qid || !slot?.at) return;
    const end = Date.now();
    if (end > slot.at) timeSegmentsRef.current.push([slot.at, end]);
    const delta = Math.round((end - slot.at) / 1000);
    if (delta <= 0) return;
    setTimeSpent((prev) => ({ ...prev, [slot.qid]: (prev[slot.qid] || 0) + delta }));
  }, []);

  // 切到后台 / 锁屏：本题和总时长一起停。iPad 熄屏有时只走 pagehide。
  useEffect(() => {
    if (!running) return;
    const pause = () => {
      const slot = enterRef.current;
      if (slot?.at) {
        settle(slot);
        const next = { ...slot, at: 0 };
        enterRef.current = next;
        setEnter(next);
      }
      setPageLive(false);
    };
    const resume = () => {
      if (document.hidden) return;
      const slot = enterRef.current;
      if (slot?.qid && !slot.at) {
        const next = { ...slot, at: Date.now() };
        enterRef.current = next;
        setEnter(next);
      }
      setPageLive(true);
    };
    const onVisibility = () => {
      if (document.hidden) pause();
      else resume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
    };
  }, [running, settle]);

  const totalElapsed = sessionSeconds(timeSpent, enter, now);
  const currentElapsed = current
    ? (timeSpent[current.id] || 0)
      + (enter.qid === current.id && enter.at ? Math.max(0, Math.round((now - enter.at) / 1000)) : 0)
    : 0;

  // ── 草稿纸 ──
  const currentStrokes = current ? drafts[current.id] || [] : [];
  const legacyReading = usesLegacyReading(currentStrokes);
  const hasDraft = currentStrokes.length > 0;

  const pushStroke = useCallback((stroke) => {
    const qid = current?.id;
    if (!qid) return;
    stroke.readingLayout = legacyReading ? 1 : 3;
    dirtyDraftsRef.current.add(qid);
    setDrafts((prev) => ({ ...prev, [qid]: [...(prev[qid] || []), stroke] }));
  }, [current?.id, legacyReading]);

  const mutateStrokes = (fn) => {
    const qid = current?.id;
    if (!qid) return;
    dirtyDraftsRef.current.add(qid);
    setDrafts((prev) => ({ ...prev, [qid]: fn(prev[qid] || []) }));
  };

  const draftTools = {
    active: draftMode, visible: draftMode, tool, color: PEN_COLOR,
    strokes: currentStrokes, onStrokeEnd: pushStroke,
  };

  // 切题只冻结题面和这一版笔迹；截图、上传等新题显示且停笔后在后台逐张处理。
  const persistDraft = useCallback((qid) => {
    if (!sessionId || !qid || !draftQueueRef.current) return false;
    if (!dirtyDraftsRef.current.has(qid)) return true;
    const snap = snapshotForCapture(paperRef.current);
    if (!snap) {
      setErrMsg('暂时无法保存本题草稿，请稍后重试切题或交卷。');
      return false;
    }
    // 清空笔迹也上传空白题面，覆盖此前已保存的旧笔迹。
    draftQueueRef.current.enqueue({ qid, snap, strokes: [...(drafts[qid] || [])] });
    dirtyDraftsRef.current.delete(qid);
    return true;
  }, [sessionId, drafts]);

  const uploadDrafts = async () => {
    try {
      await draftQueueRef.current?.flush((done, total) => setDraftSaving(total ? { done, total } : null));
    } finally {
      setDraftSaving(null);
    }
  };

  // 切题过程中主线程要是被别的事卡住，用户会以为没点上再点一下，卡完两次点击连着生效，
  // 一下跳两题。新题画出来之前按下的翻页一律作废。
  const shownAtRef = useRef(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => { shownAtRef.current = performance.now(); });
    return () => cancelAnimationFrame(id);
  }, [index]);
  const isStaleTap = (e) => e.timeStamp > 0 && e.timeStamp < shownAtRef.current;

  const toggleDraftMode = () => {
    if (!running || submittingRef.current) return;
    if (draftMode) {
      if (!persistDraft(current?.id)) return;
      setDraftMode(false);
      return;
    }
    setTool('pen');
    setDraftMode(true);
  };

  // ── 导航 ──
  const goTo = useCallback((nextIndex) => {
    if (!running || submittingRef.current || nextIndex < 0 || nextIndex >= total || nextIndex === index) return;
    if (!persistDraft(current?.id)) return;
    settle(enter);
    setIndex(nextIndex);
    setEnter({ qid: questions[nextIndex].id, at: Date.now() });
  }, [running, total, index, enter, settle, persistDraft, current?.id, questions]);

  const toggleSelect = useCallback((key) => {
    const q = current;
    if (!q || !running) return;
    setAnswers((prev) => {
      const cur = prev[q.id] || [];
      if (q.question_type === 'multi') {
        const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key].sort();
        return { ...prev, [q.id]: next };
      }
      // 单选/判断再点一次同一项 = 取消，方便改主意时留空
      return { ...prev, [q.id]: cur[0] === key ? [] : [key] };
    });
  }, [current, running]);

  // ── 交卷 ──
  const answeredCount = useMemo(
    () => questions.filter((q) => (answers[q.id] || []).length > 0).length,
    [questions, answers],
  );

  // 退出：没交卷就不算这一次，所以把这场局部连草稿一起删掉，
  // 复盘里看到的仍然是上一次交过卷的那份
  const exitQuiz = async () => {
    if (submittingRef.current) return;
    if (phase === 'running' && sessionId) {
      const touched = answeredCount > 0
        || Object.values(drafts).some((strokes) => (strokes || []).length > 0);
      if (touched && !confirm('这次还没交卷，退出就不算这一次，已经写的作答和草稿都会丢。确定退出？')) return;
      draftQueueRef.current?.dispose();
      await api(`/api/practice/sessions/${sessionId}`, { method: 'DELETE' }).catch(() => {});
    }
    onExit();
  };

  const submitAll = async (confirmedBlank = false) => {
    if (!sessionId || phase !== 'running' || submittingRef.current) return;
    const blank = total - answeredCount;
    if (blank > 0 && !confirmedBlank) {
      setBlankSubmitCount(blank);
      return;
    }
    setBlankSubmitCount(0);
    if (!persistDraft(current?.id)) return;
    submittingRef.current = true;

    // 当前题最后这一段停留还没进 timeSpent（setState 是异步的），
    // 先取出这段秒数补入 payload，再结算计时区间，排除草稿上传等待。
    const pendingQid = enter.qid;
    const submittedAt = Date.now();
    const pendingSec = enter.at ? Math.max(0, Math.round((submittedAt - enter.at) / 1000)) : 0;
    const durationSec = sessionSeconds(timeSpent, enter, submittedAt);
    settle(enter);
    const submittedSegments = [...timeSegmentsRef.current];
    enterRef.current = { qid: pendingQid, at: 0 };
    setEnter(enterRef.current);

    setDraftMode(false);
    setPhase('grading');
    setErrMsg('');

    const payload = questions.map((q) => ({
      question_id: q.id,
      user_answer: answerString(answers[q.id]),
      time_spent_sec: (timeSpent[q.id] || 0) + (q.id === pendingQid ? pendingSec : 0),
    }));

    try {
      // 先等正在上传的版本，再补齐余下和失败的草稿，全部成功才提交成绩。
      await uploadDrafts();
      const saved = await submitPractice(sessionId, {
        duration_sec: durationSec,
        timeSegments: submittedSegments,
        answers: payload,
      });
      setResult(saved.result);
      setReport(saved.report);
      setPhase('finished');
      scrollToTop(paperRef.current);
    } catch (e) {
      setErrMsg(e?.message || '交卷失败');
      enterRef.current = { qid: pendingQid, at: document.hidden ? 0 : Date.now() };
      setEnter(enterRef.current);
      setPhase('running');
    } finally {
      submittingRef.current = false;
    }
  };

  // ── 快捷键 ──
  useEffect(() => {
    if (!running) return;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.key === 'Escape' && draftMode) { e.preventDefault(); setDraftMode(false); return; }
      const k = e.key.toUpperCase();
      if (['A', 'B', 'C', 'D', 'E'].includes(k)) {
        if (optionsOf(current).some((o) => o.key === k)) { e.preventDefault(); toggleSelect(k); }
        return;
      }
      if (draftMode) return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        goTo(index + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goTo(index - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [running, draftMode, current, index, goTo, toggleSelect]);

  // 提前把截图库拉下来，别等到真要存草稿时才下载
  useEffect(() => { if (draftMode) warmUpCapture(); }, [draftMode]);

  // ── 各种非做题状态 ──
  if (phase === 'loading') {
    return (
      <div className="h-full flex flex-col items-center justify-center">
        <Loader2 size={26} className="text-[#6b5428] animate-spin mb-3" />
        <p className="text-sm font-black uppercase tracking-widest text-[#bbb]">加载题目中…</p>
      </div>
    );
  }
  if (phase === 'empty' || phase === 'error') {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className={`bg-white rounded-[2rem] p-10 text-center shadow-sm border max-w-md w-full ${
          phase === 'error' ? 'border-red-200' : 'border-[#e8d5b0]'
        }`}>
          <div className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-4 ${
            phase === 'error' ? 'bg-red-100 text-red-500' : 'bg-[#e8d5b0] text-[#bbb]'
          }`}>
            <AlertTriangle size={24} />
          </div>
          <h3 className="text-xl font-black italic mb-2">
            {phase === 'error' ? '加载失败' : '这批还没有题目'}
          </h3>
          <p className="text-sm text-[#999] mb-6">{phase === 'error' ? errMsg : title}</p>
          <button onClick={onExit}
            className="bg-[#1a1a1a] text-white font-black px-8 py-3 rounded-2xl hover:bg-[#2c261c] hover:text-white transition-all tracking-widest text-sm">
            返回
          </button>
        </div>
      </div>
    );
  }

  // ── 成绩 + 逐题复盘 ──
  if (phase === 'finished' && result) {
    const items = report?.items || [];
    return (
      <InlineReview
        key={sessionId}
        items={items}
        title={`${title} · 复盘`}
        onExit={onExit}
        summary={<>
          <ScoreCard
            key={sessionId}
            title={reviewing ? `${title} · 复盘` : title}
            result={result}
            sessionId={sessionId}
            profileReviewed={report?.profile_reviewed_at}
          />

          <div className="flex flex-col sm:flex-row gap-3">
            <button onClick={restart}
              className="flex-1 flex items-center justify-center gap-2 bg-white border-2 border-[#1a1a1a] text-[#1a1a1a] font-black px-6 py-4 rounded-2xl hover:bg-[#1a1a1a] hover:text-white transition-all tracking-widest text-sm">
              <RotateCcw size={16} /><span>{reviewing ? '重做这套' : '再刷一遍'}</span>
            </button>
            {onAuditSession && reviewing && !auditSourceSessionId && (
              <button onClick={() => onAuditSession(sessionId)}
                className="flex-1 flex items-center justify-center gap-2 bg-[#6b5428] text-white font-black px-6 py-4 rounded-2xl hover:bg-[#1a1a1a] transition-all tracking-widest text-sm">
                <RotateCcw size={16} /><span>复盘审核</span>
              </button>
            )}
            <button onClick={onExit}
              className="flex-1 flex items-center justify-center gap-2 bg-[#2c261c] text-white font-black px-6 py-4 rounded-2xl hover:bg-[#1a1a1a] hover:text-white transition-all tracking-widest text-sm">
              <span>返回批次</span><ArrowRight size={16} />
            </button>
          </div>
        </>}
      />
    );
  }

  // ── 做题中 ──
  const selection = current ? answers[current.id] || [] : [];
  const history = historyMap[current?.id];
  const hasHistory = history && history.attempts > 0;
  const sheet = hasChoiceSheet(current);
  const isLast = index + 1 >= total;
  const grading = phase === 'grading';
  const hasMaterial = Boolean(current?.material?.content || current?.material?.images?.length);
  const materialSpan = (() => {
    if (!current?.material_id) return '';
    let lo = Infinity;
    let hi = -1;
    questions.forEach((q, i) => {
      if (q.material_id === current.material_id) {
        lo = Math.min(lo, i + 1);
        hi = Math.max(hi, i + 1);
      }
    });
    return Number.isFinite(lo) ? `${lo}–${hi}` : '';
  })();

  return (
    <div
      className="h-full min-h-0 flex flex-col bg-white"
      style={{
        paddingTop: window.matchMedia('(pointer: coarse)').matches
          ? 'max(2rem, env(safe-area-inset-top, 0px))'
          : undefined,
      }}
    >
      {/* 顶栏 */}
      <div
        className="shrink-0 flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#e8d5b0]"
        data-capture-ignore="1"
      >
        <button onClick={exitQuiz} disabled={grading}
          className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-[#999] hover:bg-[#e8d5b0] hover:text-[#1a1a1a] transition-colors">
          <ArrowLeft size={18} />
          <span className="text-base font-black tracking-widest hidden sm:inline">退出</span>
        </button>

        <FavoriteButton key={current.id} questionId={current.id} />
        <div className="flex min-w-0 flex-1 items-center gap-1 px-2">
          {draftMode && (
            <div className="flex items-center gap-1" aria-label="草稿工具栏">
              <button
                onClick={() => setTool((t) => (t === 'eraser' ? 'pen' : 'eraser'))}
                title="橡皮"
                className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  tool === 'eraser' ? 'bg-[#1a1a1a] text-white' : 'text-[#999] hover:bg-black/5'
                }`}
              >
                <Eraser size={16} />
              </button>
              <button onClick={() => mutateStrokes((s) => s.slice(0, -1))}
                disabled={!hasDraft} title="撤销一笔"
                className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-30 transition-colors">
                <Undo2 size={16} />
              </button>
              <button onClick={() => mutateStrokes(() => [])}
                disabled={!hasDraft} title="清空本题草稿"
                className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-[#999] hover:bg-red-50 hover:text-[#ef5350] disabled:opacity-30 transition-colors">
                <Trash2 size={16} />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          {draftMode && (
            <div className="flex items-center gap-1.5" aria-label="作答">
              {optionsOf(current).map((opt) => {
                const on = selection.includes(opt.key);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => toggleSelect(opt.key)}
                    className={`shrink-0 h-9 w-9 rounded-xl text-sm font-black border-2 transition-colors ${
                      on
                        ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]'
                        : 'bg-white text-[#1a1a1a] border-[#e8d5b0] hover:border-[#6b5428]'
                    }`}
                  >
                    {opt.key}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[#999]">
            <Clock size={14} />
            <span className="text-base font-mono tabular-nums font-black">{fmtDuration(totalElapsed)}</span>
          </div>
          <span className="text-base font-black tabular-nums text-[#bbb]">
            已答 <span className="text-[#1a1a1a]">{answeredCount}</span>/{total}
          </span>
          <button
            type="button"
            onClick={toggleDraftMode}
            disabled={grading}
            aria-label={draftMode ? '退出草稿纸模式' : '打开草稿纸模式'}
            aria-pressed={draftMode}
            title={draftMode ? '退出草稿纸模式' : '进入草稿纸模式'}
            className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
              draftMode
                ? 'bg-[#1a1a1a] text-white'
                : 'text-[#999] hover:bg-[#e8d5b0] hover:text-[#1a1a1a]'
            }`}
          >
            {draftMode ? <XIcon size={18} /> : <PenTool size={17} />}
          </button>
          <button
            type="button"
            onClick={(e) => { if (!isStaleTap(e)) goTo(index - 1); }}
            disabled={index === 0 || grading}
            title="上一题"
            className="shrink-0 h-11 w-10 lg:w-28 rounded-xl flex items-center justify-center gap-1.5 text-[#777] hover:bg-[#e8d5b0] hover:text-[#1a1a1a] disabled:opacity-30 transition-colors"
          >
            <ArrowLeft size={16} />
            <span className="hidden lg:inline text-base font-black">上一题</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              if (isStaleTap(e)) return;
              if (isLast) submitAll();
              else goTo(index + 1);
            }}
            disabled={grading}
            title={isLast ? '交卷' : '下一题'}
            className="shrink-0 h-11 w-10 lg:w-28 rounded-xl flex items-center justify-center gap-1.5 bg-[#1a1a1a] text-white hover:bg-[#2c261c] disabled:opacity-30 transition-colors"
          >
            <span className="hidden lg:inline text-base font-black">{isLast ? '交卷' : '下一题'}</span>
            {isLast ? <Flag size={16} /> : <ArrowRight size={16} />}
          </button>

          <button
            onClick={() => setShowSheet(true)}
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-base font-black text-[#999] hover:bg-[#e8d5b0] hover:text-[#1a1a1a] transition-colors"
          >
            <Grid3x3 size={15} />
            <span className="hidden sm:inline">答题卡</span>
          </button>
        </div>
      </div>

      <div className="shrink-0 h-1 bg-[#e8d5b0]">
        <div className="h-full bg-[#2c261c] transition-all duration-300"
          style={{ width: `${total > 0 ? (answeredCount / total) * 100 : 0}%` }} />
      </div>

      {errMsg && (
        <div className="shrink-0 mx-4 mt-3 px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex justify-between">
          <span>{errMsg}</span>
          <button onClick={() => setErrMsg('')} className="ml-3 text-red-400 hover:text-red-700">
            <XIcon size={13} />
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 px-3 sm:px-5 py-3">
      <div
        ref={paperRef}
        className={`relative h-full min-h-0 overflow-hidden rounded-[1.5rem] border-2 transition-colors ${
          draftMode ? 'border-[#6b5428] bg-white' : 'border-black/10 bg-white'
        }`}
      >
        {(() => {
          const questionPane = (
            <>
              <div className="flex items-center justify-between gap-2 mb-5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-black tracking-widest bg-[#1a1a1a] text-white px-3.5 py-1 rounded-full">
                    {typeLabelOf(current?.question_type)}
                  </span>
                  {isZhenti(current) && <ZhentiMark />}
                  {current?.sub_category && (
                    <span className="text-sm font-black tracking-widest text-[#888]">
                      {current.sub_category}
                    </span>
                  )}
                  {hasHistory && (
                    history.last_correct
                      ? <span className="text-sm font-black px-2.5 py-0.5 rounded-full bg-[#e8f5e9] text-[#2e7d32]">上次答对</span>
                      : <span className="text-sm font-black px-2.5 py-0.5 rounded-full bg-[#fdecea] text-[#c62828]">
                          上次答错 · 错了 {history.wrong} 次
                        </span>
                  )}
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-sm font-black tabular-nums text-[#888]">
                    本题 <span className="text-[#6b5428]">{fmtDuration(currentElapsed)}</span>
                  </span>
                  <span className="text-lg font-mono tabular-nums font-black text-[#888]">
                    {index + 1}/{total}
                  </span>
                </div>
              </div>

              <div className={stemEmbeddedInImage(current) ? 'sr-only' : 'text-[22px] leading-[1.8] text-[#1a1a1a] whitespace-pre-wrap break-words font-medium'}>
                <MathText text={current?.content} />
              </div>
              <ImageList images={current?.stem_images} figure={isFigureQuestion(current)} />

              {current?.question_type === 'multi' && (
                <p className="mt-4 text-sm font-black tracking-widest text-[#6b5428]">
                  多选题 · 至少选两项，少选、错选不得分
                </p>
              )}

              <div className={sheet ? 'mt-5 grid grid-cols-4 gap-2 sm:gap-4' : 'mt-6 space-y-3'}>
                {optionsOf(current).map((opt) => (
                  <OptionRow
                    key={opt.key}
                    option={opt}
                    compact={sheet}
                    state={selection.includes(opt.key) ? 'selected' : 'idle'}
                    onClick={() => toggleSelect(opt.key)}
                  />
                ))}
              </div>
            </>
          );

          if (!hasMaterial) {
            return (
              <div className="absolute inset-0 overflow-y-auto overscroll-y-contain" data-draft-scroll="1">
                <DraftPaper surface="question" {...draftTools} className="p-5 sm:p-8 lg:px-10">
                  <div className="mx-auto max-w-4xl">{questionPane}</div>
                </DraftPaper>
              </div>
            );
          }

          return (
            <div className={`flex h-full min-h-0 flex-col lg:flex-row ${legacyReading ? '' : 'quiz-reading'}`} data-draft-layout="1">
              <aside
                key={current.material_id}
                className="h-[40%] min-h-[9rem] overflow-y-auto overscroll-y-contain border-b border-black/10 bg-white lg:h-auto lg:min-h-0 lg:w-[46%] lg:border-b-0 lg:border-r"
                data-draft-scroll="1"
              >
                <DraftPaper surface="material" {...draftTools}>
                  <div className="flex items-baseline justify-between gap-2 bg-white px-5 py-3">
                    <span className="text-sm font-bold text-black">材料</span>
                    {materialSpan && (
                      <span className="text-xs text-black/40">第 {materialSpan} 题</span>
                    )}
                  </div>
                  <div className="px-5 pb-8 sm:px-7">
                    <MaterialText content={current.material.content || ''} legacy={legacyReading} />
                    <ImageList images={current.material.images} wide />
                  </div>
                </DraftPaper>
              </aside>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain" data-draft-scroll="1">
                <DraftPaper surface="question" {...draftTools} className="p-5 sm:p-8 lg:px-10">{questionPane}</DraftPaper>
              </div>
            </div>
          );
        })()}

      </div>
      </div>



      {draftSaving && createPortal(
        <div className="fixed inset-x-0 bottom-8 z-[9999] flex justify-center pointer-events-none" data-capture-ignore="1">
          <div className="flex items-center gap-2 rounded-full bg-[#1a1a1a] px-5 py-2.5 text-sm font-black text-white shadow-xl">
            <Loader2 size={15} className="animate-spin" />
            正在保存草稿 {draftSaving.done}/{draftSaving.total}
          </div>
        </div>,
        document.body,
      )}

      {blankSubmitCount > 0 && (
        <BlankSubmitConfirm
          blank={blankSubmitCount}
          grading={grading}
          onCancel={() => setBlankSubmitCount(0)}
          onConfirm={() => submitAll(true)}
        />
      )}

      {showSheet && (
        <AnswerSheet
          questions={questions}
          answers={answers}
          index={index}
          onJump={goTo}
          onClose={() => setShowSheet(false)}
          onSubmit={() => {
            setShowSheet(false);
            submitAll();
          }}
        />
      )}
    </div>
  );
};

export default AIQuizSession;
