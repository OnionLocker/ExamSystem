import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Lightbulb, Loader2, RefreshCw, Star } from 'lucide-react';
import { api } from '../api.js';
import { InlineReview } from './AIQuizSession.jsx';
import FavoriteButton from './FavoriteButton.jsx';
import MathText from './MathText.jsx';
import { MODULES, moduleOf } from './practiceModules.js';

export default function QuestionFavorites({ onExit }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [module, setModule] = useState('全部');
  const [opened, setOpened] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api('/api/questions/favorites')
      .then(data => { if (!cancelled) setItems(data.items); })
      .catch(error => { if (!cancelled) setError(error.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reload]);

  const categoryOf = item => moduleOf(item) || '其他';
  const visible = module === '全部' ? items : items.filter(item => categoryOf(item) === module);
  const modules = ['全部', ...MODULES, ...(items.some(item => categoryOf(item) === '其他') ? ['其他'] : [])];
  const onFavoriteChange = (id, favorited, tip = '') => {
    if (!favorited) {
      setItems(previous => previous.filter(item => item.id !== id));
      setOpened(previous => previous && previous.map(item => item.id === id ? { ...item, favorite_tip: '' } : item));
    } else {
      const restored = opened?.find(item => item.id === id);
      if (restored) {
        const nextItem = { ...restored, favorite_tip: tip };
        setItems(previous => previous.some(item => item.id === id) ? previous : [nextItem, ...previous]);
      }
    }
  };
  const onTipChange = (id, tip) => {
    setItems(previous => previous.map(item => item.id === id ? { ...item, favorite_tip: tip } : item));
    setOpened(previous => previous && previous.map(item => item.id === id ? { ...item, favorite_tip: tip } : item));
  };

  if (opened) return createPortal(
    <div className="fixed inset-0 z-[80] overflow-hidden overscroll-none bg-white" style={{ height: '100dvh' }}>
      <InlineReview
        items={opened}
        title={`我的收藏 · ${module}`}
        onExit={() => setOpened(null)}
        onFavoriteChange={onFavoriteChange}
        onTipChange={onTipChange}
      />
    </div>, document.body,
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onExit} aria-label="返回 AI 练题" className="rounded-xl p-3 text-[#777] hover:bg-black/5"><ArrowLeft size={18} /></button>
        <Star size={20} className="text-[#9a6a14]" fill="currentColor" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-black">我的收藏</h3>
          <p className="text-xs text-[#888]">按模块浏览题目、材料和解析</p>
        </div>
        <button type="button" disabled={loading} onClick={() => { setLoading(true); setError(''); setReload(value => value + 1); }}
          className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-[#777] hover:bg-black/5 disabled:opacity-40">
          <RefreshCw size={14} />刷新
        </button>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-2" aria-label="收藏模块">
        {modules.map(name => <button key={name} type="button" aria-pressed={module === name} onClick={() => setModule(name)}
          className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-bold ${module === name ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white' : 'border-[#e8d5b0] text-[#6b5428] hover:bg-[#f5eed8]'}`}>
          {name} <span className="ml-1 opacity-60">{name === '全部' ? items.length : items.filter(item => categoryOf(item) === name).length}</span>
        </button>)}
      </div>
      {loading ? <p role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-[#888]"><Loader2 size={18} className="animate-spin" />正在读取收藏…</p>
        : error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">读取收藏失败：{error}，请点击刷新重试。</p>
          : !visible.length ? <p role="status" className="py-16 text-center text-sm text-[#888]">{module === '全部' ? '还没有收藏题目，做题时点击顶部的星星即可收藏。' : '这个模块还没有收藏题目。'}</p>
            : <div className="space-y-3">{visible.map((item, index) => (
              <div key={item.id} className="flex items-start gap-2 rounded-2xl border border-[#e8d5b0] bg-white p-4">
                <button type="button" onClick={() => setOpened(visible.slice(index).concat(visible.slice(0, index)).map(question => ({
                  ...question, question_id: question.id, knowledge_points: question.tags,
                })))} className="min-w-0 flex-1 text-left">
                  <p className="mb-2 text-xs font-bold text-[#9a6a14]">{categoryOf(item)}{item.sub_category ? ` · ${item.sub_category}` : ''}</p>
                  {item.favorite_tip && (
                    <div className="mb-2 flex items-start gap-1.5 rounded-xl border border-[#e5cfa0] bg-[#faf3e2] px-3 py-2 text-xs leading-relaxed text-[#5c461e]">
                      <Lightbulb size={13} className="mt-0.5 shrink-0 text-[#9a6a14]" aria-hidden="true" />
                      <p className="line-clamp-2 whitespace-pre-wrap break-words font-bold">{item.favorite_tip}</p>
                    </div>
                  )}
                  <div className="line-clamp-3 whitespace-pre-wrap text-sm leading-7"><MathText text={item.content} /></div>
                  {item.stem_images?.length > 0 && <p className="mt-1 text-xs text-[#888]">含题目图片</p>}
                  <p className="mt-2 truncate text-xs text-[#999]">{item.source || 'AI 练题'} · 查看题目与解析</p>
                </button>
                <FavoriteButton
                  questionId={item.id}
                  initialFavorited
                  initialTip={item.favorite_tip || ''}
                  tip={item.favorite_tip || ''}
                  onChange={onFavoriteChange}
                  onTipChange={onTipChange}
                />
              </div>
            ))}</div>}
    </div>
  );
}
