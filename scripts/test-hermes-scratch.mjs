import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changeScratch, createScratchVisit, scratchRange, scratchSelection, scratchShortcut } from '../src/hermes/scratchState.js';

const old = { k: 'pen', c: '#1a1a1a', pts: [[0.1, 0.1, 0.3]] };
const red = { k: 'pen', c: '#dc2626', minW: 2, maxW: 12, pts: [[0.2, 0.2, 0.3]] };
const initial = { byQ: { 1: [old], 2: [red] }, past: {}, future: {} };
let state = changeScratch(initial, 1, 'add', red);
assert.deepEqual(initial.byQ[1], [old], 'editing must not mutate saved ink');
assert.deepEqual(state.byQ[1], [old, red]);
state = changeScratch(state, 1, 'undo');
assert.deepEqual(state.byQ[1], [old]);
state = changeScratch(state, 1, 'redo');
assert.deepEqual(state.byQ[1], [old, red]);
state = changeScratch(state, 1, 'clear');
assert.deepEqual(state.byQ[1], []);
state = changeScratch(state, 1, 'undo');
assert.deepEqual(state.byQ[1], [old, red], 'clearing the paper must be undoable');
state = changeScratch(state, 1, 'undo');
state = changeScratch(state, 1, 'add', old);
assert.equal(state.future[1].length, 0, 'a new stroke clears the redo branch');
assert.deepEqual(state.byQ[2], [red], 'another card keeps its own ink and history');
state = changeScratch(initial, 1, 'undo');
assert.deepEqual(state.byQ[1], [], 'legacy ink can be undone after loading');
assert.deepEqual(changeScratch(state, 1, 'redo').byQ[1], [old]);
assert.equal(changeScratch(initial, null, 'clear'), initial);

const paper = {
  dataset: { draftPaper: 'hermes-chat' },
  ownerDocument: { createRange: () => ({ selectNodeContents() {}, setEnd() {}, toString: () => '前文' }) },
};
const otherPaper = { dataset: { draftPaper: 'preview' } };
const node = (root, editable = false) => ({
  nodeType: 3,
  parentElement: { closest: (selector) => selector === '[data-draft-paper]' ? root : editable ? {} : null },
});
const clonedRange = { startContainer: node(paper), endContainer: node(paper) };
const range = { ...clonedRange, cloneRange: () => clonedRange, toString: () => '问题与对策' };
const selection = { rangeCount: 1, isCollapsed: false, toString: () => '问题与对策', getRangeAt: () => range };
const anchor = { start: 2, text: '问题与对策' };
assert.deepEqual(scratchSelection(selection), { surface: 'hermes-chat', range: clonedRange, anchor });
for (const invalid of [null, { ...selection, rangeCount: 0 }, { ...selection, isCollapsed: true },
  { ...selection, toString: () => ' \n ' }]) {
  assert.equal(scratchSelection(invalid), null, 'empty selections cannot become highlights');
}
for (const [startContainer, endContainer] of [
  [node(paper), node(otherPaper)], [node(null), node(null)],
  [node(paper, true), node(paper)], [node(paper), node(paper, true)],
]) {
  assert.equal(scratchSelection({ ...selection, getRangeAt: () => ({ ...range, startContainer, endContainer }) }),
    null, 'highlights stay on one paper and exclude editable fields');
}
const highlight = { k: 'text-hl', c: '#eab308', surface: 'hermes-chat', anchor };
state = changeScratch(initial, 1, 'add', highlight);
assert.equal(state.byQ[1].at(-1), highlight);
assert.deepEqual(changeScratch(state, 1, 'undo').byQ[1], [old]);
assert.equal(changeScratch(changeScratch(state, 1, 'undo'), 1, 'redo').byQ[1].at(-1), highlight);
assert.deepEqual(changeScratch(state, 1, 'clear').byQ[1], []);
assert.deepEqual(state.byQ[2], [red], 'highlighting must not change another paper');

const textPaper = (chunks) => {
  const nodes = chunks.map((data) => ({ data, length: data.length }));
  const offset = (node, at) => nodes.slice(0, nodes.indexOf(node)).reduce((n, item) => n + item.length, at);
  return { ownerDocument: {
    createTreeWalker: () => {
      let at = -1;
      return { nextNode: () => nodes[++at], get currentNode() { return nodes[at]; } };
    },
    createRange: () => {
      let start = 0;
      let end = 0;
      return {
        setStart: (node, at) => { start = offset(node, at); },
        setEnd: (node, at) => { end = offset(node, at); },
        toString: () => chunks.join('').slice(start, end),
      };
    },
  } };
};
for (const chunks of [['前文', '问题', '与对策', '后文'], ['前文问题与对策后文'], ['前', '文问题与', '对策后文']]) {
  assert.equal(scratchRange(textPaper(chunks), anchor)?.toString(), anchor.text,
    'replacing text nodes or inline markup must retain the selected words');
}
assert.equal(scratchRange(textPaper(['前文😀对策']), { start: 2, text: '😀对策' })?.toString(), '😀对策');
assert.equal(scratchRange(textPaper(['问题与对策']), { start: 0, text: '问题' })?.toString(), '问题');
assert.equal(scratchRange(textPaper(['前文已改写后文']), anchor), null, 'changed text must never highlight unrelated words');
assert.equal(scratchRange(textPaper(['前文']), anchor), null, 'a temporarily missing reply is safe');
assert.equal(scratchRange(null, anchor), null);
assert.equal(scratchRange(textPaper(['前文']), { start: -1, text: '前' }), null);

const workspaceSource = readFileSync(new URL('../src/hermes/ReviewScratch.jsx', import.meta.url), 'utf8');
const selectionEndBody = workspaceSource.match(/const onSelectionEnd = useEffectEvent\(\(\) => \{([\s\S]*?)\n {2}\}\);/)[1];
const selectionEnd = new Function('draft', 'enabled', 'supportsHighlight', 'scratchSelection', 'window', selectionEndBody);
let selectionReads = 0;
const browser = { getSelection: () => { selectionReads++; return null; } };
selectionEnd({ mode: true, selecting: true, highlighting: false }, true, true, () => null, browser);
assert.equal(selectionReads, 0, 'ordinary text selection must remain untouched for copying');
selectionEnd({ mode: true, selecting: true, highlighting: true }, true, true, () => null, browser);
assert.equal(selectionReads, 1, 'only the explicit highlight tool processes a text selection');

const firstVisit = createScratchVisit('true:first-session');
firstVisit.ink = changeScratch(firstVisit.ink, 'hermes-chat', 'add', red);
firstVisit.mode = true;
firstVisit.selecting = true;
firstVisit.highlighting = true;
for (const scope of ['false:first-session', 'true:second-session', 'true:first-session']) {
  const nextVisit = createScratchVisit(scope);
  assert.deepEqual(nextVisit.ink, { byQ: {}, past: {}, future: {} }, 'returning to Hermes starts an empty paper');
  assert.equal(nextVisit.mode, false);
  assert.equal(nextVisit.selecting, false);
  assert.equal(nextVisit.highlighting, false);
  assert.notEqual(nextVisit.ink, firstVisit.ink);
}

for (const key of ['b', 'B', 'n', 'N']) {
  const event = { key, ctrlKey: true };
  assert.equal(scratchShortcut(event), key.toLowerCase());
  assert.equal(scratchShortcut({ ...event, target: { closest: () => ({}) } }), key.toLowerCase(), 'Ctrl shortcuts work in editable fields');
  assert.equal(scratchShortcut({ key }), '', 'bare letters never toggle the paper');
  for (const flag of ['defaultPrevented', 'repeat', 'isComposing', 'shiftKey', 'metaKey', 'altKey']) {
    assert.equal(scratchShortcut({ ...event, [flag]: true }), '', flag);
  }
  assert.equal(scratchShortcut({ key, target: { closest: () => ({}) } }), '', 'typing must not trigger drawing shortcuts');
}
assert.equal(scratchShortcut({ key: 'Escape' }), 'escape');
assert.equal(scratchShortcut({ key: 'Escape', target: { closest: () => ({}) } }), '', 'Escape respects editing and recording controls');
assert.equal(scratchShortcut({ key: 'Escape', ctrlKey: true }), '');
assert.equal(scratchShortcut({ key: 'a', ctrlKey: true }), '');
assert.equal(scratchShortcut({ key: 'a' }), '');

console.log('Hermes scratch: independent copy/highlight, text anchors, highlight history, visit reset and shortcut guards: ok');
