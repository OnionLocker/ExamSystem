import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Calculator, Check, Eraser, Loader2, Pause, PenLine, Play, RotateCcw, Save, Undo2 } from 'lucide-react';
import { api, getToken } from '../api.js';
import { parseSqliteTime } from '../sqliteTime.js';
import DraftPaper from '../aiPractice/DraftPaper.jsx';
import { paintStrokes } from '../aiPractice/ink.js';
import MarkdownMessage from '../hermes/MarkdownMessage.jsx';
import { speedMarkdownForBrowser } from './review.js';
import './speedMath.css';

const endpoint = '/api/speed-math/sessions';
const cacheKey = id => `speed-math.draft.${id}`;
const timeText = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const dateText = value => new Date(parseSqliteTime(value)).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const statusText = { draft: '未完成', submitted: '待复盘', reviewed: '已复盘·待验收' };

// Repaint vectors at a fixed width; exporting never depends on the current screen orientation.
function draftImages(session) {
  const images = {};
  for (const q of session.questions) {
    const strokes = session.draft.strokes[q.id] || [];
    if (!strokes.length) continue;
    const bottom = strokes.reduce((max, s) => s.pts.reduce((y, p) => Math.max(y, p[1]), max), 0);
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = Math.ceil(Math.max(680, bottom * 1000 + 150));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fffdf7'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#222222'; ctx.font = '20px sans-serif';
    // Keep long compound prompts readable without clipping the image header.
    const lines = q.prompt.match(/.{1,42}/gu) || [];
    lines.forEach((line, i) => ctx.fillText(line, 15, 26 + i * 26));
    ctx.font = '16px sans-serif'; ctx.fillText(`第${q.id.slice(1)}题 · ${q.requirement}`, 15, 105);
    // Erasers clear only the ink layer, so the exported paper stays opaque.
    const ink = document.createElement('canvas');
    ink.width = canvas.width; ink.height = canvas.height - 130;
    paintStrokes(ink.getContext('2d'), strokes, 1000);
    ctx.drawImage(ink, 0, 130);
    images[q.id] = canvas.toDataURL('image/jpeg', 0.8);
    ink.width = ink.height = 0;
    canvas.width = canvas.height = 0;
  }
  return images;
}

export default function SpeedMath({ active = true, onReviewWithHermes }) {
  const [types, setTypes] = useState({ mixed: '薄弱点组合' });
  const [runs, setRuns] = useState([]);
  const [focus, setFocus] = useState('mixed');
  const [count, setCount] = useState(12);
  const [session, setSession] = useState(null);
  const current = useRef(null), edits = useRef(0), dirty = useRef(false);
  const pendingSave = useRef(Promise.resolve()), saving = useRef(false), busyRef = useRef(false);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [saved, setSaved] = useState('');
  const [paused, setPaused] = useState(true);
  const [tool, setTool] = useState('pen'), [writing, setWriting] = useState(true);
  const [comment, setComment] = useState('');
  const [backup, setBackup] = useState('');
  const groupChecked = session?.checked_groups.includes(session?.draft.page) || false;
  const setCurrent = useCallback(next => { current.current = next; setSession(next); }, []);
  const remember = useCallback((s, unsaved) => {
    try { localStorage.setItem(cacheKey(s.id), JSON.stringify({ revision: s.revision, draft: s.draft, unsaved })); }
    catch { setError('设备存储空间不足，请点“保存”将当前草稿保存到服务器后再离开。'); }
  }, []);
  const updateDraft = useCallback(fn => {
    const s = current.current;
    if (!s || s.ended_at || busyRef.current) return;
    const next = { ...s, draft: fn(s.draft) };
    edits.current++; dirty.current = true;
    setCurrent(next); remember(next, true); setSaved('待保存');
  }, [setCurrent, remember]);
  const loadRuns = useCallback(async () => {
    const data = await api(endpoint); setRuns(data.sessions);
  }, []);
  useEffect(() => {
    let live = true;
    Promise.all([api('/api/speed-math/types'), api(endpoint)])
      .then(([t, data]) => { if (live) { setTypes(t); setRuns(data.sessions); } })
      .catch(err => { if (live) setError(err.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const persist = useCallback((action = '') => {
    if (!action && saving.current) return pendingSave.current;
    const task = pendingSave.current.catch(() => {}).then(async () => {
      const s = current.current;
      if (!s || s.ended_at || (!action && !dirty.current)) return s;
      saving.current = true;
      const version = edits.current;
      try {
        const next = await api(`${endpoint}/${s.id}${action ? `/${action}` : ''}`, {
          method: action ? 'POST' : 'PUT', body: { revision: s.revision, draft: s.draft, group: s.draft.page },
        });
        const changed = version !== edits.current;
        const merged = changed && !action ? { ...next, draft: current.current.draft } : next;
        dirty.current = changed && !action;
        setCurrent(merged); remember(merged, dirty.current);
        setSaved(dirty.current ? '待保存' : '已保存');
        return merged;
      } finally { saving.current = false; }
    });
    pendingSave.current = task;
    return task;
  }, [remember, setCurrent]);
  useEffect(() => {
    const timer = setInterval(() => { if (!busyRef.current) persist().catch(err => setError(`保存失败：${err.message}。草稿已保留在此设备。`)); }, 5000);
    const leave = () => {
      const s = current.current;
      if (s && dirty.current) remember(s, true);
    };
    window.addEventListener('pagehide', leave);
    return () => { clearInterval(timer); window.removeEventListener('pagehide', leave); leave(); };
  }, [persist, remember]);
  useEffect(() => {
    if (!active) persist().catch(err => setError(err.message));
  }, [active, persist]);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    api(endpoint).then(data => { if (live) setRuns(data.sessions); }).catch(err => { if (live) setError(err.message); });
    const s = current.current;
    if (s?.ended_at) {
      api(`${endpoint}/${s.id}`).then(async next => {
        if (!live) return;
        setCurrent({ ...next, draft: { ...next.draft, page: s.draft.page } });
        if (next.profile_reviewed_at) {
          const report = await api(`${endpoint}/${s.id}/report`);
          if (live) setComment(report.comment_markdown || '');
        }
      }).catch(err => { if (live) setError(err.message); });
    }
    return () => { live = false; };
  }, [active, loadRuns, setCurrent]);
  useEffect(() => {
    if (!active || paused || !session || session.ended_at || session.checked_groups.includes(session.draft.page)) return undefined;
    let last = performance.now();
    const reset = () => { last = performance.now(); };
    const timer = setInterval(() => {
      const now = performance.now(), delta = Math.min(2000, Math.round(now - last)); last = now;
      if (document.hidden || busyRef.current) return;
      updateDraft(d => ({ ...d, elapsed_ms: d.elapsed_ms + delta, group_elapsed: { ...d.group_elapsed, [d.page]: (d.group_elapsed[d.page] || 0) + delta } }));
    }, 1000);
    document.addEventListener('visibilitychange', reset);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', reset); };
  }, [active, paused, session?.id, session?.ended_at, session?.draft.page, groupChecked, updateDraft]); // eslint-disable-line react-hooks/exhaustive-deps

  const perform = async fn => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try { await fn(); } catch (err) { setError(err.message); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const open = async id => {
    await pendingSave.current.catch(() => {});
    const next = await api(`${endpoint}/${id}`);
    let cached;
    try { cached = JSON.parse(localStorage.getItem(cacheKey(id)) || 'null'); } catch { /* No local draft. */ }
    if (!next.ended_at && cached?.unsaved) {
      if (cached.revision === next.revision) { next.draft = cached.draft; dirty.current = true; }
      else { setBackup(JSON.stringify(cached)); setError('云端已有更新，已打开云端版本。本地未保存草稿已保留，可导出备份。'); dirty.current = false; }
    } else dirty.current = false;
    setCurrent(next); setPaused(true); setComment(''); setSaved(dirty.current ? '已恢复本地草稿·待保存' : '已保存');
    if (next.profile_reviewed_at) {
      const report = await api(`${endpoint}/${id}/report`); setComment(report.comment_markdown || '');
    }
  };
  const start = parent => perform(async () => {
    const next = await api(endpoint, { method: 'POST', body: { focus: parent?.focus || focus, count, ...(parent ? { parent_id: parent.id } : {}) } });
    dirty.current = false; setCurrent(next); remember(next, false); setPaused(false); setComment('');
  });
  const saveImages = async s => {
    if (!Object.values(s.draft.strokes).some(ink => ink?.length)) return;
    await api(`${endpoint}/${s.id}/images`, { method: 'POST', body: { images: draftImages(s) } });
  };
  const submit = () => {
    const s = current.current;
    if (!s.ended_at && s.questions.some(q => !s.draft.answers[q.id]?.trim()) && !window.confirm('还有未填写最终答案的题，空题会按未作答记录。现在交卷？')) return;
    perform(async () => {
      setPaused(true);
      const next = await persist('submit');
      await saveImages(next); await loadRuns();
    });
  };
  const sendReview = () => perform(async () => {
    const s = current.current;
    if (!s.profile_reviewed_at) await saveImages(s);
    await api(`${endpoint}/${s.id}/report`);
    onReviewWithHermes?.(s.id);
  });
  const exportBackup = () => {
    const url = URL.createObjectURL(new Blob([backup], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = '速算草稿备份.json'; a.click(); URL.revokeObjectURL(url);
  };
  const common = <>{error && <div role="alert" className="speed-alert">{error}</div>}{backup && <button className="speed-button" onClick={exportBackup}>导出本地冲突草稿</button>}</>;

  const statusOf = s => runs.some(child => child.parent_id === s.id && child.profile_reviewed_at && child.validation_result === 'pass') ? '已验收' : s.parent_id && s.validation_result === 'pass' ? '验收通过' : s.validation_result === 'needs_work' ? '验收仍需练习' : statusText[s.status];
  if (!session) return <div className="speed-math speed-home">
    <div className="speed-intro"><Calculator size={32} /><div><h2>速算练习</h2><p>先算稳，再提速。把除法、百分数和复合计算练成能写出来的步骤。</p></div></div>
    {common}
    <div className="speed-home-grid">
      <section className="speed-panel"><h3>开始训练</h3><p>题源：系统生成·速算专项。默认12题，每组4题，建议10—15分钟。</p>
        <label>训练内容<select value={focus} onChange={e => setFocus(e.target.value)}>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>本次题量<select value={count} onChange={e => setCount(Number(e.target.value))}>{[4, 8, 12, 16, 20, 24].map(n => <option key={n} value={n}>{n}题</option>)}</select></label>
        <button className="speed-button primary" disabled={busy || loading} onClick={() => start()}>{busy ? <Loader2 className="animate-spin" size={16} /> : <Play size={16} />}开始练习</button>
      </section>
      <section className="speed-panel"><h3>继续上次</h3>{runs.filter(s => !s.ended_at).length === 0 && <p>暂无未完成练习。草稿会自动保存，随时可以回来继续。</p>}
        {runs.filter(s => !s.ended_at).map(s => <button key={s.id} className="speed-run" disabled={busy} onClick={() => perform(() => open(s.id))}><b>{s.title}</b><span>{s.count}题 · {timeText(s.elapsed_ms)} · 继续练习</span></button>)}
      </section>
      <section className="speed-panel"><h3>待复盘</h3><p>交卷后带上草稿和问题，交给 Hermes 逐题看。</p>{runs.filter(s => s.status === 'submitted').map(s => <button key={s.id} className="speed-run" disabled={busy} onClick={() => perform(() => open(s.id))}><b>{s.title} · {s.correct}/{s.count}</b><span>待复盘 · {dateText(s.created_at)}</span></button>)}
        {!runs.some(s => s.status === 'submitted') && <p>暂无待复盘练习。</p>}
      </section>
    </div>
    <section className="speed-panel"><h3>练习记录</h3>{loading && <p>加载中…</p>}{runs.filter(s => s.ended_at).map(s => <div key={s.id} className="speed-history-row"><button className="speed-run" disabled={busy} onClick={() => perform(() => open(s.id))}><b>{s.title}{s.parent_id ? ' · 新题验收' : ''}</b><span>{s.correct}/{s.count} · {timeText(s.elapsed_ms)} · {statusOf(s)} · {dateText(s.created_at)}</span></button>{s.profile_reviewed_at && <button className="speed-button" disabled={busy} onClick={() => start(s)}>新题验收</button>}</div>)}</section>
  </div>;

  const page = session.draft.page, pages = session.questions.length / 4;
  const checked = session.checked_groups.includes(page), ended = !!session.ended_at, readOnly = checked || ended;
  return <div className="speed-math speed-workspace">
    <div className="speed-topbar">
      <button className="speed-button" disabled={busy} onClick={() => perform(async () => { setPaused(true); await persist(); await loadRuns(); setCurrent(null); })}><ArrowLeft size={16} />返回</button>
      <div className="speed-title"><b>{session.title}{session.parent_id ? ' · 新题验收' : ''}</b><small>{session.source} · {saved}</small></div>
      <span className="speed-time">{timeText(session.draft.elapsed_ms)}</span>
      {!ended && <button className="speed-button" disabled={busy || checked} onClick={() => setPaused(v => !v)}>{paused ? <Play size={16} /> : <Pause size={16} />}{paused ? '继续计时' : '暂停'}</button>}
      {!ended && <button className="speed-button" disabled={busy} onClick={() => perform(() => persist())}><Save size={16} />保存</button>}
      {!ended ? <button className="speed-button primary" disabled={busy} onClick={submit}>交卷</button> : <button className="speed-button primary" disabled={busy} onClick={sendReview}>让 Hermes 复盘</button>}
    </div>
    {common}
    <div className="speed-tools">
      <button className={`speed-button ${writing ? 'selected' : ''}`} disabled={readOnly} onClick={() => setWriting(v => !v)}><PenLine size={16} />{writing ? '手写开启' : '浏览模式'}</button>
      <button className={`speed-button ${tool === 'pen' ? 'selected' : ''}`} disabled={readOnly} onClick={() => { setTool('pen'); setWriting(true); }}><PenLine size={16} />笔</button>
      <button className={`speed-button ${tool === 'eraser' ? 'selected' : ''}`} disabled={readOnly} onClick={() => { setTool('eraser'); setWriting(true); }}><Eraser size={16} />橡皮</button>
      <span>第{page + 1}/{pages}组 · {timeText(session.draft.group_elapsed[page] || 0)}{paused && !ended ? ' · 已暂停' : ''} · 手写时双指滚动</span>
    </div>
    {ended && <div className="speed-result"><b>{session.correct}/{session.count} 正确</b><span>{statusOf(session)} · 结果判分已完成，草稿过程交给 Hermes 复盘。</span><button className="speed-button" disabled={busy} onClick={() => perform(async () => { const r = await api(`${endpoint}/${session.id}/report`); await navigator.clipboard.writeText(r.report_path); setSaved('已复制报告路径'); })}>复制报告路径</button>{session.profile_reviewed_at && <button className="speed-button" disabled={busy} onClick={() => start(session)}>生成新题验收</button>}</div>}
    <div className="speed-paper-grid">
      {session.questions.filter(q => q.group === page).map(q => <article className="speed-cell" key={q.id}>
        <div className="speed-question"><span className="speed-qno">{q.id.slice(1).padStart(2, '0')}</span><div><h3>{q.prompt}</h3><p>{q.requirement}</p></div></div>
        <div className="speed-scratch">
          <DraftPaper surface={q.id} strokes={session.draft.strokes[q.id] || []} active={active && writing && !readOnly && !busy} tool={tool} color="#253c59" onStrokeEnd={stroke => updateDraft(d => ({ ...d, strokes: { ...d.strokes, [q.id]: [...(d.strokes[q.id] || []), stroke] } }))}>
            <div className="speed-scratch-space"><span>演算区</span></div>
          </DraftPaper>
        </div>
        {!readOnly && <div className="speed-ink-actions"><button aria-label={`撤销第${q.id.slice(1)}题上一笔`} disabled={busy} onClick={() => updateDraft(d => ({ ...d, strokes: { ...d.strokes, [q.id]: (d.strokes[q.id] || []).slice(0, -1) } }))}><Undo2 size={14} />撤销</button><button disabled={busy} onClick={() => { if (window.confirm('清空本题演算区？')) updateDraft(d => ({ ...d, strokes: { ...d.strokes, [q.id]: [] } })); }}><RotateCcw size={14} />清空</button></div>}
        <div className="speed-answer"><label>最终答案{q.choices ? <select aria-label={`第${q.id.slice(1)}题最终答案`} disabled={readOnly || busy} value={session.draft.answers[q.id] || ''} onChange={e => updateDraft(d => ({ ...d, answers: { ...d.answers, [q.id]: e.target.value } }))}><option value="">请选择</option>{q.choices.map(c => <option key={c}>{c}</option>)}</select> : <input aria-label={`第${q.id.slice(1)}题最终答案`} inputMode="decimal" placeholder="填数值" disabled={readOnly || busy} value={session.draft.answers[q.id] || ''} onChange={e => updateDraft(d => ({ ...d, answers: { ...d.answers, [q.id]: e.target.value } }))} />}</label><span>{q.unit}</span></div>
        <label className="speed-note">卡在哪里？<textarea aria-label={`第${q.id.slice(1)}题复盘问题`} rows={2} maxLength={2000} disabled={readOnly || busy} placeholder="例如：知道怎么算，但第二步除法没把握。也可交卷后在 Hermes 里口述。" value={session.draft.notes[q.id] || ''} onChange={e => updateDraft(d => ({ ...d, notes: { ...d.notes, [q.id]: e.target.value } }))} /></label>
        {readOnly && <div className={`speed-solution ${q.correct ? 'correct' : 'incorrect'}`}><b>{q.correct ? '正确' : '错误或未作答'} · 参考结果 {q.answer}{q.unit}</b><p>{q.method}</p></div>}
      </article>)}
    </div>
    <div className="speed-footer"><button className="speed-button" disabled={busy || page === 0} onClick={() => { if (ended) setCurrent({ ...session, draft: { ...session.draft, page: page - 1 } }); else updateDraft(d => ({ ...d, page: page - 1 })); }}>上一组</button>
      {!readOnly && <button className="speed-button primary" disabled={busy} onClick={() => perform(async () => { setPaused(true); await persist('check-group'); })}><Check size={16} />完成本组·看讲解</button>}
      <button className="speed-button" disabled={busy || page + 1 >= pages} onClick={() => { if (ended) setCurrent({ ...session, draft: { ...session.draft, page: page + 1 } }); else { updateDraft(d => ({ ...d, page: page + 1 })); setPaused(false); } }}>下一组</button>
    </div>
    {comment && <section className="speed-panel"><h3>Hermes 复盘</h3><MarkdownMessage content={speedMarkdownForBrowser(comment, session.id, getToken())} /></section>}
  </div>;
}
