import { useLayoutEffect, useRef } from 'react';
import { Check, Minus, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { OrthographicCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { drawAssembly } from './drawAssembly.js';

function mount(canvas) {
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.rotateSpeed = 0.7;
  controls.minZoom = 0.5;
  controls.maxZoom = 3;
  let state, frame, pick, press;
  function draw() {
    frame = null;
    pick = drawAssembly(canvas, camera, state);
  }
  function invalidate() {
    frame ??= requestAnimationFrame(draw);
  }
  function reset() {
    camera.position.set(-1, 1, 1).setLength(12);
    camera.zoom = 1;
    controls.update();
    invalidate();
  }
  controls.addEventListener('change', invalidate);
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  const events = new AbortController();
  const listen = (name, fn) => canvas.addEventListener(name, fn, { signal: events.signal });
  const moved = (e) => Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 5;
  listen('pointerdown', (e) => { press = e.isPrimary && e.button === 0 ? e : null; });
  listen('pointercancel', () => { press = null; });
  listen('pointermove', (e) => {
    if (press && moved(e)) press = null;
  });
  listen('pointerup', (e) => {
    const tap = press && press.pointerId === e.pointerId && !moved(e);
    press = null;
    if (!tap) return;
    if (frame != null) {
      cancelAnimationFrame(frame);
      draw();
    }
    const rect = canvas.getBoundingClientRect();
    const id = pick([e.clientX - rect.left, e.clientY - rect.top]);
    if (id) state.select(id);
  });
  reset();
  return {
    update(next) {
      state = next;
      invalidate();
    },
    reset,
    zoom(factor) {
      camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * factor));
      invalidate();
    },
    dispose() {
      controls.removeEventListener('change', invalidate);
      controls.dispose();
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
    },
  };
}

function Status({ validation, impossible }) {
  const { complete, uncovered, collisions, outOfBounds } = validation;
  const errors = [];
  if (collisions.length) errors.push(`碰撞 ${collisions.length} 格`);
  if (outOfBounds.length) errors.push(`越界 ${outOfBounds.length} 格`);
  const warning = impossible || errors.length;
  return (
    <div role="status" className="pointer-events-none absolute top-2 left-2 space-y-1 text-xs font-black">
      <p className={`flex w-fit items-center gap-1 rounded-lg px-2.5 py-1.5 ${
        warning ? 'bg-[#f9d6cb] text-[#8b2517]' : complete ? 'bg-[#cbe5d9] text-[#184e46]' : 'bg-[#e8d5b0] text-[#624a29]'
      }`}>
        {warning ? <TriangleAlert size={14} /> : complete ? <Check size={15} /> : null}
        {impossible ? '无解 · 镜像不能靠旋转重合' : errors.length ? errors.join(' · ') : complete ? '已完成' : `未覆盖 ${uncovered.length} 格`}
      </p>
      {!!warning && <p className="w-fit rounded-lg bg-[#fcf6e8]/90 px-2 py-1 text-[#715635]">未覆盖 {uncovered.length} 格</p>}
    </div>
  );
}

export default function AssemblyCanvas({ target, validation, selected, select, amount, impossible }) {
  const canvas = useRef(null);
  const viewer = useRef(null);
  useLayoutEffect(() => {
    viewer.current = mount(canvas.current);
    return () => viewer.current.dispose();
  }, []);
  useLayoutEffect(() => {
    viewer.current.update({ target, validation, selected, select, amount });
  }, [target, validation, selected, select, amount]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#ddc89f] bg-[#fcf6e8] select-none">
      <canvas ref={canvas} aria-label="三维拼合，点选部件，拖动旋转，滚轮或双指缩放"
        className="block h-[clamp(238px,31dvh,340px)] w-full cursor-grab touch-none active:cursor-grabbing @lg:h-[clamp(300px,40dvh,470px)]" />
      <Status validation={validation} impossible={impossible} />
      <div role="group" aria-label="相机控制" className="absolute top-1.5 right-1.5 flex rounded-xl bg-[#fffaf0]/90 text-[#6b5428] max-sm:flex-col">
        {[
          ['缩小', Minus, 0.8],
          ['放大', Plus, 1.25],
          ['重置相机', RotateCcw],
        ].map(([label, Icon, factor]) => (
          <button key={label} type="button" aria-label={label} title={label}
            onClick={() => factor ? viewer.current.zoom(factor) : viewer.current.reset()}
            className="grid size-9 place-items-center rounded-xl hover:bg-black/5">
            <Icon size={16} />
          </button>
        ))}
      </div>
      <p className="pointer-events-none absolute right-3 bottom-2 text-[11px] font-semibold text-[#796b52] @lg:text-xs">
        点选部件 · 拖动旋转<span className="hidden @lg:inline"> · 滚轮或双指缩放</span>
      </p>
    </div>
  );
}
