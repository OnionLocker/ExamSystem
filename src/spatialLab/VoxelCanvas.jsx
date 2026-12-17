import { useLayoutEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { OrthographicCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { axisLabel, VIEWS } from './kernel/index.js';
import { inBounds } from './kernel/model.js';
import { SIZE } from './editor.js';
import { setView, TARGET } from './scene.js';
import { drawCompass, drawScene, INKS } from './drawScene.js';

const angles = [['iso', '等轴测'], ...Object.entries(VIEWS).map(([id, view]) => [id, view.name])];

function mountCanvas(canvas, compass, select, warn) {
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(TARGET);
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI / 2;
  controls.minZoom = 0.65;
  controls.maxZoom = 3;
  controls.rotateSpeed = 0.65;
  setView(camera, 'iso');
  const orientation = camera.quaternion.clone();

  let state, pointer, press, frame, timer, pick;
  function draw() {
    frame = null;
    pick = drawScene(canvas, camera, state, pointer);
    drawCompass(compass, camera);
  }
  function invalidate() {
    frame ??= requestAnimationFrame(draw);
  }
  function onChange() {
    if (orientation.angleTo(camera.quaternion) > 1e-4) select(null);
    pointer = null;
    invalidate();
  }
  controls.addEventListener('change', onChange);
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);

  const locate = ({ clientX, clientY }) => {
    const rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };
  const moved = (event) => Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5;
  const events = new AbortController();
  const listen = (name, fn) => canvas.addEventListener(name, fn, { signal: events.signal });

  // 第二根手指、取消及拖动即使回到起点，也不再提交这次点击。
  listen('pointerdown', (event) => {
    press = event.isPrimary && [0, 2].includes(event.button)
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, button: event.button }
      : null;
  });
  listen('pointercancel', () => { press = null; });
  listen('pointerleave', () => { pointer = null; invalidate(); });
  listen('pointermove', (event) => {
    if (press) {
      if (!moved(event)) {
        event.stopPropagation(); // 忽略轻微手抖，不让轨道控制器改变视角。
        return;
      }
      press = null;
    }
    pointer = !event.buttons && event.pointerType === 'mouse' ? locate(event) : null;
    invalidate();
  });
  listen('pointerup', (event) => {
    if (!press || press.id !== event.pointerId) return;
    const click = !moved(event);
    const remove = press.button === 2 || state.mode === 'remove';
    press = null;
    if (!click) return;
    if (frame != null) {
      cancelAnimationFrame(frame);
      draw();
    }
    const face = pick(locate(event));
    if (!face) return;
    const { dispatch, part } = state;
    if (remove) {
      if (face.block) dispatch({ type: 'remove', block: face.block });
    } else if (inBounds(face.target, SIZE)) {
      dispatch({ type: 'add', block: { ...face.target, color: part.color, partId: part.partId } });
    } else {
      warn(`已到 ${SIZE} × ${SIZE} × ${SIZE} 的搭建边界`);
      clearTimeout(timer);
      timer = setTimeout(() => warn(''), 1600);
    }
  });

  return {
    update(next) {
      state = next;
      invalidate();
    },
    snap(id) {
      setView(camera, id);
      orientation.copy(camera.quaternion);
      select(id);
      pointer = null;
      invalidate();
    },
    zoom(factor) {
      camera.zoom = Math.max(controls.minZoom, Math.min(controls.maxZoom, camera.zoom * factor));
      invalidate();
    },
    dispose() {
      controls.removeEventListener('change', onChange);
      controls.dispose();
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    },
  };
}

export default function VoxelCanvas({ blocks, mode, part, dispatch }) {
  const canvas = useRef(null);
  const compass = useRef(null);
  const viewer = useRef(null);
  const [view, select] = useState('iso');
  const [notice, warn] = useState('');
  useLayoutEffect(() => {
    viewer.current = mountCanvas(canvas.current, compass.current, select, warn);
    return () => viewer.current.dispose();
  }, []);
  useLayoutEffect(() => {
    viewer.current.update({ blocks, mode, part, dispatch });
  }, [blocks, mode, part, dispatch]);

  return (
    <div className="overflow-hidden rounded-xl border border-[#ddc89f] bg-[#fcf6e8] select-none">
      <div role="group" aria-label="相机控制" className="flex flex-wrap items-center justify-between gap-1 p-1.5">
        <div className="flex gap-0.5">
          {angles.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={id === view} onClick={() => viewer.current.snap(id)}
              className="min-h-8 rounded-lg px-1 text-xs font-bold text-[#6b5428] hover:bg-black/5 aria-pressed:bg-[#1a1a1a] aria-pressed:text-white @lg:px-3">
              {label}
            </button>
          ))}
        </div>
        <div className="flex">
          {[
            ['缩小', Minus, 0.8],
            ['放大', Plus, 1.25],
            ['重置相机', RotateCcw],
          ].map(([label, Icon, factor]) => (
            <button key={label} type="button" title={label} aria-label={label}
              onClick={() => factor ? viewer.current.zoom(factor) : viewer.current.snap('iso')}
              className="grid size-8 place-items-center rounded-lg text-[#6b5428] hover:bg-black/5 @lg:w-9">
              <Icon size={16} />
            </button>
          ))}
        </div>
      </div>
      <div className="relative">
        <canvas ref={canvas} aria-label="三维积木画布，点底板或方块表面搭建，拖动旋转"
          className="block h-[clamp(230px,32dvh,370px)] w-full touch-none cursor-crosshair active:cursor-grabbing @lg:h-[clamp(280px,39dvh,460px)]" />
        {notice && <div role="status" className="pointer-events-none absolute inset-x-0 bottom-1 text-center text-xs font-bold text-[#a13520]">{notice}</div>}
        {!blocks.length && (view === 'front' || view === 'left') && (
          <button type="button" onClick={() => viewer.current.snap('top')}
            className="absolute inset-x-0 top-1/3 mx-auto w-fit rounded-xl bg-white px-3 py-2 text-xs font-bold">
            切到俯视，从底板开始搭建
          </button>
        )}
      </div>
      <div className="flex items-center justify-evenly gap-1 px-1 py-0.5 text-[10px] font-bold @lg:text-xs">
        <canvas ref={compass} width={160} height={160} aria-hidden="true" className="size-14 shrink-0 @lg:size-16" />
        {Object.entries(VIEWS).map(([id, { name, eye }]) => (
          <span key={id} className="flex items-center gap-1 whitespace-nowrap" style={{ color: INKS[id] }}>
            <i className="hidden size-1.5 rounded-full bg-current @sm:block" />{name}方向 {axisLabel(eye)}
          </span>
        ))}
      </div>
    </div>
  );
}
