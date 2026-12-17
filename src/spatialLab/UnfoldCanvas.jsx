import { useLayoutEffect, useRef } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { OrthographicCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { drawUnfold } from './drawUnfold.js';

function mount(canvas, rolling) {
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.rotateSpeed = 0.7;
  controls.minZoom = 0.6;
  controls.maxZoom = 2.5;
  if (rolling) controls.maxPolarAngle = Math.PI * 0.45;
  let state, frame, pick, press, start;
  function draw(now) {
    frame = null;
    const t = start == null ? 1 : Math.min(1, Math.max(0, now - start) / 280);
    pick = drawUnfold(canvas, camera, state, t * t * (3 - 2 * t));
    if (t < 1) invalidate();
  }
  function invalidate() {
    frame ??= requestAnimationFrame(draw);
  }
  function reset() {
    if (rolling) camera.position.set(0.7, 1.35, 1.6);
    else camera.position.set(0.68, 0.68, 1.35);
    camera.position.setLength(12);
    camera.zoom = 1;
    controls.update();
    invalidate();
  }
  controls.addEventListener('change', invalidate);
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  const events = new AbortController();
  const on = (type, fn) => canvas.addEventListener(type, fn, { signal: events.signal });
  const moved = (e) => Math.hypot(press.clientX - e.clientX, press.clientY - e.clientY) > 5;
  on('pointerdown', (e) => { press = e.isPrimary && e.button === 0 ? e : null; });
  on('pointermove', (e) => { if (press && moved(e)) press = null; });
  on('pointercancel', () => { press = null; });
  on('pointerup', (e) => {
    if (!state.select || press?.pointerId !== e.pointerId || moved(e)) return;
    press = null;
    const rect = canvas.getBoundingClientRect();
    const id = pick?.(e.clientX - rect.left, e.clientY - rect.top);
    if (id) state.select(id);
  });
  reset();
  return {
    update(next) {
      if (next.trace !== state?.trace) {
        start = next.trace?.length === state?.trace?.length + 1 ? performance.now() : null;
      }
      state = next;
      invalidate();
    },
    reset,
    zoom(factor) {
      camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * factor));
      invalidate();
    },
    dispose() {
      events.abort();
      observer.disconnect();
      controls.removeEventListener('change', invalidate);
      controls.dispose();
      cancelAnimationFrame(frame);
    },
  };
}

export default function UnfoldCanvas({ cube, amount, selected, select, highlight, trace }) {
  const canvas = useRef(null), viewer = useRef(null);
  const rolling = Boolean(trace);
  useLayoutEffect(() => {
    const scene = mount(canvas.current, rolling);
    viewer.current = scene;
    return () => scene.dispose();
  }, [rolling]);
  useLayoutEffect(() => {
    viewer.current.update({ cube, amount, selected, select, highlight, trace });
  }, [cube, amount, selected, select, highlight, trace]);
  const current = trace?.at(-1);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#ddc89f] bg-[#fcf6e8] select-none"
      style={rolling ? undefined : { backgroundImage: 'radial-gradient(#ddc89f88 0.8px, transparent 0.8px)', backgroundSize: '18px 18px' }}>
      <canvas ref={canvas} aria-label={rolling ? '三维翻滚网格' : '三维折纸盒，点选面，拖动旋转'}
        className="block h-[clamp(224px,29dvh,320px)] w-full cursor-grab touch-none active:cursor-grabbing @lg:h-[clamp(310px,39dvh,450px)]" />
      <span className="pointer-events-none absolute top-2 left-2 rounded-lg bg-[#f2e4c4] px-2.5 py-1.5 text-xs font-bold text-[#604727] tabular-nums">
        {rolling ? `第 ${trace.length - 1} 步 · (${current.gx}, ${current.gz})` : `固定面 ${cube.root} · 折角 ${Math.round(amount * 90)}°`}
      </span>
      <div role="group" aria-label="相机控制" className="absolute top-1.5 right-1.5 flex rounded-xl bg-[#fffaf0]/95 text-[#6b5428]">
        {[['缩小', Minus, 0.8], ['放大', Plus, 1.25], ['重置相机', RotateCcw]].map(([name, Icon, factor]) => (
          <button type="button" key={name} aria-label={name} title={name} className="grid size-9 place-items-center rounded-xl hover:bg-black/5"
            onClick={() => factor ? viewer.current.zoom(factor) : viewer.current.reset()}><Icon size={16} /></button>
        ))}
      </div>
      <p className="pointer-events-none absolute right-2 bottom-1.5 rounded-lg bg-[#fcf6e8]/90 px-1.5 py-1 text-[11px] font-semibold text-[#796b52] @lg:text-xs">
        {rolling ? '拖动旋转 · 滚轮或双指缩放' : '点选面 · 拖动旋转 · 双指缩放'}
      </p>
    </div>
  );
}
