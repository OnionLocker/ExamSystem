import { useLayoutEffect, useRef } from 'react';

// FLIP 列表动画：容器内带 data-flip-key 的子元素在 signature 变化后，
// 从旧位置平滑移动到新位置。liftKey 对应的元素走"抬起-绕行-落下"的弧线，
// skipKey（如正在拖拽的项）不做位移动画。
export function useFlip(containerRef, signature, { liftKey = null, skipKey = null, duration = 420 } = {}) {
  const prev = useRef(new Map());

  useLayoutEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const next = new Map();
    const hadPrev = prev.current.size > 0;
    root.querySelectorAll('[data-flip-key]').forEach((el) => {
      const key = el.dataset.flipKey;
      // 打断进行中的动画时，从当前视觉位置接续，而不是跳回起点
      const visual = el.getBoundingClientRect();
      el.getAnimations().filter((a) => a.id === 'flip').forEach((a) => a.cancel());
      const rect = el.getBoundingClientRect();
      next.set(key, rect);
      const old = prev.current.get(key);

      if (!old) {
        if (!hadPrev) return;
        const a = el.animate(
          [{ opacity: 0, transform: 'translateY(12px) scale(0.92)' }, { opacity: 1, transform: 'none' }],
          { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' },
        );
        a.id = 'flip';
        return;
      }
      if (key === skipKey) return;
      const dx = old.left + (visual.left - rect.left) - rect.left;
      const dy = old.top + (visual.top - rect.top) - rect.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

      if (key === liftKey) {
        el.style.zIndex = '20';
        const a = el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(1)` },
            { transform: `translate(${dx * 0.5 + 56}px, ${dy * 0.5}px) scale(1.06) rotate(2deg)`, boxShadow: '0 24px 48px rgba(0,0,0,.22)', offset: 0.45 },
            { transform: 'none' },
          ],
          { duration: duration + 220, easing: 'cubic-bezier(.3,.7,.2,1)' },
        );
        a.id = 'flip';
        const clear = () => { el.style.zIndex = ''; };
        a.onfinish = clear;
        a.oncancel = clear;
        return;
      }
      const a = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
      a.id = 'flip';
    });
    prev.current = next;
  }, [containerRef, signature, liftKey, skipKey, duration]);
}
