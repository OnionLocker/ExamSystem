import {
  createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useMemo, useState,
} from 'react';
import { Eraser, Highlighter, PenTool, Redo2, TextCursor, Trash2, Undo2 } from 'lucide-react';
import DraftPaper from '../aiPractice/DraftPaper.jsx';
import { changeScratch, createScratchVisit, scratchRange, scratchSelection, scratchShortcut } from './scratchState.js';

const Workspace = createContext(null);
const EMPTY_STROKES = [];

export function ScratchWorkspace({ enabled = true, sessionKey = '', children }) {
  const scope = `${enabled}:${sessionKey}`;
  const [draft, setDraft] = useState(() => createScratchVisit(scope));
  // Hermes 保留隐藏页面的组件；离开模块或切会话时主动丢弃本次纸面及撤销记录。
  if (draft.scope !== scope) setDraft(createScratchVisit(scope));
  const [tool, setTool] = useState('pen');
  const [colors, setColors] = useState({ pen: '#1a1a1a', highlighter: '#eab308' });
  const [widths, setWidths] = useState({ pen: 7, highlighter: 16, eraser: 28 });
  const highlightId = `scratch-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const highlights = useMemo(() => Object.values(draft.ink.byQ).flat()
    .filter((stroke) => stroke.k === 'text-hl'), [draft.ink]);
  const supportsHighlight = Boolean(window.CSS?.highlights && window.Highlight);
  useEffect(() => {
    if (!enabled || !draft.mode || !supportsHighlight) return;
    const papers = new Map(Array.from(document.querySelectorAll('[data-draft-paper]'))
      .map((paper) => [paper.dataset.draftPaper, paper]));
    const names = highlights.map((_, index) => `${highlightId}-${index}`);
    const restore = () => highlights.forEach((stroke, index) => {
      const range = scratchRange(papers.get(stroke.surface), stroke.anchor);
      if (range) window.CSS.highlights.set(names[index], new window.Highlight(range));
      else window.CSS.highlights.delete(names[index]);
    });
    restore();
    const observer = new MutationObserver(restore);
    for (const surface of new Set(highlights.map((stroke) => stroke.surface))) {
      const paper = papers.get(surface);
      if (paper) observer.observe(paper, { subtree: true, childList: true, characterData: true });
    }
    return () => {
      observer.disconnect();
      names.forEach((name) => window.CSS.highlights.delete(name));
    };
  }, [enabled, draft.mode, supportsHighlight, highlights, highlightId]);
  const edit = useCallback((surface, action, stroke) => {
    setDraft((prev) => prev.scope === scope && enabled
      ? { ...prev, ink: changeScratch(prev.ink, surface, action, stroke) } : prev);
  }, [scope, enabled]);
  const setSurface = useCallback((next) => {
    setDraft((prev) => {
      if (prev.scope !== scope) return prev;
      const surface = typeof next === 'function' ? next(prev.surface) : next;
      return surface === prev.surface ? prev : { ...prev, surface };
    });
  }, [scope]);
  const setSelecting = (next) => setDraft((prev) => prev.scope === scope
    ? { ...prev, selecting: typeof next === 'function' ? next(prev.selecting) : next, highlighting: false } : prev);
  const toggleHighlighting = () => setDraft((prev) => prev.scope === scope
    ? { ...prev, selecting: true, highlighting: !prev.highlighting } : prev);
  const toggle = () => setDraft((prev) => prev.scope === scope
    ? { ...prev, mode: !prev.mode, selecting: false, highlighting: false } : prev);
  const onSelectionEnd = useEffectEvent(() => {
    if (!enabled || !draft.mode || !draft.highlighting || !supportsHighlight) return;
    const selection = scratchSelection(window.getSelection());
    if (!selection || selection.range.collapsed
        || !selection.range.startContainer.isConnected || !selection.range.endContainer.isConnected) return;
    const stroke = { k: 'text-hl', c: colors.highlighter, surface: selection.surface, anchor: selection.anchor };
    setDraft((prev) => prev.scope === scope
      ? { ...prev, surface: selection.surface, ink: changeScratch(prev.ink, selection.surface, 'add', stroke) } : prev);
    window.getSelection()?.removeAllRanges();
  });
  const onShortcut = useEffectEvent((event) => {
    if (!enabled) return;
    const key = scratchShortcut(event);
    if (key === 'b') { event.preventDefault(); toggle(); }
    else if (key === 'n') {
      event.preventDefault();
      if (draft.mode) setSelecting(!draft.selecting || draft.highlighting);
    }
    else if (draft.mode && key === 'escape') {
      event.preventDefault();
      setDraft((prev) => ({ ...prev, mode: false }));
    }
  });
  useEffect(() => {
    const listener = (event) => onShortcut(event);
    const selectionListener = (event) => {
      if (event.button === 0 && !event.target.closest?.('[data-scratch-toolbar]')) onSelectionEnd();
    };
    const selectionKeyListener = (event) => { if (event.key === 'Shift') onSelectionEnd(); };
    window.addEventListener('keydown', listener);
    document.addEventListener('mouseup', selectionListener);
    document.addEventListener('keyup', selectionKeyListener);
    return () => {
      window.removeEventListener('keydown', listener);
      document.removeEventListener('mouseup', selectionListener);
      document.removeEventListener('keyup', selectionKeyListener);
    };
  }, []);
  const controls = {
    undo: () => edit(draft.surface, 'undo'),
    redo: () => edit(draft.surface, 'redo'),
    clear: () => edit(draft.surface, 'clear'),
    canUndo: Boolean(draft.ink.byQ[draft.surface]?.length || draft.ink.past[draft.surface]?.length),
    canRedo: Boolean(draft.ink.future[draft.surface]?.length),
    hasInk: Boolean(draft.ink.byQ[draft.surface]?.length),
  };
  return (
    <Workspace.Provider value={{
      enabled, mode: enabled && draft.mode, selecting: draft.selecting, setSelecting,
      highlighting: draft.highlighting, toggleHighlighting,
      tool, setTool, color: colors[draft.highlighting ? 'highlighter' : tool] || colors.pen, widths, setWidths, setColors,
      ink: draft.ink, edit, setSurface, controls, toggle,
      supportsHighlight,
    }}>
      {children}
      <style>{highlights.map((stroke, index) =>
        `::highlight(${highlightId}-${index}) { background-color: ${stroke.c}66; }`).join('\n')}</style>
    </Workspace.Provider>
  );
}

export function ScratchPaper({ surface = 'hermes-chat', children }) {
  const scratch = useContext(Workspace);
  const setSurface = scratch?.setSurface;
  const strokes = useMemo(() => (scratch?.ink.byQ[surface] || EMPTY_STROKES)
    .filter((stroke) => stroke.k !== 'text-hl'), [scratch?.ink, surface]);
  useEffect(() => () => {
    setSurface?.((current) => current === surface ? 'hermes-chat' : current);
  }, [surface, setSurface]);
  if (!scratch) return children;
  return (
    <DraftPaper
      surface={surface}
      className="isolate"
      viewportOnly
      active={scratch.mode && !scratch.selecting}
      visible={scratch.mode}
      tool={scratch.tool}
      color={scratch.color}
      highlighterColor={scratch.color}
      strokeWidth={scratch.widths[scratch.tool]}
      strokes={strokes}
      onStrokeEnd={(stroke) => scratch.edit(surface, 'add', stroke)}
      onPointerDownCapture={() => scratch.setSurface(surface)}
    >
      {children}
    </DraftPaper>
  );
}

export function ScratchToolbar() {
  const scratch = useContext(Workspace);
  if (!scratch) return null;
  const { mode, selecting, highlighting, tool, color, widths, controls } = scratch;
  const colorTool = highlighting ? 'highlighter' : tool;
  const pickTool = (next) => { scratch.setTool(next); scratch.setSelecting(false); };
  return (
    <div className={`flex max-w-full shrink-0 items-center gap-1 ${mode ? 'basis-full sm:basis-auto' : ''}`} aria-label="全页草稿工具栏"
      data-scratch-toolbar="" onMouseDown={(event) => { if (selecting && event.target.closest('button')) event.preventDefault(); }}>
      <button type="button" onClick={scratch.toggle} disabled={!scratch.enabled}
        aria-pressed={Boolean(mode)} title="草稿模式：Ctrl+B 进入或退出；离开 Hermes 后清空"
        className={`shrink-0 rounded-lg px-2 py-1.5 text-[13px] font-bold disabled:opacity-30 ${mode ? 'bg-[#1a1a1a] text-white' : 'bg-[#f4e6c8] text-[#6b5428]'}`}>
        草稿 <kbd className="opacity-60">Ctrl+B</kbd>
      </button>
      {mode ? (
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto rounded-lg bg-[#f4e6c8] px-1 py-0.5 [scrollbar-width:thin]">
          {[['pen', PenTool, '画笔'], ['highlighter', Highlighter, '荧光笔'], ['eraser', Eraser, '橡皮']].map(([value, Icon, label]) => (
            <button key={value} type="button" onClick={() => pickTool(value)} title={label} aria-label={label}
              aria-pressed={!selecting && tool === value} className={btn(!selecting && tool === value)}><Icon size={15} /></button>
          ))}
          <button type="button" onClick={() => scratch.setSelecting(true)} title="选择文段并复制（Ctrl+N），不添加高亮"
            aria-label="选择文段" aria-pressed={selecting && !highlighting}
            className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-bold ${selecting && !highlighting ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428] hover:bg-black/5'}`}>
            <TextCursor size={15} />选择文段
          </button>
          <button type="button" onClick={scratch.toggleHighlighting} disabled={!scratch.supportsHighlight}
            title={scratch.supportsHighlight ? '拖选文字，松开后保留底色' : '当前浏览器不支持文字底色'}
            aria-label="文字高亮" aria-pressed={highlighting}
            className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-bold disabled:opacity-30 ${highlighting ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428] hover:bg-black/5'}`}>
            <Highlighter size={15} />文字高亮
          </button>
          <span className="shrink-0 px-1 text-[11px] font-bold text-[#6b5428]" role="status">{highlighting ? '拖选即高亮' : selecting ? '选字 Ctrl+N' : '绘画'}</span>
          {['#1a1a1a', '#dc2626', '#2563eb', '#16a34a', '#eab308'].map((value) => (
            <button key={value} type="button" disabled={colorTool === 'eraser'} title={`颜色 ${value}`} aria-label={`颜色 ${value}`}
              aria-pressed={color === value} onClick={() => scratch.setColors((prev) => ({ ...prev, [colorTool]: value }))}
              className={`h-4 w-4 shrink-0 rounded-full border-2 disabled:opacity-30 ${color === value ? 'border-white ring-1 ring-[#6b5428]' : 'border-transparent'}`} style={{ backgroundColor: value }} />
          ))}
          <input type="color" aria-label="自定义笔色" value={color} disabled={colorTool === 'eraser'}
            onChange={(event) => scratch.setColors((prev) => ({ ...prev, [colorTool]: event.target.value }))}
            className="h-6 w-7 shrink-0 cursor-pointer border-0 bg-transparent p-0 disabled:opacity-30" />
          <label className="flex shrink-0 items-center gap-1 px-1 text-[11px] text-[#6b5428]">
            粗细 <input type="range" aria-label="笔画粗细" min="1" max="40" step="1" value={widths[tool]}
              onChange={(event) => scratch.setWidths((prev) => ({ ...prev, [tool]: Number(event.target.value) }))}
              className="w-16 accent-[#6b5428]" />
            <span className="w-5 tabular-nums">{widths[tool]}</span>
          </label>
          <button type="button" onClick={controls?.undo} disabled={!controls?.canUndo} title="撤销标注" className={`${btn(false)} disabled:opacity-30`}><Undo2 size={15} /></button>
          <button type="button" onClick={controls?.redo} disabled={!controls?.canRedo} title="重做标注" className={`${btn(false)} disabled:opacity-30`}><Redo2 size={15} /></button>
          <button type="button" onClick={controls?.clear} disabled={!controls?.hasInk} title="清空本页草稿（可撤销）" className={`${btn(false)} disabled:opacity-30`}><Trash2 size={15} /></button>
        </div>
      ) : null}
    </div>
  );
}


const btn = (on) => (
  `shrink-0 w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
    on ? 'bg-[#1a1a1a] text-white' : 'text-[#999] hover:bg-black/5 hover:text-[#1a1a1a]'
  }`
);
