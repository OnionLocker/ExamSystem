import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api.js';

// 弱点特训面板：展示最近错法画像 + 一键生成/开始防错特训卷。
// 纯增量组件，不改任何现有卡片逻辑。

const MODULE_ORDER = ['资料分析', '数量关系', '言语理解与表达', '判断推理'];
const MODULE_ICON_BG = {
  资料分析: 'bg-[#1a1a1a] text-white',
  数量关系: 'bg-[#2c261c] text-[#f5eed8]',
  言语理解与表达: 'bg-[#e8d5b0] text-[#1a1a1a]',
  判断推理: 'bg-[#3b3b3b] text-white',
};

const buildable = (pattern) =>
  String(pattern?.module) === '资料分析'
  && !['zl_unit', 'other'].includes(String(pattern?.id));

const WeaknessPanel = ({ onPlayPack, onClose }) => {
  const [stats, setStats] = useState([]);
  const [packs, setPacks] = useState([]);
  const [patterns, setPatterns] = useState([]);
  const [collapsed, setCollapsed] = useState(false);
  const [building, setBuilding] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [s, p, pats] = await Promise.all([
        api('/api/learner/error-patterns/stats?days=30'),
        api('/api/learner/error-patterns/packs'),
        api('/api/learner/error-patterns/patterns'),
      ]);
      setStats(Array.isArray(s?.patterns) ? s.patterns : []);
      setPacks(Array.isArray(p) ? p : []);
      setPatterns(Array.isArray(pats) ? pats : []);
      setError('');
    } catch (e) {
      setError(e?.message || '弱点面板加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const buildPack = async (patternId) => {
    setBuilding(patternId);
    setError('');
    try {
      await api('/api/learner/error-patterns/packs', {
        method: 'POST',
        body: { pattern: patternId, count: 20 },
      });
      await load();
    } catch (e) {
      setError(e?.message || '生成特训卷失败');
    } finally {
      setBuilding(null);
    }
  };

  const patternName = (id) => patterns.find((p) => p.id === id)?.name || id;
  const packFor = (patternId) => packs.find((p) => String(p.reason_summary || '').includes(patternId));

  const byModule = {};
  for (const module of MODULE_ORDER) byModule[module] = [];
  for (const st of stats) {
    if (byModule[st.module]) byModule[st.module].push(st);
  }

  const empty = loading ? null : (stats.length === 0 && packs.length === 0);

  return (
    <div className="rounded-[2rem] border border-[#c4ae7a] bg-[#f7f3ea] shadow-sm">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
        aria-expanded={!collapsed}
      >
        <span className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e8d5b0] text-[#6b5428]">
            <ShieldAlert size={18} />
          </span>
          <span className="min-w-0">
            <span className="block text-base font-black tracking-tight">弱点特训</span>
            <span className="block text-[11px] font-medium text-[#8a7440]">
              {loading
                ? '正在读取错法画像…'
                : stats.length
                  ? `最近 30 天 ${stats.length} 种错法 · 特训卷 ${packs.length} 套`
                  : '复盘打标签后，这里会出现你的高频错法'}
            </span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span
            type="button"
            role="button"
            tabIndex={0}
            onClick={(event) => {
              event.stopPropagation();
              load();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                load();
              }
            }}
            className="rounded-xl p-2 text-[#8a7440] hover:bg-black/5 hover:text-[#1a1a1a]"
            aria-label="刷新弱点面板"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </span>
          {onClose && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onClose();
              }}
              className="rounded-xl p-2 text-[#8a7440] hover:bg-black/5 hover:text-[#1a1a1a]"
              aria-label="关闭弱点特训"
            >
              ×
            </button>
          )}
          {collapsed ? <ChevronDown size={16} className="text-[#6b5428]" /> : <ChevronUp size={16} className="text-[#6b5428]" />}
        </span>
      </button>

      {!collapsed && (
        <div className="border-t border-[#e8d5b0] px-5 py-4">
          {error && (
            <div className="mb-3 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-700">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} className="ml-3 text-red-500">×</button>
            </div>
          )}

          {empty && (
            <div className="flex items-start gap-3 rounded-2xl bg-[#f5eed8] px-4 py-3 text-sm text-[#6b5428]">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#6b5428]" />
              <p>
                还没有错法记录。Hermes 复盘时会自动给错题打错法标签（如「取数看错主体」），
                几场之后这里就会列出你的高频错法，并可一键生成防错特训卷。
              </p>
            </div>
          )}

          {!empty && MODULE_ORDER.map((module) => {
            const items = byModule[module] || [];
            if (items.length === 0) return null;
            return (
              <div key={module} className="mb-4 last:mb-0">
                <div className="mb-2 flex items-center gap-2">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-lg text-[10px] font-black ${MODULE_ICON_BG[module] || 'bg-slate-100 text-slate-500'}`}>
                    {module.slice(0, 1)}
                  </span>
                  <h4 className="text-xs font-black text-[#1a1a1a]">{module}</h4>
                </div>
                <div className="space-y-2">
                  {items.map((st) => {
                    const pack = packFor(st.error_pattern);
                    const canBuild = buildable(patterns.find((p) => p.id === st.error_pattern));
                    return (
                      <div
                        key={st.error_pattern}
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-2.5"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-black text-[#1a1a1a]">
                            {patternName(st.error_pattern)}
                            <span className="ml-2 rounded-full bg-[#e8d5b0] px-2 py-0.5 text-[10px] font-black text-[#6b5428]">
                              {st.count} 次 / {st.sessions} 场
                            </span>
                          </span>
                          <span className="mt-0.5 block text-[10px] font-medium text-slate-400">
                            {st.hit_count > 0 ? `命中 ${st.hit_count} 题` : '过程标记'} · 最近 {st.last_at ? st.last_at.slice(0, 10) : '—'}
                          </span>
                        </span>
                        {canBuild ? (
                          pack ? (
                            <button
                              type="button"
                              onClick={() => onPlayPack(pack)}
                              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1a1a1a] px-3 py-1.5 text-[11px] font-black text-white transition-colors hover:bg-[#2c261c]"
                            >
                              <Play size={11} />
                              {pack.last_session_id ? '查看结果' : '开始特训'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={building === st.error_pattern}
                              onClick={() => buildPack(st.error_pattern)}
                              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-1.5 text-[11px] font-black text-[#6b5428] transition-colors hover:border-[#1a1a1a] hover:text-[#1a1a1a] disabled:opacity-50"
                            >
                              {building === st.error_pattern
                                ? <Loader2 size={11} className="animate-spin" />
                                : <Plus size={11} />}
                              生成特训卷
                            </button>
                          )
                        ) : (
                          <span className="shrink-0 text-[10px] font-bold text-slate-400">
                            由 Hermes 排错题重做/变式
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {packs.length > 0 && (
            <div className="mt-4 border-t border-[#e8d5b0] pt-3">
              <p className="mb-2 text-[11px] font-black text-[#6b5428]">已生成的特训卷</p>
              <div className="space-y-2">
                {packs.map((pack) => (
                  <div
                    key={pack.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-[#c4ae7a] bg-[#f5eed8] px-3 py-2.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-black text-[#1a1a1a]">{pack.title}</span>
                      <span className="mt-0.5 block text-[10px] font-medium text-slate-400">
                        {pack.item_count || 0} 题 · {pack.last_session_id ? '已完成过' : '未开始'} · {String(pack.created_at || '').slice(0, 10)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayPack(pack)}
                      className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1a1a1a] px-3 py-1.5 text-[11px] font-black text-white transition-colors hover:bg-[#2c261c]"
                    >
                      <Play size={11} />
                      {pack.last_session_id ? '查看结果' : '开始'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default WeaknessPanel;
