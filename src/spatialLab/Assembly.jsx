import { useMemo, useState } from 'react';
import {
  Box, ChevronDown, Expand, Lightbulb, LockKeyhole, Minus, Plus, Puzzle, RotateCcw, RotateCw, Undo2,
} from 'lucide-react';
import {
  assemblyViews, quarterTurn, renderAssemblySvg, solveAssembly, validatePlacement,
} from './kernel/index.js';
import { ASSEMBLY_PRESETS } from './assemblyPresets.js';
import AssemblyCanvas from './AssemblyCanvas.jsx';
import { AXES } from './drawAssembly.js';

const control = 'flex min-h-10 items-center justify-center gap-1 rounded-xl border border-[#ddc89f] bg-[#faf3e2] text-xs font-black text-[#624a29] enabled:hover:border-[#6b5428] disabled:opacity-45 @lg:gap-2 @lg:text-sm';
const locked = (puzzle, id) => puzzle.fixed.some((p) => p.pieceId === id);
const start = (puzzle, id) => puzzle.placements.find((p) => p.pieceId === id) ??
  { pieceId: id, rotationIndex: 0, offset: [0, 0, 0] };

function Diagrams({ puzzle, validation }) {
  const [mode, setMode] = useState('color');
  const pictures = useMemo(() => {
    const views = assemblyViews({ ...puzzle, validation });
    return Object.fromEntries(Object.entries(views).map(([name, view]) =>
      [name, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderAssemblySvg(view, mode))]));
  }, [puzzle, validation, mode]);
  const card = `flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-xs font-bold text-[#624a29] ${
    mode === 'exam' ? 'bg-[#fff]' : 'bg-[#faf3e2]'
  }`;
  return (
    <section aria-label="拼合图解" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[#ddc89f] bg-white p-3 @lg:gap-4 @lg:p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-sm font-black"><Box size={17} />拼合图解</h3>
        <div className="rounded-xl bg-black/5 p-0.5">
          {[['color', '彩色'], ['exam', '黑白线稿']].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}
              className="min-h-9 rounded-xl px-3 text-xs font-black text-[#6b5428] hover:bg-black/5 aria-pressed:bg-[#1a1a1a] aria-pressed:text-white">
              {label}
            </button>
          ))}
        </div>
      </div>
      <figure className={`${card} flex-[1.5]`}>
        <div className="relative min-h-32 w-full flex-1 @lg:min-h-40">
          <img alt="目标立体" src={pictures.target} className="absolute inset-0 size-full object-contain" />
        </div>
        <figcaption>目标立体 · {puzzle.target.length} 格</figcaption>
      </figure>
      <div className="flex gap-2">
        {puzzle.pieces.map(({ id, voxels }) => (
          <figure key={id} className={`${card} flex-1`}>
            <img className="h-16 w-full object-contain @lg:h-20" alt={`部件 ${id}`} src={pictures[`piece-${id}`]} />
            <figcaption>{id} · {voxels.length} 格</figcaption>
          </figure>
        ))}
      </div>
      <div className="grid flex-1 grid-cols-2 gap-2">
        {[['assembled', '当前拼合'], ['exploded', '拆解图']].map(([id, label]) => (
          <figure className={card} key={id}>
            <div className="relative min-h-24 w-full flex-1 @lg:min-h-28">
              <img className="absolute inset-0 size-full object-contain" alt={label} src={pictures[id]} />
            </div>
            <figcaption>{label}</figcaption>
          </figure>
        ))}
      </div>
      <div className="flex gap-2 border-t border-[#ddc89f] pt-3 text-xs leading-relaxed text-[#6b5428] @lg:text-sm">
        <Lightbulb size={17} className="mt-0.5 shrink-0" />
        <p>{puzzle.hint}</p>
      </div>
    </section>
  );
}

function Manipulator({ puzzle, selected, placements, select, change }) {
  const pose = placements.find((p) => p.pieceId === selected);
  function move(axis, direction) {
    const offset = pose.offset.map((n, i) => i === axis ? n + direction : n);
    change({ ...pose, offset });
  }
  return (
    <div className="space-y-2 border-t border-[#ddc89f] pt-2.5 text-xs font-bold text-[#624a29] @lg:space-y-3 @lg:pt-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div role="group" aria-label="选择部件" className="flex gap-1 @lg:gap-1.5">
          {puzzle.pieces.map(({ id, color }) => {
            const fixed = locked(puzzle, id);
            const absent = !fixed && !placements.some((p) => p.pieceId === id);
            const title = `${fixed ? '固定' : absent ? '放入' : '选择'}部件 ${id}`;
            return (
              <button key={id} type="button" aria-pressed={id === selected && !absent} aria-label={title} title={title}
                disabled={fixed} onClick={() => select(id)}
                className="flex min-h-10 min-w-10 items-center justify-center gap-0.5 rounded-xl border border-transparent px-1 enabled:hover:bg-black/5 disabled:opacity-70 aria-pressed:border-[#1a1a1a] aria-pressed:bg-white/70">
                {fixed ? <LockKeyhole size={13} /> : absent ? <Plus size={14} /> : null}
                <span className="grid size-7 place-items-center rounded-lg text-sm font-black text-[#1a1a1a]" style={{ background: color }}>{id}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1 @lg:gap-2">
          {pose ? (
            <>
              <span aria-label="部件位置" className="mr-1 tabular-nums">{selected} ({pose.offset.join(', ')})</span>
              <button type="button" aria-label="重置部件" title="重置部件" onClick={() => change(start(puzzle, selected))}
                className="flex min-h-10 min-w-9 items-center justify-center gap-1 rounded-xl hover:bg-black/5 @lg:px-2">
                <Undo2 size={15} /><span className="hidden @lg:inline">复位</span>
              </button>
              <button type="button" onClick={() => change(null)} className="min-h-10 rounded-xl px-1.5 hover:bg-black/5 @lg:px-2">取出</button>
            </>
          ) : <span>点 ＋ 放入部件</span>}
        </div>
      </div>
      <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] items-center gap-x-1.5 gap-y-2 @lg:gap-x-3">
        <span>旋转 90°</span>
        {AXES.map(({ name, color }) => (
          <button key={name} type="button" disabled={!pose} className={control} aria-label={`绕 ${name} 轴旋转 90°`}
            onClick={() => change({ ...pose, rotationIndex: quarterTurn(pose.rotationIndex, name) })}>
            <RotateCw size={15} style={{ color }} />{name} 轴
          </button>
        ))}
        <span>平移 1 格</span>
        {AXES.map(({ name, color, direction }, i) => (
          <div key={name} className="grid grid-cols-2 divide-x divide-[#ddc89f] overflow-hidden rounded-xl border border-[#ddc89f] bg-[#faf3e2]">
            {[-1, 1].map((sign) => (
              <button key={sign} type="button" disabled={!pose} aria-label={`${sign < 0 ? '−' : '+'}${name}`}
                onClick={() => move(i, sign)} style={{ color }}
                className="flex min-h-10 items-center justify-center text-sm font-black enabled:hover:bg-black/5 disabled:opacity-45">
                {sign < 0 ? <Minus size={13} /> : <Plus size={13} />}{name}
                {sign > 0 && <span className="ml-1 hidden text-xs @lg:inline">{direction}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Workbench({ puzzle, load }) {
  const [placements, setPlacements] = useState(puzzle.placements);
  const [selected, setSelected] = useState(puzzle.pieces.find(({ id }) => !locked(puzzle, id)).id);
  const [amount, setAmount] = useState(0);
  const [impossible, setImpossible] = useState(false);
  const validation = useMemo(() => validatePlacement({ ...puzzle, placements }), [puzzle, placements]);

  function change(pose) {
    const rest = placements.filter((p) => p.pieceId !== (pose?.pieceId ?? selected));
    setPlacements(pose ? [...rest, pose] : rest);
    if (!pose && rest.length + puzzle.fixed.length < 2) setAmount(0);
    setImpossible(false);
  }
  function select(id) {
    if (locked(puzzle, id)) return;
    setSelected(id);
    if (!placements.some((p) => p.pieceId === id)) change(start(puzzle, id));
  }
  function solve() {
    const request = { ...puzzle, maxSolutions: 1 };
    // 能续拼就保留已摆的部件，否则只锁定题设给出的固定块。
    const solution = solveAssembly({ ...request, fixed: [...puzzle.fixed, ...placements] })[0]
      ?? solveAssembly(request)[0];
    setAmount(0);
    setImpossible(!solution);
    if (solution) setPlacements(solution.filter(({ pieceId }) => !locked(puzzle, pieceId)));
  }

  return (
    <div className="grid gap-3 @min-[860px]:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)] @min-[860px]:gap-4">
      <section aria-label="拼合操作" className="min-w-0 space-y-2 rounded-2xl border border-[#ddc89f] bg-white p-3 @lg:space-y-3 @lg:p-4">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <label className="relative flex max-w-full items-center gap-2 text-sm font-black">
            <span className="hidden @lg:inline">经典拼合</span>
            <select aria-label="拼合预设" value={puzzle.name} onChange={(e) => load(ASSEMBLY_PRESETS.find((p) => p.name === e.target.value))}
              className="min-h-10 max-w-full cursor-pointer appearance-none rounded-xl border border-[#ddc89f] bg-[#faf3e2] pr-7 pl-2 text-xs font-bold @lg:pl-3 @lg:text-sm">
              {ASSEMBLY_PRESETS.map(({ name }) => <option key={name}>{name}</option>)}
            </select>
            <ChevronDown size={15} className="pointer-events-none absolute right-2" />
          </label>
          <div className="flex items-center gap-1 @lg:gap-2">
            <button type="button" aria-label="重置拼图" title="重置拼图" onClick={() => load(puzzle)}
              className="flex min-h-10 items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold text-[#624a29] hover:bg-black/5">
              <RotateCcw size={16} /><span className="hidden @lg:inline">重置拼图</span>
            </button>
            <button type="button" onClick={solve}
              className="flex min-h-10 items-center gap-1.5 rounded-xl bg-[#236b60] px-3 text-xs font-black text-[#fff] hover:bg-[#18554b] @lg:px-4 @lg:text-sm">
              <Puzzle size={16} />一键拼合
            </button>
          </div>
        </div>
        <AssemblyCanvas target={puzzle.target} validation={validation} selected={selected} select={select} amount={amount / 100} impossible={impossible} />
        <label className="flex items-center gap-2 text-xs font-bold text-[#624a29] @lg:gap-3 @lg:text-sm">
          <Expand size={16} />爆炸拆解
          <input aria-label="爆炸拆解" type="range" min="0" max="100" step="1" value={amount}
            disabled={validation.perPiece.length < 2}
            className="h-8 min-w-0 flex-1 cursor-pointer touch-pan-y accent-[#236b60] disabled:cursor-default disabled:opacity-50"
            onChange={(e) => setAmount(e.target.valueAsNumber)} />
          <span className="w-14 rounded-lg bg-[#e8d5b0] py-1.5 text-center text-xs tabular-nums">{amount}%</span>
        </label>
        <Manipulator puzzle={puzzle} placements={placements} selected={selected} select={select} change={change} />
      </section>
      <Diagrams puzzle={puzzle} validation={validation} />
    </div>
  );
}

export default function Assembly() {
  const [{ puzzle, version }, setPuzzle] = useState({ puzzle: ASSEMBLY_PRESETS[0], version: 0 });
  return <Workbench key={version} puzzle={puzzle} load={(next) => setPuzzle({ puzzle: next, version: version + 1 })} />;
}
