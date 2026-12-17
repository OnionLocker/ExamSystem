import { useMemo, useReducer, useState } from 'react';
import { Boxes, Eraser, Grid2X2, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { axisLabel, projectModel, renderSvg, VIEWS } from './kernel/index.js';
import { edit, initialEditor, PARTS, PRESETS, SIZE } from './editor.js';
import VoxelCanvas from './VoxelCanvas.jsx';

const imageUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const thumbnails = PRESETS.map((preset) => imageUrl(renderSvg(projectModel(preset).front)));

function Toggle({ selected, children, onClick }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={`inline-flex min-h-9 items-center justify-center gap-1 rounded-xl px-2 text-xs font-black transition-colors @lg:px-2.5 ${
        selected ? 'bg-[#1a1a1a] text-white' : 'text-[#6b5428] hover:bg-black/5'
      }`}>
      {children}
    </button>
  );
}

function Projections({ blocks }) {
  const [mode, setMode] = useState('color');
  const views = useMemo(() => projectModel({ blocks }), [blocks]);
  const frame = Math.max(3, ...Object.values(views).flatMap(({ width, height }) => [width, height]));
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[#ddc89f] bg-white p-3 @lg:p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-2 text-sm font-black"><Grid2X2 size={17} />实时投影</h3>
        <div className="rounded-xl bg-black/5 p-0.5">
          <Toggle selected={mode === 'color'} onClick={() => setMode('color')}>彩色部件</Toggle>
          <Toggle selected={mode === 'exam'} onClick={() => setMode('exam')}>黑白线稿</Toggle>
        </div>
      </div>
      <div className="grid flex-1 grid-cols-3 gap-1.5 @lg:gap-3 @min-[860px]:grid-cols-1 @min-[860px]:grid-rows-3">
        {Object.entries(VIEWS).map(([id, { name, eye, right, up }]) => (
          <figure key={id} className={`flex flex-col items-center gap-2 rounded-xl px-1 py-3 @min-[860px]:flex-row @min-[860px]:px-4 ${
            mode === 'exam' ? 'bg-[#fff]' : 'bg-[#faf3e2]'
          }`}>
            <figcaption className="shrink-0 text-center @min-[860px]:text-left">
              <h4 className="text-sm font-black">{name}图</h4>
              <div className="mt-1 text-xs font-bold text-[#715b38]">从 {axisLabel(eye)} 看</div>
              <div className="mt-1 text-[10px] font-semibold text-[#796b52] @lg:text-xs">
                右 {axisLabel(right)} · 上 {axisLabel(up)}
              </div>
            </figcaption>
            <div className="relative min-h-20 w-full flex-1 self-stretch @lg:min-h-28 @min-[860px]:min-h-0">
              {blocks.length
                ? <img className="absolute inset-0 size-full object-contain" alt={`${name}图`}
                    src={imageUrl(renderSvg(views[id], mode, frame))} />
                : <span className="absolute inset-0 grid place-items-center text-xs text-[#8a7651]">空</span>}
            </div>
          </figure>
        ))}
      </div>
      <p className="text-center text-[11px] font-medium text-[#6b5428]">
        {mode === 'color' ? '同一视线上，只显示最靠近观察者的部件。' : '只描外轮廓和台阶边，省略共面拼缝。'}
      </p>
    </section>
  );
}

export default function ThreeViews() {
  const [{ past, current, future }, dispatch] = useReducer(edit, initialEditor);
  const [mode, setMode] = useState('add');
  const [part, setPart] = useState(PARTS[0]);
  const { blocks } = current;
  const actions = [
    { type: 'undo', label: '撤销', icon: Undo2, disabled: !past.length },
    { type: 'redo', label: '重做', icon: Redo2, disabled: !future.length },
    { type: 'clear', label: '清空', icon: Trash2, disabled: !blocks.length },
  ];
  return (
    <div className="grid gap-3 @min-[860px]:grid-cols-[minmax(0,1.8fr)_minmax(306px,1fr)] @min-[860px]:gap-4">
      <div className="contents min-w-0 rounded-2xl border border-[#ddc89f] bg-white @min-[860px]:block @min-[860px]:p-4">
        <section className="min-w-0 space-y-2 @max-[860px]:rounded-2xl @max-[860px]:border @max-[860px]:border-[#ddc89f] @max-[860px]:bg-white @max-[860px]:p-3 @lg:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="flex items-center gap-1.5 text-sm font-black">
              <Boxes size={18} />自由搭建
              <span aria-live="polite" className="rounded-lg bg-[#e8d5b0] px-2 py-1 text-xs tabular-nums text-[#6b5428]">{blocks.length} 块</span>
            </h3>
            <div className="flex">
              {actions.map(({ type, label, icon: Icon, disabled }) => (
                <button key={type} type="button" aria-label={label} title={label} disabled={disabled}
                  onClick={() => dispatch({ type })}
                  className="inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-xl text-xs font-bold enabled:hover:bg-black/5 disabled:opacity-30 @lg:px-2">
                  <Icon size={16} /><span className="hidden @lg:inline">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <VoxelCanvas blocks={blocks} mode={mode} part={part} dispatch={dispatch} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="rounded-xl bg-black/5 p-0.5">
              <Toggle selected={mode === 'add'} onClick={() => setMode('add')}><Plus size={15} />添加</Toggle>
              <Toggle selected={mode === 'remove'} onClick={() => setMode('remove')}><Eraser size={15} />删除</Toggle>
            </div>
            <div role="group" aria-label="部件颜色" className="flex items-center gap-0.5">
              <span className="mr-1 hidden text-xs font-bold text-[#6b5428] @lg:inline">部件</span>
              {PARTS.map((item) => (
                <button key={item.partId} type="button" title={`部件 ${item.partId} · ${item.name}`}
                  aria-label={`部件 ${item.partId} · ${item.name}`} aria-pressed={part === item}
                  onClick={() => { setPart(item); setMode('add'); }}
                  className="grid size-9 place-items-center rounded-full border-2 border-transparent transition-transform hover:scale-105 aria-pressed:border-[#1a1a1a]">
                  <span className="grid size-7 place-items-center rounded-full text-xs font-black" style={{ background: item.color }}>
                    {item.partId}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs leading-relaxed text-[#6b5428]">
            {mode === 'add' ? '点底板或方块表面添加，右键删除。' : '点方块删除，选择部件可切回添加。'}
            拖动旋转，滚轮或双指缩放。最多叠 {SIZE} 层。
          </p>
        </section>
        <div className="order-last grid grid-cols-2 gap-2 border-[#dfca9f] @lg:grid-cols-4 @min-[860px]:mt-3 @min-[860px]:border-t @min-[860px]:pt-3" role="group" aria-label="模型预设">
          {PRESETS.map((preset, i) => (
            <button key={preset.name} type="button" aria-pressed={current === preset}
              onClick={() => { dispatch({ type: 'load', preset }); setMode('add'); }}
              className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-[#dcc79e] bg-[#f8edd5] px-1 text-xs font-bold transition-colors hover:border-[#6b5428] aria-pressed:border-[#1a1a1a] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[#1a1a1a]">
              <img src={thumbnails[i]} className="size-6 object-contain" alt="" />{preset.name}
            </button>
          ))}
        </div>
      </div>
      <Projections blocks={blocks} />
    </div>
  );
}
