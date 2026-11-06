import { useEffect, useRef, useState } from 'react';
import { Plus, X, Trash2, ListOrdered } from 'lucide-react';
import { cloudGet, cloudSet, flushCloudPending, watchCloudStorage } from '../cloudStorage.js';
import { useFlip } from './useFlip.js';

const QUEUE_KEY = 'module_queue_v1';
const PRESET_NAMES = ['政治理论常识', '言语理解', '数量关系', '判断推理', '资料分析'];
const PALETTE = [
  '#ef4444', '#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899',
  '#06b6d4', '#84cc16', '#f97316', '#6366f1', '#14b8a6', '#a855f7',
];

const pickColor = (items) => {
  const used = new Set(items.map((item) => item.color.toLowerCase()));
  const free = PALETTE.find((c) => !used.has(c));
  if (free) return free;
  for (let i = 0; ; i += 1) {
    const c = `hsl(${Math.round((i * 137.508) % 360)} 65% 48%)`;
    if (!used.has(c)) return c;
  }
};

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const loadQueue = () => {
  const saved = cloudGet(QUEUE_KEY, []);
  return Array.isArray(saved)
    ? saved.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.color === 'string')
    : [];
};

export default function ModuleQueue() {
  const [items, setItems] = useState(loadQueue);
  const [custom, setCustom] = useState('');
  const [liftKey, setLiftKey] = useState(null);
  const [syncStatus, setSyncStatus] = useState('syncing');
  const listRef = useRef(null);

  useEffect(() => watchCloudStorage([QUEUE_KEY], (status) => {
    setItems(loadQueue());
    setSyncStatus(status === 'offline' ? 'offline' : 'saved');
  }), []);
  useFlip(listRef, items.map((item) => item.id).join(','), { liftKey });

  const commit = (next) => {
    cloudSet(QUEUE_KEY, next);
    setItems(next);
    setSyncStatus('syncing');
    void flushCloudPending([QUEUE_KEY]).then((ok) => {
      if (JSON.stringify(cloudGet(QUEUE_KEY, [])) === JSON.stringify(next)) setSyncStatus(ok ? 'saved' : 'offline');
    });
  };

  const add = (rawName) => {
    const name = rawName.trim();
    if (!name) return;
    commit([...items, { id: newId(), name, color: pickColor(items) }]);
  };

  const moveToEnd = (id) => {
    const idx = items.findIndex((item) => item.id === id);
    if (idx < 0 || idx === items.length - 1) return;
    commit([...items.slice(0, idx), ...items.slice(idx + 1), items[idx]]);
    setLiftKey(id);
  };

  const remove = (id) => commit(items.filter((item) => item.id !== id));

  const submitCustom = (event) => {
    event.preventDefault();
    add(custom);
    setCustom('');
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6 space-y-4">
        <p className="text-xs font-black uppercase tracking-widest text-slate-400">添加模块 · 从队尾加入</p>
        <div className="flex flex-wrap gap-2">
          {PRESET_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => add(name)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-black/5 hover:bg-black/10 text-sm font-bold text-[#1a1a1a] transition-colors"
            >
              <Plus size={16} strokeWidth={2.5} />
              {name}
            </button>
          ))}
        </div>
        <form onSubmit={submitCustom} className="flex gap-2">
          <input
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            placeholder="自定义模块名称，如：逻辑、图推…"
            maxLength={20}
            className="flex-1 min-w-0 px-4 py-2.5 rounded-2xl border border-[#e8d5b0] bg-[#fffdf8] text-sm font-bold outline-none focus:border-[#1a1a1a]"
          />
          <button
            type="submit"
            disabled={!custom.trim()}
            className="px-5 py-2.5 rounded-2xl bg-[#1a1a1a] text-white text-sm font-bold disabled:opacity-30 transition-opacity"
          >
            添加
          </button>
        </form>
      </div>

      <div className="bg-white rounded-[2rem] border border-[#e8d5b0] p-6">
        <div className="flex items-center justify-between mb-5">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400">
            队列 · {items.length} 个 · 多端同步 · 点击模块移到队尾
          </p>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => commit([])}
              className="inline-flex items-center gap-1 text-xs font-bold text-slate-400 hover:text-red-500 transition-colors"
            >
              <Trash2 size={14} />
              清空
            </button>
          )}
        </div>

        <p className="mb-5 text-xs font-bold text-slate-500" role="status">
          {syncStatus === 'saved' ? '已同步到数据库' : syncStatus === 'offline' ? '离线 · 改动已暂存，联网后自动同步' : '正在同步…'}
        </p>

        {items.length === 0 ? (
          <div className="py-16 flex flex-col items-center text-slate-300">
            <ListOrdered size={40} />
            <p className="mt-3 text-sm font-bold">队列为空，先在上方添加模块</p>
          </div>
        ) : (
          <div ref={listRef} className="relative max-w-md mx-auto flex flex-col gap-3">
            {items.map((item, idx) => (
              <div
                key={item.id}
                data-flip-key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => moveToEnd(item.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    moveToEnd(item.id);
                  }
                }}
                style={{ backgroundColor: item.color }}
                className="relative group flex items-center gap-4 px-5 py-4 rounded-2xl text-white cursor-pointer select-none shadow-md shadow-black/10 hover:brightness-105 active:scale-[0.99] transition-[filter]"
              >
                <span className="w-8 h-8 flex-shrink-0 rounded-xl bg-white/25 flex items-center justify-center text-sm font-black tabular-nums">
                  {idx + 1}
                </span>
                <span className="flex-1 min-w-0 truncate text-lg font-black tracking-tight">{item.name}</span>
                {idx === 0 && (
                  <span className="text-[10px] font-black uppercase tracking-widest bg-white/25 rounded-full px-2 py-0.5">队首</span>
                )}
                <button
                  type="button"
                  title="移出队列"
                  onClick={(event) => {
                    event.stopPropagation();
                    remove(item.id);
                  }}
                  className="w-7 h-7 flex-shrink-0 rounded-lg flex items-center justify-center bg-white/0 hover:bg-white/25 opacity-70 hover:opacity-100 transition"
                >
                  <X size={16} strokeWidth={2.5} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
