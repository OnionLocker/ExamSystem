import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Eraser,
  Expand,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  NotebookPen,
  Pause,
  PenTool,
  Play,
  RefreshCw,
  Send,
  Shrink,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { api, getToken } from '../api.js';
import { cloudGet } from '../cloudStorage.js';
import DraftPaper from '../aiPractice/DraftPaper.jsx';
import { appendScratch, clearScratch, loadScratch } from './scratchStorage.js';

const KIND_META = {
  zhenti: { label: '真题', className: 'border-[#6b5428] bg-[#f4e6c8] text-[#6b5428]' },
  ai: { label: 'AI 模拟', className: 'border-sky-200 bg-sky-50 text-sky-700' },
};
const SUBMISSION_STATUS = {
  submitted: { label: '待复盘', className: 'bg-[#f4e6c8] text-[#6b5428]' },
  grading: { label: '评分中', className: 'bg-amber-50 text-amber-700' },
  graded: { label: '已评分', className: 'bg-sky-50 text-sky-700' },
  reviewed: { label: '已复盘', className: 'bg-[#1a1a1a] text-[#7dffb3]' },
  failed: { label: '评分失败', className: 'bg-red-50 text-red-600' },
};
const VERDICT_CLASS = {
  hit: 'bg-green-50 text-green-700 border-green-200',
  partial: 'bg-amber-50 text-amber-700 border-amber-200',
  miss: 'bg-red-50 text-red-600 border-red-200',
};

const fmtClock = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};
const withToken = (src) => `${src}${src.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken())}`;
const wordsLabel = (req) => {
  if (req?.words_min && req?.words_max) return `${req.words_min}～${req.words_max} 字`;
  if (req?.words_max) return `≤ ${req.words_max} 字`;
  return null;
};

// 整套计时存在本机，切走再回来接着计
const timerKey = (paperId) => `shenlun.timer.${paperId}`;
const readTimer = (paperId) => {
  try { return JSON.parse(localStorage.getItem(timerKey(paperId))) || { elapsed: 0 }; } catch { return { elapsed: 0 }; }
};

// 文本草稿按试卷存在本机，「材料阅读」与「答题」共用同一份；浮窗位置和大小也记在本机
const textNotesKey = (paperId) => `shenlun.notes.${paperId}`;
const NOTES_BOX_KEY = 'shenlun.notesFloater';
const QUESTION_BOX_KEY = 'shenlun.questionFloater';
const FLOATER_MIN_W = 280;
const FLOATER_MIN_H = 220;
const WIDE_VIEWPORT_QUERY = '(min-width: 1280px)';
let topFloaterZ = 85;
const nextFloaterZ = () => {
  topFloaterZ += 1;
  return topFloaterZ;
};

const readTextNotes = (paperId) => {
  if (!paperId) return '';
  try { return localStorage.getItem(textNotesKey(paperId)) || ''; } catch { return ''; }
};
const writeTextNotes = (paperId, text) => {
  if (!paperId) return true;
  try {
    if (text) localStorage.setItem(textNotesKey(paperId), text);
    else localStorage.removeItem(textNotesKey(paperId));
    return true;
  } catch {
    return false;
  }
};
const countNonWhitespace = (text) => (text ? text.replace(/\s+/g, '').length : 0);

const clampFloaterBox = (box, minW = FLOATER_MIN_W, minH = FLOATER_MIN_H) => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = Math.max(minW, vw - 16);
  const maxH = Math.max(minH, vh - 16);
  const w = Math.min(Math.max(box.w, minW), maxW);
  const h = Math.min(Math.max(box.h, minH), maxH);
  return {
    left: Math.min(Math.max(box.left, 8), Math.max(8, vw - w - 8)),
    top: Math.min(Math.max(box.top, 8), Math.max(8, vh - 48)),
    w,
    h,
  };
};

const defaultNotesBox = () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(460, Math.max(320, Math.round(vw * 0.28)));
  const h = Math.min(580, Math.max(320, vh - 140));
  // 正文是 max-w-3xl (768px) 居中，宽屏下默认紧贴材料右侧
  const besideMaterial = Math.round(vw / 2 + 384 + 24);
  const left = besideMaterial + w + 16 <= vw ? besideMaterial : vw - w - 24;
  return clampFloaterBox({ left, top: 88, w, h });
};

const defaultQuestionBox = () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(460, Math.max(320, Math.round(vw * 0.28)));
  const h = Math.min(580, Math.max(320, vh - 140));
  // 正文是 max-w-3xl (768px) 居中，宽屏下默认紧贴材料左侧，与右侧文字草稿对称
  const besideLeft = Math.round(vw / 2 - 384 - 24 - w);
  const left = besideLeft >= 16 ? besideLeft : 16;
  return clampFloaterBox({ left, top: 88, w, h });
};

const readFloaterBox = (storageKey, defaultBoxFn) => {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || '');
    if (raw && Number.isFinite(raw.left) && Number.isFinite(raw.top) && Number.isFinite(raw.w) && Number.isFinite(raw.h)) {
      return clampFloaterBox(raw);
    }
  } catch { /* 用默认位置 */ }
  return defaultBoxFn();
};

function useFloaterBox(storageKey, defaultBoxFn) {
  const [box, setBox] = useState(() => readFloaterBox(storageKey, defaultBoxFn));
  const [zIndex, setZIndex] = useState(() => nextFloaterZ());
  const dragRef = useRef(null);

  useEffect(() => {
    const onResize = () => setBox((current) => clampFloaterBox(current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const bringToFront = () => setZIndex(nextFloaterZ());

  const persistBox = (next) => {
    const clamped = clampFloaterBox(next);
    setBox(clamped);
    try { localStorage.setItem(storageKey, JSON.stringify(clamped)); } catch { /* 隐私模式 */ }
  };

  const startDrag = (event, mode) => {
    event.preventDefault();
    bringToFront();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      mode,
      x: event.clientX,
      y: event.clientY,
      ...box,
    };
  };

  const moveDrag = (event) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (d.mode === 'move') {
      persistBox({ ...d, left: d.left + dx, top: d.top + dy });
      return;
    }
    let { left, top, w, h } = d;
    if (d.mode.includes('e')) w = d.w + dx;
    if (d.mode.includes('s')) h = d.h + dy;
    if (d.mode.includes('w')) {
      const right = d.left + d.w;
      const nextLeft = Math.min(Math.max(8, d.left + dx), right - FLOATER_MIN_W);
      left = nextLeft;
      w = right - nextLeft;
    }
    persistBox({ left, top, w, h });
  };

  const endDrag = () => { dragRef.current = null; };

  return { box, zIndex, bringToFront, startDrag, moveDrag, endDrag };
}

function FloaterResizeHandles({ startDrag, moveDrag, endDrag, cornerAttr }) {
  return (
    <>
      <div
        className="absolute inset-y-10 left-0 w-1.5 cursor-ew-resize touch-none"
        onPointerDown={(event) => startDrag(event, 'w')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <div
        className="absolute inset-y-10 right-0 w-1.5 cursor-ew-resize touch-none"
        onPointerDown={(event) => startDrag(event, 'e')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <div
        className="absolute inset-x-4 bottom-0 h-1.5 cursor-ns-resize touch-none"
        onPointerDown={(event) => startDrag(event, 's')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <div
        className="absolute bottom-0 left-0 h-4 w-4 cursor-nesw-resize touch-none"
        onPointerDown={(event) => startDrag(event, 'sw')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <div
        {...cornerAttr}
        className="absolute right-0 bottom-0 h-5 w-5 cursor-nwse-resize touch-none"
        onPointerDown={(event) => startDrag(event, 'se')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        title="拖动调整大小"
      >
        <span className="absolute right-1.5 bottom-1.5 h-2 w-2 border-r-2 border-b-2 border-[#6b5428]" />
      </div>
    </>
  );
}

function useWideViewport() {
  const [wide, setWide] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(WIDE_VIEWPORT_QUERY).matches
  ));
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(WIDE_VIEWPORT_QUERY);
    const onChange = (event) => setWide(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

async function copyPlainText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // 局域网非 HTTPS 场景退回 execCommand
    }
  }
  const el = document.createElement('textarea');
  el.value = value;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.opacity = '0';
  document.body.appendChild(el);
  el.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  document.body.removeChild(el);
  return ok;
}

function TextNotesFloater({ id, paperId, onClose }) {
  const { box, zIndex, bringToFront, startDrag, moveDrag, endDrag } = useFloaterBox(NOTES_BOX_KEY, defaultNotesBox);
  const [text, setText] = useState(() => readTextNotes(paperId));
  const [selectedCount, setSelectedCount] = useState(0);
  const [saveError, setSaveError] = useState('');
  const [copied, setCopied] = useState(false);
  const [undoText, setUndoText] = useState('');
  const textareaRef = useRef(null);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    if (!paperId) return undefined;
    const key = textNotesKey(paperId);
    const onStorage = (event) => {
      if (event.key !== key) return;
      setText(event.newValue || '');
      setUndoText('');
      setSelectedCount(0);
      setSaveError('');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [paperId]);

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  const persistText = (next) => {
    setText(next);
    const ok = writeTextNotes(paperId, next);
    setSaveError(ok ? '' : '本机存储空间不足，当前文字未保存。');
  };

  const handleChange = (event) => {
    setUndoText('');
    setSelectedCount(0);
    persistText(event.target.value);
  };

  const syncSelection = () => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    setSelectedCount(end > start ? countNonWhitespace(el.value.slice(start, end)) : 0);
  };

  const handleCopy = async () => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? 0;
    const end = el?.selectionEnd ?? 0;
    const payload = end > start ? text.slice(start, end) : text;
    if (!payload) return;
    const ok = await copyPlainText(payload);
    if (!ok) {
      setSaveError('复制失败，请手动选中后按 Ctrl+C。');
      return;
    }
    setCopied(true);
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
  };

  const handleClear = () => {
    if (!text) return;
    setUndoText(text);
    setSelectedCount(0);
    persistText('');
    textareaRef.current?.focus();
  };

  const handleUndo = () => {
    if (!undoText) return;
    const restored = undoText;
    setUndoText('');
    persistText(restored);
    textareaRef.current?.focus();
  };

  const stopProp = (event) => event.stopPropagation();
  const totalCount = countNonWhitespace(text);

  return createPortal(
    <aside
      id={id}
      aria-label="文字草稿"
      onPointerDown={bringToFront}
      className="fixed flex flex-col overflow-hidden rounded-2xl border border-[#d9c49d] bg-[#f8f3e8] shadow-2xl shadow-black/20"
      style={{ left: box.left, top: box.top, width: box.w, height: box.h, zIndex }}
    >
      <div
        data-notes-drag-handle=""
        title="按住拖动移动位置"
        className="flex shrink-0 cursor-grab items-center gap-1.5 bg-[#1a1a1a] px-3 py-2 text-white select-none touch-none active:cursor-grabbing"
        onPointerDown={(event) => startDrag(event, 'move')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <FileText size={14} className="shrink-0 opacity-75" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-xs font-black tracking-wide">文字草稿</span>
        <div className="flex items-center gap-1" onPointerDown={stopProp}>
          {undoText && (
            <button
              type="button"
              onClick={handleUndo}
              className="flex h-7 items-center gap-1 rounded-lg bg-white/15 px-2 text-[11px] font-black text-white hover:bg-white/25"
            >
              <Undo2 size={12} aria-hidden="true" /> 撤销清空
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            disabled={!text}
            title={selectedCount > 0 ? '复制选中内容' : '复制全部草稿'}
            className="flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[11px] font-black text-white hover:bg-white/20 disabled:opacity-35"
          >
            {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            {copied ? '已复制' : (selectedCount > 0 ? '复制选中' : '复制')}
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!text}
            aria-label="清空文字草稿"
            title="清空文字草稿"
            className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-red-500/80 disabled:opacity-35"
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起文字草稿"
            title="收起文字草稿"
            className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/25"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-2.5">
        <textarea
          ref={textareaRef}
          aria-label="文字草稿输入框"
          disabled={!paperId}
          value={text}
          onChange={handleChange}
          onSelect={syncSelection}
          onKeyUp={syncSelection}
          onMouseUp={syncSelection}
          placeholder={paperId
            ? '在这里摘录要点、列提纲或直接写答案…\n可拖动顶栏调位置、拖拽边缘或右下角调大小；按试卷自动保存在本机。'
            : '请先选择试卷…'}
          className="hermes-textarea min-h-0 w-full flex-1 resize-none rounded-xl border border-[#e3cfa6] bg-[#fbf6ea] p-3 text-[15px] leading-[1.85] text-[#1a1a1a] outline-none transition-colors placeholder:text-[#a69574] focus:border-[#6b5428] disabled:opacity-50"
        />
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#e8d5b0] bg-[#f4ead6]/70 px-3 py-1.5 pr-6 text-[11px] font-bold text-[#84734f]">
        {saveError ? (
          <span role="alert" className="text-red-700">{saveError}</span>
        ) : (
          <span>{paperId ? '按卷自动保存在本机' : '未选择试卷'}</span>
        )}
        <span className="tabular-nums">
          {selectedCount > 0 ? `已选 ${selectedCount} / 共 ${totalCount} 字` : `共 ${totalCount} 字`}
        </span>
      </div>

      <FloaterResizeHandles
        startDrag={startDrag}
        moveDrag={moveDrag}
        endDrag={endDrag}
        cornerAttr={{ 'data-notes-resize-handle': '' }}
      />
    </aside>,
    document.body,
  );
}

const IS_STANDALONE = typeof window !== 'undefined' && (
  window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
  || window.navigator.standalone === true
);
const osFullscreenEl = () => document.fullscreenElement || document.webkitFullscreenElement;

function useBrowserFullscreen() {
  const [osFs, setOsFs] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const sync = () => setOsFs(!!osFullscreenEl());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);
  const toggle = () => {
    setError('');
    if (IS_STANDALONE) return;
    if (osFullscreenEl()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
      return;
    }
    const enabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    const req = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    if (!enabled || !req) {
      setError('请用 Safari 打开，分享后添加到主屏幕，从桌面图标进就没有顶栏。');
      return;
    }
    Promise.resolve(req.call(document.documentElement, { navigationUI: 'hide' })).catch(() => {
      setError('浏览器拒绝了全屏。请用 Safari 打开，再分享到主屏幕。');
    });
  };
  return { osFs, toggle, error };
}

function FullscreenButtons({ fullscreen, onToggleFullscreen }) {
  const { osFs, toggle, error } = useBrowserFullscreen();
  const btn = (on) => `flex min-h-10 shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-sm font-black ${
    on ? 'bg-[#1a1a1a] text-white' : 'border border-[#e8d5b0] bg-white text-[#1a1a1a]'
  }`;
  return (
    <>
      <button
        type="button"
        onClick={onToggleFullscreen}
        title={fullscreen ? '退出全屏，显示导航' : '全屏阅读材料'}
        className={btn(fullscreen)}
      >
        {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        {fullscreen ? '退出全屏' : '全屏'}
      </button>
      {!IS_STANDALONE && (
        <button
          type="button"
          onClick={toggle}
          title={osFs ? '退出浏览器全屏' : '隐藏浏览器地址栏'}
          className={btn(osFs)}
        >
          {osFs ? <Shrink size={16} /> : <Expand size={16} />}
          {osFs ? '退出顶栏' : '隐藏顶栏'}
        </button>
      )}
      {error && <span className="max-w-xs text-xs font-bold leading-relaxed text-red-600">{error}</span>}
    </>
  );
}

const MATERIAL_COLORS = {
  黄色: '#ffe58a', 橙色: '#ffc599', 粉色: '#ffb8cc', 紫色: '#d9c3fa',
  蓝色: '#b6d8ff', 青色: '#a7e5ec', 绿色: '#b8e5ad', 灰色: '#d6d9df',
};

function readMaterialMarks(key) {
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function paragraphMarks(saved, text) {
  if (saved?.text !== text || !Array.isArray(saved.ranges)) return [];
  let last = 0;
  return saved.ranges.filter(mark => {
    if (!mark) return false;
    const { start, end, color } = mark;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < last || start >= end
        || end > text.length || !Object.hasOwn(MATERIAL_COLORS, color)) return false;
    last = end;
    return true;
  });
}

function colorMaterialRange(ranges, start, end, color) {
  const next = [];
  for (const mark of ranges) {
    if (mark.end <= start || mark.start >= end) next.push(mark);
    else {
      if (mark.start < start) next.push({ ...mark, end: start });
      if (mark.end > end) next.push({ ...mark, start: end });
    }
  }
  if (color === null) return next;
  next.push({ start, end, color });
  return next.sort((a, b) => a.start - b.start);
}

function markedParagraph(text, saved) {
  const parts = [];
  let offset = 0;
  for (const { start, end, color } of paragraphMarks(saved, text)) {
    parts.push(text.slice(offset, start), <mark key={start} className="text-inherit" style={{ backgroundColor: MATERIAL_COLORS[color] }}>{text.slice(start, end)}</mark>);
    offset = end;
  }
  return parts.length ? [...parts, text.slice(offset)] : text;
}

function MaterialsView({ paper, scope = [], reading = false, materialId = '' }) {
  const root = useRef(null);
  const palette = useRef(null);
  const key = `shenlun.highlights.${paper.id}`;
  const [marks, setMarks] = useState(() => {
    try { return readMaterialMarks(key); } catch { return {}; }
  });
  const [choice, setChoice] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let selectingPointer = null;
    const close = () => setChoice(null);
    const syncSelection = () => {
      if (selectingPointer !== null || palette.current?.contains(document.activeElement)) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return close();
      const range = selection.getRangeAt(0);
      if (!root.current?.contains(range.commonAncestorContainer)) return close();
      const rect = range.getBoundingClientRect();
      if (!rect.width || !range.toString().trim()
          || !Array.from(root.current.querySelectorAll('[data-paragraph-id]')).some(p => range.intersectsNode(p))) return close();
      const margin = Math.min(152, window.innerWidth / 2);
      const left = Math.min(Math.max(margin, rect.left + rect.width / 2), window.innerWidth - margin);
      const top = rect.top >= 52 ? rect.top - 48 : Math.min(rect.bottom + 6, window.innerHeight - 48);
      setChoice({ range: range.cloneRange(), left, top });
    };
    const onPointerDown = event => {
      if (palette.current?.contains(event.target)) return;
      if (event.pointerType === 'mouse' && event.button === 0 && root.current?.contains(event.target)) {
        selectingPointer = event.pointerId;
      }
      close();
    };
    const onPointerUp = event => {
      if (event.pointerId !== selectingPointer) return;
      selectingPointer = null;
      syncSelection();
    };
    const cancelSelection = () => {
      selectingPointer = null;
      close();
    };
    const escape = event => { if (event.key === 'Escape') close(); };
    document.addEventListener('selectionchange', syncSelection);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', cancelSelection, true);
    window.addEventListener('blur', cancelSelection);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('selectionchange', syncSelection);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', cancelSelection, true);
      window.removeEventListener('blur', cancelSelection);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);

  const applyColor = color => {
    const range = choice.range;
    if (!root.current.contains(range.commonAncestorContainer) || range.collapsed) return setChoice(null);
    try {
      const next = readMaterialMarks(key);
      for (const p of root.current.querySelectorAll('[data-paragraph-id]')) {
        if (!range.intersectsNode(p)) continue;
        const prefix = document.createRange();
        prefix.selectNodeContents(p);
        let start = 0;
        let end = p.textContent.length;
        if (p.contains(range.startContainer)) {
          prefix.setEnd(range.startContainer, range.startOffset);
          start = prefix.toString().length;
        }
        if (p.contains(range.endContainer)) {
          prefix.setEnd(range.endContainer, range.endOffset);
          end = prefix.toString().length;
        }
        if (start >= end) continue;
        const id = p.dataset.paragraphId;
        const text = p.textContent;
        const ranges = colorMaterialRange(paragraphMarks(next[id], text), start, end, color);
        if (ranges.length) next[id] = { text, ranges };
        else delete next[id];
      }
      localStorage.setItem(key, JSON.stringify(next));
      setMarks(next);
      setError('');
      window.getSelection()?.removeAllRanges();
    } catch {
      setError('材料标色未保存，请检查浏览器存储后重试。');
    }
    setChoice(null);
  };

  return (
    <div ref={root} className={reading ? 'mx-auto w-full max-w-3xl space-y-8' : 'space-y-5'}>
      {paper.materials.filter((m) => !materialId || m.id === materialId).map((m) => (
        <section key={m.id} data-material-id={m.id} className={scope.length && !scope.includes(m.id) ? 'opacity-40' : ''}>
          <h3 className={`font-black text-[#6b5428] ${reading ? 'mb-3 text-base' : 'mb-2 text-sm'}`}>{m.title}</h3>
          {m.paragraphs.map((p) => (
            <p
              key={p.id}
              data-paragraph-id={p.id}
              className={`text-[#1a1a1a] ${reading ? 'mb-3 text-[17px] leading-[2]' : 'mb-2 text-[15px] leading-[1.9]'}`}
              style={{ textIndent: '2em' }}
            >
              {markedParagraph(p.text, marks[p.id])}
            </p>
          ))}
        </section>
      ))}
      {paper.source_note && <p className="border-t border-[#f0e4c8] pt-3 text-xs leading-relaxed text-[#aaa]">{paper.source_note}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {choice && createPortal(
        <div ref={palette} role="group" aria-label="材料标色" onPointerDown={event => event.preventDefault()}
          className="fixed z-[150] flex max-w-[calc(100vw-8px)] -translate-x-1/2 select-none rounded-full border border-[#d9c49d] bg-white p-1 shadow-lg"
          style={{ left: choice.left, top: choice.top }}>
          {Object.entries(MATERIAL_COLORS).map(([name, color]) => (
            <button key={name} type="button" title={name} aria-label={name} onClick={() => applyColor(name)}
              className="grid size-8 place-items-center rounded-full hover:bg-stone-100 focus-visible:outline-2">
              <span className="size-5 rounded-full border border-black/15" style={{ backgroundColor: color }} />
            </button>
          ))}
          <button type="button" title="清除颜色" aria-label="清除颜色" onClick={() => applyColor(null)}
            className="grid size-8 place-items-center rounded-full text-[#6b5428] hover:bg-stone-100 focus-visible:outline-2">
            <Eraser size={18} aria-hidden="true" />
          </button>
        </div>, document.body)}
    </div>
  );
}

function MaterialsReader({ initialPaperId, onBack, onPractice, fullscreen, onToggleFullscreen }) {
  const [papers, setPapers] = useState(null);
  const [paperId, setPaperId] = useState(initialPaperId);
  const [loaded, setLoaded] = useState(null);
  const [materialId, setMaterialId] = useState('');
  const [error, setError] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const scrollRef = useRef(null);
  const paper = loaded?.id === paperId ? loaded : null;

  useEffect(() => {
    let cancelled = false;
    api('/api/shenlun/papers').then((data) => {
      if (cancelled) return;
      setPapers(data.papers || []);
      setPaperId((current) => current || data.papers?.[0]?.id || null);
    }).catch((e) => { if (!cancelled) setError(e.message || '试卷加载失败'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!paperId) return undefined;
    let cancelled = false;
    api(`/api/shenlun/papers/${encodeURIComponent(paperId)}`)
      .then((data) => { if (!cancelled) setLoaded(data); })
      .catch((e) => { if (!cancelled) setError(e.message || '材料加载失败'); });
    return () => { cancelled = true; };
  }, [paperId]);

  const selectMaterial = (id) => {
    setMaterialId(id);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  return (
    <div className={fullscreen ? 'flex h-full min-h-0 flex-col bg-white' : 'space-y-4'}>
      <div className={`flex flex-wrap items-center gap-3 ${fullscreen ? 'shrink-0 border-b border-black/5 px-3 py-2' : ''}`}>
        <button type="button" onClick={onBack} className="flex min-h-10 items-center gap-1 text-sm font-black text-[#6b5428]">
          <ArrowLeft size={16} /> 试卷列表
        </button>
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-black text-[#6b5428]">
          试卷
          <select aria-label="阅读试卷" value={paperId || ''} onChange={(event) => {
            setPaperId(event.target.value); setError(''); selectMaterial('');
          }} className="min-h-10 w-full min-w-0 rounded-xl border border-[#e8d5b0] bg-white px-3 py-2 text-sm text-[#1a1a1a]">
            {papers === null && <option value="">正在加载试卷…</option>}
            {papers?.length === 0 && <option value="">暂无试卷</option>}
            {papers?.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <FullscreenButtons fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen} />
        <button
          type="button"
          aria-expanded={showNotes}
          aria-controls={showNotes ? 'shenlun-reader-notes' : undefined}
          onClick={() => setShowNotes((v) => !v)}
          className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#e8d5b0] px-3 py-2 text-sm font-black ${
            showNotes ? 'bg-[#1a1a1a] text-white' : 'bg-white text-[#6b5428]'
          }`}
        >
          <FileText size={16} aria-hidden="true" /> 文字草稿
        </button>
        <button type="button" disabled={!paper} onClick={() => onPractice(paper.id)}
          className="min-h-10 rounded-xl border border-[#e8d5b0] bg-white px-3 py-2 text-sm font-black text-[#6b5428] disabled:opacity-40">
          进入答题
        </button>
      </div>
      <p className={`shrink-0 text-xs font-bold text-[#888] ${fullscreen ? 'px-4 pt-3' : ''}`}>
        材料阅读 · 不计时，可配合 Hermes 自由练习{paper ? ` · 本卷共 ${paper.materials.length} 篇材料` : ''}
      </p>
      {error && <p role="alert" className="shrink-0 rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">{error}</p>}
      {paper && (
        <nav aria-label="材料目录" className={`flex shrink-0 gap-2 overflow-x-auto py-2 ${fullscreen ? 'px-3' : ''}`}>
          {[{ id: '', title: `全部材料（${paper.materials.length}篇）` }, ...paper.materials].map((material) => (
            <button key={material.id} type="button" onClick={() => selectMaterial(material.id)} aria-pressed={materialId === material.id}
              className={`min-h-10 shrink-0 rounded-xl border px-4 py-2 text-sm font-black ${materialId === material.id ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white' : 'border-[#e8d5b0] bg-white text-[#6b5428]'}`}>
              {material.title}
            </button>
          ))}
        </nav>
      )}
      <div ref={scrollRef} aria-label="材料正文"
        className={fullscreen ? 'min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 py-4 sm:px-8' : 'max-h-[calc(100vh-220px)] overflow-y-auto rounded-3xl border border-[#e8d5b0] bg-white p-5'}
        style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}>
        {paper ? (
          paper.materials.length ? <MaterialsView key={paper.id} paper={paper} materialId={materialId} reading />
            : <p className="text-sm text-[#888]">这份试卷还没有已保存的材料。</p>
        ) : !error && (papers?.length === 0 ? <p className="text-sm text-[#888]">还没有可阅读的试卷，请先添加试卷。</p>
          : <div className="flex justify-center py-16 text-[#888]" role="status" aria-label="加载材料"><Loader2 className="animate-spin" /></div>)}
      </div>
      {showNotes && (
        <TextNotesFloater
          id="shenlun-reader-notes"
          key={paperId || 'none'}
          paperId={paperId}
          onClose={() => setShowNotes(false)}
        />
      )}
    </div>
  );
}

// ─── 列表 ─────────────────────────────────────────────────────

const MARKS_KEY_PREFIX = 'shenlun.question-marks.';

function PaperMarks({ paper, marks, onSave }) {
  const key = `${MARKS_KEY_PREFIX}${paper.id}`;
  const [localMarks] = useState(() => cloudGet(key, []));
  const [pending, setPending] = useState([]);
  const [saveError, setSaveError] = useState('');

  const toggle = async (no, markKey, pressed) => {
    setPending((current) => [...current, no]);
    setSaveError('');
    try {
      await onSave(markKey, !pressed);
    } catch {
      setSaveError('保存标记失败，请重试。');
    } finally {
      setPending((current) => current.filter((value) => value !== no));
    }
  };

  return (
    <div className="shrink-0">
      <div role="group" aria-label={`${paper.title}的做题标记`} className="flex">
        {[1, 2, 3].slice(0, paper.question_count).map((no) => {
          const markKey = `${key}.${no}`;
          const pressed = marks?.[markKey] ?? (Array.isArray(localMarks) && localMarks.includes(no));
          const saving = pending.includes(no);
          const label = `第 ${no} 题完成标记`;
          return (
            <button key={no} type="button" aria-label={label} aria-pressed={pressed} title={label}
              disabled={!marks || saving} aria-busy={saving} onClick={() => toggle(no, markKey, pressed)}
              className={`grid size-11 place-items-center rounded-lg hover:bg-amber-100/60 disabled:opacity-50 ${pressed ? 'text-amber-600' : 'text-[#84734f]'}`}>
              <Star size={22} fill={pressed ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {saveError && <p role="alert" className="text-xs font-bold text-red-600">{saveError}</p>}
    </div>
  );
}

function PaperList({ onOpen, onRead, fullscreen = false, onToggleFullscreen }) {
  const [papers, setPapers] = useState(null);
  const [error, setError] = useState('');
  const [marks, setMarks] = useState(null);
  const [marksError, setMarksError] = useState('');
  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);
  const marksReady = marks !== null;

  useEffect(() => {
    let cancelled = false;
    api('/api/shenlun/papers')
      .then((data) => { if (!cancelled) { setPapers(data.papers || []); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e.message || '加载失败'); });
    return () => { cancelled = true; };
  }, [version]);

  useEffect(() => {
    if (marksReady) return;
    let cancelled = false;
    api('/api/kv').then((data) => {
      if (cancelled) return;
      const entries = Object.entries(data || {}).filter(([key, value]) =>
        key.startsWith(MARKS_KEY_PREFIX) && typeof value === 'boolean');
      setMarks(Object.fromEntries(entries));
      setMarksError('');
    }).catch(() => {
      if (!cancelled) setMarksError('读取做题标记失败，请点「刷新」重试。');
    });
    return () => { cancelled = true; };
  }, [marksReady, version]);

  const saveMark = async (key, value) => {
    await api(`/api/kv/${encodeURIComponent(key)}`, { method: 'PUT', body: { value } });
    setMarks((current) => ({ ...current, [key]: value }));
  };

  const remove = async (paper) => {
    if (!window.confirm(`删除「${paper.title}」？作答照片和评分记录会一起删掉。`)) return;
    await api(`/api/shenlun/papers/${encodeURIComponent(paper.id)}`, { method: 'DELETE' });
    load();
  };

  return (
    <div className={fullscreen ? 'h-full min-h-0 overflow-y-auto overscroll-y-contain px-4 py-4 sm:px-8' : ''}>
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[#e8d5b0] bg-white/70 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1a1a1a] text-white">
            <NotebookPen size={18} />
          </div>
          <div>
            <p className="text-base font-black text-[#1a1a1a]">申论 · 广东省考</p>
            <p className="text-xs font-bold text-[#888]">可直接阅读各卷材料；作答后拍照交卷，在 Hermes 中复盘</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onRead()} className="flex min-h-10 items-center gap-1.5 rounded-xl bg-[#1a1a1a] px-3 py-2 text-sm font-black text-white">
            <BookOpen size={16} /> 材料阅读
          </button>
          <FullscreenButtons fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen} />
          <button type="button" onClick={load} className="flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-black text-[#6b5428]">
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </div>

      {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">{error}</p>}
      {marksError && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">{marksError}</p>}
      {papers === null && !error && (
        <div className="flex justify-center py-16 text-[#888]"><Loader2 className="animate-spin" /></div>
      )}
      {papers?.length === 0 && (
        <div className="rounded-3xl border border-dashed border-[#e8d5b0] bg-white/60 px-6 py-10 text-center">
          <p className="text-base font-black text-[#1a1a1a]">还没有申论试卷</p>
          <p className="mt-2 text-sm font-medium leading-relaxed text-[#888]">
            让 Hermes「出一套申论」或「出两道归纳概括」；也可以说「出一套省市卷」。
          </p>
        </div>
      )}
      {papers?.map((paper) => {
        const meta = KIND_META[paper.kind] || KIND_META.ai;
        return (
          <div key={paper.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-3xl border border-[#e8d5b0] bg-white px-5 py-4 shadow-sm">
            <button type="button" onClick={() => onOpen(paper.id)} className="min-w-0 flex-1 basis-full text-left sm:basis-auto">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-black text-[#1a1a1a]">{paper.title}</span>
                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-black ${meta.className}`}>{meta.label}</span>
              </div>
              <p className="mt-1.5 text-xs font-bold text-[#888]">
                {paper.question_count} 题 · {paper.total_score} 分
                {paper.time_limit_min ? ` · 建议 ${paper.time_limit_min} 分钟` : ''}
                {paper.submissions ? ` · 已交卷 ${paper.submissions} 次` : ''}
                {paper.drafts ? ` · 草稿 ${paper.drafts} 题` : ''}
              </p>
            </button>
            <div className="flex flex-wrap items-center gap-x-3">
              {paper.question_count > 0 && <PaperMarks paper={paper} marks={marks} onSave={saveMark} />}
              <button type="button" onClick={() => onRead(paper.id)} className="shrink-0 text-sm font-black text-[#6b5428]">看材料</button>
              <button type="button" onClick={() => onOpen(paper.id)} className="shrink-0 text-sm font-black text-[#1a1a1a]">
                {paper.drafts || paper.submissions ? '继续 →' : '开始 →'}
              </button>
              <button type="button" onClick={() => remove(paper)} className="text-[#ccc] hover:text-red-500" title="删除">
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
    </div>
  );
}

// ─── 评分结果 ─────────────────────────────────────────────────

function PointsResult({ grading }) {
  return (
    <div className="space-y-3">
      {grading.points.map((p) => (
        <div key={p.id} className="rounded-2xl border border-[#f0e4c8] bg-white p-4">
          <div className="flex flex-wrap items-start gap-2">
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-black ${VERDICT_CLASS[p.verdict]}`}>
              {p.verdict_text} {p.earned}/{p.score}
            </span>
            {p.disputed && (
              <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-black text-slate-500">
                两遍有分歧
              </span>
            )}
            <p className="min-w-0 flex-1 text-sm font-bold leading-relaxed text-[#1a1a1a]">{p.id} {p.text}</p>
          </div>
          {p.answer_quote && (
            <p className="mt-2 text-sm leading-relaxed text-[#444]"><span className="font-black text-[#6b5428]">你写的：</span>{p.answer_quote}</p>
          )}
          {p.evidence?.length > 0 && (
            <p className="mt-1.5 text-xs leading-relaxed text-[#888]">
              <span className="font-black">材料依据：</span>
              {p.evidence.map((e) => `${e.para}「${e.quote}」`).join('；')}
            </p>
          )}
          {(p.reason || p.note) && <p className="mt-1.5 text-xs leading-relaxed text-[#888]">{p.note || p.reason}</p>}
        </div>
      ))}
      {['format', 'expression'].map((key) => grading[key] && (
        <p key={key} className="rounded-2xl bg-[#faf6ec] px-4 py-3 text-sm font-bold text-[#444]">
          {grading[key].label} {grading[key].earned}/{grading[key].score} —— {grading[key].reason}
        </p>
      ))}
    </div>
  );
}

function EssayResult({ grading }) {
  return (
    <div className="space-y-3">
      <p className="text-lg font-black text-[#1a1a1a]">{grading.level}</p>
      {grading.dimensions.map((d) => (
        <div key={d.name} className="rounded-2xl border border-[#f0e4c8] bg-white p-4">
          <p className="text-sm font-black text-[#1a1a1a]">
            {d.name}：{d.level}
            {d.disputed && <span className="ml-2 text-[11px] font-black text-slate-500">两遍有分歧</span>}
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-[#444]">{d.reason}</p>
          {d.quote && <p className="mt-1.5 text-xs leading-relaxed text-[#888]">原文：「{d.quote}」</p>}
        </div>
      ))}
    </div>
  );
}

function Photos({ images, onRemove }) {
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((src, i) => (
        <div key={src} className="relative">
          <a href={withToken(src)} target="_blank" rel="noreferrer">
            <img src={withToken(src)} alt="" className="h-28 w-auto rounded-xl border border-[#e8d5b0] object-cover" />
          </a>
          <span className="absolute left-1 top-1 rounded-md bg-black/60 px-1.5 text-[11px] font-black text-white">{i + 1}</span>
          {onRemove && (
            <button type="button" onClick={() => onRemove(i)} className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white">
              <X size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function GradedAttempt({ attempt, question }) {
  const [open, setOpen] = useState(false);
  const [showText, setShowText] = useState(false);
  const g = attempt.grading;
  return (
    <div className="rounded-3xl border border-[#e8d5b0] bg-[#fffdf7] p-5">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 text-left">
        <span className="text-3xl font-black tabular-nums text-[#1a1a1a]">{attempt.score}</span>
        <span className="text-sm font-black text-[#888]">/ {attempt.max_score} 分</span>
        <span className="text-xs font-bold text-[#888]">
          交卷 #{attempt.submission_id}{attempt.word_count ? ` · 约 ${attempt.word_count} 字` : ''}
          {wordsLabel(question.requirements) ? `（要求 ${wordsLabel(question.requirements)}）` : ''}
        </span>
        <ChevronDown size={16} className={`ml-auto text-[#6b5428] ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && g && (
        <div className="mt-4 space-y-4">
          {attempt.images?.length > 0 && <Photos images={attempt.images} />}
          {g.comment && <p className="text-sm font-bold leading-relaxed text-[#444]">{g.comment}</p>}
          {g.notes?.map((n) => (
            <p key={n} className="rounded-2xl bg-amber-50 px-4 py-2.5 text-xs font-bold leading-relaxed text-amber-800">{n}</p>
          ))}
          {g.kind === 'essay' ? <EssayResult grading={g} /> : <PointsResult grading={g} />}
          {attempt.answer_text && (
            <div>
              <button type="button" onClick={() => setShowText((v) => !v)} className="flex items-center gap-1 text-xs font-black text-[#6b5428]">
                <ChevronDown size={14} className={showText ? 'rotate-180' : ''} /> 阅卷人读到的答案
              </button>
              {showText && (
                <p className="mt-2 whitespace-pre-wrap rounded-2xl bg-white p-4 text-sm leading-relaxed text-[#444]">{attempt.answer_text}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── 单题 ─────────────────────────────────────────────────────

function QuestionPanel({ questionId, onChanged, compact = false }) {
  const [detail, setDetail] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [version, setVersion] = useState(0);
  const fileRef = useRef(null);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    api(`/api/shenlun/questions/${encodeURIComponent(questionId)}`)
      .then((data) => { if (!cancelled) setDetail(data); })
      .catch((e) => { if (!cancelled) setError(e.message || '加载失败'); });
    return () => { cancelled = true; };
  }, [questionId, version]);

  const addPhotos = async (files) => {
    if (!files.length) return;
    setUploading(true); setError('');
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append('photos', f));
      await api(`/api/shenlun/questions/${encodeURIComponent(questionId)}/photos`, { method: 'POST', body: fd });
      reload();
      onChanged?.();
    } catch (e) {
      setError(e.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };
  const removePhoto = async (i) => {
    await api(`/api/shenlun/attempts/${detail.draft.id}/photos/${i}`, { method: 'DELETE' });
    reload();
    onChanged?.();
  };
  const reveal = async () => {
    if (!detail.key_revealed && !window.confirm('这道题还没评过分，确定先看要点和参考答案吗？')) return;
    if (!detail.key_revealed) setDetail(await api(`/api/shenlun/questions/${encodeURIComponent(questionId)}?reveal=1`));
    setShowKey((v) => !v);
  };

  if (!detail) return <div className="flex justify-center py-16 text-[#888]"><Loader2 className="animate-spin" /></div>;
  const req = detail.requirements || {};
  const graded = detail.attempts.filter((a) => a.status === 'graded');
  const card = compact
    ? 'rounded-2xl border border-[#e8d5b0] bg-white p-4'
    : 'rounded-3xl border border-[#e8d5b0] bg-white p-5';

  return (
    <div className={compact ? 'space-y-3' : 'space-y-5'}>
      <div className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#1a1a1a] px-3 py-1 text-xs font-black text-white">第 {detail.no} 题 · {detail.qtype}</span>
          <span className="text-xs font-black text-[#6b5428]">{req.score} 分</span>
          {wordsLabel(req) && <span className="text-xs font-bold text-[#888]">{wordsLabel(req)}</span>}
          {req.material_ids?.length > 0 && (
            <span className="text-xs font-bold text-[#888]">范围：{req.material_ids.map((m) => m.replace('M', '材料')).join('、')}</span>
          )}
        </div>
        <p className={`mt-3 whitespace-pre-wrap font-medium text-[#1a1a1a] ${compact ? 'text-[15.5px] leading-[1.85]' : 'text-[17px] leading-[1.9]'}`}>{detail.prompt}</p>
      </div>

      <div className={`space-y-3 ${card}`}>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => { addPhotos(Array.from(e.target.files || [])); e.target.value = ''; }}
        />
        <div className="flex flex-wrap gap-2">
          {detail.draft?.images?.length > 0 && <Photos images={detail.draft.images} onRemove={removePhoto} />}
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="flex h-28 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#d9c39a] text-xs font-black text-[#6b5428] disabled:opacity-50"
          >
            {uploading ? <Loader2 size={20} className="animate-spin" /> : <Camera size={20} />}
            {uploading ? '上传中' : '加照片'}
          </button>
        </div>
        <p className="text-xs font-medium text-[#888]">
          {detail.draft?.images?.length
            ? `本题已存 ${detail.draft.images.length} 张，写完整套后点上方「交卷」。`
            : '按答题顺序拍，一页一张，拍正、拍清楚格子里的字。照片会马上保存。'}
        </p>
        {error && <p className="text-sm font-bold text-red-600">{error}</p>}
      </div>

      {graded.map((a) => <GradedAttempt key={a.id} attempt={a} question={detail} />)}

      <div className={card}>
        <button type="button" onClick={reveal} className="flex items-center gap-1.5 text-sm font-black text-[#6b5428]">
          <ChevronDown size={16} className={showKey ? 'rotate-180' : ''} /> 要点表与参考答案
          {!detail.key_revealed && <span className="text-xs font-bold text-[#aaa]">（评分后再看）</span>}
        </button>
        {showKey && detail.rubric && (
          <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#444]">
            {detail.rubric.kind === 'essay' ? (
              <>
                <p><span className="font-black">立意：</span>{detail.rubric.theme}</p>
                {detail.rubric.must_cover?.map((t) => <p key={t.id}>{t.id} {t.text}</p>)}
              </>
            ) : (
              <>
                {detail.rubric.points?.map((p) => <p key={p.id}><span className="font-black">{p.id}（{p.score}分）</span>{p.text}</p>)}
                {detail.rubric.format_points?.map((p) => <p key={p.id}><span className="font-black">{p.id}（{p.score}分）</span>{p.text}</p>)}
                {detail.rubric.expression_score ? <p><span className="font-black">表述（{detail.rubric.expression_score}分）</span>条理清楚、语言规范</p> : null}
              </>
            )}
            {detail.reference_answer && (
              <div className="rounded-2xl bg-[#faf6ec] p-4">
                <p className="mb-1 font-black text-[#1a1a1a]">参考答案</p>
                <p className="whitespace-pre-wrap">{detail.reference_answer}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function QuestionFloater({ active, questionCount, submissions, onChanged, onClose }) {
  const { box, zIndex, bringToFront, startDrag, moveDrag, endDrag } = useFloaterBox(QUESTION_BOX_KEY, defaultQuestionBox);
  const stopProp = (event) => event.stopPropagation();

  return createPortal(
    <aside
      id="shenlun-question-floater"
      aria-label="题目浮窗"
      onPointerDown={bringToFront}
      className="fixed flex flex-col overflow-hidden rounded-2xl border border-[#d9c49d] bg-[#f8f3e8] shadow-2xl shadow-black/20"
      style={{ left: box.left, top: box.top, width: box.w, height: box.h, zIndex }}
    >
      <div
        data-question-drag-handle=""
        title="按住拖动移动位置"
        className="flex shrink-0 cursor-grab items-center gap-1.5 bg-[#1a1a1a] px-3 py-2 text-white select-none touch-none active:cursor-grabbing"
        onPointerDown={(event) => startDrag(event, 'move')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <BookOpen size={14} className="shrink-0 opacity-75" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-xs font-black tracking-wide">
          {active ? `第 ${active.no} 题 · ${active.qtype}` : '题目'}
        </span>
        <div className="flex items-center gap-1" onPointerDown={stopProp}>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起题目"
            title="收起题目"
            className="grid size-7 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/25"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        <Submissions submissions={submissions} />
        {active && <QuestionPanel key={active.id} questionId={active.id} onChanged={onChanged} compact />}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#e8d5b0] bg-[#f4ead6]/70 px-3 py-1.5 pr-6 text-[11px] font-bold text-[#84734f]">
        <span>拖动顶栏移位置 · 边缘调大小</span>
        {active && <span className="tabular-nums">{active.no} / {questionCount} 题</span>}
      </div>

      <FloaterResizeHandles
        startDrag={startDrag}
        moveDrag={moveDrag}
        endDrag={endDrag}
        cornerAttr={{ 'data-question-resize-handle': '' }}
      />
    </aside>,
    document.body,
  );
}

// ─── 整卷 ─────────────────────────────────────────────────────

function Submissions({ submissions }) {
  if (!submissions?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {submissions.map((s) => {
        const meta = SUBMISSION_STATUS[s.status] || SUBMISSION_STATUS.submitted;
        return (
          <span key={s.id} className="flex items-center gap-2 rounded-2xl border border-[#e8d5b0] bg-white px-3 py-2 text-xs font-bold text-[#444]">
            交卷 #{s.id} · {s.answered} 题
            {s.score != null && <span className="font-black text-[#1a1a1a]">{s.score}/{s.max_score}</span>}
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${meta.className}`}>{meta.label}</span>
          </span>
        );
      })}
    </div>
  );
}

const SCRATCH_READ_ERROR = '暂时无法读取已保存的笔迹。';

function ScratchPad({ tool, onToolChange, strokes, onStrokeEnd, clearing, onClear, error }) {
  return (
    <aside id="shenlun-scratch" aria-label="草稿纸" className="flex h-[45%] min-h-0 min-w-0 shrink-0 flex-col border-t border-[#e8d5b0] bg-white md:h-auto md:w-[38%] md:max-w-lg md:border-t-0 md:border-l">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#e8d5b0] px-3 py-1.5">
        {[['pen', PenTool, '画笔'], ['eraser', Eraser, '橡皮']].map(([value, Icon, label]) => (
          <button key={value} type="button" aria-pressed={tool === value} onClick={() => onToolChange(value)}
            className={`flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-bold ${tool === value ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428]'}`}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
        <button type="button" onClick={onClear} disabled={clearing} aria-busy={clearing}
          aria-label="清空本卷笔记" title="清空本卷笔记"
          className="grid size-11 shrink-0 place-items-center rounded-lg text-[#6b5428] hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
          <Trash2 size={18} aria-hidden="true" />
        </button>
        {error && <p role="alert" className="text-xs font-bold text-red-700">{error}</p>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        <DraftPaper surface="shenlun-scratch" className="isolate aspect-[1/2]" viewportOnly active={!clearing}
          tool={tool} color="#1a1a1a" strokes={strokes} onStrokeEnd={onStrokeEnd} />
      </div>
    </aside>
  );
}

function PaperView({ paperId, onBack, onRead, fullscreen = false, onToggleFullscreen }) {
  const [paper, setPaper] = useState(null);
  const [current, setCurrent] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [timer, setTimer] = useState(() => readTimer(paperId));
  const [timerSaveFailed, setTimerSaveFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [showQuestion, setShowQuestion] = useState(false);
  const wideViewport = useWideViewport();
  const inlineQuestion = fullscreen && showQuestion && !wideViewport;
  const floatingQuestion = fullscreen && showQuestion && wideViewport;
  const fullscreenScroll = useRef(null);
  const materialScrollTop = useRef(0);
  const [showNotes, setShowNotes] = useState(false);
  const [showScratch, setShowScratch] = useState(false);
  const [scratchTool, setScratchTool] = useState('pen');
  const scratchKey = `shenlun.scratch.${paperId}`;
  const [scratchStrokes, setScratchStrokes] = useState([]);
  const [scratchError, setScratchError] = useState('');
  const [clearingScratch, setClearingScratch] = useState(false);
  const pendingInk = useRef([]);
  const scratchLoaded = useRef(false);
  const scratchQueue = useRef(Promise.resolve());
  const scratchChannel = useRef(null);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  useLayoutEffect(() => {
    if (!inlineQuestion && fullscreenScroll.current) fullscreenScroll.current.scrollTop = materialScrollTop.current;
  }, [inlineQuestion]);

  useEffect(() => {
    let cancelled = false;
    api(`/api/shenlun/papers/${encodeURIComponent(paperId)}`)
      .then((data) => {
        if (cancelled) return;
        setPaper(data);
        setCurrent((c) => c || data.questions[0]?.id || null);
      })
      .catch((e) => { if (!cancelled) setError(e.message || '加载失败'); });
    return () => { cancelled = true; };
  }, [paperId, version]);

  useEffect(() => {
    let failed = false;
    try {
      localStorage.setItem(timerKey(paperId), JSON.stringify(timer));
    } catch {
      failed = true;
    }
    queueMicrotask(() => setTimerSaveFailed(failed));
    if (!timer.running) return undefined;
    const t = setInterval(() => setTimer((s) => ({ ...s, elapsed: s.elapsed + 1 })), 1000);
    return () => clearInterval(t);
  }, [paperId, timer]);

  const queueScratch = useCallback((task) => {
    scratchQueue.current = scratchQueue.current.then(task, task);
  }, []);

  const syncScratch = useCallback(async () => {
    try {
      const saved = await loadScratch(scratchKey);
      scratchLoaded.current = true;
      setScratchStrokes([...saved, ...pendingInk.current]);
      setScratchError((error) => error === SCRATCH_READ_ERROR ? '' : error);
    } catch {
      setScratchError(SCRATCH_READ_ERROR);
    }
  }, [scratchKey]);

  useEffect(() => {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(scratchKey) : null;
    scratchChannel.current = channel;
    const sync = () => queueScratch(syncScratch);
    channel?.addEventListener('message', sync);
    window.addEventListener('focus', sync);
    sync();
    return () => {
      channel?.removeEventListener('message', sync);
      window.removeEventListener('focus', sync);
      const close = () => channel?.close();
      scratchQueue.current.then(close, close);
    };
  }, [queueScratch, scratchKey, syncScratch]);

  const saveStroke = (stroke) => {
    if (clearingScratch) return;
    pendingInk.current.push(stroke);
    setScratchStrokes((previous) => [...previous, stroke]);
    queueScratch(async () => {
      const batch = pendingInk.current.slice();
      if (!batch.length) return;
      try {
        await appendScratch(scratchKey, batch);
      } catch {
        setScratchError('笔迹未保存，继续书写可重试。');
        return;
      }
      pendingInk.current.splice(0, batch.length);
      setScratchError('');
      scratchChannel.current?.postMessage(null);
      if (!scratchLoaded.current) await syncScratch();
    });
  };

  const clearNotes = () => {
    setClearingScratch(true);
    queueScratch(async () => {
      try {
        await clearScratch(scratchKey);
        pendingInk.current = [];
        scratchLoaded.current = true;
        setScratchStrokes([]);
        setScratchError('');
        scratchChannel.current?.postMessage(null);
      } catch {
        setScratchError('清空笔记失败，请重试。');
      } finally {
        setClearingScratch(false);
      }
    });
  };

  const toggleFullscreen = () => {
    if (!fullscreen) setShowQuestion(false);
    onToggleFullscreen?.();
  };

  if (error) return <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-600">{error}</p>;
  if (!paper) return <div className="flex justify-center py-16 text-[#888]"><Loader2 className="animate-spin" /></div>;
  const active = paper.questions.find((q) => q.id === current);
  const scope = active?.requirements?.material_ids || [];
  const drafted = paper.questions.filter((q) => q.draft?.images?.length);

  const submit = async () => {
    const missing = paper.questions.filter((q) => !q.draft?.images?.length).map((q) => `第${q.no}题`);
    const tip = missing.length ? `\n${missing.join('、')}没有照片，不计分。` : '';
    if (!window.confirm(`交卷：共 ${drafted.length} 题有照片，用时 ${fmtClock(timer.elapsed)}。${tip}\n交卷后照片不能再改。`)) return;
    setSubmitting(true); setNotice('');
    try {
      const sub = await api(`/api/shenlun/papers/${encodeURIComponent(paperId)}/submit`, {
        method: 'POST', body: { time_spent_sec: timer.elapsed },
      });
      setTimer({ elapsed: 0, running: false });
      setNotice(`已交卷 #${sub.id}（${sub.answered} 题）。去 Hermes 点「申论复盘」，选这份交卷发送，就开始评分和点评。`);
      load();
    } catch (e) {
      setNotice(e.message || '交卷失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={fullscreen ? 'flex h-full min-h-0 flex-col bg-white' : 'space-y-4'}>
      <div className={`flex flex-wrap items-center gap-2 ${fullscreen ? 'shrink-0 border-b border-black/5 px-3 py-2' : 'gap-3'}`}>
        <button type="button" onClick={onBack} className="flex min-h-10 items-center gap-1 text-sm font-black text-[#6b5428]">
          <ArrowLeft size={16} /> 试卷列表
        </button>
        <p className="min-w-0 flex-1 truncate text-sm font-black text-[#1a1a1a]">{paper.title}</p>
        <button type="button" onClick={onRead} className="flex min-h-10 items-center gap-1.5 rounded-xl border border-[#e8d5b0] bg-white px-3 py-2 text-sm font-black text-[#6b5428]">
          <BookOpen size={16} /> 材料阅读
        </button>
        <FullscreenButtons fullscreen={fullscreen} onToggleFullscreen={toggleFullscreen} />
        {fullscreen && (
          <button
            type="button"
            aria-expanded={wideViewport ? showQuestion : undefined}
            aria-controls={floatingQuestion ? 'shenlun-question-floater' : undefined}
            onClick={() => {
              if (!wideViewport && !showQuestion && fullscreenScroll.current) {
                materialScrollTop.current = fullscreenScroll.current.scrollTop;
              }
              setShowQuestion(!showQuestion);
            }}
            className={`flex min-h-10 items-center rounded-xl px-3 py-2 text-sm font-black ${
              showQuestion ? 'bg-[#1a1a1a] text-white' : 'border border-[#e8d5b0] bg-white text-[#1a1a1a]'
            }`}
          >
            {inlineQuestion ? '看材料' : '题目'}
          </button>
        )}
        <button
          type="button"
          aria-expanded={showNotes}
          aria-controls={showNotes ? 'shenlun-notes' : undefined}
          onClick={() => setShowNotes((v) => !v)}
          className={`flex min-h-10 items-center gap-1.5 rounded-xl border border-[#e8d5b0] px-3 py-2 text-sm font-black ${
            showNotes ? 'bg-[#1a1a1a] text-white' : 'bg-white text-[#6b5428]'
          }`}
        >
          <FileText size={16} aria-hidden="true" /> 文字草稿
        </button>
        {fullscreen && (
          <button type="button" aria-expanded={showScratch} aria-controls={showScratch ? 'shenlun-scratch' : undefined}
            onClick={() => { setScratchTool('pen'); setShowScratch((v) => !v); }}
            className={`flex min-h-10 items-center gap-1.5 rounded-xl border border-[#e8d5b0] px-3 py-2 text-sm font-black ${showScratch ? 'bg-[#1a1a1a] text-white' : 'bg-white text-[#6b5428]'}`}>
            <NotebookPen size={16} aria-hidden="true" /> 草稿纸
          </button>
        )}
        <button
          type="button"
          onClick={() => setTimer((s) => ({ ...s, running: !s.running }))}
          className="flex min-h-10 items-center gap-1.5 rounded-xl border border-[#e8d5b0] bg-white px-3 py-2 text-sm font-black text-[#1a1a1a]"
          title="整套计时"
        >
          {timer.running ? <Pause size={14} /> : <Play size={14} />}
          <Clock size={14} /> {fmtClock(timer.elapsed)}
          {paper.time_limit_min ? <span className="text-xs font-bold text-[#888]">/ {paper.time_limit_min} 分钟</span> : null}
        </button>
        <button
          type="button"
          disabled={submitting || !drafted.length}
          onClick={submit}
          className="flex min-h-10 items-center gap-1.5 rounded-xl bg-[#1a1a1a] px-4 py-2 text-sm font-black text-white disabled:opacity-40"
        >
          {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          交卷（{drafted.length}/{paper.questions.length} 题）
        </button>
      </div>
      {timerSaveFailed && (
        <p role="status" className="shrink-0 bg-[#f4e6c8] px-4 py-2 text-sm font-bold text-[#6b5428]">
          计时未保存，刷新或退出后可能无法续计。
        </p>
      )}
      {notice && (
        <p className={`flex items-start gap-2 bg-[#f4e6c8] px-4 py-3 text-sm font-bold text-[#6b5428] ${fullscreen ? 'shrink-0' : 'rounded-2xl'}`}>
          {notice.startsWith('已交卷') ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          {notice}
        </p>
      )}
      {!fullscreen && <Submissions submissions={paper.submissions} />}
      <div className={`flex gap-2 ${fullscreen ? 'shrink-0 overflow-x-auto px-3 py-2 [scrollbar-width:none]' : 'flex-wrap'}`}>
        {paper.questions.map((q) => (
          <button
            key={q.id}
            type="button"
            onClick={() => setCurrent(q.id)}
            className={`shrink-0 rounded-2xl border px-4 py-2.5 text-sm font-black ${
              q.id === current ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white' : 'border-[#e8d5b0] bg-white text-[#1a1a1a]'
            }`}
          >
            {q.no}. {q.qtype}
            <span className="ml-2 text-xs font-bold opacity-70">
              {q.draft?.images?.length ? `${q.draft.images.length} 张` : q.last_graded ? `${q.last_graded.score}/${q.last_graded.max_score}` : `${q.requirements.score}分`}
            </span>
          </button>
        ))}
      </div>
      {fullscreen ? (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div
            ref={fullscreenScroll}
            role={inlineQuestion ? undefined : 'region'}
            aria-label={inlineQuestion ? undefined : '答题材料'}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain px-4 py-4 sm:px-8"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            {inlineQuestion ? (
              <div className="mx-auto max-w-3xl space-y-4">
                <Submissions submissions={paper.submissions} />
                {active && <QuestionPanel key={active.id} questionId={active.id} onChanged={load} />}
              </div>
            ) : (
              <DraftPaper surface="shenlun-material" className="isolate mx-auto max-w-3xl" viewportOnly
                active={showScratch && !clearingScratch} visible={showScratch} tool={scratchTool} color="#1a1a1a"
                strokes={scratchStrokes} onStrokeEnd={saveStroke}>
                <MaterialsView key={paper.id} paper={paper} scope={scope} reading />
              </DraftPaper>
            )}
          </div>
          {showScratch && <ScratchPad tool={scratchTool} onToolChange={setScratchTool}
            strokes={scratchStrokes} onStrokeEnd={saveStroke} clearing={clearingScratch} onClear={clearNotes} error={scratchError} />}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="max-h-[calc(100vh-220px)] overflow-y-auto rounded-3xl border border-[#e8d5b0] bg-white p-5 lg:sticky lg:top-0">
            <MaterialsView key={paper.id} paper={paper} scope={scope} />
          </div>
          <div className="order-first lg:order-none">
            {active && <QuestionPanel key={active.id} questionId={active.id} onChanged={load} />}
          </div>
        </div>
      )}
      {floatingQuestion && (
        <QuestionFloater
          active={active}
          questionCount={paper.questions.length}
          submissions={paper.submissions}
          onChanged={load}
          onClose={() => setShowQuestion(false)}
        />
      )}
      {showNotes && (
        <TextNotesFloater
          id="shenlun-notes"
          key={paperId}
          paperId={paperId}
          onClose={() => setShowNotes(false)}
        />
      )}
    </div>
  );
}

export default function ShenlunHome({ fullscreen = false, onToggleFullscreen }) {
  const [paperId, setPaperId] = useState(null);
  const [reading, setReading] = useState(false);
  const back = () => { setReading(false); setPaperId(null); };
  if (reading) return (
    <MaterialsReader initialPaperId={paperId} onBack={back}
      onPractice={(id) => { setPaperId(id); setReading(false); }}
      fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen} />
  );
  return paperId
    ? (
      <PaperView
        key={paperId}
        paperId={paperId}
        onBack={back}
        onRead={() => setReading(true)}
        fullscreen={fullscreen}
        onToggleFullscreen={onToggleFullscreen}
      />
    )
    : <PaperList onOpen={setPaperId} onRead={(id = null) => { setPaperId(id); setReading(true); }}
      fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen} />;
}
