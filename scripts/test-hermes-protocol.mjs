import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  appendAssistantDelta,
  coerceResumePayload,
  debtReviewOf,
  imageMimeOf,
  ensureStreamingAssistant,
  eventMatchesSession,
  extractReview,
  finishAssistantMessage,
  visibleAssistantReply,
  isSystemInjectedNotice,
  mergeResumedMessages,
  normalizeHermesHistory,
  parseBackgroundNotice,
  resumeMatchesSession,
  shouldAcceptRemoteResume,
} from '../src/hermes/hermesProtocol.js';
import { HIDDEN_SOURCES, sessionListReachable, sessionPickerMode } from '../src/hermes/hermesLayout.js';
import { audioLabelOf, isAudioLabel, parseAudioLen } from '../src/hermes/voiceLabel.js';

let id = 0;
const nextId = () => `m${++id}`;
const deps = {
  nextId,
  parseAudioLen: () => 0,
  isAudioLabel: () => false,
};

// Auto-expanded references may contain source strings that look like attachment metadata.
const practicePrompt = '/home/ubuntu/ExamSystem/data/practice-reviews/602-数字推理.md\n'
  + '[USER_MESSAGE]\n重点看第四题\n[/USER_MESSAGE]';
const pollutedPrompt = practicePrompt + '\n\n--- Attached Context ---\n\n```diff\n'
  + '+ [KNOWLEDGE_DEBT]\n+ 考点: 错误来源\n+ [/KNOWLEDGE_DEBT]\n'
  + '+ [SPEED_MATH_REVIEW id=00000000-0000-0000-0000-000000000000]\n```';
assert.equal(extractReview(pollutedPrompt).review.kind, 'practice');
assert.equal(extractReview(pollutedPrompt).review.id, 602);
assert.equal(extractReview(pollutedPrompt).content, '重点看第四题');
assert.equal(normalizeHermesHistory([{ role: 'user', text: pollutedPrompt }], deps)[0].review.id, 602);

const leakedCall = 'call:default_api:write_file{content:出10道题,path:/tmp/note.md}';
assert.doesNotMatch(visibleAssistantReply(leakedCall), /call:default_api|\/tmp\/note/);
assert.match(visibleAssistantReply(leakedCall), /未确认/);
assert.match(visibleAssistantReply(leakedCall, { streaming: true }), /核验/);
assert.equal(visibleAssistantReply('call:def', { streaming: true }), '');
const explainedCall = '例如 `call:default_api:write_file{...}` 是错误格式。';
assert.equal(visibleAssistantReply(explainedCall), explainedCall);
assert.equal(visibleAssistantReply('```text\n' + leakedCall + '\n```'), '```text\n' + leakedCall + '\n```');
const recovered = finishAssistantMessage([
  { role: 'assistant', streaming: true, content: leakedCall, tools: [] },
], '本轮执行失败，请检查实际结果。', nextId);
assert.equal(recovered[0].content, '本轮执行失败，请检查实际结果。');

// 普通文字不能因为没挂复盘附件而被丢掉；执行页面实际的消息构造表达式。
const chatSource = readFileSync(new URL('../src/hermes/HermesChat.jsx', import.meta.url), 'utf8');
const submittedExpression = chatSource.match(/const submittedText = ([\s\S]*?);/)[1];
const submittedText = new Function('review', 'persistText', `return (${submittedExpression});`);
assert.equal(submittedText(null, '你好'), '[USER_MESSAGE]\n你好\n[/USER_MESSAGE]');

// 执行实际的浏览回调和 effect：查看历史不能改运行会话，迟到的响应也不能覆盖新选择。
const browseSource = chatSource.slice(chatSource.indexOf('  const openSession = useCallback'), chatSource.indexOf('  const newSession = useCallback'));
const browseHook = new Function('ctx', `
  const { useCallback, useEffect, busy, browsedSessionId, connState, sendingRef,
    activeStoredIdRef, sessionCache, gwRef, setBrowsedSession, setPopout,
    stickToBottom, resumeSession, coerceResumePayload, mergeResumedMessages,
    uid, parseAudioLen, isAudioLabel } = ctx;
  ${browseSource}
  return openSession;
`);
let browsed = null, browseDeps, cleanupBrowse;
const historyRequests = [], resumedSessions = [];
const liveMessages = [{ id: 'live-user', role: 'user', content: '正在复盘', review: { kind: 'practice', id: 602 } }];
const browseContext = {
  busy: false, connState: 'open', sendingRef: { current: false },
  activeStoredIdRef: { current: 'running-stored' },
  sessionCache: { current: new Map([['old-a', [{ id: 'cached', role: 'assistant', content: '缓存复盘' }]]]) },
  gwRef: { current: { request(method, params) {
    return new Promise((resolve, reject) => historyRequests.push({ method, params, resolve, reject }));
  } } },
  setBrowsedSession(update) { browsed = typeof update === 'function' ? update(browsed) : update; },
  setPopout() {}, stickToBottom: { current: false },
  resumeSession: (...args) => resumedSessions.push(args),
  coerceResumePayload, mergeResumedMessages, uid: nextId, parseAudioLen, isAudioLabel,
  useCallback: (fn) => fn,
  useEffect(effect, deps) {
    if (browseDeps && deps.every((dep, i) => dep === browseDeps[i])) return;
    cleanupBrowse?.(); browseDeps = deps; cleanupBrowse = effect();
  },
};
const renderBrowse = () => browseHook({ ...browseContext, browsedSessionId: browsed?.id });
renderBrowse()({ id: 'normal' });
assert.deepEqual(resumedSessions, [['normal', { stick: true }]]);
assert.equal(browsed, null);

browseContext.busy = true;
browseContext.sendingRef.current = true;
renderBrowse()({ id: 'old-a', title: '上一盘复盘' });
assert.equal(browsed.messages[0].content, '缓存复盘');
renderBrowse();
assert.deepEqual(historyRequests[0].params, { session_id: 'old-a', cols: 100 });
historyRequests[0].resolve({ session_id: 'old-a-live', messages: [{ role: 'assistant', text: '上一盘完整复盘' }] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(browsed.messages[0].content, '上一盘完整复盘');
assert.equal(browsed.loading, false);
renderBrowse()({ id: 'old-a' });
assert.equal(browsed.loading, false); // 再点同一会话，不得卡在“载入中”。
assert.equal(historyRequests.length, 1);
assert.equal(browseContext.activeStoredIdRef.current, 'running-stored');
assert.equal(browseContext.busy, true);
assert.equal(browseContext.sendingRef.current, true);
assert.equal(resumedSessions.length, 1); // 未调用会替换运行状态的 resumeSession。

let liveReply = appendAssistantDelta(liveMessages, '当前复盘继续输出', nextId);
assert.equal(browsed.messages[0].content, '上一盘完整复盘');
liveReply = finishAssistantMessage(liveReply, '当前复盘完成', nextId);
browseContext.busy = false;
browseContext.sendingRef.current = false;
assert.equal(liveReply.at(-1).content, '当前复盘完成');
assert.equal(liveReply[0].review.id, 602);
assert.equal(browsed.messages[0].content, '上一盘完整复盘');

// 复盘结束后仍在浏览历史时，键盘或其他入口也不能绕过发送限制。
const sendStart = '  const send = useCallback(async () => {';
const sendGuard = chatSource.slice(chatSource.indexOf(sendStart) + sendStart.length, chatSource.indexOf('    if (!text && pendingImages.length'));
new Function('ctx', `
  const { gwRef, recording, recFinalizingRef, input, pendingAudio, busy,
    browsedSessionId, sendingRef, sessionRequest, sessionLoading, attaching } = ctx;
  ${sendGuard}
  throw new Error('历史浏览期间不应进入发送流程');
`)({ ...browseContext, browsedSessionId: browsed.id, recording: false,
  recFinalizingRef: { current: false }, input: '不能发送到旧会话', pendingAudio: null,
  sessionRequest: { current: null }, sessionLoading: false, attaching: false });

renderBrowse()({ id: 'old-b' }); renderBrowse();
renderBrowse()({ id: 'old-a' }); renderBrowse();
historyRequests[1].resolve({ messages: [{ role: 'assistant', text: '迟到的 B' }] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(browsed.id, 'old-a');
assert.notEqual(browsed.messages[0]?.content, '迟到的 B');
historyRequests[2].reject(new Error('测试连接失败'));
await new Promise((resolve) => setTimeout(resolve, 0));
assert.match(browsed.error, /测试连接失败/);
assert.equal(browsed.loading, false);

renderBrowse()({ id: 'old-b' }); renderBrowse();
renderBrowse()({ id: 'running-stored' }); renderBrowse();
assert.equal(browsed, null);
historyRequests[3].resolve({ messages: [{ role: 'assistant', text: '返回后到达的历史' }] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(browsed, null);
assert.equal(browseContext.activeStoredIdRef.current, 'running-stored');
cleanupBrowse?.();

// 实际渲染侧栏：生成中允许浏览，继续禁止新建和删除。
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { createServer } = await import('vite');
const sidebarServer = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' });
try {
  const { default: HermesSidebar } = await sidebarServer.ssrLoadModule('/src/hermes/HermesSidebar.jsx');
  const sidebar = renderToStaticMarkup(createElement(HermesSidebar, {
    open: true, busy: true, connState: 'open', sessions: [{ id: 'old-a', title: '上一盘复盘', source: 'tui', message_count: 2 }],
  }));
  const buttons = [...sidebar.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
  assert.doesNotMatch(buttons.find((button) => button.includes('title="上一盘复盘"')), /disabled/);
  assert.match(buttons.find((button) => button.includes('title="删除会话"')), /disabled/);
  assert.match(sidebar, /<button[^>]*disabled=""[^>]*>[\s\S]*?新建会话/);
  assert.doesNotMatch(sidebar, /pointer-events-none/);
} finally { await sidebarServer.close(); }
console.log('hermes read-only history while generating: ok');

const debtInstruction = '#出题清债#\n考点: 数量关系-数学运算-最值问题\n请针对该考点出5道题';
const debtAttachment = debtReviewOf(debtInstruction);
const debtMessage = `[KNOWLEDGE_DEBT]\n${debtInstruction}\n[/KNOWLEDGE_DEBT]\n${submittedText(debtAttachment, '这次出3道')}`;
assert.deepEqual(extractReview(debtMessage), {content: '这次出3道', review: debtAttachment});
const debtHistory = normalizeHermesHistory([{role: 'user', text: debtMessage}], deps);
assert.equal(debtHistory[0].review.instruction, debtInstruction);
assert.equal(debtHistory[0].review.kind, 'debt');
assert.equal(debtHistory[0].content, '这次出3道');

// 执行组件实际的 seed effect：新会话等待期间父组件重渲染，仍必须挂上附件。
const seedSource = chatSource.slice(chatSource.indexOf('  const debtSeededRef'), chatSource.indexOf('  // AI 练题交卷后点'));
const seedHook = new Function('useRef', 'useEffect', 'useEffectEvent', 'seed', 'connState', 'busy', 'newSession',
  'setPendingReview', 'setInput', 'stickToBottom', 'taRef', 'onSeedConsumed', 'debtReviewOf', seedSource);
const seedRef = {current: null};
let effectDeps, cleanupSeed, currentConsume, resolveCreation, creations = 0, consumed = 0;
const pendingDebts = [];
const consumeEvent = () => currentConsume();
const createSession = () => { creations++; return new Promise((resolve) => { resolveCreation = resolve; }); };
const renderSeed = (seed) => seedHook(
  () => seedRef,
  (effect, deps) => {
    if (effectDeps && deps.every((dep, i) => dep === effectDeps[i])) return;
    cleanupSeed?.(); effectDeps = deps; cleanupSeed = effect();
  },
  (callback) => { currentConsume = callback; return consumeEvent; },
  seed, 'open', false, createSession, (review) => pendingDebts.push(review), () => {}, {current: false}, {current: null},
  () => { consumed++; }, debtReviewOf,
);
const seededDebt = {nonce: 1, debtInstruction};
renderSeed(seededDebt);
await new Promise((resolve) => setTimeout(resolve, 5));
renderSeed(seededDebt); // 回调是新的，seed 没变，不应取消正在创建的会话。
resolveCreation(true);
await new Promise((resolve) => setTimeout(resolve, 5));
assert.equal(creations, 1);
assert.equal(consumed, 1);
assert.deepEqual(pendingDebts, [debtAttachment]);

// StrictMode 会先 cleanup 再 setup；未执行的定时器不能提前占用“已处理”标记。
const nextDebt = {nonce: 2, debtInstruction};
renderSeed(nextDebt);
cleanupSeed(); effectDeps = null;
renderSeed(nextDebt);
await new Promise((resolve) => setTimeout(resolve, 5));
resolveCreation(true);
await new Promise((resolve) => setTimeout(resolve, 5));
assert.equal(creations, 2);
assert.equal(pendingDebts.length, 2);
cleanupSeed?.();

// 语音消息在对话里只留时长标签当正文，所以「产标签」和「认标签」必须互逆。
// 之前正文写成「请直接听录音」，isAudioLabel 认不出，气泡就退化成一行裸文字。
for (const sec of [1, 7, 12, 59, 60, 61, 90, 120, 125, 3599]) {
  const label = audioLabelOf(sec);
  assert.equal(isAudioLabel(label), true, `认不出 ${label}`);
  assert.equal(parseAudioLen(label), sec, `${label} 还原错了`);
}
assert.equal(audioLabelOf(0), '语音');
assert.equal(isAudioLabel('语音'), true);
assert.equal(isAudioLabel('请直接听录音'), false);
assert.equal(isAudioLabel('给我出10道题'), false);

// 只带语音发送时，水合出来必须是语音气泡，而不是把标签当正文显示
const voiceOnly = normalizeHermesHistory(
  [{ role: 'user', text: `[USER_MESSAGE]\n${audioLabelOf(12)}\n[/USER_MESSAGE]` }],
  { nextId, parseAudioLen, isAudioLabel },
);
assert.equal(voiceOnly[0].hadAudio, true);
assert.equal(voiceOnly[0].audioSec, 12);

const stamped = normalizeHermesHistory(
  [{ role: 'user', text: '[USER_MESSAGE]\n语音 3秒\n[/USER_MESSAGE]', timestamp: 1758031860 }],
  { nextId, parseAudioLen, isAudioLabel },
);
assert.equal(stamped[0].sentAt, 1758031860000);

assert.equal(isSystemInjectedNotice('[System: You edited code in this turn]'), true);
assert.equal(isSystemInjectedNotice('[CONTEXT COMPACTION — REFERENCE ONLY]'), true);
assert.equal(isSystemInjectedNotice(`\0json:[{"type":"text"}]`), true);
assert.equal(isSystemInjectedNotice('正常用户消息'), false);

// 后台脚本跑完，运行时把整段 stdout 当用户消息塞回来。它必须收成一张折叠卡片，
// 而不是在对话里铺一坨日志，也不能顶替「最后一条用户消息」。
const noticeText = '[IMPORTANT: Background process proc_b658b6818c25 exited (exit code 1).\n'
  + 'Command: python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py --module 数量关系 --count 10\n'
  + 'Output:\n{"status": "error", "batch_id": "20260914_x", "message": "generation gate failed"}]';
const notice = parseBackgroundNotice(noticeText);
assert.equal(notice.exitCode, 1);
assert.match(notice.command, /quiz_lite\.py/);
assert.match(notice.output, /generation gate failed/);
assert.equal(parseBackgroundNotice('正常用户消息'), null);
assert.equal(parseBackgroundNotice(''), null);

// 动词随退出方式变：成功是 completed normally，失败才是 exited。
// 第一版只认 exited，于是成功那条照样铺了一屏日志。
const okNotice = parseBackgroundNotice(
  '[IMPORTANT: Background process proc_48021296856f8 completed normally (exit code 0).\n'
  + 'Command: python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py --module 数量关系\n'
  + 'Output:\n{"status": "success", "batch_id": "20260914_hermes_zuizhi_02", "imported": 10, '
  + '"seconds": 181.01, "message": "已入库 10 题，批次 20260914_hermes_zuizhi_02，耗时 181 秒"}]',
);
assert.equal(okNotice.exitCode, 0);
assert.equal(okNotice.message, '已入库 10 题，批次 20260914_hermes_zuizhi_02，耗时 181 秒');
assert.equal(parseBackgroundNotice('[Background process proc_x was killed.]').exitCode, null);

const withNotice = normalizeHermesHistory([
  { role: 'user', text: '[USER_MESSAGE]\n来10道\n[/USER_MESSAGE]' },
  { role: 'assistant', text: '在出了' },
  { role: 'user', text: noticeText },
], deps);
assert.deepEqual(withNotice.map((m) => m.role), ['user', 'assistant', 'notice']);
assert.equal(withNotice[2].content, '');
assert.equal(withNotice[2].notice.exitCode, 1);

// 通知不能被当成待发送的用户消息重复上屏
const noticeInflight = mergeResumedMessages([], {
  messages: [{ role: 'user', text: '[USER_MESSAGE]\n来10道\n[/USER_MESSAGE]' }],
  inflight: { user: noticeText, assistant: '' },
  running: false,
}, deps);
assert.equal(noticeInflight.filter((m) => m.role === 'user').length, 1);
assert.equal(noticeInflight.some((m) => String(m.content).includes('Background process')), false);

const review = extractReview(
  '[USER_MESSAGE]\n复盘\n[/USER_MESSAGE]\n'
  + '/home/ubuntu/ExamSystem/data/practice-reviews/82-demo.md',
);
assert.equal(review.content, '复盘');
assert.equal(review.review.kind, 'practice');
assert.equal(review.review.id, 82);

const reviewWithImage = normalizeHermesHistory([
  { role: 'user', text: '[USER_MESSAGE]\n请重点看第6题\n[/USER_MESSAGE]\n'
    + 'data:image/png;base64,ZmFrZQ==\n'
    + '/home/ubuntu/ExamSystem/data/practice-reviews/82-demo.md' },
], deps);
assert.equal(reviewWithImage[0].content, '请重点看第6题');
assert.equal(reviewWithImage[0].images.length, 1);

const uploadReview = extractReview(
  '[USER_MESSAGE]\n\n[/USER_MESSAGE]\n'
  + '/home/ubuntu/ExamSystem/data/uploads/2026.08.16/pdf/专项智能练习（言语理解与表达）.pdf',
);
assert.equal(uploadReview.content, '');
assert.equal(uploadReview.review.kind, 'upload');
assert.equal(uploadReview.review.id, '2026.08.16/pdf/专项智能练习（言语理解与表达）.pdf');
assert.match(uploadReview.review.path, /data\/uploads\/2026\.08\.16\/pdf\//);
assert.equal(uploadReview.review.title, '专项智能练习（言语理解与表达）');

const leakedAudit = [
  'The user wants me to do a review audit on:',
  '/home/ubuntu/ExamSystem/data/practice-reviews/313-demo.md',
  '',
  "Wait! First tool call MUST be reading the file!",
  'And the first line of the reply MUST be `### 01 · 题型名`!',
  '',
  "Let's carefully check the instructions:",
  '1. "第一件工具必须是打开上面这条路径"',
  '',
  'The user\'s voice message (39s):',
  '"感觉还是不会啊"',
].join('\n');
assert.equal(visibleAssistantReply(leakedAudit), '');
assert.equal(
  visibleAssistantReply(`${leakedAudit}\n\n### 01 · 古典概型\n\n> **原题**`),
  '### 01 · 古典概型\n\n> **原题**',
);
assert.equal(visibleAssistantReply('### 01 · 古典概型\n\n正文'), '### 01 · 古典概型\n\n正文');
assert.equal(visibleAssistantReply('立刻做 mid。'), '立刻做 mid。');

const history = normalizeHermesHistory([
  { role: 'user', text: '你好' },
  { role: 'user', text: '[Coding] Before you run tests/linters or call this done:' },
  { role: 'assistant', text: '这是一条足够长、用于验证上下文压缩恢复时完全相同消息会被去重的回复内容，并确保测试文本长度超过四十个字符。' },
  { role: 'assistant', text: '这是一条足够长、用于验证上下文压缩恢复时完全相同消息会被去重的回复内容，并确保测试文本长度超过四十个字符。' },
], deps);
assert.equal(history.length, 2);
assert.equal(history[0].role, 'user');
assert.equal(history[1].role, 'assistant');

let messages = ensureStreamingAssistant([], nextId);
messages = finishAssistantMessage(messages, '完成', nextId);
assert.equal(messages.length, 1);
messages = finishAssistantMessage(messages, '完成', nextId);
assert.equal(messages.length, 1);
messages = ensureStreamingAssistant(messages, nextId);
messages = finishAssistantMessage(messages, '完成', nextId);
assert.equal(messages.length, 1);

console.log('hermes protocol adapter: ok');

const { normalizeOriginalQuestionOptions } = await import('../src/hermes/reviewFormat.js');

const squeezed = normalizeOriginalQuestionOptions([
  '> **原题**',
  '> 下列哪个正确',
  '> **A.** 甲 **B.** 乙 **C.** 丙 **D.** 丁',
].join('\n'));
assert.match(squeezed, /> \*\*A\.\*\* 甲/);
assert.match(squeezed, /> \*\*B\.\*\* 乙/);

const places = [
  '> **原题**',
  '> 从A、B、C三个地点同时出发，到达D地。',
  '> **A.** 甲地',
  '> **B.** 乙地',
  '> **C.** 丙地',
  '> **D.** 丁地',
].join('\n');
const kept = normalizeOriginalQuestionOptions(places);
assert.match(kept, /从A、B、C三个地点同时出发，到达D地。/);
assert.doesNotMatch(kept, /> \*\*A\.\*\* B、C三个地点/);

const datacenter = normalizeOriginalQuestionOptions(
  '> **原题** 某大型数据中心运行准则规定：只有配备双路市电与自备发电机组，才能获批承接金融核心业务。已知某数据中心未配备双路市电与自备发电机组。由此可以推出： A. 该数据中心不能承接金融核心业务 B. 该数据中心签署了严苛的SLA容灾协议 C. 该数据中心未签署严苛的SLA容灾协议 D. 只要签署了SLA容灾协议，就能承接金融核心业务',
);
assert.match(datacenter, /> \*\*A\.\*\* 该数据中心不能承接金融核心业务/);
assert.match(datacenter, /> \*\*B\.\*\* 该数据中心签署了严苛的SLA容灾协议/);
assert.doesNotMatch(datacenter, /A\. 该数据中心不能承接金融核心业务 B\./);

const dottedStem = normalizeOriginalQuestionOptions(
  '> **原题** 从A. 甲地、B. 乙地、C. 丙地同时出发，到达D地。由此可以推出： A. 甲先到 B. 乙先到 C. 丙先到 D. 同时到',
);
assert.match(dottedStem, /从A\. 甲地、B\. 乙地、C\. 丙地同时出发/);
assert.match(dottedStem, /> \*\*A\.\*\* 甲先到/);

const compactPlaces = normalizeOriginalQuestionOptions('> **原题** 地点A.B.C.D同时出发。由此可以推出： A. 甲 B. 乙 C. 丙 D. 丁');
assert.match(compactPlaces, /地点A\.B\.C\.D同时出发/);
assert.match(compactPlaces, /> \*\*A\.\*\* 甲/);


const mathQ = normalizeOriginalQuestionOptions([
  '> **原题** 正方形区域 $OABC$（以 $O$ 为坐标原点）满足 $x+y\\le 4$。概率为：',
  '> **A.** $\\frac{4-\\pi}{8}$',
  '> **B.** $8-\\pi$',
  '> **C.** $\\frac{\\pi}{16}$',
  '> **D.** $\\frac{4-\\pi}{16}$',
].join('\n'));
assert.match(mathQ, /\$OABC\$/);
assert.match(mathQ, /\$x\+y\\le 4\$/);
assert.match(mathQ, /> \*\*A\.\*\* \$\\frac\{4-\\pi\}\{8\}\$/);
assert.match(mathQ, /\n>\n> \*\*A\.\*\*/);
assert.match(mathQ, /\n>\n> \*\*B\.\*\*/);
assert.doesNotMatch(mathQ, /OABCOABCOABC/);
assert.doesNotMatch(mathQ, /4-\\pi8/);

console.log('review option normalize: ok');

assert.equal(sessionPickerMode(767), 'sheet');
assert.equal(sessionPickerMode(768), 'sheet');
assert.equal(sessionPickerMode(1024), 'sheet');
assert.equal(sessionPickerMode(1366), 'sheet');
assert.equal(sessionPickerMode(1439), 'sheet');
assert.equal(sessionPickerMode(1440), 'docked');
assert.equal(sessionListReachable(820), true);
assert.equal(sessionListReachable(1024), true);
assert.equal(sessionListReachable(1366), true);
assert.ok(HIDDEN_SOURCES.has('weixin'));
assert.ok(HIDDEN_SOURCES.has('cron'));
console.log('hermes session picker layout: ok');

id = 0;
const syncDeps = {
  nextId,
  parseAudioLen: (text) => (String(text).includes('秒') ? 3 : 0),
  isAudioLabel: (text) => String(text).includes('语音'),
};
const localOnly = [
  {
    id: 'keep-1', role: 'user', content: 'hello', streaming: false,
    tools: [], thinking: '', images: [], audio: null, audioSec: 0, hadAudio: false, review: null,
  },
  {
    id: 'keep-2', role: 'assistant', content: 'hi there from hermes', streaming: false,
    tools: [], thinking: '',
  },
];
const remoteResume = coerceResumePayload({
  messages: [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 'hi there from hermes' },
    { role: 'user', text: 'from phone' },
    { role: 'assistant', text: 'got your phone message' },
  ],
  running: false,
});
const synced = mergeResumedMessages(localOnly, remoteResume, syncDeps);
assert.equal(synced.some((message) => message.role === 'user' && message.content === 'from phone'), true);
assert.equal(synced.some((message) => message.role === 'assistant' && message.content === 'got your phone message'), true);
assert.equal(synced.filter((message) => message.role === 'user' && message.content === 'hello').length, 1);
assert.equal(shouldAcceptRemoteResume(localOnly, synced, remoteResume, false), true);

const inflightSynced = mergeResumedMessages(localOnly, {
  messages: [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 'hi there from hermes' },
  ],
  inflight: { user: '[USER_MESSAGE]\nfrom phone\n[/USER_MESSAGE]', assistant: 'partial' },
  running: true,
}, syncDeps);
assert.equal(inflightSynced.some((message) => message.role === 'user' && message.content === 'from phone'), true);
assert.equal(inflightSynced[inflightSynced.length - 1].role, 'assistant');
assert.equal(inflightSynced[inflightSynced.length - 1].streaming, true);
console.log('hermes multi-client resume sync: ok');

id = 0;
const oldAnswer = '### 01 · 数量关系\n\n> **原题** 某机关有66名新入职人员分配到甲、乙、丙、丁四个科室。';
const replayed = mergeResumedMessages(
  [
    { id: 'u1', role: 'user', content: '复盘', streaming: false, tools: [], thinking: '', images: [], review: null },
    { id: 'a1', role: 'assistant', content: oldAnswer, streaming: false, tools: [], thinking: '' },
  ],
  {
    messages: [
      { role: 'user', text: '复盘' },
      { role: 'assistant', text: oldAnswer },
    ],
    inflight: { assistant: oldAnswer },
    running: true,
  },
  deps,
);
assert.equal(replayed.filter((message) => message.role === 'assistant').length, 1);
assert.equal(replayed[replayed.length - 1].content, oldAnswer);

const alreadyDone = [
  { id: 'u1', role: 'user', content: '复盘', streaming: false, tools: [], thinking: '' },
  { id: 'a1', role: 'assistant', content: oldAnswer, streaming: false, tools: [], thinking: '' },
];
assert.equal(ensureStreamingAssistant(alreadyDone, nextId).filter((m) => m.role === 'assistant').length, 1);
assert.equal(appendAssistantDelta(alreadyDone, oldAnswer, nextId).filter((m) => m.role === 'assistant').length, 1);

const doubled = normalizeHermesHistory([
  { role: 'user', text: '复盘' },
  { role: 'assistant', text: oldAnswer },
  { role: 'assistant', text: oldAnswer },
], deps);
assert.equal(doubled.filter((message) => message.role === 'assistant').length, 1);
console.log('hermes duplicate assistant replay: ok');

id = 0;
const voiceLocal = [
  { id: 'u1', role: 'user', content: '复盘', streaming: false, tools: [], thinking: '', images: [], audio: null, audioSec: 0, hadAudio: false, review: null },
  { id: 'a1', role: 'assistant', content: oldAnswer, streaming: false, tools: [], thinking: '' },
  {
    id: 'v1', role: 'user', content: '', streaming: false, tools: [], thinking: '',
    images: [], audio: 'data:audio/webm;base64,xx', audioSec: 8, hadAudio: true, review: null,
  },
  {
    id: 's1', role: 'assistant', content: '', streaming: true,
    tools: [{ name: 'terminal', done: false }], thinking: '',
  },
];
const voiceResume = mergeResumedMessages(voiceLocal, {
  messages: [
    { role: 'user', text: '[USER_MESSAGE]\n复盘\n[/USER_MESSAGE]' },
    { role: 'assistant', text: oldAnswer },
    { role: 'user', text: `[USER_MESSAGE]\n${audioLabelOf(8)}\n[/USER_MESSAGE]` },
  ],
  inflight: { assistant: '' },
  running: true,
}, {
  nextId,
  parseAudioLen,
  isAudioLabel,
});
assert.equal(voiceResume.filter((message) => message.role === 'user' && message.hadAudio).length, 1);
assert.equal(voiceResume[voiceResume.length - 1].streaming, true);
assert.equal(voiceResume[voiceResume.length - 1].tools[0].name, 'terminal');
assert.equal(voiceResume.find((message) => message.hadAudio)?.audio, 'data:audio/webm;base64,xx');

const afterUser = [
  ...alreadyDone,
  { id: 'v2', role: 'user', content: audioLabelOf(8), streaming: false, tools: [], thinking: '', hadAudio: true, audioSec: 8 },
];
const started = ensureStreamingAssistant(afterUser, nextId);
assert.equal(started[started.length - 1].streaming, true);
assert.equal(started.filter((message) => message.role === 'assistant').length, 2);
console.log('hermes voice streaming resume: ok');

assert.equal(eventMatchesSession({ type: 'message.start', session_id: 'a' }, 'a', 'stored-a'), true);
assert.equal(eventMatchesSession({ type: 'message.start', session_id: 'b' }, 'a', 'stored-a'), false);
assert.equal(eventMatchesSession({ type: 'message.start', session_id: 'stored-a' }, 'a', 'stored-a'), true);
assert.equal(eventMatchesSession({ type: 'message.delta' }, 'a', 'stored-a'), true);
assert.equal(eventMatchesSession({ type: 'gateway.ready', session_id: 'b' }, 'a', 'stored-a'), true);
assert.equal(resumeMatchesSession({ session_id: 'live-b', session_key: 'stored-b' }, 'live-a', 'stored-a'), false);
assert.equal(resumeMatchesSession({ session_id: 'live-a', resumed: 'stored-a' }, 'live-a', 'stored-a'), true);
assert.equal(resumeMatchesSession({ messages: [] }, 'live-a', 'stored-a'), true);

console.log('hermes session-scoped events: ok');

id = 0;
const otherSessionVoice = [
  {
    id: 'foreign', role: 'assistant', content: 'previous session answer about naming batches that is long enough',
    streaming: false, tools: [], thinking: '',
  },
  {
    id: 'voice-a', role: 'user', content: audioLabelOf(106), streaming: false,
    tools: [], thinking: '', images: [], audio: 'data:audio/webm;base64,xx',
    audioSec: 106, hadAudio: true, review: null, storedSessionId: 'session-a', sentAt: 1,
  },
];
const sessionBResume = {
  session_id: 'live-b',
  stored_session_id: 'session-b',
  messages: [
    { role: 'user', text: 'how to name the batch' },
    { role: 'assistant', text: 'lock the question grain to one 考法; this reply is long enough for the merge path' },
  ],
  running: false,
};
const switched = mergeResumedMessages(otherSessionVoice, sessionBResume, {
  nextId, parseAudioLen, isAudioLabel, sameSession: false, storedId: 'session-b',
});
assert.equal(switched.some((message) => message.hadAudio || message.audio || message.audioSec === 106), false);

const stampedLeak = mergeResumedMessages(otherSessionVoice, sessionBResume, {
  nextId, parseAudioLen, isAudioLabel, storedId: 'session-b',
});
assert.equal(stampedLeak.some((message) => message.audio === 'data:audio/webm;base64,xx'), false);

const unstampedVoice = otherSessionVoice.map((message) => ({ ...message, storedSessionId: undefined }));
const droppedOnSwitch = mergeResumedMessages(unstampedVoice, sessionBResume, {
  nextId, parseAudioLen, isAudioLabel, sameSession: false, storedId: 'session-b',
});
assert.equal(droppedOnSwitch.some((message) => message.audioSec === 106), false);

const sameSessionPending = mergeResumedMessages(
  [{
    id: 'voice-b', role: 'user', content: audioLabelOf(8), streaming: false,
    tools: [], thinking: '', images: [], audio: 'data:audio/webm;base64,yy',
    audioSec: 8, hadAudio: true, review: null, storedSessionId: 'session-b',
  }],
  {
    session_id: 'live-b',
    stored_session_id: 'session-b',
    messages: [
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: 'hi there from hermes' },
    ],
    running: false,
  },
  { nextId, parseAudioLen, isAudioLabel, storedId: 'session-b' },
);
assert.equal(sameSessionPending.some((message) => message.audioSec === 8 && message.audio === 'data:audio/webm;base64,yy'), true);
console.log('hermes cross-session voice isolation: ok');

// 粘贴和草稿曾缺少 MIME：预览和发送必须都走图片分支，PDF 仍是文件。
assert.equal(imageMimeOf({dataUrl: 'data:image/png;base64,AA=='}), 'image/png');
assert.equal(imageMimeOf({mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA=='}), 'image/jpeg');
assert.equal(imageMimeOf({mime: 'application/octet-stream', dataUrl: 'data:image/webp;base64,AA=='}), 'image/webp');
assert.equal(imageMimeOf({mime: 'application/pdf', dataUrl: 'data:application/pdf;base64,AA=='}), '');
assert.equal(imageMimeOf({name: 'fake.png', dataUrl: 'data:text/plain;base64,AA=='}), '');

const { materialsFromReport, repairMaterialCharts } = await import('../src/hermes/reviewFormat.js');

const reportMaterials = materialsFromReport([
  '### 材料一', '', '2024年末，广东省共有医疗卫生机构6.32万个，比上年增加。', '',
  '### 材料二', '', '2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。', '',
  '![材料图表](/q-images/b1/m02-bars.png)', '',
  '### 01 · 现期查找', '', '题干',
].join('\n'));
assert.deepEqual(reportMaterials.map((m) => m.images), [[], ['/q-images/b1/m02-bars.png']]);

const fakeChart = [
  '### 材料二', '',
  '> **材料**', '> ',
  '> 2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。', '> ',
  '> <center><b>2019—2024年东莞市软件和信息技术服务业营业收入</b></center>', '> ',
  '> ![图表](https://dummyimage.com/600x400/fff/000.png&text=2019:218.4,+2020:247.2)',
  '> *(柱状图数据：2019年218.4亿元、2020年247.2亿元)*', '',
  '### 06 · 增长量计算', '', '由柱状图数据，枚举各年增量。',
].join('\n');
const repaired = repairMaterialCharts(fakeChart, reportMaterials);
assert.match(repaired, /> !\[材料图表\]\(\/q-images\/b1\/m02-bars\.png\)/);
assert.doesNotMatch(repaired, /dummyimage|柱状图数据：|<center>/);
assert.match(repaired, /由柱状图数据，枚举各年增量。/);

const byContent = repairMaterialCharts(fakeChart.replace('### 材料二', '### 材料'), reportMaterials);
assert.match(byContent, /m02-bars\.png/);

const captionOnly = repairMaterialCharts([
  '### 材料二', '> 2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。',
  '> （柱状图数据：2019年218.4亿元）',
].join('\n'), reportMaterials);
assert.match(captionOnly, /m02-bars\.png/);
assert.doesNotMatch(captionOnly, /柱状图数据/);

const realKept = repairMaterialCharts([
  '### 材料二', '> ![材料图表](/q-images/b1/m02-bars.png)', '> *(柱状图数据：2019年218.4亿元)*',
].join('\n'), reportMaterials);
assert.equal(realKept.match(/m02-bars\.png/g).length, 1);
assert.doesNotMatch(realKept, /柱状图数据/);

const unknown = repairMaterialCharts([
  '> ![图表](https://dummyimage.com/600x400/fff/000.png&text=1)', '> *(柱状图数据：2019年218.4亿元)*',
].join('\n'), []);
assert.doesNotMatch(unknown, /dummyimage/);
assert.match(unknown, /柱状图数据/);

console.log('material chart repair: ok');

const { reportTags } = await import('../server/knowledgeContent.js');
assert.deepEqual(reportTags([
  '| 题号 | 知识点 |', '|---|---|',
  '| 6 | 资料分析-比重类-现期、基期与隔级比重 |',
  '| 7 | 资料分析-ABRX类-增长率计算模型、资料分析-比重类-比重趋势、比重差与比值差 |',
].join('\n')).map((e) => e.tag), [
  '资料分析-比重类-现期、基期与隔级比重',
  '资料分析-ABRX类-增长率计算模型',
  '资料分析-比重类-比重趋势、比重差与比值差',
]);
console.log('report tags keep 、 inside one tag: ok');

const transcribed = repairMaterialCharts([
  '### 材料二', '', '> **材料**',
  '> 2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。', '> ',
  '> **2019—2024年东莞市营业收入柱状图**', '> 2019年：218.4亿元；2020年：247.2亿元。', '',
  '> **原题**', '> 2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。下列说法正确的是', '',
  '### 材料一', '', '> **材料**', '> 2024年末，广东省共有医疗卫生机构6.32万个，比上年增加。',
].join('\n'), reportMaterials);
assert.match(transcribed, /> !\[材料图表\]\(\/q-images\/b1\/m02-bars\.png\)/);
assert.doesNotMatch(transcribed, /柱状图\*\*|218\.4/);
assert.match(transcribed, /> \*\*原题\*\*\n> 2024年，东莞市/);
assert.match(transcribed, /医疗卫生机构6\.32万个，比上年增加。$/);

const tableRewrite = repairMaterialCharts([
  '> 2024年，东莞市深入推进制造业数字化转型，数字经济核心产业发展势头良好。',
  '> | 年份 | 收入 |', '> | :--- | :--- |', '> | 2019 | 218.4 |',
].join('\n'), reportMaterials);
assert.equal(tableRewrite.match(/m02-bars\.png/g).length, 1);
assert.doesNotMatch(tableRewrite, /\| 2019/);
assert.equal(repairMaterialCharts(tableRewrite, reportMaterials), tableRewrite);
console.log('transcribed material chart restore: ok');
