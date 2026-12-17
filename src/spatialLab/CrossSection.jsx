import { useMemo, useState } from 'react';
import { ChevronDown, Layers2, Lightbulb, SlidersHorizontal } from 'lucide-react';
import { renderSectionSvg, sectionModel } from './kernel/index.js';
import SectionCanvas from './SectionCanvas.jsx';
import { SECTION_PRESETS, SOLIDS } from './sectionPresets.js';

const ICONS = {
  cube: ['M12 2 22 7 22 17 12 22 2 17 2 7Z', 'M2 7 12 12 22 7M12 12V22'],
  cuboid: ['M8 4 23 8 23 17 16 21 1 17 1 8Z', 'M1 8 16 12 23 8M16 12V21'],
  triangularPrism: ['M2 7 15 3 22 9 22 20 2 18Z', 'M2 7 22 9'],
  tetrahedron: ['M9 2 22 17 6 22 2 15Z', 'M9 2 6 22'],
  squarePyramid: ['M12 2 23 16 14 22 1 17Z', 'M12 2 14 22'],
  cylinder: ['M3 6C3 1 21 1 21 6V18C21 23 3 23 3 18Z', 'M3 6C3 11 21 11 21 6'],
  cone: ['M12 2 22 17C22 23 2 23 2 17Z', 'M2 17C2 12 22 12 22 17'],
  frustum: ['M6 5C6 1 18 1 18 5L22 17C22 23 2 23 2 17Z', 'M6 5C6 9 18 9 18 5M2 17C2 12 22 12 22 17'],
};

function SolidPicker({ type, select }) {
  return (
    <div role="group" aria-label="选择立体" className="grid grid-cols-4 gap-1.5 @min-[860px]:grid-cols-8 @lg:gap-2">
      {SOLIDS.map(({ name, solid }) => (
        <button key={solid.type} type="button" aria-pressed={type === solid.type}
          onClick={() => select(SECTION_PRESETS.find((p) => p.solid === solid))}
          className="flex min-h-11 items-center justify-center gap-1 rounded-xl border border-[#ddc89f] bg-white/60 px-0.5 text-[11px] font-bold text-[#624a29] hover:border-[#6b5428] aria-pressed:border-[#1a1a1a] aria-pressed:bg-[#f2e4c4] aria-pressed:text-[#1a1a1a] aria-pressed:ring-1 aria-pressed:ring-[#1a1a1a] aria-pressed:ring-inset @lg:min-h-13 @lg:gap-2 @lg:text-sm">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 @lg:size-6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <path d={ICONS[solid.type][0]} fill={type === solid.type ? '#e4a465' : '#e8d5b0'} />
            <path d={ICONS[solid.type][1]} fill="none" />
          </svg>
          {name}
        </button>
      ))}
    </div>
  );
}

function PlaneControls({ value, update }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-sm font-black"><SlidersHorizontal size={16} />截平面</h3>
        <div role="group" aria-label="快捷切法" className="flex gap-1">
          {[['水平切', 0, 0], ['正面切', 90, 0], ['侧面切', 90, 270]].map(([label, tilt, yaw]) => (
            <button key={label} type="button" onClick={() => update({ tilt, yaw, offset: 0 })}
              className="min-h-9 rounded-xl border border-[#ddc89f] bg-[#faf3e2] px-2 text-xs font-bold text-[#624a29] hover:border-[#6b5428] @lg:px-3">
              {label}
            </button>
          ))}
        </div>
      </div>
      {[
        ['tilt', '倾角', 0, 90, 0.1],
        ['yaw', '方位角', 0, 360, 0.1],
        ['offset', '偏移量', -2, 2, 0.01],
      ].map(([id, label, min, max, step]) => (
        <label key={id} className="flex min-h-8 items-center gap-2 text-xs font-bold text-[#624a29]">
          <span className="w-12">{label}</span>
          <input aria-label={label} type="range" min={min} max={max} step={step} value={value[id]}
            onChange={(e) => update({ [id]: e.target.valueAsNumber })}
            className="h-8 min-w-0 flex-1 cursor-pointer touch-pan-y accent-[#236b60]" />
          <span className="w-14 rounded-lg bg-[#e8d5b0] py-1.5 text-center tabular-nums">
            {id === 'offset' ? value[id].toFixed(2) : +value[id].toFixed(1) + '°'}
          </span>
        </label>
      ))}
    </section>
  );
}

function SectionResult({ section }) {
  const [mode, setMode] = useState('color');
  const { classification, detail, metrics, hint, classicExamValid } = section;
  const src = useMemo(() => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSectionSvg(section, mode)), [section, mode]);
  const { vertexCount, edgeCount, curveCount, area } = metrics;
  return (
    <section aria-label="截面结果" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[#ddc89f] bg-white p-3 @lg:p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="flex items-center gap-1.5 text-sm font-black"><Layers2 size={17} />截面形状</h3>
        <div className="rounded-xl bg-black/5 p-0.5">
          {[['color', '彩色'], ['exam', '黑白线稿']].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}
              className="min-h-9 rounded-xl px-3 text-xs font-black text-[#6b5428] hover:bg-black/5 aria-pressed:bg-[#1a1a1a] aria-pressed:text-white">
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid flex-1 grid-cols-[1.15fr_1fr] items-center gap-3 @min-[860px]:grid-cols-1 @min-[860px]:grid-rows-[1fr_auto]">
        <div className={`relative min-h-32 self-stretch rounded-xl @lg:min-h-48 ${mode === 'color' ? 'bg-[#faf3e2]' : 'bg-[#fff]'}`}>
          <img className="absolute inset-0 size-full object-contain" alt={`截面图 · ${detail || classification}`} src={src} />
          {!area && <span className="absolute inset-0 grid place-items-center text-xs text-[#796b52]">无交面</span>}
        </div>
        <div aria-live="polite" className="space-y-2 text-xs font-semibold text-[#624a29] @lg:space-y-3 @lg:text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="rounded-lg bg-[#cbe5d9] px-2.5 py-1.5 text-sm text-[#184e46] @lg:text-base">{detail || classification}</strong>
            {area > 0 && !classicExamValid && <span>与表面重合</span>}
          </div>
          <p>{curveCount ? `${curveCount} 段曲线 · ${edgeCount} 条直边` : `${vertexCount} 个顶点 · ${edgeCount} 条边`}</p>
          <p className="tabular-nums">面积 {area > 0 ? '≈ ' + Number(area.toPrecision(4)) : '0'}</p>
        </div>
      </div>
      <div className="flex gap-2 border-t border-[#ddc89f] pt-3 text-xs leading-relaxed text-[#6b5428] @lg:text-sm">
        <Lightbulb size={17} className="mt-0.5 shrink-0" />
        <p>{hint}</p>
      </div>
    </section>
  );
}

export default function CrossSection() {
  const [value, select] = useState(SECTION_PRESETS[0]);
  const [sliced, setSliced] = useState(false);
  const { solid, yaw, tilt, offset, label } = value;
  const section = useMemo(() => sectionModel({
    solid, plane: { yaw, pitch: 90 - tilt, offset },
  }), [solid, yaw, tilt, offset]);
  const update = (changes) => select({ ...value, ...changes, label: '' });
  return (
    <div className="space-y-3 @lg:space-y-4">
      <SolidPicker type={solid.type} select={select} />
      <div className="grid gap-3 @min-[860px]:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)] @min-[860px]:gap-4">
        <div className="contents min-w-0 rounded-2xl border border-[#ddc89f] bg-white @min-[860px]:block @min-[860px]:space-y-3 @min-[860px]:p-4">
          <section className="min-w-0 space-y-2 @max-[860px]:rounded-2xl @max-[860px]:border @max-[860px]:border-[#ddc89f] @max-[860px]:bg-white @max-[860px]:p-3">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label className="relative flex max-w-full items-center gap-2 text-sm font-black">
                <span className="hidden @lg:inline">经典切法</span>
                <select aria-label="经典切法" value={label} onChange={(e) => select(SECTION_PRESETS.find((p) => p.label === e.target.value))}
                  className="min-h-10 max-w-full cursor-pointer appearance-none rounded-xl border border-[#ddc89f] bg-[#faf3e2] pr-7 pl-2 text-xs font-bold @lg:pl-3 @lg:text-sm">
                  <option value="" disabled>自定义截面</option>
                  {SECTION_PRESETS.map((p) => <option key={p.label}>{p.label}</option>)}
                </select>
                <ChevronDown size={15} className="pointer-events-none absolute right-2" />
              </label>
              <button type="button" role="switch" aria-checked={sliced} onClick={() => setSliced(!sliced)}
                className="flex min-h-10 items-center gap-1.5 text-xs font-bold @lg:text-sm">
                <span className={`flex w-9 rounded-full p-0.5 ${sliced ? 'justify-end bg-[#236b60]' : 'bg-[#bba782]'}`}>
                  <span className="size-4 rounded-full bg-white shadow-sm" />
                </span>
                剖开查看内部
              </button>
            </div>
            <SectionCanvas section={section} sliced={sliced} />
          </section>
          <div className="order-last @max-[860px]:rounded-2xl @max-[860px]:border @max-[860px]:border-[#ddc89f] @max-[860px]:bg-white @max-[860px]:p-3">
            <PlaneControls value={value} update={update} />
          </div>
        </div>
        <SectionResult section={section} />
      </div>
    </div>
  );
}
