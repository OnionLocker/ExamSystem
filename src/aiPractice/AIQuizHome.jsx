import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckSquare,
  Clock,
  Lightbulb,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Star,
  Target,
  Trash2,
} from 'lucide-react';
import { api } from '../api.js';
import AIQuizSession from './AIQuizSession.jsx';
import KnowledgePreview from '../knowledge/KnowledgePreview.jsx';
import WeaknessPanel from './WeaknessPanel.jsx';
import QuestionFavorites from './QuestionFavorites.jsx';
import { MODULES, dailyDateOf, isMockPaperBatch, moduleOf, nameOf } from './practiceModules.js';
import { parseSqliteTime } from '../sqliteTime.js';

const FigureLibrary = lazy(() => import('./figureTrial/Library.jsx'));

const DEFAULT_TAB = '默认';
const TIME_TAB = '时间';
const MOCK_PAPER_TAB = '整卷模拟';
const REDO_TAB = '复盘重做';
const BATCH_TABS = [MOCK_PAPER_TAB, ...MODULES];

const batchTabOf = (batch) => (
  isMockPaperBatch(batch.batch_id) ? MOCK_PAPER_TAB : moduleOf(batch)
);

const batchInTab = (batch, tab) => (
  batchTabOf(batch) === tab
  || (tab === '政治理论' && batch.batch_id?.startsWith('collected-original-mock-gd-2027-hg-zhengchang-'))
);

const STATUS_META = {
  imported: { label: '已导入', className: 'border-green-200 bg-green-50 text-green-700' },
  completed: { label: '已完成', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  scheduled: { label: '等待生成', className: 'border-slate-200 bg-slate-50 text-slate-500' },
  running: { label: '生成中', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  failed: { label: '生成失败', className: 'border-red-200 bg-red-50 text-red-600' },
};

const statusOf = (batch) => batch.status || (Number(batch.count) > 0 ? 'imported' : 'scheduled');

const canOpenBatch = (batch) => {
  const status = statusOf(batch);
  return status === 'imported' || status === 'completed';
};

const canDeleteBatch = (batch) => {
  const status = statusOf(batch);
  return status !== 'running';
};

const createdOf = (batch) => batch.created_at || '';

const actionOf = (batch) => (batch.last_session_id
  ? '复盘'
  : Number(batch.done_count) > 0 ? '继续练习' : '开始练习');

const formatDotDate = (date) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date || '';
  const [year, month, day] = date.split('-');
  return `${year}.${Number(month)}.${Number(day)}`;
};

const relativeTime = (iso) => {
  if (!iso) return null;
  const timestamp = parseSqliteTime(iso);
  if (!Number.isFinite(timestamp)) return null;
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days} 天前` : `${Math.floor(days / 30)} 个月前`;
};

const accuracyClass = (rate) => {
  if (rate >= 0.8) return 'text-green-600';
  if (rate >= 0.6) return 'text-[#6b5428]';
  return 'text-red-500';
};

const tabClass = (selected) =>
  `rounded-2xl border px-4 py-3 text-sm font-black transition-colors ${
    selected
      ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white'
      : 'border-[#e8d5b0] bg-white text-[#6b5428] hover:border-[#6b5428]'
  }`;

const queueLabel = (jobs) => {
  const running = jobs.filter((job) => job.status === 'running');
  const head = running[0] || jobs[0];
  if (!head) return '没有在出的题';
  if (running.length > 1) return `${running.length} 组出题中`;
  const count = `${head.passed_count || 0}/${head.planned_count || 0}`;
  const text = head.stale ? '进度中断' : (head.detail || head.stage || '出题中');
  return `${count} · ${text}`;
};

const GenerationQueue = ({ jobs, open, onToggle }) => {
  const running = jobs.filter((job) => job.status === 'running');
  const head = running[0] || jobs[0];
  return (
    <div className="relative">
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        aria-expanded={open}
        className="flex max-w-[16rem] flex-col gap-1 rounded-xl border border-[#e8d5b0] bg-white px-3 py-1.5 text-left transition-colors hover:border-[#6b5428]"
      >
        <span className="truncate text-[11px] font-black text-[#6b5428]">{queueLabel(jobs)}</span>
        {head && (
          <span className="h-1 overflow-hidden rounded-full bg-[#e8d5b0]">
            <span
              className="block h-full rounded-full bg-[#2c261c]"
              style={{ width: `${Math.min(100, Number(head.progress) || 0)}%` }}
            />
          </span>
        )}
      </button>
      {open && (
        <div
          className="absolute right-0 z-30 mt-2 w-80 max-w-[80vw] rounded-2xl border border-[#e8d5b0] bg-white p-3 shadow-lg"
          onClick={(event) => event.stopPropagation()}
        >
          {jobs.length === 0 ? (
            <p className="px-1 py-2 text-xs font-bold text-slate-400">没有在出的题</p>
          ) : (
            <div className="max-h-80 space-y-3 overflow-y-auto">
              {jobs.map((job) => (
                <div key={job.batch_id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 truncate text-xs font-black">{job.title || job.module || job.batch_id}</p>
                    <span className="shrink-0 text-[11px] font-black tabular-nums text-slate-400">
                      {job.passed_count || 0}/{job.planned_count || 0}
                    </span>
                  </div>
                  <p className={`mt-1 text-[11px] font-bold ${job.status === 'failed' ? 'text-red-500' : 'text-slate-500'}`}>
                    {job.stale ? '进度中断，已久未更新' : (job.detail || job.stage)}
                  </p>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#e8d5b0]">
                    <div
                      className={`h-full rounded-full ${job.status === 'failed' ? 'bg-red-400' : 'bg-[#2c261c]'}`}
                      style={{ width: `${Math.min(100, Number(job.progress) || 0)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const AIQuizHome = ({ initialBatchId, onInitialBatchHandled }) => {
  const [batches, setBatches] = useState([]);
  const [redoPacks, setRedoPacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeModule, setActiveModule] = useState(DEFAULT_TAB);
  const [chosenDate, setTimeDate] = useState('');
  const [active, setActive] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [errMsg, setErrMsg] = useState('');
  const [jobs, setJobs] = useState([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [weaknessOpen, setWeaknessOpen] = useState(false);
  const [trialOpen, setTrialOpen] = useState(false);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const handledInitial = useRef(null);
  const seenDone = useRef(new Set());

  const loadBatches = useCallback(async () => {
    setLoading(true);
    setErrMsg('');
    try {
      const rows = await api('/api/questions/meta/batches?include_scheduled=1');
      setBatches(Array.isArray(rows) ? rows : []);
    } catch (error) {
      setErrMsg(error?.message || '题组加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api('/api/questions/meta/batches?include_scheduled=1')
      .then((rows) => {
        if (!cancelled) setBatches(Array.isArray(rows) ? rows : []);
      })
      .catch((error) => {
        if (!cancelled) setErrMsg(error?.message || '题组加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!queueOpen) return undefined;
    const close = () => setQueueOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [queueOpen]);

  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      try {
        const rows = await api('/api/questions/generation-queue');
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        setJobs(list);
        const doneIds = list.filter((job) => job.status === 'done').map((job) => job.batch_id);
        if (doneIds.some((id) => !seenDone.current.has(id))) {
          const batches = await api('/api/questions/meta/batches?include_scheduled=1');
          if (!cancelled) setBatches(Array.isArray(batches) ? batches : []);
        }
        seenDone.current = new Set(doneIds);
      } catch {
        // 进度接口暂时不可用时保留上次看到的队列。
      }
    };
    pull();
    const timer = setInterval(pull, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    api('/api/practice/redo-packs')
      .then((rows) => setRedoPacks(Array.isArray(rows) ? rows : []))
      .catch((error) => setErrMsg(error?.message || '复盘重做卷加载失败'));
  }, []);

  useEffect(() => {
    if (!initialBatchId || loading || handledInitial.current === initialBatchId) return undefined;
    const batch = batches.find((item) => item.batch_id === initialBatchId);
    if (!batch) return undefined;
    handledInitial.current = initialBatchId;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const tab = batchTabOf(batch);
      if (tab) setActiveModule(BATCH_TABS.includes(tab) ? tab : DEFAULT_TAB);
      if (canOpenBatch(batch)) {
        setActive({ batchId: batch.batch_id, reviewSessionId: batch.last_session_id || null });
      }
      onInitialBatchHandled?.();
    });
    return () => {
      cancelled = true;
    };
  }, [batches, initialBatchId, loading, onInitialBatchHandled]);

  const batchTabCounts = useMemo(
    () => Object.fromEntries(
      BATCH_TABS.map((tab) => [
        tab,
        batches.filter((batch) => batchInTab(batch, tab)).length,
      ]),
    ),
    [batches],
  );

  const dailyBatches = useMemo(
    () => batches.filter((batch) => dailyDateOf(batch)),
    [batches],
  );

  const dailyDates = useMemo(
    () => [...new Set(dailyBatches.map(dailyDateOf))].sort((a, b) => b.localeCompare(a)),
    [dailyBatches],
  );

  const timeDate = dailyDates.includes(chosenDate) ? chosenDate : dailyDates[0] || '';
  const selectionScope = `${activeModule}:${activeModule === TIME_TAB ? timeDate : ''}`;
  const [previousScope, setPreviousScope] = useState(selectionScope);
  if (previousScope !== selectionScope) {
    setPreviousScope(selectionScope);
    setSelected(new Set());
  }

  const visibleBatches = useMemo(() => {
    if (activeModule === DEFAULT_TAB) {
      return [...batches].sort((a, b) => createdOf(b).localeCompare(createdOf(a)));
    }
    if (activeModule === TIME_TAB) {
      return dailyBatches
        .filter((batch) => dailyDateOf(batch) === timeDate)
        .sort((a, b) => {
          const rank = (item) => {
            const index = MODULES.indexOf(moduleOf(item));
            return index < 0 ? 99 : index;
          };
          return rank(a) - rank(b) || createdOf(b).localeCompare(createdOf(a));
        });
    }
    return batches
      .filter((batch) => batchInTab(batch, activeModule))
      .sort((a, b) => createdOf(b).localeCompare(createdOf(a)));
  }, [activeModule, batches, dailyBatches, timeDate]);

  const selectedBatches = useMemo(
    () => visibleBatches.filter((batch) => selected.has(batch.batch_id)),
    [selected, visibleBatches],
  );

  const allVisibleSelected = visibleBatches.length > 0
    && visibleBatches.every((batch) => selected.has(batch.batch_id));

  const toggleSelect = (batchId) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(batchId)) next.delete(batchId);
      else next.add(batchId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected(allVisibleSelected ? new Set() : new Set(visibleBatches.map((batch) => batch.batch_id)));
  };

  const exitSelect = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const openBatch = (batch) => {
    if (selecting) {
      toggleSelect(batch.batch_id);
      return;
    }
    if (!canOpenBatch(batch)) return;
    setActive({
      batchId: batch.batch_id,
      reviewSessionId: batch.last_session_id || null,
    });
  };

  const openRedoPack = (pack) => {
    if (selecting) return;
    setActive({ redoPackId: pack.id, reviewSessionId: pack.last_session_id || null });
  };

  // 考点预热：先看这套题考的知识点，看完从浮框直接进题
  const openPreview = (batch, event) => {
    event.stopPropagation();
    setPreview({ batch, loading: true, points: [], dossiers: [], error: '', plan: null });
    api(`/api/questions/batch/${encodeURIComponent(batch.batch_id)}/knowledge`)
      .then((data) => setPreview((current) => (current?.batch.batch_id === batch.batch_id
        ? { ...current, loading: false, points: data?.points || [], dossiers: data?.dossiers || [], plan: data?.plan || null }
        : current)))
      .catch((error) => setPreview((current) => (current?.batch.batch_id === batch.batch_id
        ? { ...current, loading: false, error: error?.message || '知识点读取失败' }
        : current)));
  };

  const requestDelete = (batch, event) => {
    event.stopPropagation();
    event.preventDefault();
    if (!deleting) setDeleteTarget([batch]);
  };

  const requestDeleteSelected = () => {
    if (!selectedBatches.length || deleting) return;
    setDeleteTarget(selectedBatches);
  };

  const confirmDelete = async () => {
    const targets = deleteTarget;
    if (!targets?.length || deleting) return;
    const ids = targets.map((batch) => batch.batch_id);
    setDeleting(true);
    setErrMsg('');
    try {
      if (ids.length === 1) {
        await api(`/api/questions/batch/${encodeURIComponent(ids[0])}`, { method: 'DELETE' });
      } else {
        await api('/api/questions/batches/delete', { method: 'POST', body: { batch_ids: ids } });
      }
      const removed = new Set(ids);
      setBatches((current) => current.filter((item) => !removed.has(item.batch_id)));
      setDeleteTarget(null);
      exitSelect();
    } catch (error) {
      setDeleteTarget(null);
      setErrMsg(error?.message || '删除失败');
    } finally {
      setDeleting(null);
    }
  };

  if (trialOpen) {
    return createPortal(
      <Suspense fallback={<p className="p-6">正在载入图推试练…</p>}>
        <FigureLibrary onExit={() => setTrialOpen(false)} />
      </Suspense>,
      document.body,
    );
  }

  if (favoritesOpen) return <QuestionFavorites onExit={() => setFavoritesOpen(false)} />;

  if (active) {
    return createPortal(
      <div
        className="fixed inset-0 z-[80] overflow-hidden overscroll-none bg-white"
        style={{ height: '100dvh' }}
      >
        <AIQuizSession
          batchId={active.batchId || `redo-pack:${active.redoPackId}`}
          redoPackId={active.redoPackId}
          batchName={active.redoPackId
            ? redoPacks.find((pack) => pack.id === active.redoPackId)?.title || '复盘重做'
            : nameOf(
              batches.find((batch) => batch.batch_id === active.batchId)
              || { batch_id: active.batchId },
            )}
          reviewSessionId={active.reviewSessionId}
          auditSourceSessionId={active.auditSourceSessionId}
          onExit={() => {
            setActive(null);
            loadBatches();
            api('/api/practice/redo-packs').then((rows) => setRedoPacks(Array.isArray(rows) ? rows : [])).catch(() => {});
          }}
          onAuditSession={(sessionId) => {
            setActive({ batchId: active.batchId, auditSourceSessionId: sessionId });
          }}
        />
      </div>,
      document.body,
    );
  }

  const showModule = activeModule === DEFAULT_TAB || activeModule === TIME_TAB;
  const emptyTitle = activeModule === DEFAULT_TAB
    ? '还没有题组'
    : activeModule === TIME_TAB
      ? (dailyDates.length ? '这一天还没有题组' : '还没有日练或五道整体配比题组')
      : activeModule === MOCK_PAPER_TAB ? '还没有整卷模拟试卷' : '这个模块还没有题组';
  const emptyHint = activeModule === DEFAULT_TAB
    ? '全部题组按生成时间从近到远排列，不按分类。'
    : activeModule === TIME_TAB
      ? '这里按日期显示定时日练和五道整体配比题组。其他题组可在「默认」里找。'
      : activeModule === MOCK_PAPER_TAB
        ? '导入的外采整卷会在这里显示。'
        : '题组按出题时间排列。定时任务的题也会出现在「时间」里。';

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1a1a1a] text-white">
            <Target size={18} />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-black tracking-tight">AI 练题</h3>
            <p className="text-[11px] font-medium text-slate-400">默认按生成时间排列，也可按日期或模块找</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button type="button" onClick={() => setTrialOpen(true)} title="平面与空间图推，试练不写入学情"
            className="flex items-center gap-1.5 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-2 text-xs font-black text-[#6b5428] hover:border-[#1a1a1a] hover:text-[#1a1a1a]">
            <BookOpen size={13} />图推试练
          </button>
          <GenerationQueue jobs={jobs} open={queueOpen} onToggle={() => setQueueOpen((open) => !open)} />
          <button type="button" onClick={() => setFavoritesOpen(true)}
            className="flex items-center gap-1.5 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-2 text-xs font-black text-[#6b5428] hover:border-[#1a1a1a] hover:text-[#1a1a1a]">
            <Star size={13} />我的收藏
          </button>
          <button
            type="button"
            onClick={() => setWeaknessOpen(true)}
            className="flex items-center gap-1.5 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-2 text-xs font-black text-[#6b5428] transition-colors hover:border-[#1a1a1a] hover:text-[#1a1a1a]"
          >
            <ShieldAlert size={13} />
            弱点特训
          </button>
          {selecting ? (
            <>
              <button
                type="button"
                onClick={toggleSelectAll}
                disabled={!visibleBatches.length || Boolean(deleting)}
                className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black text-[#777] transition-colors hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-40"
              >
                {allVisibleSelected ? <CheckSquare size={13} /> : <Square size={13} />}
                {allVisibleSelected ? '取消全选' : '本页全选'}
              </button>
              <button
                type="button"
                onClick={requestDeleteSelected}
                disabled={!selectedBatches.length || Boolean(deleting)}
                className="flex items-center gap-1.5 rounded-xl bg-red-500 px-3 py-2 text-xs font-black text-white transition-colors hover:bg-red-600 disabled:opacity-40"
              >
                <Trash2 size={13} />
                {selectedBatches.length ? `删除 ${selectedBatches.length}` : '删除'}
              </button>
              <button
                type="button"
                onClick={exitSelect}
                disabled={Boolean(deleting)}
                className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black text-[#777] transition-colors hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-40"
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setSelecting(true)}
              disabled={!visibleBatches.length}
              className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black text-[#777] transition-colors hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-40"
            >
              <CheckSquare size={13} />
              选择
            </button>
          )}
          <button
            type="button"
            onClick={loadBatches}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-black text-[#777] transition-colors hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-40"
          >
            {loading
              ? <Loader2 size={13} className="animate-spin" />
              : <RefreshCw size={13} />}
            刷新
          </button>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="flex min-w-max gap-2" role="tablist" aria-label="练题分类">
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === DEFAULT_TAB}
            onClick={() => setActiveModule(DEFAULT_TAB)}
            className={tabClass(activeModule === DEFAULT_TAB)}
          >
            {DEFAULT_TAB}
            <span
              className={`ml-2 text-[10px] ${
                activeModule === DEFAULT_TAB ? 'text-white/60' : 'text-slate-400'
              }`}
            >
              {batches.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === TIME_TAB}
            onClick={() => setActiveModule(TIME_TAB)}
            className={tabClass(activeModule === TIME_TAB)}
          >
            {TIME_TAB}
            <span
              className={`ml-2 text-[10px] ${
                activeModule === TIME_TAB ? 'text-white/60' : 'text-slate-400'
              }`}
            >
              {dailyDates.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === MOCK_PAPER_TAB}
            onClick={() => setActiveModule(MOCK_PAPER_TAB)}
            className={tabClass(activeModule === MOCK_PAPER_TAB)}
          >
            {MOCK_PAPER_TAB}
            <span className={`ml-2 text-[10px] ${activeModule === MOCK_PAPER_TAB ? 'text-white/60' : 'text-slate-400'}`}>
              {batchTabCounts[MOCK_PAPER_TAB]}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeModule === REDO_TAB}
            onClick={() => { setActiveModule(REDO_TAB); exitSelect(); }}
            className={tabClass(activeModule === REDO_TAB)}
          >
            {REDO_TAB}
            <span className={`ml-2 text-[10px] ${activeModule === REDO_TAB ? 'text-white/60' : 'text-slate-400'}`}>
              {redoPacks.length}
            </span>
          </button>
          {MODULES.map((module) => (
            <button
              key={module}
              type="button"
              role="tab"
              aria-selected={activeModule === module}
              onClick={() => setActiveModule(module)}
              className={tabClass(activeModule === module)}
            >
              {module}
              <span
                className={`ml-2 text-[10px] ${
                  activeModule === module ? 'text-white/60' : 'text-slate-400'
                }`}
              >
                {batchTabCounts[module]}
              </span>
            </button>
          ))}
        </div>
      </div>

      {activeModule === TIME_TAB && dailyDates.length > 0 && (
        <div className="overflow-x-auto pb-1">
          <div className="flex min-w-max gap-2" role="tablist" aria-label="题组日期">
            {dailyDates.map((date) => {
              const selected = timeDate === date;
              return (
                <button
                  key={date}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTimeDate(date)}
                  className={`rounded-xl border px-3 py-2 text-xs font-black transition-colors ${
                    selected
                      ? 'border-[#6b5428] bg-[#1a1a1a] text-white'
                      : 'border-[#e8d5b0] bg-white text-[#6b5428] hover:border-[#6b5428]'
                  }`}
                >
                  {formatDotDate(date)}
                  <span className={`ml-1.5 text-[10px] ${selected ? 'text-white/60' : 'text-slate-400'}`}>
                    {` ${dailyBatches.filter((batch) => dailyDateOf(batch) === date).length} 组`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {errMsg && (
        <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">
          <span>{errMsg}</span>
          <button
            type="button"
            onClick={() => setErrMsg('')}
            className="ml-3 text-red-500"
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      {activeModule === REDO_TAB ? (
        redoPacks.length === 0 ? (
          <div className="rounded-[2rem] border border-[#e8d5b0] bg-white p-10 text-center shadow-sm">
            <Sparkles size={24} className="mx-auto mb-3 text-[#6b5428]" />
            <h4 className="font-black">还没有复盘重做题集</h4>
            <p className="mt-2 text-sm text-slate-500">在 AGY 中打包需要重新认真作答的题后，题集会出现在这里。</p>
          </div>
        ) : (
          <div className="space-y-3">
            {redoPacks.map((pack) => (
              <button key={pack.id} type="button" onClick={() => openRedoPack(pack)}
                className="w-full rounded-[1.75rem] border border-[#e8d5b0] bg-white p-5 text-left shadow-sm transition-colors hover:border-[#6b5428] hover:shadow-md">
                <span className="flex flex-wrap items-center gap-2">
                  <BookOpen size={16} className="text-[#6b5428]" />
                  <span className="font-black">{pack.title}</span>
                  <span className="rounded-full bg-[#fcfaf6] px-2 py-0.5 text-[10px] font-bold text-[#6b5428]">{pack.item_count} 题</span>
                  {pack.last_session_id && <span className="text-[11px] text-emerald-700">已完成过</span>}
                  <span className="ml-auto text-xs font-black text-[#6b5428]">{pack.last_session_id ? '查看结果' : '开始重做'} →</span>
                </span>
                <span className="mt-2 block text-[11px] text-slate-400">来源场次 {pack.source_session_id || '未标注'} · {relativeTime(pack.created_at) || pack.created_at}</span>
              </button>
            ))}
          </div>
        )
      ) : loading && batches.length === 0 ? (
        <div className="rounded-[2rem] border border-[#e8d5b0] bg-white p-10 text-center shadow-sm">
          <Loader2 size={24} className="mx-auto mb-3 animate-spin text-[#6b5428]" />
          <p className="text-sm font-black text-slate-400">正在加载题组…</p>
        </div>
      ) : visibleBatches.length === 0 ? (
        <div className="rounded-[2rem] border border-[#e8d5b0] bg-white p-10 text-center shadow-sm">
          <Sparkles size={24} className="mx-auto mb-3 text-[#6b5428]" />
          <h4 className="font-black">{emptyTitle}</h4>
          <p className="mt-2 text-sm text-slate-500">{emptyHint}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleBatches.map((batch) => {
            const status = statusOf(batch);
            const meta = STATUS_META[status] || {
              label: status,
              className: 'border-slate-200 bg-slate-50 text-slate-500',
            };
            const canOpen = canOpenBatch(batch);
            const canDelete = canDeleteBatch(batch);
            const progress = Number(batch.count) > 0
              ? Number(batch.done_count || 0) / Number(batch.count)
              : 0;
            const accuracy = Number(batch.attempt_count) > 0
              ? Number(batch.correct_count || 0) / Number(batch.attempt_count)
              : null;
            const createdAt = relativeTime(createdOf(batch));
            const isDeleting = Boolean(deleting);
            const checked = selected.has(batch.batch_id);
            const interactive = selecting || canOpen;
            const action = actionOf(batch);
            const moduleName = batchTabOf(batch);

            return (
              <div
                key={batch.batch_id}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                onClick={() => openBatch(batch)}
                onKeyDown={(event) => {
                  if (interactive && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    openBatch(batch);
                  }
                }}
                className={`rounded-[1.75rem] border bg-white p-5 shadow-sm transition-all ${
                  checked
                    ? 'cursor-pointer border-[#6b5428] shadow-md'
                    : interactive
                      ? 'cursor-pointer border-[#e8d5b0] hover:border-[#6b5428] hover:shadow-md'
                      : canDelete
                        ? 'border-[#e8d5b0]'
                        : 'cursor-not-allowed border-black/5 opacity-75'
                } ${isDeleting ? 'pointer-events-none opacity-40' : ''}`}
              >
                <div className="flex items-start gap-3">
                  {selecting && (
                    <span
                      className={`mt-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                        checked ? 'text-[#1a1a1a]' : 'text-slate-300'
                      }`}
                      aria-hidden="true"
                    >
                      {checked ? <CheckSquare size={18} /> : <Square size={18} />}
                    </span>
                  )}
                  <div
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      canOpen
                        ? 'bg-[#e8d5b0] text-[#1a1a1a]'
                        : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {status === 'running'
                      ? <Loader2 size={15} className="animate-spin" />
                      : <BookOpen size={15} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 truncate text-sm font-black">
                        {nameOf(batch)}
                      </p>
                      {showModule && moduleName && (
                        <span className="rounded-full border border-[#e8d5b0] bg-[#fcfaf6] px-2 py-0.5 text-[10px] font-black text-[#6b5428]">
                          {moduleName}
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-black ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                      {!selecting && canOpen && Number(batch.knowledge_count) > 0 && (
                        <button
                          type="button"
                          onClick={(event) => openPreview(batch, event)}
                          onKeyDown={(event) => event.stopPropagation()}
                          title="先看这套题考的知识点"
                          className="flex items-center gap-1 rounded-full border border-[#c4ae7a] bg-[#f5eed8] px-2 py-0.5 text-[10px] font-black text-[#6b5428] transition-colors hover:border-[#1a1a1a] hover:text-[#1a1a1a]"
                        >
                          <Lightbulb size={11} />
                          考点预热 {batch.knowledge_count}
                        </button>
                      )}
                    </div>
                    {canOpen ? (
                      <>
                        <div className="mt-3 h-1 overflow-hidden rounded-full bg-[#e8d5b0]">
                          <div
                            className="h-full rounded-full bg-[#2c261c]"
                            style={{ width: `${Math.min(100, progress * 100)}%` }}
                          />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-black text-slate-400">
                          <span>{batch.done_count || 0}/{batch.count || 0} 题</span>
                          {accuracy !== null && (
                            <span className={accuracyClass(accuracy)}>
                              正确率 {Math.round(accuracy * 100)}%
                            </span>
                          )}
                          {createdAt && (
                            <span className="flex items-center gap-1">
                              <Clock size={10} />{createdAt}
                            </span>
                          )}
                          <span className="ml-auto text-[#6b5428]">{action} →</span>
                        </div>
                      </>
                    ) : (
                      <p className="mt-2 line-clamp-2 text-xs text-slate-500">
                        {status === 'failed'
                          ? batch.error_message
                            || batch.message
                            || '生成未完成，可直接删除以免占着列表。'
                          : status === 'running'
                            ? '题组正在生成，完成后即可开始练习。'
                            : '题组已列入计划，尚未开始生成。'}
                      </p>
                    )}
                  </div>
                  {!selecting && canDelete && (
                    <button
                      type="button"
                      onClick={(event) => requestDelete(batch, event)}
                      disabled={isDeleting}
                      title="删除题组"
                      aria-label={`删除题组 ${nameOf(batch)}`}
                      className="shrink-0 rounded-xl p-2 text-slate-300 hover:bg-red-50 hover:text-red-500 disabled:opacity-50"
                    >
                      {isDeleting
                        ? <Loader2 size={15} className="animate-spin" />
                        : <Trash2 size={15} />}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {preview && (
        <KnowledgePreview
          title={nameOf(preview.batch)}
          subtitle={preview.loading ? '' : `这套 ${preview.batch.count || 0} 题考 ${preview.points.length} 个知识点${
            preview.dossiers?.length ? `、命中 ${preview.dossiers.length} 份文件/会议` : ''}${
            preview.plan ? '，最该复习的排在前面' : ''}；右边是知识点页原文`}
          points={preview.points}
          dossiers={preview.dossiers || []}
          loading={preview.loading}
          error={preview.error}
          startLabel={actionOf(preview.batch)}
          onStart={() => {
            const { batch } = preview;
            setPreview(null);
            openBatch(batch);
          }}
          onClose={() => setPreview(null)}
        />
      )}

      {weaknessOpen && createPortal(
        <div
          className="fixed inset-0 z-[9997] flex items-start justify-center overflow-y-auto bg-black/35 p-4 backdrop-blur-[3px] sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-labelledby="weakness-panel-title"
        >
          <button
            type="button"
            aria-label="关闭弱点特训"
            className="absolute inset-0"
            onClick={() => setWeaknessOpen(false)}
          />
          <div className="relative w-full max-w-lg">
            <WeaknessPanel
              onClose={() => setWeaknessOpen(false)}
              onPlayPack={(pack) => {
                setWeaknessOpen(false);
                setActive({ redoPackId: pack.id, reviewSessionId: pack.last_session_id || null });
              }}
            />
          </div>
        </div>,
        document.body,
      )}

      {deleteTarget?.length > 0 && createPortal(
        <div
          className="fixed inset-0 z-[9998] flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-batch-title"
        >
          <button
            type="button"
            aria-label="取消删除"
            className="absolute inset-0 bg-black/35 backdrop-blur-[3px]"
            onClick={() => {
              if (!deleting) setDeleteTarget(null);
            }}
          />
          <div className="relative w-full max-w-sm overflow-hidden rounded-[2rem] border border-white/70 bg-white shadow-2xl">
            <div className="p-6 pb-5">
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-red-50 text-red-500">
                <AlertTriangle size={20} />
              </div>
              <h3 id="delete-batch-title" className="text-lg font-black tracking-tight">
                {deleteTarget.length === 1 ? '删除这个题组？' : `删除这 ${deleteTarget.length} 个题组？`}
              </h3>
              <p className="mt-1.5 truncate text-sm font-bold text-[#6b5428]">
                {deleteTarget.length === 1
                  ? nameOf(deleteTarget[0])
                  : deleteTarget.slice(0, 2).map((batch) => nameOf(batch)).join('、')
                    + (deleteTarget.length > 2 ? ` 等 ${deleteTarget.length} 组` : '')}
              </p>
              <p className="mt-4 rounded-2xl bg-[#f7f3ea] px-4 py-3 text-sm leading-relaxed text-slate-600">
                {deleteTarget.reduce((sum, batch) => sum + Number(batch.count || 0), 0) === 0
                  ? '这些题组没有题目入库，删除后会从列表里去掉。'
                  : (
                    <>
                      将删除 <strong className="text-[#1a1a1a]">
                        {deleteTarget.reduce((sum, batch) => sum + Number(batch.count || 0), 0)} 道题
                      </strong>
                      {deleteTarget.reduce((sum, batch) => sum + Number(batch.attempt_count || 0), 0) > 0 && (
                        <>和 <strong className="text-[#1a1a1a]">
                          {deleteTarget.reduce((sum, batch) => sum + Number(batch.attempt_count || 0), 0)} 条作答记录
                        </strong></>
                      )}，这些题目的收藏也会移除，删除后无法恢复。
                    </>
                  )}
              </p>
            </div>
            <div className="flex gap-3 border-t border-black/5 bg-[#fcfaf6] p-4">
              <button
                type="button"
                autoFocus
                disabled={!!deleting}
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-2xl border border-black/10 bg-white px-4 py-3 text-sm font-black text-[#666] disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!!deleting}
                onClick={confirmDelete}
                className="flex-1 rounded-2xl bg-red-500 px-4 py-3 text-sm font-black text-white disabled:opacity-60"
              >
                {deleting
                  ? <Loader2 size={16} className="mx-auto animate-spin" />
                  : '确认删除'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default AIQuizHome;
