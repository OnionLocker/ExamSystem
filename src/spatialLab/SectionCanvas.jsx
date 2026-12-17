import { useLayoutEffect, useRef } from 'react';
import { Minus, Plus, RotateCcw, Scan } from 'lucide-react';
import { OrthographicCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { drawCompass } from './drawScene.js';
import { drawSection, prepareSection } from './drawSection.js';

function dimensions({ size, height, radius, radiusTop, radiusBottom }) {
  if (Array.isArray(size)) return size.join(' × ');
  if (radius) return `半径 ${radius} · 高 ${height}`;
  if (radiusTop) return `上半径 ${radiusTop} · 下半径 ${radiusBottom} · 高 ${height}`;
  return height ? `底边 ${size} · 高 ${height}` : `棱长 ${size}`;
}

function mount(canvas, compass) {
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.rotateSpeed = 0.7;
  controls.minZoom = 0.6;
  controls.maxZoom = 3;
  let model, frame;
  function invalidate() {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      drawSection(canvas, camera, model);
      drawCompass(compass, camera);
    });
  }
  function look(direction) {
    camera.position.fromArray(direction).setLength(12);
    camera.zoom = 1;
    controls.update();
    invalidate();
  }
  const reset = () => look([-0.65, 0.62, 1]);
  controls.addEventListener('change', invalidate);
  const observer = new ResizeObserver(invalidate);
  observer.observe(canvas);
  reset();
  return {
    reset,
    face: () => look(model.plane.normal),
    zoom(factor) {
      camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * factor));
      invalidate();
    },
    update(section, sliced) {
      model = prepareSection(section, sliced);
      invalidate();
    },
    dispose() {
      controls.removeEventListener('change', invalidate);
      controls.dispose();
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}

export default function SectionCanvas({ section, sliced }) {
  const canvas = useRef(null);
  const compass = useRef(null);
  const viewer = useRef(null);
  useLayoutEffect(() => {
    viewer.current = mount(canvas.current, compass.current);
    return () => viewer.current.dispose();
  }, []);
  useLayoutEffect(() => {
    viewer.current.update(section, sliced);
  }, [section, sliced]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#ddc89f] bg-[#fcf6e8] select-none">
      <canvas ref={canvas} aria-label="三维截面，拖动旋转，滚轮或双指缩放"
        className="block h-[clamp(216px,28dvh,310px)] w-full touch-none cursor-grab active:cursor-grabbing @lg:h-[clamp(300px,39dvh,440px)]" />
      <span className="pointer-events-none absolute top-2 left-2 rounded-lg bg-[#fcf6e8]/90 px-1 py-1 text-[11px] font-semibold text-[#796b52] @lg:text-xs">
        {dimensions(section.solid)}
      </span>
      <div role="group" aria-label="相机控制" className="absolute top-1.5 right-1.5 flex rounded-xl bg-[#fffaf0]/90 text-[#6b5428] max-sm:flex-col">
        {[
          ['正对截面', Scan, 'face'],
          ['缩小', Minus, 'zoom', 0.8],
          ['放大', Plus, 'zoom', 1.25],
          ['重置相机', RotateCcw, 'reset'],
        ].map(([title, Icon, action, factor]) => (
          <button type="button" key={title} aria-label={title} title={title} onClick={() => viewer.current[action](factor)}
            className="grid size-9 place-items-center rounded-xl hover:bg-black/5">
            <Icon size={16} />
          </button>
        ))}
      </div>
      <canvas ref={compass} width="160" height="160" aria-hidden="true"
        className="pointer-events-none absolute bottom-2 left-2 size-12 @lg:size-16" />
      <p className="pointer-events-none absolute right-3 bottom-2 hidden text-xs font-semibold text-[#796b52] @lg:block">
        拖动旋转 · 滚轮或双指缩放
      </p>
    </div>
  );
}
