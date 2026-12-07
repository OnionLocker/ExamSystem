export function createScratchVisit(scope) {
  return { scope, mode: false, selecting: false, highlighting: false, surface: 'hermes-chat', ink: { byQ: {}, past: {}, future: {} } };
}

export function scratchSelection(selection) {
  if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return null;
  const range = selection.getRangeAt(0);
  const element = (node) => node.nodeType === 1 ? node : node.parentElement;
  const start = element(range.startContainer);
  const end = element(range.endContainer);
  const paper = start?.closest('[data-draft-paper]');
  if (!paper || end?.closest('[data-draft-paper]') !== paper
      || start.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')
      || end.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return null;
  const before = paper.ownerDocument.createRange();
  before.selectNodeContents(paper);
  before.setEnd(range.startContainer, range.startOffset);
  return {
    surface: paper.dataset.draftPaper,
    range: range.cloneRange(),
    anchor: { start: before.toString().length, text: range.toString() },
  };
}

// shortcut: anchors use paper text offsets; anchor by message if older history is inserted.
export function scratchRange(paper, anchor) {
  if (!paper || !anchor?.text || !Number.isInteger(anchor.start) || anchor.start < 0) return null;
  const walker = paper.ownerDocument.createTreeWalker(paper, 4); // SHOW_TEXT
  const range = paper.ownerDocument.createRange();
  let remaining = anchor.start;
  let started = false;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!started && remaining <= node.length) {
      range.setStart(node, remaining);
      remaining += anchor.text.length;
      started = true;
    }
    if (started && remaining <= node.length) {
      range.setEnd(node, remaining);
      return range.toString() === anchor.text ? range : null;
    }
    remaining -= node.length;
  }
  return null;
}

export function changeScratch(state, key, action, stroke) {
  if (key == null) return state;
  const current = state.byQ[key] || [];
  const past = state.past[key] || [];
  const future = state.future[key] || [];
  let next;
  let nextPast = past;
  let nextFuture = future;
  if (action === 'undo') {
    if (!past.length && !current.length) return state;
    next = past.length ? past.at(-1) : current.slice(0, -1);
    nextPast = past.slice(0, -1);
    nextFuture = [...future, current];
  } else if (action === 'redo') {
    if (!future.length) return state;
    next = future.at(-1);
    nextPast = [...past, current];
    nextFuture = future.slice(0, -1);
  } else {
    if (action === 'clear' && !current.length) return state;
    next = action === 'clear' ? [] : [...current, stroke];
    nextPast = [...past, current];
    nextFuture = [];
  }
  return {
    byQ: { ...state.byQ, [key]: next },
    past: { ...state.past, [key]: nextPast },
    future: { ...state.future, [key]: nextFuture },
  };
}

export function scratchShortcut(event) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.altKey || event.shiftKey) return '';
  const key = event.key.toLowerCase();
  if (event.ctrlKey) return ['b', 'n'].includes(key) ? key : '';
  if (event.target?.closest?.('textarea, select, input:not([type="range"]):not([type="color"]), [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return '';
  return key === 'escape' ? key : '';
}
