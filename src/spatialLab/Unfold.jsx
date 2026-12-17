import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Box, ChevronDown, Dices, FoldHorizontal, Layers,
  Lightbulb, Pause, Play, RotateCcw, RotateCw, Route, Undo2,
} from 'lucide-react';
import {
  STANDARD_NETS, renderCubeSvg, renderNetSvg, renderRollSvg, rollCube, unfoldModel,
} from './kernel/index.js';
import { FACE_COLORS } from './kernel/unfoldSvg.js';
import { UNFOLD_PRESETS } from './unfoldPresets.js';
import UnfoldCanvas from './UnfoldCanvas.jsx';

const groups = [...new Set(STANDARD_NETS.map((n) => n.group))];
const marks = {
  arrow: '箭头', diagonal: '对角线', 'half-black': '半黑', 'corner-triangle': '角三角',
  'L-mark': 'L 形', dot: '圆点', letter: '字母', number: '数字',
};
const directions = { top: '上', bottom: '下', right: '右', left: '左' };
const moves = {
  up: ['上', ArrowUp], left: ['左', ArrowLeft], down: ['下', ArrowDown], right: ['右', ArrowRight],
};
const card = 'min-w-0 space-y-3 rounded-2xl border border-[#ddc89f] bg-white p-3 @lg:space-y-4 @lg:p-4';
const control = 'flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#ddc89f] bg-[#faf3e2] px-2 text-xs font-bold text-[#624a29] enabled:hover:border-[#6b5428] disabled:opacity-40 aria-pressed:border-[#236b60] aria-pressed:bg-[#236b60] aria-pressed:text-white @lg:text-sm';
const segment = 'flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-black whitespace-nowrap text-[#6b5428] hover:bg-black/5 aria-pressed:bg-[#1a1a1a] aria-pressed:text-white @lg:px-4 @lg:text-sm';
const dataUri = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

function Picker({ label, value, change, children }) {
  return (
    <label className="relative flex min-w-0 flex-1">
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}
        className="min-h-10 w-full min-w-0 cursor-pointer appearance-none rounded-xl border border-[#ddc89f] bg-[#faf3e2] pr-6 pl-2.5 text-xs font-bold text-[#624a29] @lg:text-sm">
        {children}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[#624a29]" />
    </label>
  );
}

function FoldControls({ amount, change }) {
  const frame = useRef(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function pause() {
    cancelAnimationFrame(frame.current);
    setPlaying(false);
  }
  function play() {
    if (playing) return pause();
    const start = performance.now(), end = amount === 100 ? 0 : 100;
    setPlaying(true);
    function advance(now) {
      const t = Math.min(1, Math.max(0, now - start) / Math.max(360, Math.abs(end - amount) * 14));
      change(Math.round(amount + (end - amount) * t * t * (3 - 2 * t)));
      if (t < 1) frame.current = requestAnimationFrame(advance);
      else setPlaying(false);
    }
    frame.current = requestAnimationFrame(advance);
  }
  return (
    <div className="flex items-center gap-2 text-xs font-bold text-[#624a29] @lg:gap-3 @lg:text-sm">
      <button type="button" onClick={play} className="flex min-h-10 items-center gap-1.5 rounded-xl bg-[#236b60] px-3 font-black text-white hover:bg-[#18554b] @lg:px-5">
        {playing ? <Pause size={15} /> : <Play size={15} />}{playing ? '暂停' : amount === 100 ? '展开' : '折叠'}
      </button>
      <span className="hidden @lg:inline">折叠进度</span>
      <input type="range" aria-label="折叠进度" min="0" max="100" value={amount}
        onChange={(e) => { pause(); change(e.target.valueAsNumber); }}
        className="h-8 min-w-0 flex-1 cursor-pointer touch-pan-y accent-[#236b60]" />
      <span className="w-13 rounded-lg bg-[#f2e4c4] py-1.5 text-center tabular-nums">{amount}%</span>
    </div>
  );
}

function Editor({ cube, selected, select, edit }) {
  const { type, rotation } = cube.faces.find((f) => f.id === selected).pattern;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[#ddc89f] pt-3">
      <div role="group" aria-label="选择图案面" className="flex w-full items-center justify-between gap-0.5 @4xl:w-auto">
        {cube.faces.map(({ id }, i) => (
          <button key={id} type="button" aria-pressed={id === selected} aria-label={`编辑面 ${id}`} onClick={() => select(id)}
            className="grid size-10 place-items-center rounded-xl border border-transparent hover:bg-black/5 aria-pressed:border-[#1a1a1a]">
            <span className="grid size-7 place-items-center rounded-lg text-sm font-black" style={{ background: FACE_COLORS[i] }}>{id}</span>
          </button>
        ))}
      </div>
      <div className="flex min-w-52 flex-1 items-center gap-2">
        <Picker label="面图案" value={type} change={(next) => edit({ type: next, rotation })}>
          {Object.entries(marks).map(([id, name]) => <option key={id} value={id}>{selected} · {name}</option>)}
        </Picker>
        <button type="button" className={control + ' w-21'} aria-label="图案顺时针旋转 90°" title="顺时针旋转 90°"
          onClick={() => edit({ type, rotation: (rotation + 1) % 4 })}>
          <RotateCw size={15} />{rotation * 90}°
        </button>
      </div>
    </div>
  );
}

function Relations({ cube, highlight, change }) {
  const { pair, edge } = highlight;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#624a29] @lg:text-sm">
      <div className="flex w-full items-center justify-between gap-1 @4xl:w-auto @4xl:gap-2">
        相对面
        {cube.oppositePairs.map((faces) => (
          <button key={faces[0]} type="button" className={control} aria-pressed={faces === pair}
            onClick={() => change(pair === faces ? {} : { pair: faces })}>{faces.join(' ↔ ')}</button>
        ))}
      </div>
      <div className="flex min-w-52 flex-1 items-center gap-2">
        公共边
        <Picker label="公共边" value={cube.sharedEdges.indexOf(edge)} change={(i) => change({ edge: cube.sharedEdges[i] })}>
          <option value="-1">选择一条棱</option>
          {cube.sharedEdges.map(({ a, edgeA, b, edgeB }, i) =>
            <option key={a + b} value={i}>{a} {directions[edgeA]}边 · {b} {directions[edgeB]}边</option>)}
        </Picker>
      </div>
    </div>
  );
}

function RollControls({ trace, change, active }) {
  useEffect(() => {
    if (!active) return;
    const keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    function handle(e) {
      if (!Object.hasOwn(keys, e.key) || e.altKey || e.ctrlKey || e.metaKey ||
        e.target.closest('input,select,textarea,[contenteditable]')) return;
      e.preventDefault();
      change((list) => [...list, keys[e.key]]);
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [active, change]);
  const step = trace.at(-1);
  return (
    <>
      <div role="status" aria-label="当前朝向" className="grid grid-cols-3 gap-2 text-sm font-bold text-[#624a29]">
        {[['顶面', step.top], ['底面', step.bottom], ['前面', step.front]].map(([name, id]) => (
          <div key={name} className="flex items-center justify-center gap-2 rounded-xl bg-[#faf3e2] py-2">
            {name}<span style={{ background: FACE_COLORS['ABCDEF'.indexOf(id)] }} className="grid size-7 place-items-center rounded-lg font-black text-[#1a1a1a]">{id}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 @lg:gap-3">
        <button type="button" className={control} disabled={trace.length === 1} onClick={() => change((list) => list.slice(0, -1))}>
          <Undo2 size={15} />撤销
        </button>
        <div role="group" aria-label="翻滚方向" className="grid grid-cols-3 gap-1.5">
          {Object.entries(moves).map(([move, [name, Icon]]) => (
            <button key={move} type="button" aria-label={`向${name}翻滚`} title={`向${name}翻滚`}
              className={`flex h-11 w-12 items-center justify-center rounded-xl bg-[#236b60] text-white hover:bg-[#18554b] active:scale-95 @lg:w-17 ${move === 'up' ? 'col-start-2' : move === 'left' ? 'col-start-1' : ''}`}
              onClick={() => change((list) => [...list, move])}><Icon size={21} /></button>
          ))}
        </div>
        <button type="button" className={control} disabled={trace.length === 1} onClick={() => change([])}><RotateCcw size={15} />重置</button>
      </div>
    </>
  );
}

function Trace({ trace }) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-bold text-[#624a29]">翻滚记录 · 顶面</h4>
      <ol aria-label="翻滚记录" className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto text-xs font-bold">
        {trace.map(({ move, top }, i) => {
          const Icon = moves[move]?.[1];
          return (
            <li key={i} className="flex min-h-8 items-center gap-1 rounded-lg bg-[#f2e4c4] px-2 last:bg-[#236b60] last:text-white">
              {i}{Icon ? <Icon size={14} /> : ' 起点 '}{top}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Diagrams({ cube, trace, highlight }) {
  const [mode, setMode] = useState('color');
  const pictures = useMemo(() => trace ? [
    ['翻滚路径', renderRollSvg(trace, mode)],
  ] : [
    ['平面展开图', renderNetSvg(cube, mode, highlight)],
    ['折叠效果', renderCubeSvg(cube, mode, highlight)],
  ], [cube, trace, highlight, mode]);
  const { pair, edge } = highlight;
  const hint = trace ? '方向键也能翻滚。向上滚向远处，向下滚向前面。试试右、下、左、上，回到起点后顶面变了吗？'
    : pair ? `${pair[0]} 和 ${pair[1]} 折好后背对背，观察纸盒的一个顶点时，只能看到其中一面。`
      : edge ? `沿展开图辨认方向。把 ${edge.a} 的${directions[edge.edgeA]}边与 ${edge.b} 的${directions[edge.edgeB]}边对齐，再看两端各连着哪个面。`
        : '印有图案的一面朝外。选一对相对面或一条公共边，拖动滑杆观察它们的位置。';
  return (
    <section aria-label="翻滚展开图解" className={card + ' flex flex-col'}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-sm font-black">
          {trace ? <><Route size={17} />路线追踪</> : <><Box size={17} />展开对照</>}
        </h3>
        <div className="flex rounded-xl bg-black/5 p-0.5">
          {[['color', '彩色'], ['exam', '黑白线稿']].map(([id, name]) => (
            <button key={id} type="button" onClick={() => setMode(id)} aria-pressed={mode === id}
              className="min-h-9 rounded-xl px-3 text-xs font-black text-[#6b5428] hover:bg-black/5 aria-pressed:bg-[#1a1a1a] aria-pressed:text-white">
              {name}
            </button>
          ))}
        </div>
      </div>
      {pictures.map(([name, body]) => (
        <figure key={name} className={`flex flex-1 flex-col items-center gap-1 rounded-xl px-2 py-3 text-xs font-bold text-[#624a29] ${mode === 'exam' ? 'border border-[#ddc89f]' : 'bg-[#faf3e2]'}`}>
          <div className="relative min-h-36 w-full flex-1 @lg:min-h-40">
            <img className="absolute inset-0 size-full object-contain" src={dataUri(body)} alt={name} />
          </div>
          <figcaption>{trace ? '格内数字表示步数 · 0 为起点' : name}</figcaption>
        </figure>
      ))}
      {trace && <Trace trace={trace} />}
      <div className="flex gap-2 border-t border-[#ddc89f] pt-3 text-xs leading-relaxed text-[#6b5428] @lg:text-sm">
        <Lightbulb size={17} className="mt-0.5 shrink-0" /><p>{hint}</p>
      </div>
    </section>
  );
}

export default function Unfold({ active }) {
  const [rolling, setRolling] = useState(false);
  const [netId, setNet] = useState(STANDARD_NETS[0].id);
  const [patterns, setPatterns] = useState(UNFOLD_PRESETS[0].patterns);
  const [amount, setAmount] = useState(35);
  const [selected, setSelected] = useState('C');
  const [highlight, setHighlight] = useState({});
  const [history, setHistory] = useState([]);
  const cube = useMemo(() => unfoldModel({ netId, patterns }), [netId, patterns]);
  const trace = useMemo(() => rolling ? rollCube(cube, history) : null, [cube, rolling, history]);
  const preset = UNFOLD_PRESETS.find((p) => p.patterns === patterns);
  function select(id) {
    setSelected(id);
    setHighlight({});
  }
  function load(id, next) {
    setPatterns(next);
    setNet(id);
    setHistory([]);
    setHighlight({});
  }

  return (
    <div className="grid gap-3 @min-[860px]:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)] @min-[860px]:gap-4">
      <section aria-label="翻滚展开操作" className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="实验模式" className="flex w-full rounded-xl bg-[#f2e4c4] p-1 @4xl:w-auto">
            <button type="button" className={segment} aria-pressed={!rolling} onClick={() => setRolling(false)}>
              <FoldHorizontal size={16} />折拆纸盒
            </button>
            <button type="button" className={segment} aria-pressed={rolling} onClick={() => setRolling(true)}>
              <Dices size={16} />六面体翻滚
            </button>
          </div>
          <div className="flex min-w-60 flex-1 items-center gap-2">
            <Layers className="hidden text-[#796b52] @lg:block" size={17} />
            <Picker label="标准展开图" value={netId} change={(id) => load(id, patterns)}>
              {groups.map((g) => (
                <optgroup label={g} key={g}>
                  {STANDARD_NETS.filter((n) => n.group === g).map(({ id }) =>
                    <option key={id} value={id}>{g} · {id.at(-1).toUpperCase()}</option>)}
                </optgroup>
              ))}
            </Picker>
            <Picker label="图案预设" value={preset?.name ?? ''} change={(name) => load(netId, UNFOLD_PRESETS.find((p) => p.name === name).patterns)}>
              {!preset && <option value="" disabled>自定义</option>}
              {UNFOLD_PRESETS.map(({ name }) => <option key={name}>{name}</option>)}
            </Picker>
          </div>
        </div>
        {rolling ? (
          <>
            <UnfoldCanvas cube={cube} trace={trace} />
            <RollControls trace={trace} change={setHistory} active={active} />
          </>
        ) : (
          <>
            <UnfoldCanvas cube={cube} amount={amount / 100} highlight={highlight} select={select}
              selected={highlight.edge || highlight.pair ? null : selected} />
            <FoldControls amount={amount} change={setAmount} />
            <Editor cube={cube} selected={selected} select={select} edit={(pattern) => load(netId, { ...patterns, [selected]: pattern })} />
            <Relations cube={cube} highlight={highlight} change={setHighlight} />
          </>
        )}
      </section>
      <Diagrams cube={cube} trace={trace} highlight={highlight} />
    </div>
  );
}
