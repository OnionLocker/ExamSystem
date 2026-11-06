import { cloudEntries, cloudGet, cloudSet, flushCloudPending } from '../cloudStorage.js';

export const HISTORY_PREFIX = 'drill_timer_history_v1:';
export const MODULES = [
  { id: 'zhengzhi', name: '政治理论常识', color: '#e11d48' },
  { id: 'yanyu', name: '言语理解', color: '#2563eb' },
  { id: 'shuliang', name: '数量关系', color: '#f59e0b' },
  { id: 'panduan', name: '判断推理', color: '#16a34a' },
  { id: 'ziliao', name: '资料分析', color: '#7c3aed' },
];
export const MODULE_MAP = Object.fromEntries(MODULES.map((m) => [m.id, m]));
export const REASON_LABEL = { done: '全部完成', timeout: '时间到', stopped: '手动结束' };

const pad = (n) => String(n).padStart(2, '0');
export const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
};

export const normalizeRun = (r) => {
  if (!r || !Number.isFinite(r.startAt) || r.startAt <= 0
    || !Number.isFinite(r.totalMs) || r.totalMs <= 0 || r.totalMs > 600 * 60000
    || !Array.isArray(r.seq) || !r.seq.length || r.seq.some((id) => !Object.hasOwn(MODULE_MAP, id))
    || new Set(r.seq).size !== r.seq.length) return null;
  const marks = r.marks ?? [];
  if (!Array.isArray(marks) || marks.length > r.seq.length) return null;
  let previous = r.startAt;
  for (const mark of marks) {
    if (!Number.isFinite(mark) || mark < previous || mark > r.startAt + r.totalMs) return null;
    previous = mark;
  }
  if (r.endAt != null && (!Number.isFinite(r.endAt) || r.endAt < previous
    || r.endAt > r.startAt + r.totalMs || !Object.hasOwn(REASON_LABEL, r.reason))) return null;
  if (r.endAt == null && marks.length === r.seq.length) return null;
  if (r.reason === 'done' && (marks.length !== r.seq.length || r.endAt !== previous)) return null;
  if (r.reason === 'timeout' && r.endAt !== r.startAt + r.totalMs) return null;
  return { ...r, marks };
};

export const finalize = (run, now) => {
  if (!run || run.endAt != null) return run;
  return now - run.startAt >= run.totalMs
    ? { ...run, endAt: run.startAt + run.totalMs, reason: 'timeout' } : run;
};

export const segmentsOf = (run, now) => run.seq.map((id, i) => {
  const start = i === 0 ? run.startAt : run.marks[i - 1];
  if (start == null) return { id, status: 'pending', ms: 0 };
  if (run.marks[i] != null) return { id, status: 'done', ms: run.marks[i] - start };
  const end = Math.min(run.endAt ?? now, run.startAt + run.totalMs);
  return { id, status: run.endAt != null ? 'cut' : 'current', ms: Math.max(0, end - start) };
});

export const loadHistory = () => cloudEntries(HISTORY_PREFIX)
  .map(([, value]) => normalizeRun(value)).filter((r) => r?.endAt != null)
  .sort((a, b) => a.startAt - b.startAt);

export const archiveRun = (raw) => {
  const run = normalizeRun(raw);
  if (!run || run.endAt == null) return false;
  const key = `${HISTORY_PREFIX}${run.id || `legacy-${run.startAt}`}`;
  if (cloudGet(key, null)) return false;
  cloudSet(key, run);
  void flushCloudPending([key]);
  window.dispatchEvent(new Event('drill-history-change'));
  return true;
};

export const historyPoints = (runs, dimension, limit) => {
  const points = runs.flatMap((run) => {
    if (dimension === 'full' && run.seq.length !== MODULES.length) return [];
    if (dimension === 'full' || dimension === 'total') {
      return [{ run, ms: run.endAt - run.startAt, complete: run.reason === 'done' }];
    }
    const segment = segmentsOf(run, run.endAt).find((s) => s.id === dimension);
    return segment && segment.status !== 'pending'
      ? [{ run, ms: segment.ms, complete: segment.status === 'done' }] : [];
  });
  return limit ? points.slice(-limit) : points;
};
