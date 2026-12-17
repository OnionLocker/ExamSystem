import { useEffect, useState } from 'react';
import FigureImage from './FigureImage.jsx';
import './trial.css';

import { makeDeck, sections } from './deck.js';
const letters = Array.from('ABCD');
const srcOf = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

const initial = () => ({ at: 0, picks: [], done: false });
const points = (group, state) => group.filter((q, j) => state.picks[j] === q.answer).length;

export default function Trial({ items, onExit }) {
  const [deck] = useState(() => makeDeck(items));
  const [states, setStates] = useState(() => deck.map(initial));
  const [index, setIndex] = useState(() => Math.max(0, deck.findIndex(t => t.scope === location.hash.slice(1))));
  const { scope, name, number, group } = deck[index];
  const state = states[index];
  const { at, picks, done } = state;
  const q = group[at];
  const chosen = picks[at];
  const answered = picks.filter(Boolean).length;
  const score = points(group, state);
  const complete = group.length === answered;
  const final = at === group.length - 1;

  const update = patch => setStates(old => old.map((s, i) => i === index ? { ...s, ...patch } : s));
  const choose = letter => {
    if (done) return;
    const values = [...picks];
    values[at] = letter;
    update({ picks: values });
  };
  const move = j => {
    if (j >= 0 && j < group.length) update({ at: j });
  };
  const proceed = () => {
    if (!done && complete) {
      const first = group.findIndex((row, i) => row.answer !== picks[i]);
      update({ done: true, at: Math.max(first, 0) });
    } else if (!final) move(at + 1);
    else if (!done) move(group.findIndex((_, i) => !picks[i]));
    else if (index + 1 < deck.length) setIndex(index + 1);
    else move(0);
  };
  const label = !done && complete ? '提交本组' : !final ? '下一题' : !done ? '找未答题'
    : index + 1 < deck.length ? '下一组' : '返回首题';

  useEffect(() => {
    const keydown = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.figure-overlay[open]')) return;
      if (letters.includes(e.key.toUpperCase())) choose(e.key.toUpperCase());
      if (e.key === 'ArrowLeft') move(at - 1);
      if (e.key === 'ArrowRight') move(at + 1);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });
  useEffect(() => {
    document.querySelector('.ft-body')?.scrollTo(0, 0);
  }, [at, index, done]);

  return (
    <div className="ft-root">
      <div className="ft-header"><div className="ft-wrap">
        <h2><svg width="30" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 1 30 9 16 17 2 9Z" fill="#bce8dd" /><path d="M2 11 15 19 15 31 2 23Z" fill="#5fc3b3" />
          <path d="M30 11 17 19 17 31 30 23Z" fill="white" /></svg>{scope === 'science' ? '科学推理' : '图形推理'}</h2>
        <span>{items.length} 题 / 自由试练</span>
        {onExit && <button type="button" onClick={onExit}>退出试练</button>}
      </div></div>
      <div className="ft-body">
        <div className="ft-wrap">
          <nav aria-label="选择模块">{Object.entries(sections).map(([key, title]) => {
            const i = deck.findIndex(t => t.scope === key);
            if (i < 0) return null;
            return <button key={key} type="button" aria-pressed={scope === key}
              onClick={() => setIndex(i)}>{title}<small>{items.filter(x => x.scope === key).length} 题</small></button>;
          })}</nav>
          <div className="ft-groups" aria-label="选择题组">{deck.map((t, i) => t.scope === scope && (
            <button key={i} type="button" aria-pressed={index === i} onClick={() => setIndex(i)}>
              第 {t.number} 组
              {states[i].done && <small> {points(t.group, states[i])}/{t.group.length}</small>}
            </button>
          ))}</div>
          <div className="ft-card">
            <div className="ft-toolbar">
              <b aria-live="polite">{done ? `本组答对 ${score} / ${group.length}` : `第 ${at + 1} 题 / 共 ${group.length} 题`}</b>
              <div className="ft-tabs">{group.map((row, i) => (
                <button key={row.id} type="button" aria-current={at === i ? 'step' : undefined}
                  aria-label={`第 ${i + 1} 题${picks[i] ? '已选 ' + picks[i] : '未答'}`}
                  className={done && picks[i] !== row.answer ? 'miss' : picks[i] ? 'marked' : ''}
                  onClick={() => move(i)}>{i + 1}</button>
              ))}</div>
            </div>
            <FigureImage key={q.id} src={srcOf(q.question)} alt={`${name}第 ${number} 组第 ${at + 1} 题`} className="ft-picture" />
            <div className="ft-choices">{letters.map(k => (
              <button key={k} disabled={done} type="button" aria-pressed={k === chosen} onClick={() => choose(k)}
                className={done ? (q.answer === k ? 'marked' : chosen === k ? 'miss' : '') : chosen === k ? 'chosen' : ''}>
                {k}{done && (k === q.answer ? ' ✓' : k === chosen ? ' ×' : '')}
              </button>
            ))}</div>
            {done && <section className="ft-result">
              <h3>{chosen === q.answer ? '答对了' : '你选了 ' + chosen} · 答案 {q.answer} · {q.principle}</h3>
              <p>{q.analysis}</p>
              <FigureImage key={q.id + '-sol'} src={srcOf(q.solution)} alt="解析图" className="ft-picture" />
              <small>原创练习 / {q.id}</small>
            </section>}
            <div className="ft-actions">
              <button type="button" disabled={!at} onClick={() => move(at - 1)}>上一题</button>
              <button type="button" disabled={!answered} onClick={() => {
                if (window.confirm('清空这组作答？其他组不受影响。')) update(initial());
              }}>重做本组</button>
              <button type="button" className="chosen" onClick={proceed}>{label}</button>
            </div>
          </div>
          <div className="ft-foot"><span>点图放大 · A–D 选择 · ← → 切题</span>
            <span>本次作答不计入学情，退出或刷新后清空。</span></div>
        </div>
      </div>
    </div>
  );
}
