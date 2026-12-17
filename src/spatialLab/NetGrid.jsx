import { useState } from 'react';
import { CircleAlert, CircleCheck, Grid2X2, Plus, Undo2 } from 'lucide-react';
import { FACE_COLORS } from './kernel/unfoldSvg.js';

// 固定纸面原点，移动后不重新居中，方便在原位置移回。标准图纸最宽 5 格。
const grid = Array.from({ length: 36 }, (_, i) => ({ x: i % 6 - 1, y: Math.floor(i / 6) - 1 }));

export default function NetGrid({ cells, classification, change, reset }) {
  // 布局的起点只由网格选定，点选图案或旋转模型都不会触发交换。
  const [source, setSource] = useState(null);
  const { valid, group, netId, chineseReason } = classification;

  function place(x, y, target) {
    if (!source) return setSource(target);
    setSource(null);
    if (source === target) return;
    change(cells.map((cell) => {
      if (cell === source) return { ...cell, x, y };
      if (cell === target) return { ...cell, x: source.x, y: source.y };
      return cell;
    }));
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[#ddc89f] bg-[#faf3e2] p-2.5 text-xs font-bold text-[#624a29]">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-sm font-black text-[#1a1a1a]"><Grid2X2 size={16} />面块布局</h4>
        <button type="button" className="flex min-h-8 items-center gap-1 rounded-lg px-2 hover:bg-black/5"
          onClick={() => { setSource(null); reset(); }}><Undo2 size={14} />还原布局</button>
      </div>
      <div role="group" aria-label="自由编辑网格" className="mx-auto grid w-full max-w-72 grid-cols-6 gap-1 select-none">
        {grid.map(({ x, y }) => {
          const index = cells.findIndex((c) => c.x === x && c.y === y);
          const cell = cells[index];
          return (
            <button key={x + ',' + y} type="button" disabled={!source && !cell}
              aria-label={cell ? '布局面 ' + cell.id : `空格 ${y + 2} 行 ${x + 2} 列`}
              aria-pressed={cell ? cell === source : undefined}
              onClick={() => place(x, y, cell)}
              style={{ backgroundColor: FACE_COLORS[index] }}
              className="grid aspect-square touch-manipulation place-items-center rounded-lg border border-[#ddc89f] bg-white/60 text-base font-black text-[#1a1a1a] enabled:cursor-pointer enabled:hover:border-[#236b60] enabled:active:scale-95 aria-pressed:border-[#1a1a1a] aria-pressed:ring-2 aria-pressed:ring-[#1a1a1a]">
              {cell ? cell.id : source && <Plus size={14} className="text-[#947748]" />}
            </button>
          );
        })}
      </div>
      <p className="my-auto text-center">{source ? `已选 ${source.id} 面` : '先选面'} · 点空格移动，点另一面交换</p>
      <p role="status" aria-label="展开图校验" className={`flex min-h-8 items-center justify-center gap-1 rounded-lg px-1 ${valid ? 'bg-[#236b60]/10 text-[#18554b]' : 'bg-[#a43d28]/10 text-[#91311f]'}`}>
        {valid ? <><CircleCheck size={15} />可折叠 · {group} · {netId.at(-1)}</>
          : <><CircleAlert size={15} className="shrink-0" />{chineseReason}</>}
      </p>
    </div>
  );
}
