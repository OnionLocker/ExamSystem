import { useCallback, useEffect, useMemo, useRef } from 'react';
import DraftLayer from './DraftLayer.jsx';

// 整张纸放在滚动容器里，画布与内容同高；每栏的笔迹使用自己的纸面坐标。
export default function DraftPaper({ surface, strokes, onStrokeEnd, children, className = '', onPointerDownCapture, ...tools }) {
  const paperRef = useRef(null);
  const ink = useMemo(() => strokes.filter(s => (s.surface || 'question') === surface), [strokes, surface]);
  const commit = useCallback(stroke => {
    stroke.surface = surface;
    onStrokeEnd(stroke);
  }, [onStrokeEnd, surface]);
  useEffect(() => {
    const paper = paperRef.current;
    const bottom = ink.reduce((max, stroke) => stroke.pts.reduce((y, pt) => Math.max(y, pt[1]), max), 0);
    // 横竖屏切换后纸面也必须容纳已经写过的最下方笔迹。
    const fit = () => {
      paper.style.minHeight = `max(100%, ${Math.ceil(bottom * paper.clientWidth + (bottom ? 24 : 0))}px)`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [ink]);
  return (
    <div ref={paperRef} onPointerDownCapture={onPointerDownCapture} className={`relative min-h-full ${className}`} data-draft-content="1" data-draft-paper={surface}>
      {children}
      <DraftLayer {...tools} surface={surface} strokes={ink} onStrokeEnd={commit} />
    </div>
  );
}
