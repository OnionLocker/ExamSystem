import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parse } from '@babel/parser';
import { imageMimeOf, normalizeHermesHistory } from '../src/hermes/hermesProtocol.js';
import { buildQuizPrompt } from '../src/hermes/quizPrompt.js';
import { audioLabelOf, isAudioLabel, parseAudioLen } from '../src/hermes/voiceLabel.js';

const source = readFileSync(new URL('../src/hermes/HermesChat.jsx', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const component = ast.program.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'HermesChat');
const callback = component.init.body.body.flatMap((node) => node.declarations || [])
  .find((node) => node.id.name === 'send').init.arguments[0];
const sendSource = source.slice(callback.start, callback.end);
const ref = (current) => ({ current });
const voice = () => ({
  id: 'voice', name: 'voice.webm', sec: 12,
  blob: new Blob(['test recording'], { type: 'audio/webm' }),
  dataUrl: 'data:audio/webm;base64,dGVzdA==',
});

// Execute the real send callback; only React state and external I/O are simulated.
function harness({ input = '', audio = null, transcribe, submit } = {}) {
  const calls = [];
  let sequence = 0;
  const state = {
    input, pendingAudio: audio, pendingImages: [], pendingReview: null, messages: [],
    busy: false, attaching: false, recording: false, sessionLoading: false,
    browsedSessionId: null, banner: '', status: '',
    recFinalizingRef: ref(false), sendingRef: ref(false), sessionRequest: ref(null),
    sessionVersion: ref(0), hermesContextRef: ref(null), messageCountRef: ref(0),
    practiceReviewRef: ref(null), messagesRef: ref([]), activeStoredIdRef: ref('stored'),
    sidRef: ref('live'), executionTurnRef: ref(null), pendingVoiceNotesRef: ref(new Map()),
    SILENT_BOOKKEEPING: '', DIAGRAM_NUDGE: '',
    audioLabelOf, parseAudioLen, imageMimeOf, buildQuizPrompt,
    uid: () => `message-${++sequence}`,
    voiceNotePath: () => '/project/data/voice-notes/20261113-120000-voice.md',
    readVoiceRecap: () => ({}), writeVoiceRecap() {},
    api: async (url, options) => {
      if (url.includes('/learner/snapshot')) {
        calls.push({ method: 'snapshot' });
        return { compact: '全局快照测试标记' };
      }
      assert.equal(url, '/api/hermes/transcribe');
      calls.push({ method: 'transcribe', options });
      return transcribe ? transcribe() : { status: 'success', text: '这是口述内容。' };
    },
    gwRef: ref({ connectionState: 'open', request: async (method, params) => {
      assert.equal(method, 'prompt.submit');
      calls.push({ method, params });
      return submit?.();
    } }),
  };
  for (const key of ['input', 'pendingAudio', 'pendingImages', 'pendingReview', 'messages', 'busy', 'attaching', 'banner', 'status']) {
    state[`set${key[0].toUpperCase()}${key.slice(1)}`] = (next) => {
      state[key] = typeof next === 'function' ? next(state[key]) : next;
    };
  }
  return { state, calls, send: runInNewContext(`(${sendSource})`, state) };
}

const typed = harness({ input: '你好' });
await typed.send();
assert.deepEqual(typed.calls.map((call) => call.method), ['prompt.submit']);
assert.match(typed.calls[0].params.text, /\[USER_MESSAGE\]\n你好\n\[\/USER_MESSAGE\]/);
assert.doesNotMatch(typed.calls[0].params.text, /VOICE_TRANSCRIPT/);

for (const input of ['申论里的概括题怎么找点？', '继续学习资料分析', '帮我看看言语理解哪里薄弱']) {
  const study = harness({ input });
  await study.send();
  assert.deepEqual(study.calls.map(call => call.method), ['prompt.submit']);
  assert.match(study.calls[0].params.text, /只读教学索引指定的模块画像/);
  assert.doesNotMatch(study.calls[0].params.text, /LEARNER_SNAPSHOT|exam-sprint-plan/);
}
const spokenStudy = harness({ audio: voice(), transcribe: () => ({ status: 'success', text: '继续学资料分析' }) });
await spokenStudy.send();
assert.deepEqual(spokenStudy.calls.map(call => call.method), ['transcribe', 'prompt.submit']);
assert.doesNotMatch(spokenStudy.calls.at(-1).params.text, /learner_snapshot.py --compact|exam-sprint-plan/);

const stt = Promise.withResolvers();
const audio = voice();
const spoken = harness({ audio, transcribe: () => stt.promise });
const sending = spoken.send();
assert.deepEqual(spoken.calls.map((call) => call.method), ['transcribe']);
assert.equal(spoken.calls[0].options.method, 'POST');
assert.equal(spoken.calls[0].options.body, audio.blob);
assert.equal(spoken.state.attaching, true);
assert.equal(spoken.state.messages.length, 0);
assert.equal(spoken.state.pendingAudio, audio);
await spoken.send();
assert.equal(spoken.calls.length, 1, 'a second click must not duplicate transcription');
stt.resolve({ status: 'success', text: '这是口述内容。' });
await sending;
assert.deepEqual(spoken.calls.map((call) => call.method), ['transcribe', 'prompt.submit']);
assert.equal(spoken.state.attaching, false);
assert.equal(spoken.state.pendingAudio, null);
const prompt = spoken.calls[1].params.text;
assert.match(prompt, /\[VOICE_TRANSCRIPT\]\n这是口述内容。\n\[\/VOICE_TRANSCRIPT\]/);
assert.match(prompt, /\[USER_MESSAGE\]\n语音 12秒\n\[\/USER_MESSAGE\]/);
assert.equal(spoken.state.messages[0].audioSec, 12);
const [restored] = normalizeHermesHistory([{ role: 'user', text: prompt }], {
  nextId: () => 'restored', parseAudioLen, isAudioLabel,
});
assert.equal(restored.hadAudio, true);
assert.equal(restored.audioSec, 12);
assert.equal(restored.content, '语音 12秒');

for (const transcribe of [
  () => { throw new Error('STT unavailable'); },
  () => ({ status: 'error', message: 'no speech' }),
  () => ({ status: 'success', text: '  ' }),
]) {
  const recording = voice();
  const failed = harness({ input: '附言', audio: recording, transcribe });
  await failed.send();
  assert.deepEqual(failed.calls.map((call) => call.method), ['transcribe']);
  assert.equal(failed.state.input, '附言');
  assert.equal(failed.state.pendingAudio, recording);
  assert.equal(failed.state.messages.length, 0);
  assert.equal(failed.state.attaching, false);
  assert.equal(failed.state.sendingRef.current, false);
  assert.match(failed.state.banner, /录音已保留/);
}

let failPrompt = true;
const retry = harness({ input: '附言', audio: voice(), submit: () => {
  if (failPrompt) throw new Error('gateway unavailable');
} });
await retry.send();
assert.equal(retry.state.input, '附言');
assert.equal(retry.state.pendingAudio.transcript, '这是口述内容。');
assert.equal(retry.state.messages.length, 0);
assert.equal(retry.state.busy, false);
failPrompt = false;
await retry.send();
assert.deepEqual(retry.calls.map((call) => call.method), ['transcribe', 'prompt.submit', 'prompt.submit']);
assert.match(retry.calls[2].params.text, /\[USER_MESSAGE\]\n附言\n\[\/USER_MESSAGE\]/);
assert.match(retry.calls[2].params.text, /\[VOICE_TRANSCRIPT\]\n这是口述内容。/);

const delayed = Promise.withResolvers();
const switched = harness({ input: '附言', audio: voice(), transcribe: () => delayed.promise });
const pending = switched.send();
switched.state.sessionVersion.current++;
delayed.resolve({ status: 'success', text: '迟到的转写' });
await pending;
assert.deepEqual(switched.calls.map((call) => call.method), ['transcribe']);
assert.equal(switched.state.input, '附言');
assert.equal(switched.state.pendingAudio.transcript, '迟到的转写');
assert.equal(switched.state.messages.length, 0);
assert.match(switched.state.banner, /会话已切换/);
assert.equal(switched.state.attaching, false);
assert.equal(switched.state.sendingRef.current, false);

console.log('Hermes voice send: STT ordering, text bypass, failure recovery, cached retry, session switch and history hydration OK');
