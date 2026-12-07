// 每次只截、传一张；同题有新快照时，旧任务完成也不能清掉新版本。
export function createDraftQueue(save, onError) {
  const pending = new Map();
  const controller = new AbortController();
  let timer = null;
  let idle = null;
  let running = null;
  let paused = false;
  let flushing = false;

  const cancelScheduled = () => {
    clearTimeout(timer);
    timer = null;
    if (idle !== null) cancelIdleCallback(idle);
    idle = null;
  };

  const schedule = () => {
    if (controller.signal.aborted || paused || flushing || running || timer !== null || idle !== null
        || ![...pending.values()].some(job => !job.error)) return;
    // 留出切题和连续落笔的间隔；Safari 没有 requestIdleCallback 时也先让出主线程。
    timer = setTimeout(() => {
      timer = null;
      const start = () => {
        idle = null;
        if (controller.signal.aborted || paused || flushing) return;
        const job = [...pending.values()].find(job => !job.error);
        if (job) run(job);
      };
      if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(start);
      else start();
    }, 700);
  };

  const run = (job) => {
    running = (async () => {
      try {
        await save(job, controller.signal);
        if (pending.get(job.qid) === job) pending.delete(job.qid);
      } catch (error) {
        job.error = error;
        if (!controller.signal.aborted && !flushing) onError?.(error);
      }
    })().finally(() => { running = null; schedule(); });
    return running;
  };

  return {
    enqueue(job) {
      if (controller.signal.aborted) throw new Error('草稿保存队列已关闭');
      pending.set(job.qid, { ...job, error: null });
      schedule();
    },
    pause(value) {
      paused = value;
      cancelScheduled();
      if (!paused) schedule();
    },
    async flush(onProgress) {
      cancelScheduled();
      flushing = true;
      for (const job of pending.values()) job.error = null;
      const total = pending.size;
      const progress = () => onProgress?.(total - pending.size, total);
      progress();
      try {
        if (running) { await running; progress(); }
        while (!controller.signal.aborted) {
          const job = [...pending.values()].find(job => !job.error);
          if (!job) break;
          await run(job);
          progress();
        }
        if (controller.signal.aborted) throw new Error('草稿保存已取消');
        if (pending.size) {
          throw new Error(`还有 ${pending.size} 道题的草稿未保存：${[...pending.values()][0].error?.message || '请重试'}`);
        }
      } finally {
        flushing = false;
        schedule();
      }
    },
    dispose() {
      controller.abort();
      cancelScheduled();
      pending.clear();
    },
  };
}

// 防止 iPadOS Safari 在手掌防误触、滚动或按钮卸载时吞掉 pointerup/pointercancel，
// 导致指针集合永不归零、后台草稿队列永久暂停直到交卷才全量上传。
export function bindPointerPause(queue, { doc = document, win = window, staleMs = 2500 } = {}) {
  const pointers = new Set();
  let staleTimer = null;

  const clearStale = () => {
    clearTimeout(staleTimer);
    staleTimer = null;
  };

  const releaseAll = () => {
    clearStale();
    if (!pointers.size) return;
    pointers.clear();
    queue.pause(false);
  };

  const armStale = () => {
    clearStale();
    staleTimer = setTimeout(releaseAll, staleMs);
  };

  const down = (event) => {
    pointers.add(event.pointerId);
    queue.pause(true);
    armStale();
  };

  const move = (event) => {
    if (pointers.has(event.pointerId)) {
      if (event.pointerType === 'mouse' && event.buttons === 0) {
        pointers.delete(event.pointerId);
        if (!pointers.size) {
          clearStale();
          queue.pause(false);
        }
        return;
      }
      armStale();
      return;
    }
    if (event.pointerType === 'pen' && event.buttons > 0) {
      pointers.add(event.pointerId);
      queue.pause(true);
      armStale();
    }
  };

  const up = (event) => {
    pointers.delete(event.pointerId);
    if (!pointers.size) {
      clearStale();
      queue.pause(false);
    } else {
      armStale();
    }
  };

  const touchEnd = (event) => {
    if (event.touches && event.touches.length === 0) releaseAll();
  };

  doc.addEventListener('pointerdown', down, true);
  doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerup', up, true);
  doc.addEventListener('pointercancel', up, true);
  doc.addEventListener('touchend', touchEnd, true);
  doc.addEventListener('touchcancel', touchEnd, true);
  win.addEventListener('blur', releaseAll);

  return () => {
    clearStale();
    pointers.clear();
    doc.removeEventListener('pointerdown', down, true);
    doc.removeEventListener('pointermove', move, true);
    doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('pointercancel', up, true);
    doc.removeEventListener('touchend', touchEnd, true);
    doc.removeEventListener('touchcancel', touchEnd, true);
    win.removeEventListener('blur', releaseAll);
  };
}
