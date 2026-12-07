import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Lightbulb, Loader2, Star, X } from 'lucide-react';
import { api } from '../api.js';

const MAX_TIP_LEN = 2000;

function computePopoverPos(anchor) {
  if (!anchor || typeof window === 'undefined') return { left: 12, top: 64, width: 320, arrowLeft: 160 };
  const rect = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(340, Math.max(260, vw - 24));
  const center = rect.left + rect.width / 2;
  const left = Math.min(Math.max(12, center - width / 2), Math.max(12, vw - width - 12));
  const top = Math.min(rect.bottom + 10, Math.max(12, vh - 240));
  const arrowLeft = Math.min(Math.max(18, center - left), width - 18);
  return { left, top, width, arrowLeft };
}

// 由调用方以题目编号为 key，切题后重新读取服务器状态。
export default function FavoriteButton({
  questionId,
  initialFavorited,
  initialTip = '',
  tip: controlledTip,
  onChange,
  onTipChange,
}) {
  const [favorited, setFavorited] = useState(initialFavorited ?? null);
  const [savedTip, setSavedTip] = useState(initialTip);
  const [busy, setBusy] = useState(initialFavorited === undefined);
  const [error, setError] = useState('');

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(initialTip);
  const [savingTip, setSavingTip] = useState(false);
  const [tipError, setTipError] = useState('');
  const [pos, setPos] = useState(null);

  const tipBtnRef = useRef(null);
  const popoverRef = useRef(null);
  const textareaRef = useRef(null);
  const onTipChangeRef = useRef(onTipChange);
  useEffect(() => { onTipChangeRef.current = onTipChange; }, [onTipChange]);

  const currentTip = controlledTip !== undefined ? controlledTip : savedTip;

  useEffect(() => {
    if (initialFavorited !== undefined) return;
    let cancelled = false;
    api(`/api/questions/${questionId}/favorite`)
      .then(data => {
        if (cancelled) return;
        const nextTip = data.tip || '';
        setFavorited(data.favorited);
        setSavedTip(nextTip);
        onTipChangeRef.current?.(questionId, nextTip, data.favorited);
      })
      .catch(err => { if (!cancelled) setError(`读取收藏失败：${err.message}`); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [questionId, initialFavorited]);

  const saveTip = useCallback(async (nextValue, { closeOnSuccess = true } = {}) => {
    const trimmed = nextValue.trim();
    if (trimmed === currentTip) {
      if (closeOnSuccess) setOpen(false);
      return true;
    }
    setSavingTip(true);
    setTipError('');
    try {
      const data = await api(`/api/questions/${questionId}/favorite`, {
        method: 'PUT',
        body: { tip: trimmed },
      });
      const stored = data.tip || '';
      setFavorited(true);
      setSavedTip(stored);
      setDraft(stored);
      onTipChangeRef.current?.(questionId, stored, true);
      if (closeOnSuccess) setOpen(false);
      return true;
    } catch (err) {
      setTipError(`保存失败：${err.message}`);
      return false;
    } finally {
      setSavingTip(false);
    }
  }, [questionId, currentTip]);

  useEffect(() => {
    if (!open) return;
    textareaRef.current?.focus();
    const len = textareaRef.current?.value?.length ?? 0;
    textareaRef.current?.setSelectionRange?.(len, len);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const syncPos = () => setPos(computePopoverPos(tipBtnRef.current));
    const onPointerDown = (event) => {
      if (popoverRef.current?.contains(event.target) || tipBtnRef.current?.contains(event.target)) return;
      if (savingTip) return;
      if (draft.trim() !== currentTip) saveTip(draft, { closeOnSuccess: true });
      else setOpen(false);
    };
    window.addEventListener('resize', syncPos);
    window.addEventListener('scroll', syncPos, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('resize', syncPos);
      window.removeEventListener('scroll', syncPos, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, draft, currentTip, savingTip, saveTip]);

  const toggleFavorite = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api(`/api/questions/${questionId}/favorite`, {
        method: favorited === null ? 'GET' : favorited ? 'DELETE' : 'PUT',
      });
      const nextFav = Boolean(data.favorited);
      const nextTip = nextFav ? (data.tip || '') : '';
      setFavorited(nextFav);
      setSavedTip(nextTip);
      setDraft(nextTip);
      if (!nextFav) {
        setOpen(false);
        setTipError('');
      }
      if (favorited !== null) onChange?.(questionId, nextFav, nextTip);
      onTipChangeRef.current?.(questionId, nextTip, nextFav);
    } catch (err) {
      setError(`收藏操作失败：${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const togglePopover = () => {
    if (open) {
      if (!savingTip && draft.trim() !== currentTip) saveTip(draft, { closeOnSuccess: true });
      else setOpen(false);
      return;
    }
    setDraft(currentTip);
    setTipError('');
    setPos(computePopoverPos(tipBtnRef.current));
    setOpen(true);
  };

  const label = error ? '重试收藏操作' : favorited ? '取消收藏' : '收藏本题';
  const hasTip = Boolean(currentTip);

  return (
    <div className="relative flex shrink-0 items-center gap-1.5">
      {favorited && (
        <button
          ref={tipBtnRef}
          type="button"
          onClick={togglePopover}
          aria-expanded={open}
          aria-label={hasTip ? '查看或编辑收藏 Tips' : '添加收藏 Tips'}
          title={hasTip ? `Tips：${currentTip}` : '写下本题亮点或理解'}
          className={`flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-black transition-colors ${
            open
              ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white'
              : hasTip
                ? 'border-[#d6b775] bg-[#f5eed8] text-[#6b5428] hover:bg-[#e8d5b0]'
                : 'border-dashed border-[#d9c39a] bg-white/70 text-[#84734f] hover:bg-[#f5eed8] hover:text-[#6b5428]'
          }`}
        >
          <Lightbulb size={14} aria-hidden="true" />
          <span>Tips</span>
          {hasTip && !open && <span className="h-1.5 w-1.5 rounded-full bg-[#b7852b]" aria-hidden="true" />}
        </button>
      )}
      <button
        type="button"
        onClick={toggleFavorite}
        disabled={busy}
        aria-label={label}
        aria-pressed={Boolean(favorited)}
        aria-busy={busy}
        title={label}
        className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:opacity-50 ${
          favorited ? 'bg-[#f5eed8] text-[#9a6a14] hover:bg-[#e8d5b0]' : 'text-[#999] hover:bg-[#e8d5b0] hover:text-[#6b5428]'
        }`}
      >
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Star size={19} fill={favorited ? 'currentColor' : 'none'} />}
      </button>
      {error && (
        <p role="alert" className="absolute right-0 top-full z-50 mt-1 w-56 rounded-xl border border-red-200 bg-white p-3 text-xs text-red-700 shadow-lg">
          {error}，点击星星重试。
        </p>
      )}
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="收藏 Tips"
          className="fixed z-[110] rounded-2xl border border-[#d6b775] bg-[#fbf6ea] p-3.5 shadow-2xl shadow-black/20"
          style={{ left: pos.left, top: pos.top, width: pos.width }}
        >
          <span
            aria-hidden="true"
            className="absolute -top-2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-l border-t border-[#d6b775] bg-[#fbf6ea]"
            style={{ left: pos.arrowLeft }}
          />
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-black text-[#6b5428]">
              <Lightbulb size={14} aria-hidden="true" />
              收藏 Tips
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭 Tips 弹窗"
              className="grid h-7 w-7 place-items-center rounded-lg text-[#84734f] hover:bg-[#e8d5b0] hover:text-[#1a1a1a]"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <textarea
            ref={textareaRef}
            aria-label="收藏 Tips 输入框"
            rows={4}
            maxLength={MAX_TIP_LEN}
            disabled={savingTip}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setOpen(false);
              } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                saveTip(draft, { closeOnSuccess: true });
              }
            }}
            placeholder="记一句你当时的理解、这题的亮点或易错点，复习时一眼就能看懂…"
            className="hermes-textarea w-full resize-none rounded-xl border border-[#e3cfa6] bg-white p-2.5 text-sm leading-relaxed text-[#1a1a1a] outline-none placeholder:text-[#a69574] focus:border-[#6b5428] disabled:opacity-50"
          />
          {tipError && <p role="alert" className="mt-1.5 text-xs font-bold text-red-700">{tipError}</p>}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#9a8660]">
              {draft.trim().length > 0 ? `${draft.trim().length} / ${MAX_TIP_LEN} 字` : '取消收藏时会自动删除'}
            </span>
            <button
              type="button"
              disabled={savingTip}
              onClick={() => saveTip(draft, { closeOnSuccess: true })}
              className="flex h-8 items-center gap-1 rounded-xl bg-[#1a1a1a] px-3 text-xs font-black text-white hover:opacity-90 disabled:opacity-40"
            >
              {savingTip ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} aria-hidden="true" />}
              保存
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
