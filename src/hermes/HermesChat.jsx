// Hermes 对话页
//
// 走 JSON-RPC over WebSocket 直连 Hermes 的 gateway（经 Express 代理），
// 与官方 dashboard 的 Chat 用的是同一套协议和同一个 agent，
// 因此这里能看到并续接微信、cron、CLI 的全部会话。
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Send, Square, MessageSquare, Loader2, Brain, X, Image as ImageIcon,
  ScanSearch, NotebookPen, Upload, Maximize2, Minimize2, Expand, Shrink, FileText, Mic,
  PictureInPicture2, Check, Plus,
  Calculator,
} from 'lucide-react';

import { api, getToken } from '../api.js';
import { parseSqliteTime } from '../sqliteTime.js';
import HermesGateway from './gateway.js';
import { audioLabelOf, fmtVoiceQuote, isAudioLabel, parseAudioLen } from './voiceLabel.js';
import BackgroundNotice from './BackgroundNotice.jsx';
import MarkdownMessage from './MarkdownMessage.jsx';
import ToolCard from './ToolCard.jsx';
import { getToolActivity } from './toolActivity.js';
import { buildQuizPrompt } from './quizPrompt.js';
import { speedReviewPrompt, speedMarkdownForBrowser } from '../speedMath/review.js';
import { canDropVoiceContext, quizToolReceipt, verifyHermesExecution } from './hermesExecution.js';
import QuotaBar from './QuotaBar.jsx';
import HermesSidebar from './HermesSidebar.jsx';
import HermesContextPickers from './HermesContextPickers.jsx';
import ReviewFloater from './ReviewFloater.jsx';
import { HIDDEN_SOURCES, sessionPickerMode } from './hermesLayout.js';
import {
  appendAssistantDelta as appendAssistantDeltaState,
  coerceResumePayload,
  debtReviewOf,
  imageMimeOf,
  ensureStreamingAssistant,
  eventMatchesSession,
  eventText,
  finishAssistantMessage,
  mergeResumedMessages,
  visibleAssistantReply,
  resumeMatchesSession,
  shouldAcceptRemoteResume,
} from './hermesProtocol.js';

let msgSeq = 0;
const uid = () => `m${++msgSeq}`;

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const PDF_MAX_BYTES = 30 * 1024 * 1024;
const FILE_MAX_BYTES = 50 * 1024 * 1024;
const AUDIO_MAX_BYTES = 200 * 1024 * 1024;

const pickRecorderMime = () => {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  return [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/aac',
    'audio/ogg;codecs=opus',
  ].find((t) => MediaRecorder.isTypeSupported(t)) || '';
};

const extFromAudioMime = (mime) => {
  const t = String(mime || '').toLowerCase();
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
  if (t.includes('ogg') || t.includes('opus')) return 'ogg';
  if (t.includes('wav')) return 'wav';
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
  return 'webm';
};

const normalizeAudioDataUrl = (dataUrl) =>
  String(dataUrl || '').replace(/^data:audio\/([^;,]+)[^,]*,/, 'data:audio/$1;base64,');

// cron / 微信会话虽然不展示，仍会占 session.list 的返回名额；多取一些，
// 避免自动会话把较早的本地对话挤出侧栏。
const DIAGRAM_RULE = '讲解配图：容斥、行程、排列组合、概率、工程、浓度、几何这类“结构本身就是难点”的题，在 `#### 考场解法` 里配一张讲解示意图。用 terminal 执行 `python3 /home/ubuntu/ExamSystem/scripts/draw_diagram.py --slug 短词`，JSON 规格从标准输入传入，模板和字段只看 `/home/ubuntu/ExamSystem/hermes-skills/gd-gongkao-coach/references/diagram-drawing.md`（第一次画先读它，这不算读源码）。把返回的 `markdown` 原样单独成段贴在对应讲解旁；返回 ok:false 说明数字算错，重算后再画，两次失败就不放图。整场最多 3 张，优先错题和空题；一行公式能算完的题不画。禁止 ASCII 字符画、Mermaid、自写 SVG/HTML。';
// 同一类题每次复盘都要按同一套方法讲：知识点页就是教案
const CANON_RULE = '解法口径（硬性）：知识点页是老师的教案，`#### 考场解法` 的主解法必须照本题知识点页的「考场标准动作」和对应模型写，第一句点明用的是哪个模型（例如「模型 5 · 一行总分方程」），步骤顺序与知识点页一致，不得临场另起一套。知识点页写明“唯一推荐/首选/铁律”的，不得换成别的方法当主解法；更快的其他做法最多在末尾加一行「备选：……」。`#### 草稿诊断` 以知识点页标准动作为尺子，指出偏离了哪一步；`#### 下次动作` 复述标准动作的第一步。知识点页没覆盖本题考法时，主解法可以自拟，但必须在 `#### 下次动作` 末尾写「知识点页未覆盖此考法，建议补录」。`### 01 · 题型名` 的题型名用知识点页节点标题。';
const ziliaoSpeedRule = (root) => `10. 资料分析的 \`#### 考场解法\` 按 ${root}/hermes-skills/gd-gongkao-coach/references/ziliao-speed-tricks.md 选算法，写第一道资料题前先读一次：第一行写选项判断（最小相对差距约多少、有没有漏除 1+r 等陷阱值、哪些选项可直接排除）；列式后写所选技巧和一句理由（例如「4.5%≈1/22，误差约 1%，选项差 4%，够用」），给 1～2 行能照写的算式。禁止通篇默认截位直除；只有选项相对差距 <3% 或没有可用结构时才直除或估商代入，并写明理由。用户草稿用的拆分、凑整等方法误差够用的，先认这一步对，再给更短写法。`;
const canonFetchRule = (root) => `${CANON_RULE}\n写第一道题的 \`#### 考场解法\` 之前，先用 terminal 执行 \`node ${root}/scripts/knowledge-content.mjs get '完整知识点标签'\` 读取本场涉及的知识点页（同一标签只读一次，带 -@节点 的标签取 -@ 前的三级标签再看对应节点），这不算读源码。`;
// 本场结语：逐题部分讲过的不再抄一遍，只做逐题讲解做不到的事——
// 同根因的题并成一条、对照画像和上次复盘的要求、给下一场能核对的验收。
const CLOSING_RULE = [
  '8. 最后一题讲完后另起 `### 本场结语`。结语不是逐题摘要：每题的草稿诊断和下次动作上面已经写过，禁止换个说法再抄一遍。它只做逐题讲解做不到的事，依次写：',
  '- `### 本场结语` 下第一行一句话定性，不加小标题：对错、总用时、主问题在哪（「X/Y，总用时 MM:SS，主问题是……」）。',
  '- `#### 学情对照`：只写有依据的，每项一两句。① 本场考点进场前的掌握、熟练度和历史用时（看 [LEARNING_HISTORY]，没有就看快照；首次作答就写「首次作答，无历史可比」），本场是进步、持平还是退步；② 系统提示 USER PROFILE 里记录过、本场又出现的习惯或卡点，按画像要求的讲法处理；③ [LEARNING_HISTORY] 最近几场结语里的要求，适用本场的逐条判做到没有，没做到的点名题号；同一要求已连续两场以上没做到，不再原话重复，下面换一个更小、更好检查的动作，或者安排重做。',
  '- `#### 主要问题`：先把错题、空题和明显超时的题全部过一遍，同一根因的题合并成一条（题号写全，合计失分或用时），按损失排序（先失分后超时），最多 2 条，小问题留在逐题里。每条分四行：**判定**（这一步不该错／本场必须纠正；偶发难点就说明是偶发）、**出错起点**（草稿上从哪一步开始偏，引用实际式子或行为）、**标准动作**（只给一个，写成草稿纸上的第一笔，要能同时管住这一组题，不是照抄某题的下次动作）、**验收**（下一场能直接核对的证据：有依据的用时、草稿上必须出现或不再出现什么）。根因不同的题不要硬凑成一条，同一根因不要拆成几条。',
  '- `#### 继续保持`：一条有证据、有分数价值的动作（题号＋用时或草稿证据）；没有就省略这一节。',
  '- `#### 下一步`：① 重做：列出该重做的题号，需要时提醒我说「打包重做」生成重做题集；② 推进：本考点是先做一次限时验收，还是可以封存转下一个，依据快照和画像里的推进偏好说明理由，不在结语里出题；③ 白纸复现：指定一道题，让我合上讲评，在白纸上写出关键的两三行。',
  '明显超时要有参照：本场同类题的最快用时、画像里的历史中位用时；报告里的「慢题参考线」按本场均时算，全场都慢时会失灵，不能单独当标准。结语可以用中文讲掌握、熟练度、历史正确率和用时、知识债——这是给我看的学情，不是簿记；命令、写库、工具输出和置信度仍然不提。',
].join('\n');
const STRICT_RULE = '严师驱动规约：目标是公考得分，不是证明用户很努力。时长、吃苦和自我评价不算掌握证据，只看正确率、用时、草稿动作和能否复现。对高频、可避免、直接造成失分且能靠标准动作纠正的错误，明确说“这一步不该错/本场必须纠正”；按“判定→出错起点→唯一标准动作→下一次验收证据”输出。重复犯同一错误时减少安慰，安排最短针对性复做；不布置与提分无关的苦工。只批评行为，不攻击人格；表扬只给有证据、可复现且有分数价值的动作。严厉靠具体：说清错在哪一步、亏了多少分或时间，不用「全盘皆输」「致命伤」这类不带信息的夸张。全篇的用时目标都要有依据（同类题用户自己的实测用时、画像里的历史用时、用户确认过的目标）；知识点页里「10 秒」「15 秒秒杀」是口号，不能当目标，没有依据就只报实际用时。';
// 每道题都要点评：没有草稿也要从用时和选项倒推路径，不许用「没问题，继续保持」跳过。
const REVIEW_ALWAYS_DIAGNOSE = [
  '4. 每一题都要点评，没有例外。没有草稿的题，`#### 草稿诊断` 第一句写「本题无草稿」，再用「用时＋你的答案＋四个选项」倒推实际路径：用时长短是主要线索，几秒内多是关键词直取，超过半分钟多是逐项排除或回头复读；把最可能的那一种写清楚，并说依据。禁止编造停留、涂改、回读。有草稿的按草稿逐处对。',
  '5. `#### 下次动作` 一题都不能省；对题也要写清「这题为什么对、考场上最快怎么走」。禁止用「没问题，继续保持」「确认通过」这类一句话收尾。',
  '5b. 言语题（逻辑填空、片段阅读、语句表达）按这个顺序起头：`**作答结果**` 下一行写 `**题型**：逻辑填空（语境分析）`，再接 `本题考察知识点：…`，然后单独一行 `**解法**：语境对应＋词义辨析（先定横线前后逻辑关系，再拆语素辨词）`。题型写到「逻辑填空（语境分析）」「片段阅读（中心理解题）」「语句表达（语句填空题）」这一粒度，不能只写「言语」或只写考点名；解法写本题主方法名，一句话说清这题靠什么动作拿分。',
  '5c. 言语的 `#### 考场解法` 用第一人称考场视角：第一眼看什么、第几秒砍掉哪两项、剩下两项比的是哪一处原文线索，每个干扰项点名它错在哪一层（范围、主体、程度、条件、无中生有）。禁止「第一步…第二步…故正确答案为 C」的机构解析腔，禁止照抄报告里现成的解析。',
];
const SILENT_BOOKKEEPING = 'Keep all mastery/profile bookkeeping completely silent and internal. Never mention commands, database writes, tool output, mastery scores, confidence, sample counts, or bookkeeping summaries in the final answer unless I explicitly ask for statistics.';
// 结语的学情对照要讲掌握度：那是讲给我听的，不算簿记
const REVIEW_BOOKKEEPING = `${SILENT_BOOKKEEPING} One exception: the 学情对照 section of 本场结语 may describe my learner state in plain Chinese (mastery and fluency labels, recent accuracy and typical time, knowledge debt) — that is coaching, not bookkeeping.`;
// 复盘时附上的学情：本场考点的画像 + 最近几场复盘的结语和我复盘后说过的话
const learningHistoryBlock = (ctx) => {
  const reviews = Array.isArray(ctx?.reviews) ? ctx.reviews : [];
  if (!ctx?.focus && !reviews.length) return '';
  return [
    '[LEARNING_HISTORY — 系统据画像和复盘存档补入，供 `### 本场结语` 的「学情对照」使用，不要在正文里整段复述]',
    ...(ctx.focus ? ['## 本场考点画像（复盘开始时；标了「已含本场记录」的，本场作答已计入）', ctx.focus] : []),
    ...(reviews.length ? ['## 最近几场复盘的结语（新的在前，讲评存档原文；旧场次用的是旧版式，只取内容，本场照新规则写）'] : []),
    ...reviews.flatMap((r) => [
      `### ${[r.at, r.type].filter(Boolean).join(' · ')}《${r.title}》`,
      // 旧结语的小标题改成【】，免得被当成本场结语的模板照抄
      String(r.closing || '').replace(/^#{1,6}[ \t]+(.+)$/gm, '【$1】'),
      ...(r.said?.length ? ['复盘后我说过：', ...r.said.map((s) => `- ${s}`)] : []),
    ]),
    '[/LEARNING_HISTORY]',
  ].join('\n');
};
// 语音轮结束后音频会被清掉，历史里只剩「语音 N秒」。笔记里的原话要点在同一会话的
// 下一条消息里补进去，之后每一轮 Hermes 都看得到用户说过什么。
const VOICE_RECAP_KEY = 'hermes.voiceRecap.v1';
const readVoiceRecap = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(VOICE_RECAP_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};
const writeVoiceRecap = (stored, names) => {
  const all = readVoiceRecap();
  if (names.length) all[stored] = names.slice(-8);
  else delete all[stored];
  try { localStorage.setItem(VOICE_RECAP_KEY, JSON.stringify(all)); } catch { /* private mode */ }
};
const DIAGRAM_NUDGE = '【排版】禁止在代码块里用 ├── └── │ 或方框线拼字符树、流程图、示意图。要表达题型梯度、考法分类、知识框架、全景图谱等层级结构，或集合、线段、比例、分步等结构时，先加载 kaogong:teaching-diagrams，用 python3 /home/ubuntu/ExamSystem/scripts/draw_diagram.py 出图（层级结构用 tree 模板），把返回的 markdown 原样贴出；模板画不了就用普通列表，不用字符画。';

const SESSION_LIST_LIMIT = 200;
const SESSION_SYNC_MS = 10000;

// 上次的会话列表缓存。进页面时先用它把左栏渲染出来，等 WS 连上再静默替换成新数据，
// 这样首屏不用干等「握手 + DB 查询」。sessionStorage 而不是 localStorage：
// 关掉标签页就失效，避免长期拿着过期列表。
const SESSION_CACHE_KEY = 'hermes.sessions.v1';
const ACTIVE_SESSION_KEY = 'hermes.activeSession.v1';

const readCachedSessions = () => {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeCachedSessions = (list) => {
  try {
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(list));
  } catch { /* 隐私模式下 sessionStorage 可能不可写，缓存失败不影响功能 */ }
};

const readCachedActiveSession = () => {
  try { return sessionStorage.getItem(ACTIVE_SESSION_KEY) || null; }
  catch { return null; }
};

const writeCachedActiveSession = (id) => {
  try {
    if (id == null) sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    else sessionStorage.setItem(ACTIVE_SESSION_KEY, String(id));
  } catch { /* session recovery remains best-effort */ }
};

// 一次最多带几张草稿纸。每张 PNG 转成 base64 有 300KB~1MB，
// 带太多会把 prompt 撑爆，也会让模型的注意力散掉。

const IS_STANDALONE =
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
    || window.navigator.standalone === true);

const osFullscreenEl = () => document.fullscreenElement || document.webkitFullscreenElement;

const requestOsFullscreen = () => {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return Promise.reject(new Error('no api'));
  return Promise.resolve(req.call(el, { navigationUI: 'hide' }));
};

const exitOsFullscreen = () => {
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  if (!exit || !osFullscreenEl()) return Promise.resolve();
  return Promise.resolve(exit.call(document));
};

const fmtSec = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const RecWave = ({ stream }) => {
  const [levels, setLevels] = useState(() => Array.from({ length: 20 }, () => 5));
  useEffect(() => {
    if (!stream) return undefined;
    let raf = 0;
    let ac;
    let fake;
    const n = 20;
    const paintFake = () => {
      fake = window.setInterval(() => {
        const t = Date.now() / 130;
        setLevels(Array.from({ length: n }, (_, i) => 5 + Math.abs(Math.sin(t + i * 0.42)) * 13));
      }, 80);
    };
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('no AudioContext');
      ac = new AC();
      const src = ac.createMediaStreamSource(stream);
      const an = ac.createAnalyser();
      an.fftSize = 64;
      an.smoothingTimeConstant = 0.5;
      src.connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      const tick = () => {
        an.getByteFrequencyData(data);
        setLevels(Array.from({ length: n }, (_, i) => 4 + ((data[2 + i] || 0) / 255) * 16));
        raf = requestAnimationFrame(tick);
      };
      if (ac.state === 'suspended' && ac.resume) ac.resume().then(tick, tick);
      else tick();
    } catch {
      paintFake();
    }
    return () => {
      cancelAnimationFrame(raf);
      if (fake) window.clearInterval(fake);
      ac?.close?.();
    };
  }, [stream]);
  return (
    <span className="flex items-end gap-[2px] h-[18px]" aria-hidden="true">
      {levels.map((h, i) => (
        <span key={i} className="w-[2px] rounded-full bg-current" style={{ height: `${h}px` }} />
      ))}
    </span>
  );
};

const VoiceWaves = ({ playing }) => (
  <svg width="1.07em" height="1.07em" viewBox="0 0 16 16" fill="none" aria-hidden className={playing ? 'voice-playing' : ''}>
    <path d="M10.6 6a2.2 2.2 0 0 0 0 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M8.2 4.5a4.2 4.2 0 0 0 0 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M5.8 3a6.2 6.2 0 0 0 0 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="13.1" cy="8" r="1.15" fill="currentColor" />
  </svg>
);

const VoiceBubble = ({ src, sec = 0, onDuration }) => {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  // em 而不是 px：正文放大时语音条跟着一起放大，不会缩成一小条
  const width = `${(78 + Math.min(Math.max(Number(sec) || 1, 1), 60) * 2.1) / 15}em`;

  const toggle = () => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (playing) {
      el.pause();
      return;
    }
    document.querySelectorAll('audio[data-voice]').forEach((a) => {
      if (a !== el) a.pause();
    });
    el.play().catch(() => {});
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!src}
      title={src ? (playing ? '暂停' : '播放') : '录音已不在本地'}
      className="relative flex items-center justify-end gap-1.5 h-[2.67em] pr-3.5 pl-4 mr-1.5 rounded-[10px] bg-[#1a1a1a] text-[#f7efe0] disabled:opacity-90"
      style={{ width }}
    >
      <span className="text-[1em] tabular-nums leading-none">{fmtVoiceQuote(sec)}</span>
      <VoiceWaves playing={playing} />
      <span className="absolute -right-[5px] top-1/2 -mt-[5px] w-0 h-0 border-y-[5px] border-y-transparent border-l-[6px] border-l-[#1a1a1a]" />
      {src ? (
        <audio
          ref={audioRef}
          data-voice=""
          src={src}
          className="hidden"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (!(sec > 0) && Number.isFinite(d) && d > 0) onDuration?.(Math.round(d));
          }}
        />
      ) : null}
    </button>
  );
};

const fmtDateTime = (raw) => {
  if (!raw) return '';
  const date = new Date(parseSqliteTime(raw));
  if (Number.isNaN(date.getTime())) return String(raw);
  return date.toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
};

const fmtBubbleTime = (ms) => {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

// 只放大对话正文（表格/Markdown），不动顶栏和浏览器缩放。
// 整数百分比，避开 1.15 这类浮点对不上 localStorage 读回来的问题。
const FONT_KEY = 'hermes.fontScale';
const FONT_STEPS = [85, 100, 115, 130, 150, 175];
const readFontScale = () => {
  try {
    const v = Number(localStorage.getItem(FONT_KEY));
    if (FONT_STEPS.includes(v)) return v;
  } catch { /* 隐私模式 */ }
  return 100;
};

// 口述笔记的落盘路径。录音不落库，会话一回收就听不到了，所以每段录音都先留一份
// 文字底稿；文件名带时间戳，一段一个文件，方便日后按时间翻。
const voiceNotePath = (projectRoot) => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${projectRoot}/data/voice-notes/${stamp}-${String(d.getMilliseconds()).padStart(3, '0')}-voice.md`;
};

const fmtTokens = (n) => {
  const v = Number(n) || 0;
  if (v >= 1000000) return `${(v / 1048576).toFixed(v >= 10485760 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (v >= 1000) return `${Math.round(v / 1000)}K`;
  return String(v);
};

const fmtMinutes = (sec) => {
  const s = Math.max(0, Math.round(sec || 0));
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒` : `${s} 秒`;
};

// 消息导航刻度：静止 12px，指针最近处放大到 26px，34px 内平滑过渡成波浪
const TICK_MIN_W = 12;
const TICK_LIFT = 14;
const TICK_FALLOFF = 34;

const ReviewChip = ({ review, onOpen, onRemove, dark }) => (
  <div className={`inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl border max-w-full ${
    dark ? 'bg-white/10 border-white/20 text-white' : 'bg-[#f4f0e6] border-[#e8d5b0] text-[#1a1a1a]'
  }`}>
    {onOpen ? (
      <button type="button" onClick={() => onOpen(review)} className="inline-flex items-center gap-1.5 min-w-0">
        <FileText size="0.8em" className={`shrink-0 ${dark ? 'text-[#e8d5b0]' : 'text-[#6b5428]'}`} />
        <span className="text-[0.75em] font-black truncate max-w-[280px]">{review.label || review.name || review.title}</span>
      </button>
    ) : (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <FileText size="0.8em" className={`shrink-0 ${dark ? 'text-[#e8d5b0]' : 'text-[#6b5428]'}`} />
        <span className="text-[0.75em] font-black truncate max-w-[280px]">{review.label || review.name || review.title}</span>
      </span>
    )}
    {onRemove ? (
      <button
        type="button"
        onClick={onRemove}
        aria-label="移除附件"
        className="w-[1.07em] h-[1.07em] rounded-full bg-[#1a1a1a] text-white flex items-center justify-center shrink-0"
      >
        <X size="0.6em" />
      </button>
    ) : null}
  </div>
);

const HermesChat = ({ seed, onSeedConsumed, active = true, fullscreen = false, onToggleFullscreen, headerExtra }) => {
  const location = useLocation();
  const gwRef = useRef(null);
  const hermesContextRef = useRef(null);
  const hermesContextPromiseRef = useRef(null);
  const [connState, setConnState] = useState('idle');
  const [sessions, setSessions] = useState(() => readCachedSessions());
  const [sessionsLoading, setSessionsLoading] = useState(false);
  // sid 是 gateway 的活动会话 id（session.create/resume 返回），与列表里的存档 id 不同
  const [sid, setSid] = useState(null);
  const [activeStoredId, setActiveStoredId] = useState(() => readCachedActiveSession());
  const [messages, setMessages] = useState([]);
  // 浏览历史只替换显示内容，运行会话仍接收事件并完成封存、归档。
  const [browsedSession, setBrowsedSession] = useState(null);
  const browsedSessionId = browsedSession?.id;
  const viewMessages = browsedSession ? browsedSession.messages : messages;
  const messagesRef = useRef([]);
  const messageCountRef = useRef(0);
  useEffect(() => {
    messagesRef.current = messages;
    messageCountRef.current = messages.length;
  }, [messages]);
  const [sessionLoading, setSessionLoading] = useState(false);
  const sessionRequest = useRef(null);
  const sessionVersion = useRef(0);
  const sessionCache = useRef(new Map());
  const lastSessionSync = useRef(0);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [banner, setBanner] = useState('');
  const [showThinking, setShowThinking] = useState(false);
  const [pendingImages, setPendingImages] = useState([]);
  const [pendingAudio, setPendingAudio] = useState(null);
  const [popout, setPopout] = useState(null);
  const [recording, setRecording] = useState(false);
  // 当前模型是否支持语音输入（来自 /api/model 的 active profile）
  const [voiceSupported, setVoiceSupported] = useState(null);
  const [voiceBlockedLabel, setVoiceBlockedLabel] = useState('');
  // 拉取当前模型的语音能力：active 模型不支持语音时禁用录音并提示
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await api('/api/model');
        if (!alive) return;
        const active = (r.profiles || []).find((p) => p.id === r.active);
        setVoiceSupported(active ? Boolean(active.supports_audio) : true);
        setVoiceBlockedLabel(active ? active.label : '');
      } catch { /* 拉不到就按支持处理（保持原行为） */ }
    };
    void load();
    return () => { alive = false; };
  }, [active]);
  const [recordSec, setRecordSec] = useState(0);
  const [recStream, setRecStream] = useState(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 1440);
  const pickerMode = sessionPickerMode(viewportWidth);
  const overlayPicker = pickerMode === 'sheet' || fullscreen;
  const [dragOver, setDragOver] = useState(false);
  const [osFs, setOsFs] = useState(() => !!osFullscreenEl());
  const [fontScale, setFontScale] = useState(readFontScale);
  // 「带上错题 + 草稿纸」用的：practiceRuns 是最近交过卷的几场练习
  const [showPicker, setShowPicker] = useState(false);
  const [pickerSeed, setPickerSeed] = useState('practice');
  const [practiceRuns, setPracticeRuns] = useState([]);
  // 「带上真题复盘」：把某场模考的录屏行为报告塞进输入框，接着追问
  const [showReview, setShowReview] = useState(false);
  const [examReviews, setExamReviews] = useState([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  // 「申论复盘」：选一份申论交卷，发送后 Hermes 先跑评分脚本再点评
  const [showShenlun, setShowShenlun] = useState(false);
  const [shenlunSubmissions, setShenlunSubmissions] = useState([]);
  const [shenlunLoading, setShenlunLoading] = useState(false);
  const [speedMathRuns, setSpeedMathRuns] = useState([]);
  const [speedMathLoading, setSpeedMathLoading] = useState(false);
  const [runsLoading, setRunsLoading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [pendingReview, setPendingReview] = useState(null);
  const [reviewPreview, setReviewPreview] = useState(null);
  const [reviewMd, setReviewMd] = useState('');
  const [reviewMdErr, setReviewMdErr] = useState('');
  const [activeMessageId, setActiveMessageId] = useState(null);
  // 网关每轮随 message.complete 推 usage（context_used/max/percent），切会话时再补一次
  const [usage, setUsage] = useState(null);
  // railFocus = { y, index }：指针（或手指）在导航轨道上的位置，驱动波浪和信息卡
  const [railFocus, setRailFocus] = useState(null);
  const [railScrub, setRailScrub] = useState(false);
  const [tickCenters, setTickCenters] = useState([]);
  const [showUploads, setShowUploads] = useState(false);
  const [uploadFiles, setUploadFiles] = useState([]);
  const [uploadsLoading, setUploadsLoading] = useState(false);

  const scrollRef = useRef(null);
  const messageRefs = useRef(new Map());
  const railRef = useRef(null);
  const stickToBottom = useRef(true);
  const taRef = useRef(null);
  const filePickRef = useRef(null);
  // sid 的镜像：send/interrupt 等回调里要读最新值，又不想因此重建回调
  const sidRef = useRef(null);
  useEffect(() => { sidRef.current = sid; }, [sid]);
  // 同理：会话过期重连时要知道当前开着哪个存档，才能 resume 回来保住上下文
  const activeStoredIdRef = useRef(null);
  useEffect(() => { activeStoredIdRef.current = activeStoredId; }, [activeStoredId]);
  useEffect(() => {
    if (!activeStoredId || sessionLoading || !messages.length) return;
    const cache = sessionCache.current;
    cache.delete(activeStoredId);
    cache.set(activeStoredId, messages);
    // ponytail: 仅保留最近 3 个会话；超长会话的分段缓存随历史分页一起处理。
    while (cache.size > 3) cache.delete(cache.keys().next().value);
  }, [activeStoredId, messages, sessionLoading]);

  const practiceReviewRef = useRef(null);
  // 未保存的笔记会阻止整会话音频清理。
  const pendingVoiceNotesRef = useRef(new Map());
  const executionTurnRef = useRef(null);
  const verifyExecutionRef = useRef(null);
  const executionTimersRef = useRef(new Map());
  // 连接是在挂载时建立的，事件回调拿不到后面定义的 dropAudioFromContext，用 ref 转一手
  const dropAudioContextRef = useRef(null);
  const pullRemoteSessionRef = useRef(null);
  const pullRemoteSessionOnEvent = useEffectEvent((options) => {
    void pullRemoteSessionRef.current?.(options);
  });
  const setPullRemoteSession = useEffectEvent((callback) => {
    pullRemoteSessionRef.current = callback;
  });

  const openReviewPreview = useCallback((review) => {
    setReviewMd('');
    setReviewMdErr('');
    if (review.kind === 'upload') {
      setReviewMd(['粉笔练习卷（资料上传）', '', review.path || review.name || ''].join('\n'));
    } else if (review.kind === 'debt') {
      setReviewMd(review.instruction);
    } else if (review.kind === 'speedMath') {
      api(`/api/speed-math/sessions/${review.id}/report`)
        .then(report => setReviewMd(speedMarkdownForBrowser(report.markdown, review.id, getToken())))
        .catch(err => setReviewMdErr(err.message));
    } else if (review.kind === 'shenlun') {
      api(`/api/shenlun/submissions/${review.id}`)
        .then((sub) => setReviewMd(sub.report_markdown || [
          `申论交卷 #${sub.id}：${sub.paper_title}`,
          '',
          `交了 ${sub.answered}/${sub.question_count} 题：${sub.answered_labels || ''}`,
          '',
          '还没评分。发送后 Hermes 会先在后台评分，再逐题点评。',
        ].join('\n')))
        .catch((err) => setReviewMdErr(err.message || 'failed'));
    }
    setReviewPreview(review);
  }, []);

  const closeReviewPreview = useCallback(() => {
    setReviewPreview(null);
    setReviewMd('');
    setReviewMdErr('');
  }, []);

  useEffect(() => {
    if (!reviewPreview) return undefined;
    if (['upload', 'debt', 'shenlun', 'speedMath'].includes(reviewPreview.kind)) return undefined;
    if (!reviewPreview?.id) return undefined;
    let cancelled = false;
    const practice = reviewPreview.kind === 'practice';
    const url = practice
      ? `/api/practice/sessions/${reviewPreview.id}/md`
      : `/api/exam-analyses/${reviewPreview.id}`;
    api(url)
      .then((row) => {
        const markdown = practice ? row?.markdown : row?.result?.markdown;
        if (!cancelled) setReviewMd(markdown || '');
      })
      .catch((err) => {
        if (!cancelled) setReviewMdErr(err.message || 'failed');
      });
    return () => { cancelled = true; };
  }, [reviewPreview]);

  const loadHermesContext = useCallback(() => {
    if (hermesContextRef.current) return Promise.resolve(hermesContextRef.current);
    if (!hermesContextPromiseRef.current) {
      hermesContextPromiseRef.current = api('/api/hermes/context').then((context) => {
        hermesContextRef.current = context;
        return context;
      }).finally(() => {
        hermesContextPromiseRef.current = null;
      });
    }
    return hermesContextPromiseRef.current;
  }, []);

  const sessionCreateParams = useCallback(async () => {
    try {
      const context = await loadHermesContext();
      return { cols: 100, ...(context?.project_root ? { cwd: context.project_root } : {}) };
    } catch {
      return { cols: 100 };
    }
  }, [loadHermesContext]);

  useEffect(() => {
    loadHermesContext().catch(() => {});
  }, [loadHermesContext]);
  useEffect(() => {
    try { localStorage.setItem(FONT_KEY, String(fontScale)); }
    catch { /* 隐私模式 */ }
  }, [fontScale]);
  // busy 是 state，setBusy 要等下一次渲染才拦得住第二次点击。
  // 图片上传是 await，中间那几秒只能靠同步的 ref 挡住连点
  const sendingRef = useRef(false);
  const recRef = useRef(null);
  const recChunksRef = useRef([]);
  const recDiscardRef = useRef(false);
  const recFinalizingRef = useRef(false);
  const recStreamRef = useRef(null);
  const recTickRef = useRef(null);
  const recStartedAtRef = useRef(0);
  const audioPickRef = useRef(null);
  // 用来区分「第一次连上」和「断线重连」。重连后必须再 resume，
  // 否则 Hermes 的事件还绑在已经死掉的那条 WS 上，界面就会一直「思考中」。
  const openedOnceRef = useRef(false);

  // ---------- 消息辅助 ----------
  const appendAssistantDelta = useCallback((text) => {
    setMessages((prev) => appendAssistantDeltaState(prev, text, uid));
  }, []);

  const rememberSession = useCallback((res, storedId = res?.stored_session_id || null) => {
    const liveId = res?.session_id || sidRef.current || null;
    sidRef.current = liveId;
    setSid(liveId);
    activeStoredIdRef.current = storedId;
    setActiveStoredId(storedId);
    writeCachedActiveSession(storedId);
    return liveId;
  }, []);

  const appendThinking = useCallback((text) => {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        const copy = prev.slice(0, -1);
        copy.push({ ...last, thinking: (last.thinking || '') + text });
        return copy;
      }
      return [...prev, { id: uid(), role: 'assistant', content: '', streaming: true, tools: [], thinking: text }];
    });
  }, []);

  // 工具事件挂到当前流式回复上；没有就先建一个占位
  const upsertTool = useCallback((patch) => {
    setMessages((prev) => {
      const idx = [...prev].reverse().findIndex((m) => m.role === 'assistant' && m.streaming);
      const at = idx === -1 ? -1 : prev.length - 1 - idx;
      const target = at === -1
        ? { id: uid(), role: 'assistant', content: '', streaming: true, tools: [], thinking: '' }
        : prev[at];

      const tools = [...(target.tools || [])];
      const key = patch.tool_id || patch.name;
      const found = tools.findIndex((t) => (t.tool_id || t.name) === key);
      if (found === -1) tools.push(patch);
      else tools[found] = { ...tools[found], ...patch };

      const updated = { ...target, tools };
      if (at === -1) return [...prev, updated];
      const copy = prev.slice();
      copy[at] = updated;
      return copy;
    });
  }, []);

  const finishStreaming = useCallback((finalText = '') => {
    setMessages((prev) => finishAssistantMessage(prev, finalText, uid));
    sendingRef.current = false;
    setBusy(false);
    setStatus('');
    // 回复完成后刷新列表：Hermes 在第一轮对话结束后才生成 title，
    // 这里延迟刷一次让左栏显示正确的标题
    setTimeout(() => {
      const gw = gwRef.current;
      if (!gw) return;
      gw.request('session.list', { limit: SESSION_LIST_LIMIT }).then((res) => {
        if (Array.isArray(res?.sessions)) {
          setSessions(res.sessions);
          writeCachedSessions(res.sessions);
        }
      }).catch(() => {});
    }, 1500);
  }, []);

  // ---------- 建立连接 ----------
  useEffect(() => {
    const gw = new HermesGateway();
    gwRef.current = gw;

    const onActive = (fn) => (ev) => {
      if (!eventMatchesSession(ev, sidRef.current, activeStoredIdRef.current)) return;
      fn(ev);
    };

    const offs = [
      gw.onState(setConnState),

      gw.on('message.delta', onActive((ev) => {
        const t = ev.payload?.text;
        if (t) appendAssistantDelta(t);
      })),
      // thinking.delta 是转圈状态文案，不是推理过程（官方 desktop 直接忽略）
      gw.on('thinking.delta', onActive((ev) => {
        const t = ev.payload?.text;
        if (t) setStatus(String(t));
      })),
      gw.on('reasoning.delta', onActive((ev) => {
        const t = ev.payload?.text;
        if (t) appendThinking(t);
      })),
      gw.on('message.start', onActive(() => {
        setBusy(true);
        setStatus('(｡•̀ᴗ-)✧ 整理一下');
        setMessages((prev) => ensureStreamingAssistant(prev, uid));
        // 另一台设备提交的回合：事件可能先到，用 history/resume 补上对方的用户气泡
        if (!sendingRef.current) {
          executionTurnRef.current = null;
          pullRemoteSessionOnEvent({ force: false });
        }
        sendingRef.current = true;
      })),
      gw.on('message.complete', onActive((ev) => {
        const review = practiceReviewRef.current;
        if (ev.payload?.usage) setUsage(ev.payload.usage);
        finishStreaming(eventText(ev));
        practiceReviewRef.current = null;
        const turn = executionTurnRef.current;
        if (turn?.live === sidRef.current) void verifyExecutionRef.current?.(turn);
        if (ev.payload?.status && ev.payload.status !== 'complete') return;
        const stored = activeStoredIdRef.current;
        if (stored && (review || messagesRef.current.some((m) => m.role === 'user' && m.review && m.review.kind !== 'debt'))) {
          // 讲评只存在会话里；等 Hermes 落库后归档成文件，删会话也不丢
          setTimeout(() => {
            api('/api/hermes/archive-reviews', { method: 'POST', body: { session_id: stored } }).catch(() => {});
          }, 3000);
        }
        if (review?.kind !== 'practice' || review.profileReviewed) return;
        api(`/api/practice/sessions/${review.id}/review-complete`, { method: 'POST' })
          .then(() => api('/api/practice/sessions?limit=100'))
          .then((list) => setPracticeRuns(Array.isArray(list) ? list : []))
          .catch(() => {});
      })),

      gw.on('tool.start', onActive((ev) => {
        const p = ev.payload || {};
        upsertTool({
          tool_id: p.tool_id, name: p.name || 'tool', args: p.args,
          args_text: p.args_text, preview: p.preview, done: false,
        });
        const activity = getToolActivity(p.name);
        setStatus(`${activity.emoji} ${activity.label}`);
      })),
      gw.on('tool.complete', onActive((ev) => {
        const p = ev.payload || {};
        const receipt = quizToolReceipt(p);
        const turn = executionTurnRef.current;
        if (receipt && turn?.live === sidRef.current) {
          turn.receipts = [...turn.receipts, receipt];
        }
        upsertTool({
          tool_id: p.tool_id, name: p.name || 'tool', args: p.args,
          result: p.result, duration_s: p.duration_s, done: true,
        });
        setStatus('(｡•̀ᴗ-)✧ 整理一下');
      })),

      gw.on('status.update', onActive((ev) => {
        const s = ev.payload?.text || ev.payload?.status;
        if (s) setStatus(String(s));
      })),

      gw.on('error', onActive((ev) => {
        const msg = ev.payload?.message || '未知错误';
        setBanner(msg);
        sendingRef.current = false;
        setBusy(false);
        setStatus('');
      })),

      // 审批请求：ExamSystem 这个界面不做审批 UI，提示去微信/终端处理
      gw.on('approval.request', onActive(() => {
        setBanner('Hermes 请求操作授权，请到微信或终端确认（本页暂不支持审批）');
      })),
    ];

    let cancelled = false;
    gw.connect()
      .then(async () => {
        if (cancelled) return;
        setBanner('');
        // 有缓存就先不显示 loading，静默刷新；没有缓存才转圈等
        const cached = readCachedSessions();
        if (cached.length === 0) setSessionsLoading(true);
        try {
          const res = await gw.request('session.list', { limit: SESSION_LIST_LIMIT });
          const list = Array.isArray(res?.sessions) ? res.sessions : [];
          if (!cancelled) {
            setSessions(list);
            writeCachedSessions(list);
          }
        } catch (err) {
          if (!cancelled) setBanner(`拉取会话列表失败：${err.message}`);
        } finally {
          if (!cancelled) setSessionsLoading(false);
        }
      })
      .catch((err) => { if (!cancelled) setBanner(err.message || '连接 Hermes 失败'); });

    return () => {
      cancelled = true;
      // 这是请求版本计数器，不是 DOM ref；卸载时使尚未返回的请求失效。
      // eslint-disable-next-line react-hooks/exhaustive-deps
      sessionVersion.current++;
      sessionRequest.current = null;
      for (const off of offs) off?.();
      gw.close();
      gwRef.current = null;
    };
    // 只在挂载时建立一次连接
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // ---------- 会话列表 ----------
  const deleteSession = useCallback(async (e, sessionId) => {
    e.stopPropagation();
    const gw = gwRef.current;
    if (!gw) return;
    try {
      // session.close 需要 live session id（_sessions 字典的 key，即 session.create/resume 返回的 id），
      // session.delete 需要 stored/DB session id（列表里的 s.id / session_key）。
      // 只有当前正在续接的那个 stored session 才有对应的 live id（sidRef.current）。
      const liveId = activeStoredIdRef.current === sessionId ? sidRef.current : null;
      if (liveId) {
        await gw.request('session.close', { session_id: liveId }).catch(() => {});
      }
      // 空的新会话还没有首条消息，Hermes 尚未写入 DB；关闭后删除会返回
      // "session not found"，但对用户来说它已经成功从活动列表移除了。
      await gw.request('session.delete', { session_id: sessionId }).catch((err) => {
        if (!/session not found/i.test(err?.message || '')) throw err;
      });
      sessionCache.current.delete(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeStoredIdRef.current === sessionId) {
        sessionVersion.current++;
        sessionRequest.current = null;
        setSessionLoading(false);
        activeStoredIdRef.current = null;
        setActiveStoredId(null);
        writeCachedActiveSession(null);
        setSid(null);
        sidRef.current = null;
        setMessages([]);
      }
    } catch (err) {
      setBanner(`删除失败：${err.message}`);
    }
  }, []);

  const PRUNE_KEEP = 10;
  const pruneSessions = useCallback(async () => {
    const gw = gwRef.current;
    if (!gw || busy || sendingRef.current) return;
    if (!confirm(`只保留最近 ${PRUNE_KEEP} 个会话，其余全部删除，不可恢复。复盘讲评会先存档成文件。确定？`)) return;
    setSessionsLoading(true);
    try {
      // 存档失败就整个中止，宁可不删
      await api('/api/hermes/archive-reviews', { method: 'POST', body: {} });
      const res = await gw.request('session.list', { limit: 5000 });
      const visible = (Array.isArray(res?.sessions) ? res.sessions : [])
        .filter((s) => !HIDDEN_SOURCES.has(s.source));
      const keep = new Set(visible.slice(0, PRUNE_KEEP).map((s) => s.id));
      if (activeStoredIdRef.current) keep.add(activeStoredIdRef.current);
      const doomed = visible.filter((s) => !keep.has(s.id));
      let failed = 0;
      for (const s of doomed) {
        await gw.request('session.delete', { session_id: s.id }).catch((err) => {
          if (!/session not found/i.test(err?.message || '')) failed += 1;
        });
        sessionCache.current.delete(s.id);
      }
      const after = await gw.request('session.list', { limit: SESSION_LIST_LIMIT });
      const list = Array.isArray(after?.sessions) ? after.sessions : [];
      setSessions(list);
      writeCachedSessions(list);
      setBanner(failed
        ? `已删除 ${doomed.length - failed} 个旧会话，${failed} 个删除失败`
        : `已删除 ${doomed.length} 个旧会话，复盘讲评已存档到 data/practice-reviews/hermes/`);
    } catch (err) {
      setBanner(`清理失败，未删除：${err.message}`);
    } finally {
      setSessionsLoading(false);
    }
  }, [busy]);

  const refreshSessions = useCallback(async () => {
    const gw = gwRef.current;
    if (!gw) return;
    setSessionsLoading(true);
    try {
      const res = await gw.request('session.list', { limit: SESSION_LIST_LIMIT });
      const list = Array.isArray(res?.sessions) ? res.sessions : [];
      setSessions(list);
      writeCachedSessions(list);
    } catch (err) {
      setBanner(`拉取会话列表失败：${err.message}`);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const refreshUsage = useCallback(async (sessionId = sidRef.current) => {
    const gw = gwRef.current;
    if (!gw || gw.connectionState !== 'open' || !sessionId) return;
    try {
      const res = await gw.request('session.usage', { session_id: sessionId });
      const used = Number(res?.context_used);
      const max = Number(res?.context_max);
      if (res && typeof res === 'object' && Number.isFinite(used) && used >= 0
        && Number.isFinite(max) && max > 0 && sidRef.current === sessionId) setUsage(res);
    } catch { /* 老版本 gateway 没有这个方法，保留上一份统计 */ }
  }, []);

  const applyResume = useCallback((res, storedId, { force = true, stick = false, allowSwitch = force } = {}) => {
    const payload = coerceResumePayload(res);
    if (!allowSwitch && !resumeMatchesSession(payload, sidRef.current, activeStoredIdRef.current || storedId)) {
      return;
    }
    const prevStored = activeStoredIdRef.current;
    const nextStored = storedId || payload.stored_session_id || null;
    const sameSession = !prevStored || !nextStored || prevStored === nextStored;
    rememberSession({
      ...payload,
      session_id: payload.session_id || sidRef.current,
      stored_session_id: nextStored,
    }, nextStored);
    setMessages((prev) => {
      const next = mergeResumedMessages(prev, payload, {
        nextId: uid,
        parseAudioLen,
        isAudioLabel,
        sameSession,
        storedId: nextStored,
      });
      return shouldAcceptRemoteResume(prev, next, payload, force) ? next : prev;
    });
    if (payload.running) {
      setBusy(true);
      setStatus('生成中');
    } else if (force || Object.prototype.hasOwnProperty.call(payload, 'running')) {
      sendingRef.current = false;
      setBusy(false);
      setStatus('');
    }
    if (stick) stickToBottom.current = true;
  }, [rememberSession]);

  // 录音只活在运行时的消息列表里，之后每一轮都要整包重传：一段 8 分钟的口述约
  // 2.7MB，说过三次就是每轮 3.8MB，今晚那次上游 EOF 就是这么撑出来的。
  // close/resume 会移除所有运行时录音，必须先核验本会话每份笔记，并防止跨会话清理。
  const dropAudioFromContext = useCallback(async (expected) => {
    const gw = gwRef.current;
    const stored = activeStoredIdRef.current;
    const live = sidRef.current;
    if (!gw || gw.connectionState !== 'open' || !stored || !live) return;
    if (!canDropVoiceContext(expected, {
      live, stored, sending: sendingRef.current, pending: pendingVoiceNotesRef.current.get(live),
      turn: executionTurnRef.current,
    })) return;
    sendingRef.current = true;
    try {
      await gw.request('session.close', { session_id: live });
      const res = await gw.request('session.resume', { session_id: stored, cols: 100 });
      pendingVoiceNotesRef.current.delete(live);
      if (sidRef.current !== live || activeStoredIdRef.current !== stored) return;
      applyResume(res, stored, { allowSwitch: false });
      await refreshUsage(sidRef.current);
    } catch {
      /* 清不掉就算了，下一次会话回收时系统也会把音频丢掉 */
    } finally { sendingRef.current = false; }
  }, [applyResume, refreshUsage]);

  useEffect(() => {
    dropAudioContextRef.current = dropAudioFromContext;
  }, [dropAudioFromContext]);

  const verifyExecution = useCallback(async (turn, attempt = 0) => {
    const { live, stored } = turn;
    if (activeStoredIdRef.current !== stored) return;
    const pending = pendingVoiceNotesRef.current.get(live) || [];
    const result = await verifyHermesExecution({
      noteNames: pending, receipts: turn.receipts, wantsQuiz: turn.wantsQuiz,
    }, api);
    if (activeStoredIdRef.current !== stored) return;
    setMessages((prev) => {
      const userAt = prev.findIndex((message) => message.id === turn.userMessageId);
      if (userAt < 0) return prev;
      let assistantAt = -1;
      for (let i = userAt + 1; i < prev.length && prev[i].role !== 'user'; i++) {
        if (prev[i].role === 'assistant') assistantAt = i;
      }
      return prev.map((message, i) => i === assistantAt ? { ...message, execution: result } : message);
    });
    if (result.allNotesSaved && (!result.quiz || ['done', 'failed'].includes(result.quiz.phase))) {
      setTimeout(() => { void dropAudioContextRef.current?.({ live, stored, pending, turn }); }, 2000);
    }
    clearTimeout(executionTimersRef.current.get(turn.userMessageId));
    if (result.quiz?.phase === 'running' && turn.receipts.some((r) => r.batchId) && attempt < 360) {
      const timer = setTimeout(() => { void verifyExecutionRef.current?.(turn, attempt + 1); }, 5000);
      executionTimersRef.current.set(turn.userMessageId, timer);
    }
  }, []);

  useEffect(() => {
    verifyExecutionRef.current = verifyExecution;
    const timers = executionTimersRef.current;
    return () => { for (const timer of timers.values()) clearTimeout(timer); };
  }, [verifyExecution]);

  const resumeSession = useCallback((stored, { stick = false } = {}) => {
    const gw = gwRef.current;
    if (!gw || gw.connectionState !== 'open') return Promise.resolve();
    if (sessionRequest.current?.stored === stored) return sessionRequest.current.promise;
    const version = ++sessionVersion.current;
    const switching = activeStoredIdRef.current !== stored;
    activeStoredIdRef.current = stored;
    setActiveStoredId(stored);
    if (switching) {
      sidRef.current = null;
      setSid(null);
      setMessages(sessionCache.current.get(stored) || []);
      setUsage(null);
    }
    setSessionLoading(true);
    setStatus('载入会话');
    setBanner('');
    const promise = gw.request('session.resume', { session_id: stored, cols: 100 })
      .then((res) => {
        if (version !== sessionVersion.current) return;
        lastSessionSync.current = Date.now();
        applyResume(res, stored, { stick });
      })
      .catch((err) => {
        if (version !== sessionVersion.current) return;
        setBanner(`打开会话失败：${err.message}`);
        setStatus('');
      })
      .finally(() => {
        if (version !== sessionVersion.current) return;
        sessionRequest.current = null;
        setSessionLoading(false);
      });
    sessionRequest.current = { stored, promise };
    return promise;
  }, [applyResume]);

  const historySupportedRef = useRef(null);
  const syncingRef = useRef(false);
  const pullRemoteSession = useCallback(async ({ force = false } = {}) => {
    const gw = gwRef.current;
    const stored = activeStoredIdRef.current;
    if (!gw || gw.connectionState !== 'open' || !stored) return;
    if (sendingRef.current || syncingRef.current || sessionRequest.current) return;
    if (Date.now() - lastSessionSync.current < 1000) return;
    const version = sessionVersion.current;
    syncingRef.current = true;
    try {
      let res = null;
      if (historySupportedRef.current !== false) {
        try {
          res = coerceResumePayload(await gw.request('session.history', {
            session_id: sidRef.current || stored,
          }));
          historySupportedRef.current = true;
        } catch (err) {
          const msg = err?.message || '';
          if (/unknown method|method not found|invalid request/i.test(msg)) {
            historySupportedRef.current = false;
          } else if (historySupportedRef.current === true) {
            throw err;
          }
        }
      }
      if (version !== sessionVersion.current) return;
      if (!res || (!res.messages?.length && !res.inflight && !res.running)) {
        res = await gw.request('session.resume', { session_id: stored, cols: 100 });
      }
      if (version !== sessionVersion.current) return;
      lastSessionSync.current = Date.now();
      applyResume(res, stored, { force, allowSwitch: false });
    } catch {
      /* 后台同步失败不应打断正在看的对话 */
    } finally {
      syncingRef.current = false;
    }
  }, [applyResume]);

  useEffect(() => {
    setPullRemoteSession(pullRemoteSession);
  }, [pullRemoteSession]);

  // 首次恢复和重连共用去重/过期响应保护；种子附件会新建会话，无需先恢复旧会话。
  const restoreConnection = useEffectEvent(() => {
    const initial = !openedOnceRef.current;
    openedOnceRef.current = true;
    if (initial && (seed?.debtInstruction || seed?.knowledgeInstruction)) return;
    const stored = activeStoredIdRef.current || readCachedActiveSession();
    if (stored) void resumeSession(stored, { stick: initial });
  });
  useEffect(() => {
    if (connState === 'open') restoreConnection();
  }, [connState]);

  // usage 只随 message.complete 推送，打开一个老会话时先主动问一次，
  // 否则指示器要等你发完一轮才有数。
  useEffect(() => {
    const gw = gwRef.current;
    if (!gw || connState !== 'open' || !sid) return undefined;
    refreshUsage(sid).catch(() => {});
  }, [sid, connState, refreshUsage]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const autoOpenedSheetRef = useRef(false);
  useEffect(() => {
    if (autoOpenedSheetRef.current) return;
    if (pickerMode !== 'sheet') return;
    if (activeStoredId || messages.length > 0) return;
    if (sessionsLoading) return;
    const visible = sessions.filter((session) => !HIDDEN_SOURCES.has(session.source));
    if (visible.length === 0) return;
    autoOpenedSheetRef.current = true;
    const timer = setTimeout(() => setSidebarOpen(true), 0);
    return () => clearTimeout(timer);
  }, [pickerMode, activeStoredId, messages.length, sessions, sessionsLoading]);

  const initialMessageKeyRef = useRef(null);
  useEffect(() => {
    if (!active) return undefined;
    void pullRemoteSession({ force: true });
    const onSync = () => {
      if (document.visibilityState === 'hidden') return;
      void pullRemoteSession({ force: true });
    };
    document.addEventListener('visibilitychange', onSync);
    window.addEventListener('focus', onSync);
    window.addEventListener('pageshow', onSync);
    return () => {
      document.removeEventListener('visibilitychange', onSync);
      window.removeEventListener('focus', onSync);
      window.removeEventListener('pageshow', onSync);
    };
  }, [active, pullRemoteSession]);

  // 处理从location state来的初始消息
  useEffect(() => {
    if (!location.state?.initialMessage) return;
    if (connState !== 'open') return;
    if (busy) return;

    const initialMsg = location.state.initialMessage;
    const key = `${location.key}:${initialMsg}`;
    if (initialMessageKeyRef.current === key) return;
    initialMessageKeyRef.current = key;

    // 清除 location state 避免刷新时重复发送
    window.history.replaceState({}, document.title);

    // 创建新会话并发送消息
    let sendTimer;
    const inputTimer = setTimeout(() => {
      setInput(initialMsg);
      sendTimer = setTimeout(() => {
        const sendBtn = document.querySelector('[data-hermes-send]');
        if (sendBtn) sendBtn.click();
      }, 100);
    }, 0);
    return () => {
      clearTimeout(inputTimer);
      clearTimeout(sendTimer);
    };
  }, [location.key, location.state?.initialMessage, connState, busy]);


  useEffect(() => {
    if (!active || connState !== 'open' || !activeStoredId) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (sendingRef.current) return;
      void pullRemoteSession({ force: false });
    }, SESSION_SYNC_MS);
    return () => window.clearInterval(timer);
  }, [active, connState, activeStoredId, pullRemoteSession]);

  const openSession = useCallback((stored) => {
    if (stored.id === browsedSessionId) return;
    setPopout(null);
    stickToBottom.current = true;
    if (busy || sendingRef.current || browsedSessionId) {
      setBrowsedSession(stored.id === activeStoredIdRef.current ? null : {
        id: stored.id,
        title: stored.title || '(无标题)',
        messages: sessionCache.current.get(stored.id) || [],
        loading: true,
        error: '',
      });
      return;
    }
    return resumeSession(stored.id, { stick: true });
  }, [busy, browsedSessionId, resumeSession]);

  useEffect(() => {
    if (!browsedSessionId) return undefined;
    const gw = gwRef.current;
    if (!gw || connState !== 'open') return undefined;
    let cancelled = false;
    gw.request('session.resume', { session_id: browsedSessionId, cols: 100 })
      .then((res) => {
        if (cancelled) return;
        const payload = coerceResumePayload(res);
        setBrowsedSession((prev) => prev?.id === browsedSessionId ? {
          ...prev,
          messages: mergeResumedMessages(prev.messages, payload, {
            nextId: uid, parseAudioLen, isAudioLabel, storedId: browsedSessionId,
          }),
          loading: false,
        } : prev);
      })
      .catch((err) => {
        if (cancelled) return;
        setBrowsedSession((prev) => prev?.id === browsedSessionId
          ? { ...prev, loading: false, error: `打开会话失败：${err.message}` }
          : prev);
      });
    return () => { cancelled = true; };
  }, [browsedSessionId, connState]);

  const newSession = useCallback(async () => {
    const gw = gwRef.current;
    if (!gw || busy) return false;
    setBrowsedSession(null);
    const version = ++sessionVersion.current;
    sessionRequest.current = null;
    setSessionLoading(true);
    setBanner('');
    try {
      if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
      recRef.current = null;
      setRecording(false);
      const res = await gw.request('session.create', await sessionCreateParams());
      if (version !== sessionVersion.current) return false;
      rememberSession(res);
      setMessages([]);
      setUsage(null);
      setPendingImages([]);
      setPendingAudio(null);
      setPendingReview(null);
      setPopout(null);
      // 新建后立刻刷新列表，让左栏出现这条新会话
      try {
        const listRes = await gw.request('session.list', {});
        const list = Array.isArray(listRes?.sessions) ? listRes.sessions : [];
        setSessions(list);
        writeCachedSessions(list);
      } catch { /* 列表刷新失败不影响对话 */ }
      return version === sessionVersion.current;
    } catch (err) {
      if (version === sessionVersion.current) setBanner(`新建会话失败：${err.message}`);
      return false;
    } finally {
      if (version === sessionVersion.current) setSessionLoading(false);
    }
  }, [busy, rememberSession, sessionCreateParams]);

  const stopTracks = () => {
    const stream = recStreamRef.current;
    recStreamRef.current = null;
    setRecStream(null);
    stream?.getTracks().forEach((t) => t.stop());
    if (recTickRef.current) {
      clearInterval(recTickRef.current);
      recTickRef.current = null;
    }
  };

  const stopRecording = useCallback((discard = false) => {
    recDiscardRef.current = Boolean(discard);
    const rec = recRef.current;
    if (rec && rec.state !== 'inactive') {
      recFinalizingRef.current = !discard;
      try { rec.requestData(); } catch { /* Safari 以外可能没有 */ }
      rec.stop();
    } else {
      recFinalizingRef.current = false;
    }
    recRef.current = null;
    setRecording(false);
  }, []);

  const cancelRecording = useCallback(() => stopRecording(true), [stopRecording]);

  const ingestAudioBlob = useCallback((blob, mime, name, knownSec) => {
    if (blob.size < 800) {
      recFinalizingRef.current = false;
      setBanner('录音太短，再试一次');
      return;
    }
    if (blob.size > AUDIO_MAX_BYTES) {
      recFinalizingRef.current = false;
      setBanner(`录音过大（上限 ${AUDIO_MAX_BYTES / 1024 / 1024}MB，请分段发）`);
      return;
    }
    const ext = extFromAudioMime(mime) || extFromAudioMime(name) || 'webm';
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = normalizeAudioDataUrl(String(reader.result));
      const apply = (sec) => {
        setPendingAudio({
          id: uid(),
          dataUrl,
          mime: mime || `audio/${ext}`,
          name: name || `voice.${ext}`,
          sec: sec > 0 ? Math.round(sec) : null,
        });
        recFinalizingRef.current = false;
      };
      if (knownSec > 0) {
        apply(knownSec);
        return;
      }
      const probe = new Audio(dataUrl);
      probe.onloadedmetadata = () => apply(probe.duration);
      probe.onerror = () => apply(0);
    };
    reader.onerror = () => {
      recFinalizingRef.current = false;
      setBanner('读取录音失败，请重试');
    };
    reader.readAsDataURL(blob);
  }, []);

  const pickAudioFile = useCallback(() => {
    audioPickRef.current?.click();
  }, []);

  const startRecording = useCallback(async () => {
    if (recording || busy || browsedSessionId || sendingRef.current) return;
    if (voiceSupported === false) {
      setBanner(`当前模型（${voiceBlockedLabel || '当前模型'}）不支持语音输入，请改用文字，或在「模型」页签切换模型。`);
      pickAudioFile();
      return;
    }
    const canLive = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined');
    if (!canLive) {
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        const httpsUrl = `https://${window.location.host}${window.location.pathname}${window.location.search}`;
        setBanner(
          <>
            当前是 HTTP，浏览器不允许网页开麦。
            <a href={httpsUrl} className="underline mx-1">改用 HTTPS 打开</a>
            就能直接说；也可以先选一段录音文件。
          </>,
        );
      } else {
        setBanner('这个环境不能直接开麦，请选择一段录音文件');
      }
      pickAudioFile();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      setRecStream(stream);
      recChunksRef.current = [];
      const mime = pickRecorderMime();
      let rec;
      try {
        rec = new MediaRecorder(stream, {
          ...(mime ? { mimeType: mime } : {}),
          audioBitsPerSecond: 32000,
        });
      } catch {
        rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      }
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) recChunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const discard = recDiscardRef.current;
        recDiscardRef.current = false;
        stopTracks();
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        recChunksRef.current = [];
        if (discard) {
          recFinalizingRef.current = false;
          return;
        }
        const elapsed = recStartedAtRef.current
          ? (Date.now() - recStartedAtRef.current) / 1000
          : 0;
        ingestAudioBlob(blob, rec.mimeType || 'audio/webm', `voice.${extFromAudioMime(rec.mimeType)}`, elapsed);
      };
      try {
        rec.start(250);
      } catch {
        rec.start();
      }
      recRef.current = rec;
      recStartedAtRef.current = Date.now();
      recDiscardRef.current = false;
      recFinalizingRef.current = false;
      setPendingAudio(null);
      setRecordSec(0);
      setRecording(true);
      setBanner('');
      const t0 = Date.now();
      recTickRef.current = setInterval(() => {
        setRecordSec(Math.floor((Date.now() - t0) / 1000));
      }, 250);
    } catch (err) {
      stopTracks();
      setRecording(false);
      setBanner(/denied|NotAllowed|Permission/i.test(err?.message || '')
        ? '没有麦克风权限'
        : `录音失败：${err.message || err}`);
    }
  }, [busy, browsedSessionId, recording, voiceSupported, voiceBlockedLabel, ingestAudioBlob, pickAudioFile]);

  useEffect(() => () => {
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
    stopTracks();
  }, []);

  // ---------- 发送 ----------
  const send = useCallback(async () => {
    const gw = gwRef.current;
    if (recording || recFinalizingRef.current) return;
    const typed = input.trim();
    const audio = pendingAudio;
    const text = typed;
    if (!gw || busy || browsedSessionId || sendingRef.current || sessionRequest.current || sessionLoading || attaching) return;
    if (!text && pendingImages.length === 0 && !pendingReview && !audio) return;
    // 断线时直接拦下，输入框里的字原封不动（读 gateway 自己的状态，
    // 不把 connState 拉进依赖，否则每次重连都要重建这个回调）
    if (gw.connectionState !== 'open') {
      setBanner('还没连上 Hermes，连上了再发');
      return;
    }

    // 挂机回来常见的一种失败：WS 断开超过宽限期后，服务端把会话回收了
    // （end_reason=ws_orphan_reap）。WS 自己会重连，所以界面看着是「已连接」，
    // 但我们手里的 sid 已经失效，一发就报 session not found。
    // 这时候静默换一个可用会话再重发，不该让用户手动刷新页面。
    const isSessionGone = (err) => /session not found/i.test(err?.message || '');

    sendingRef.current = true;
    const images = pendingImages;
    const review = pendingReview;
    const redoPackingRequested = /(?:打包|抽取|整理).{0,8}(?:错题|重做|复盘题)|(?:错题|重做题).{0,8}(?:打包|抽取|整理)/.test(text.trim());
    const redoPacking = review?.kind === 'practice' && redoPackingRequested;
    const projectRoot = hermesContextRef.current?.project_root || '/home/ubuntu/ExamSystem';
    // 复盘一律在干净的会话里讲：旧会话的上下文会把解法带偏
    if (review && review.kind !== 'debt' && !redoPacking && messageCountRef.current > 0) {
      if (!(await newSession())) {
        sendingRef.current = false;
        return;
      }
    }
    practiceReviewRef.current = redoPacking ? null : review;
    let canonBlock = '';
    if (review?.kind === 'practice' && !redoPacking && review.path) {
      try {
        const { items } = await api(`/api/knowledge-content/canon/report?path=${encodeURIComponent(review.path)}`);
        if (items?.length) {
          canonBlock = [
            '[KNOWLEDGE_CANON — 知识点页原文，本场 `#### 考场解法` 的唯一口径]',
            ...items.map((it) => `## 第 ${it.questions.join('、')} 题 · ${it.tag}（${it.title}）\n${it.markdown}`),
            '[/KNOWLEDGE_CANON]',
          ].join('\n\n');
        }
      } catch { /* 取不到就让 Hermes 自己读知识点页 */ }
    }
    let historyBlock = '';
    if (['practice', 'exam', 'upload'].includes(review?.kind) && !redoPacking) {
      try {
        const query = new URLSearchParams({ kind: review.kind, id: String(review.id ?? ''), path: review.path || '' });
        historyBlock = learningHistoryBlock(await api(`/api/hermes/review-context?${query}`));
      } catch { /* 取不到就不带学情，结语照写 */ }
    }
    // 复盘会话里的后续消息：只交代背景，不规定回答格式，也不自动塞排计划的快照
    const followReview = review || redoPackingRequested ? null : [...messagesRef.current].reverse()
      .find((m) => m.role === 'user' && ['practice', 'exam', 'upload', 'speedMath'].includes(m.review?.kind))?.review || null;
    const followReviewLead = followReview?.kind === 'speedMath'
      ? `本会话是速算练习#${followReview.id}的复盘追问，按实际问题回答，沿用 ${projectRoot}/hermes-skills/speed-math/SKILL.md 的算法和精度口径；不新增行测掌握证据。`
      : followReview
      ? [
          `[REVIEW_CONTEXT] 本会话是《${followReview.title}》的复盘，用户正边看复盘边和你交流：可能一次说好几道题、穿插提问、讲自己的思路或提别的要求，按他实际说的回应，不套固定格式。`,
          '凡是讲到某题怎么解、评价他的思路，都以本会话开头附的知识点页（[KNOWLEDGE_CANON]；没有就读对应知识点页）的考场标准动作为准，不临场换一套方法。',
          `讲资料分析算法时按 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/ziliao-speed-tricks.md：先看选项差距再选技巧，不默认截位直除。`,
          `他要出题、排计划等其他事照常做；需要学情时运行 python3 ${projectRoot}/scripts/learner_snapshot.py --compact。`,
          '[/REVIEW_CONTEXT]',
        ].join('\n')
      : '';
    const recapStored = activeStoredIdRef.current;
    const recapNames = recapStored ? readVoiceRecap()[recapStored] || [] : [];
    let voiceRecap = '';
    if (recapNames.length) {
      try {
        const notes = await api('/api/hermes/voice-notes/status', { method: 'POST', body: { names: recapNames } });
        const said = (Array.isArray(notes) ? notes : []).filter((n) => n.saved && n.said);
        if (said.length) {
          voiceRecap = [
            '[VOICE_RECAP — 本会话此前语音的原话要点，系统据语音笔记补入，音频已清理]',
            ...said.map((n) => `语音 ${n.name.slice(9, 11)}:${n.name.slice(11, 13)}\n${n.said}`),
            '[/VOICE_RECAP]',
          ].join('\n');
        }
        const done = new Set(said.map((n) => n.name));
        writeVoiceRecap(recapStored, recapNames.filter((name) => !done.has(name)));
      } catch { /* 下次再补 */ }
    }
    const notePath = audio ? voiceNotePath(projectRoot) : null;
    const examScoreLine = review?.grade
      ? `本场分数只认 PDF 判分：共 ${review.grade.total} 题，对 ${review.grade.correct}，错 ${review.grade.wrong}，空 ${review.grade.blank || 0}。禁止改成别的分数，禁止用录屏勾选重算。`
      : '对错和分数只认报告开头「判分（只认本表，来自答案 PDF）」那张表。禁止用录屏勾选、报告里的「差距」或自己心算改分数。';
    const examReviewLead = review?.kind === 'exam'
      ? [
          `下面这个 Markdown 是我那场《${review.title}》的录屏复盘报告，请先打开。`,
          review.path,
          '',
          examScoreLine,
          '回复的第一行必须是 `### 01 · 题型名`。禁止先写「一、全卷知识点对照标定」「短处与致命失分点」「长短处诊断」或任何知识点总表。直接按题讲，口吻必须和 AI 练题复盘一样。',
          '复盘必须同时用三份材料：① 报告开头 PDF 判分表和原题；② 「录屏行为记录」里每题的停留、标签、过程、时间线；③ 各题草稿。对错、你的答案、正确答案只抄 PDF 判分表。报告里旧的「差距」「你怎么做的」若和判分表或行为记录冲突，以判分表和行为记录为准。',
          '1. 每一道展开复盘的题必须严格套用同一版式：`### 02 · 题型名`；下一块为 `> **原题**`，同一引用块内先完整照录题干（题干里出现的 A、B、C 地名/序号必须留在原句，禁止拆成单独一行），四个选项只用 `> **A.**` / `> **B.**` / `> **C.**` / `> **D.**` 各占一行。禁止横向表格、禁止四个选项挤在同一行、禁止省略任何选项、禁止在原题区标答案。',
          '2. 原题卡片之后另起一行写 `**作答结果**：你的答案 X · 正确答案 Y · 用时 MM:SS`（对错抄判分表），再依次使用 `#### 草稿诊断`、`#### 考场解法`、`#### 下次动作`。知识点不要开篇罗列，只在后台写入画像；用户可见处最多在作答结果后写一行 `本题考察知识点：模块-一级-二级`。',
          canonFetchRule(projectRoot),
          DIAGRAM_RULE,
          '3. `#### 草稿诊断` 必须先写：结合行为记录、草稿和 PDF，卡在审题、方法、推理、计算还是检查。要点出本题实际发生过的行为（停留偏长、跳过、回头、改选项、只划线没列式等），不要另开「行为分析」标题。',
          ...REVIEW_ALWAYS_DIAGNOSE,
          '6. 建议必须是考场动作，例如先看什么、写哪一步、何时排除或何时放弃，禁止哈利波特等包装。',
          '7. 确认是独立的新考点时，按 knowledge-point-extension.md 登记，并在该标签后注明「（新补录）」。',
          CLOSING_RULE,
          STRICT_RULE,
          '9. 资料分析同样一题一题讲，但按材料成套：先 `### 材料一`，用 `> **材料**` 完整放上该篇文字/表/图，不要每题重复整篇材料；接着连续复盘该篇下的 5 道题，每题仍是 `> **原题**`（只放问句和选项）→ 作答结果 → `#### 草稿诊断` → `#### 考场解法` → `#### 下次动作`。第 5 题讲完再放 `### 材料二` 及下五题。禁止把 20 题拆散穿插，禁止省略材料。',
          ziliaoSpeedRule(projectRoot),
          '',
        ].join('\n')
      : '';
    const redoPackingLead = redoPacking
      ? [
          `这是一项独立的错题打包任务。来源是 AI 练题场次 ${review.id}，先打开报告：${review.path}`,
          '只按报告和用户点名的题目选择需要重新认真作答的历史原题，不重新讲完整场，不生成或改写题目，不修改掌握度。错题/空题、连续未掌握或需重建解题步骤可以入选；已连续两次答对、仅一次粗心且已掌握的不入选。没有合格题就说明原因，不能凑数；1–15 题都可打包。',
          `用 terminal 执行 node /home/ubuntu/ExamSystem/scripts/create-redo-pack.mjs，并通过标准输入传 JSON：{"title":"题集名称","source_session_id":${review.id},"reason_summary":"推荐理由摘要","items":[{"question_id":报告中的题目id,"reason":"本题重做原因","priority":"high|normal|low","knowledge_tags":["现有知识点标签"]}]}。只报命令成功返回的 id 和题数，入口是 AI 练题 → 复盘重做。`,
        ].join('\n')
      : '';
    const practiceReviewLead = review?.kind === 'practice'
      ? [
          `下面这个 Markdown 是我选中的《${review.title}》，请先直接打开文件。`,
          review.path,
          ...(review.audit
            ? [
                ...(review.auditSourcePath
                  ? [`这是复盘审核。首次复盘报告在这里，先打开并严格对照：${review.auditSourcePath}`]
                  : ['这是复盘审核，但首次复盘报告路径缺失；必须明确说明无法完成前后对照，不得假装看过首次复盘。']),
                ...(review.auditReviewPath
                  ? [`首次复盘时 Hermes 的讲评原文在这里（错误起点、标准动作、下次验收证据都以它为准），也要打开：${review.auditReviewPath}`]
                  : ['首次复盘的 Hermes 讲评没有存档，只能依据首次报告和本次作答对照；需要说明这一点。']),
                '本轮不是普通的第二次讲题，而是对首次复盘是否有效的验收。先读取首次复盘给出的错误起点、标准动作和下次验收证据，再检查本次重做是否真正做到。',
                '逐题同时对照首次作答、本次作答、两次用时、两次草稿和首次复盘要求；每题必须给出“有效掌握 / 部分掌握 / 未掌握”的审核结论，并说明证据。',
                '本次答对但仍依赖猜测、方法与首次要求不一致、步骤不能复现、用时明显失控或草稿无法支持结论，都不能判为有效掌握；本次空题或答错直接判为未掌握。',
                '审核正文仍按题输出，但重点写“首次复盘要求是否落实 → 本次重做证据 → 是否通过 → 下一步验收动作”，禁止只复述首次解析。',
              ]
            : []),
          `本场共 ${review.total || 0} 题；已附上 ${review.draftCount || 0} 张实际保存的草稿纸。请逐题对应，不要把附件数量误认为题目总数。`,
          '',
          '本轮只复盘，不出题。第一件工具必须是打开上面这条路径；打开后立刻从 `### 01 · 题型名` 写给人看的正文。',
          '禁止 search_files、ls、PRAGMA、猜列名、读 ExamSystem 源码、import kaodian_taxonomy / quiz_lite / quiz_generator / generation_gate。',
          '题目id、对错、用时、知识点以报告表格为准。--item 只用表格里的题目id。草稿按附件 qN-draft.png 对题号，不要再去 draft-images 翻目录，不要再查 exam.db。',
          '',
          '回复的第一行必须是 `### 01 · 题型名`。禁止先写总况、长短处、知识点总表或模块总评。直接按题讲。',
          '言语、判断、数量、资料必须同一套标题，禁止按模块换版式。展开的题五段标题一行都不能少：`### 02 · 题型名` → `> **原题**` → `**作答结果**` → `#### 草稿诊断` → `#### 考场解法` → `#### 下次动作`。禁止改成「为什么会错 / 解题流程 / 下次遇到怎么做」，禁止把「下次动作」收成没有标题的一句收尾。',
          '如果同时附有草稿图片，请把图片与 Markdown 中对应题号、正确性和用时一起分析。除原题外，不要机械复述报告统计或现成解析。',
          '1. 每一道展开复盘的题必须严格套用同一版式：`### 02 · 题型名`；下一块为 `> **原题**`，同一引用块内先完整照录题干（题干里出现的 A、B、C 地名/序号必须留在原句，禁止拆成单独一行），四个选项只用 `> **A.**` / `> **B.**` / `> **C.**` / `> **D.**` 各占一行。禁止横向表格、禁止四个选项挤在同一行、禁止省略任何选项、禁止在原题区标答案。',
          '2. 原题卡片之后另起一行写 `**作答结果**：你的答案 X · 正确答案 Y · 用时 MM:SS`，下一行必须单独写 `本题考察知识点：模块-一级-二级`（用知识点页词表，例如 `数量-最值问题-和定求极值`），再依次使用 `#### 草稿诊断`、`#### 考场解法`、`#### 下次动作`。题目依赖配图时明确提示查看对应题图或草稿图，并结合实际图片分析，禁止凭文字补造原题题图。',
          canonBlock ? CANON_RULE : canonFetchRule(projectRoot),
          DIAGRAM_RULE,
          '3. 错题或空题必须定位出错起点：审题遗漏、方法选择、推理、计算或检查。',
          ...REVIEW_ALWAYS_DIAGNOSE,
          '6. 建议必须是考场动作，例如先看什么、写哪一步、何时排除或何时放弃，禁止哈利波特、黑暗王子、黑魔法等包装。',
          '7. 确认是独立的新考点时，按 knowledge-point-extension.md 登记，并在该标签后注明「（新补录）」。',
          CLOSING_RULE,
          STRICT_RULE,
          '9. 资料分析同样一题一题讲，但按材料成套：先 `### 材料一`，用 `> **材料**` 完整放上该篇文字/表/图，不要每题重复整篇材料；接着连续复盘该篇下的 5 道题，每题仍是 `> **原题**`（只放问句和选项）→ 作答结果 → `#### 草稿诊断` → `#### 考场解法` → `#### 下次动作`。第 5 题讲完再放 `### 材料二` 及下五题。禁止把 20 题拆散穿插，禁止省略材料。',
          ziliaoSpeedRule(projectRoot),
          '',
        ].join('\n')
      : '';
    const uploadReviewLead = review?.kind === 'upload'
      ? [
          `下面这份 PDF 是我在粉笔做的练习卷《${review.title}》，请直接打开，禁止 search_files，禁止 ls 其他目录。`,
          review.path,
          '立刻用 python3 + fitz 抽出题干、选项、「你的答案：」「正确答案：」。口吻、标题和版式必须与 AI 练题复盘完全相同。禁止改成三段式，禁止 skill_view 换版式。',
          '没有草稿纸和用时：作答结果写 `**作答结果**：你的答案 X · 正确答案 Y · 用时 无`。`#### 草稿诊断` 只根据对错和题干判断，禁止编造草稿、停留、涂改或用时。',
          '',
          '回复的第一行必须是 `### 01 · 题型名`。禁止先写总况、长短处、知识点总表或模块总评。直接按题讲。',
          '言语、判断、数量、资料必须同一套标题，禁止按模块换版式。展开的题五段标题一行都不能少：`### 02 · 题型名` → `> **原题**` → `**作答结果**` → `#### 草稿诊断` → `#### 考场解法` → `#### 下次动作`。禁止改成「为什么会错 / 解题流程 / 下次遇到怎么做」，禁止把「下次动作」收成没有标题的一句收尾。',
          '1. 每一道展开复盘的题必须严格套用同一版式：`### 02 · 题型名`；下一块为 `> **原题**`，同一引用块内先完整照录题干（题干里出现的 A、B、C 地名/序号必须留在原句，禁止拆成单独一行），四个选项只用 `> **A.**` / `> **B.**` / `> **C.**` / `> **D.**` 各占一行。禁止横向表格、禁止四个选项挤在同一行、禁止省略任何选项、禁止在原题区标答案。',
          '2. 原题卡片之后另起一行写 `**作答结果**：你的答案 X · 正确答案 Y · 用时 无`，下一行必须单独写 `本题考察知识点：模块-一级-二级`（用知识点页词表，例如 `数量-最值问题-和定求极值`），再依次使用 `#### 草稿诊断`、`#### 考场解法`、`#### 下次动作`。题目依赖配图时写清看 PDF 哪一页，禁止凭文字编造原题题图。',
          canonFetchRule(projectRoot),
          DIAGRAM_RULE,
          '3. 错题或空题必须定位出错起点：审题遗漏、方法选择、推理、计算或检查。',
          ...REVIEW_ALWAYS_DIAGNOSE,
          '6. 建议必须是考场动作，例如先看什么、写哪一步、何时排除或何时放弃，禁止哈利波特、黑暗王子、黑魔法等包装。',
          '7. 确认是独立的新考点时，按 knowledge-point-extension.md 登记，并在该标签后注明「（新补录）」。',
          CLOSING_RULE,
          STRICT_RULE,
          '9. 资料分析同样一题一题讲，但按材料成套：先 `### 材料一`，用 `> **材料**` 完整放上该篇文字/表/图，不要每题重复整篇材料；接着连续复盘该篇下的 5 道题，每题仍是 `> **原题**`（只放问句和选项）→ 作答结果 → `#### 草稿诊断` → `#### 考场解法` → `#### 下次动作`。第 5 题讲完再放 `### 材料二` 及下五题。禁止把 20 题拆散穿插，禁止省略材料。',
          ziliaoSpeedRule(projectRoot),
          '',
        ].join('\n')
      : '';
    const shenlunReviewLead = review?.kind === 'shenlun'
      ? [
          `[SHENLUN_REVIEW] 这是我的申论交卷 #${review.id}《${review.title}》，交了 ${review.answered} 题（${review.answeredLabels || ''}），请评分并复盘。`,
          '第 1 步 评分：' + (['graded', 'reviewed'].includes(review.status)
            ? `这份已经评过分，跳过评分，直接用已有报告 ${projectRoot}/data/practice-reviews/shenlun/submission-${review.id}.md。`
            : `用 terminal 后台运行（background: true, notify_on_complete: true，约 2–5 分钟）：python3 ${projectRoot}/scripts/shenlun_grade.py grade --submission ${review.id} 。等完成通知，不要轮询，不要自己看照片打分。失败就把 message 原样告诉我，不要自己补评。`),
          `第 2 步 读报告：打开命令返回的 report_path（${projectRoot}/data/practice-reviews/shenlun/submission-${review.id}.md）。分数、每个要点命中与否只认报告，禁止改分。`,
          `第 3 步 读口径：打开 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/shenlun-review-standard.md（「点评要求」和对应题型章节）、${projectRoot}/hermes-skills/gd-gongkao-coach/references/shenlun-methodology.md（通用与本题型方法）以及 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/solver-canon/08-shenlun.md。按“本题材料→我的原句→评分证据→对应方法步骤→修改示范”逐题点评，说明找点、归类、压缩、对策形成或作文论证的具体改进，不臆测我的真实思维过程，不只按参考答案措辞比对，不以固定条数或总括词增设扣分。只讲本次交了的题；后续交流沿用本题材料、我的答案、评分证据和同一方法。`,
          `第 4 步 存档：点评写完后，把点评全文用 write_file 存到 ${projectRoot}/data/practice-reviews/shenlun/submission-${review.id}-点评.md，再运行 python3 ${projectRoot}/scripts/shenlun_grade.py seal --submission ${review.id} --comment 该文件路径。这一步不要在回答里提。`,
          '回答正文第一行就是第一道题的标题，不写开场白、不写总评。',
          '[/SHENLUN_REVIEW]',
        ].join('\n')
      : '';
    const politicsReviewLead = review?.kind === 'practice' && review?.politics
      ? [
          `下面这个 Markdown 是我选中的《${review.title}》，请先直接打开文件。`,
          review.path,
          `本场共 ${review.total || 0} 题，是政治理论/常识判断${review.moduleLabel ? `（${review.moduleLabel}）` : ''}；这一模块没有草稿，不要提草稿、不要写「草稿诊断」，也不要向我要草稿。`,
          '',
          '本轮只复盘，不出题。第一件工具是打开上面这条路径；打开后立刻从 `### 01 · 考点名` 写正文。',
          '禁止 search_files、ls、PRAGMA、读 ExamSystem 源码、import 出题脚本。题目id、对错、用时以报告表格为准。',
          '',
          '**版式（政治/常识专用，不要套数量/言语的五段式）：**',
          '- `### 01 · 考点名`：用知识点短名，如「新思想·守正创新」「马原·社会基本矛盾」「时政·十五五」。',
          '- `> **原题**`：完整照录题干；选择题四个选项用 `> **A.**` … 各占一行，判断题在题干后写 `（判断）`，不列 A/B。',
          '- `**作答结果**：你的答案 X · 正确答案 Y · 用时 MM:SS`。',
          '- `#### 怎么答`：实战版。先看设问（选是还是选非、主体是谁、时间口径），再逐个排除，点明每个错项错在哪个词（主体／程度／范围／时间／概念），最后给一句能带进考场的判断口诀。',
          '- `#### 知识点`：把这道题涉及的知识点讲清楚——标准表述、边界条件、最容易混的那一组（例如根本动力 vs 最终决定力量、建议稿 vs 纲要），以及本题依据的是哪份文件、哪次讲话。',
          '- `#### 下次动作`：一个可执行动作，写成考场上第一眼要看什么。',
          '',
          '口吻要求：像坐在旁边带我做题，说人话，不要写成政策文件复述，不要堆官方套话；但原文口径必须准确，拿不准就直说依据不足。',
          '正确题也要讲：为什么对、别的选项为什么错、最快怎么排；禁止用「没问题，继续保持」打发。',
          '多选题逐项判断，写清哪项漏选／错选；判断题点出「把哪个词换掉就变错」。',
          '知识点跟着题目讲，不要开篇列总表，最后也不要写全卷知识点总结。',
          '8. 最后一题讲完后另起 `### 本场结语`，只写三段：',
          '- 第一行一句话定性：对错、总用时、主要问题是「标准表述没背／概念被偷换／时政文件没跟」。',
          '- `#### 主要问题`：错题合并成最多 2 条，每条写「错在哪一步 → 正确口径 → 下次怎么一眼识别」，不要写草稿。',
          '- `#### 下一步`：列出要重看的文件或知识点（最多 3 个），需要时提醒我说「打包重做」。',
          '',
        ].join('\n')
      : '';
    const reviewLead = review?.kind === 'debt'
      ? `[KNOWLEDGE_DEBT]\n${review.instruction}\n[/KNOWLEDGE_DEBT]`
      : review?.kind === 'practice'
      ? (redoPacking ? redoPackingLead : (review.politics && politicsReviewLead ? politicsReviewLead : practiceReviewLead))
      : review?.kind === 'upload'
        ? uploadReviewLead
        : review?.kind === 'speedMath'
          ? speedReviewPrompt(review, projectRoot)
        : review?.kind === 'shenlun'
          ? shenlunReviewLead
          : examReviewLead;
    const audioLabel = audio ? audioLabelOf(audio.sec) : '';

    const masteryBaseNudge = review?.kind === 'practice' && review?.profileReviewed
      ? [
          REVIEW_BOOKKEEPING,
          `本场 AI 练题（practice_sessions.id=${review.id}）已封存，禁止新增作答或改 questions.tags；允许用 --assess 补充或修正已有作答的过程评估，不增加样本。`,
        ].join('\n')
      : review?.kind === 'practice'
      ? [
          REVIEW_BOOKKEEPING,
          ...(review.audit ? ['This is a review audit. Compare this retake with the first review requirements; blank answers are explicit evidence of not knowing and must be recorded as 0.'] : []),
          ...(review.audit
            ? [
                '审核的 --record 保留报告中的客观对错；蒙对、提示、过程不完整通过 --assess 单独表达，不得把答对篡改成答错。同题重做不会提高独立新题掌握等级。',
                '审核结论必须以本次重做证据为主，首次复盘只提供待验收的要求；不能因为首次复盘写得完整，就替本次重做判定掌握。',
              ]
            : []),
          review.politics
            ? `本场（practice_sessions.id=${review.id}）是政治理论/常识判断，没有草稿；逐题记录客观作答，过程评估只看作答与用时，不要编造草稿。`
            : `本场（practice_sessions.id=${review.id}）尚未封存。逐题记录客观作答，再结合用时、草稿实图写入独立的过程评估。`,
          '每道有作答的题都要写一次；对错严格取报告判分，不能按主观掌握判断改写。答对但蒙选、答错但建模正确均由 --assess 表达。',
          '空题不用你写：交卷时系统已按停留时长自动记为不会（盯满 1 分钟算满权重证据，几秒翻过的不算）。你只写有作答的题，空题仍要在正文里讲。',
          '作答记录使用默认权重；新掌握等级依据结构化评估，不凭感觉调权重。',
          `逐题使用：python3 ${projectRoot}/scripts/kaodian_profile.py --record '模块-一级-二级' '模块' '一级' <0或1> <用时毫秒> practice --practice-id ${review.id} --item <题目id>`,
          '题目id、模块、一级和用时严格取报告表格；没有明确知识点不要编造标签。命令返回 already recorded 仅跳过重复记录，仍需按新口径 --assess。',
          `所有可判断题写完后，且仅在写入命令均成功后执行：python3 ${projectRoot}/scripts/kaodian_profile.py --seal-practice ${review.id}`,
          '封存有覆盖率闸门：还有题没写证据时它会打印 refused 并列出缺的题目id，这时补齐再封，不要用 --force 绕过。',
        ].join('\n')
      : review?.kind === 'exam'

      ? [
          'This is a screen-recording / mock-exam review. Unlike AI Practice review, you MUST write the learner profile once. Video analysis itself does not write anything.',
          REVIEW_BOOKKEEPING,
          '对每一道能判断对错的题立刻写入，不要等提醒。必须带场次和题号，来源用 exam：',
          `python3 ${projectRoot}/scripts/kaodian_profile.py --record '模块-一级-二级' '模块' '一级' 1 60000 exam --exam-id ${review.id} --item 题号`,
          '做对填 1，做错填 0；用时用报告里的毫秒，没有就填 0。新考点先 --register 再 --record。',
          `命令打印 already recorded 或同一 --exam-id ${review.id} 同一 --item 已写过，就跳过，禁止换标签再记一次。没有明确对错的题不要写。`,
        ].join('\n')
      : [
          review?.kind === 'upload' ? REVIEW_BOOKKEEPING : SILENT_BOOKKEEPING,
          '若本轮能判断我某个考点的掌握变化，立刻写入，不要等我提醒：',
          `python3 ${projectRoot}/scripts/kaodian_profile.py --record '模块-一级-二级' '模块' '一级' 1 60000 hermes`,
          '每个有明确对错的证据记录一次；做对填 1，做错填 0。未绑定场次和逐题过程的聊天记录不用于认证掌握等级。新考点先 --register。',
        ].join('\n');
    const masteryNudge = review?.kind === 'speedMath' || followReview?.kind === 'speedMath'
      ? '速算成绩与复盘只保存在速算场次，不调用 kaodian_profile，不将纯算式成绩等同于资料分析掌握。'
      : redoPackingRequested || review?.kind === 'shenlun'
      ? (review?.kind === 'shenlun' ? '申论成绩暂不写入行测考点画像，不要调用 kaodian_profile。' : '')
      : followReview ? '本场作答已在复盘时记录，追问讨论不新增作答记录、不改掌握度；这些操作也不要在回答里提。'
      : masteryBaseNudge + (['practice', 'exam'].includes(review?.kind) ? '\n' + [
      `先读取 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/mastery-assessment.md，按其口径逐题评估，不增加题目质量检查。`,
      `每题记录完成或已存在后执行：python3 ${projectRoot}/scripts/kaodian_profile.py --assess ${review.kind} ${review.id} <题目id或题号> '<评估JSON>'`,
      'JSON 必须包含 independence、process、basis、execution、reason；未知就填 unknown/unavailable。reason 引用本题草稿或独立解题说明，不能编造独立性、结构变式或耗时目标。缺失草稿不等于不会。',
      '目标耗时必须有 target_basis；只有未中断的有效作答时间才 timing_valid=true。原题重做不充当独立新题，复盘后跟着讲解重述不能冒充原始过程。',
      '全部应记录题完成 --record 和 --assess 后才封存；已封存场次只补评估，禁止新增事件。',
    ].join('\n') : '');
    const msgId = uid();

    // 先把界面切到"发送中"：气泡上屏、输入框清空、按钮换成停止。
    // 图片上传要好几秒，这期间一点反馈都没有的话用户只会以为没发出去
    setBanner('');
    setMessages((prev) => [
      ...prev,
      {
        id: msgId, role: 'user',
        content: text || audioLabel || '',
        streaming: false,
        tools: [], thinking: '',
        images: images.filter((i) => !i.hidden && imageMimeOf(i)).map((i) => i.dataUrl),
        attachments: images.filter((i) => !i.hidden).map((i) => ({ name: i.name, mime: imageMimeOf(i) || i.mime, dataUrl: i.dataUrl })),
        audio: audio?.dataUrl || null,
        audioSec: audio?.sec > 0 ? Math.round(audio.sec) : (parseAudioLen(audioLabel) || null),
        hadAudio: !!audio,
        sentAt: Date.now(),
        storedSessionId: activeStoredIdRef.current,
        review: review ? {
          id: review.id,
          kind: review.kind,
          name: review.name,
          title: review.title,
          label: review.label,
          instruction: review.instruction,
          path: review.path || null,
          audit: Boolean(review.audit),
          auditSourcePath: review.auditSourcePath || null,
          profileReviewed: Boolean(review.profileReviewed),
        } : null,
      },
    ]);
    setInput('');
    setPendingImages([]);
    setPendingAudio(null);
    setPendingReview(null);
    setBusy(true);
    setStatus(audio ? '上传录音' : (images.length > 0 ? '上传附件' : '已发送'));
    stickToBottom.current = true;

    // 拿一个可用会话：优先 resume 当前存档（能保住上下文），
    // 没有存档可 resume 就新建一个
    const acquireSession = async () => {
      const stored = activeStoredIdRef.current;
      if (stored) {
        try {
          const res = await gw.request('session.resume', { session_id: stored, cols: 100 });
          return rememberSession(res, stored);
        } catch (err) {
          // 只有存档确实被 Hermes 回收时才新建；超时/断线等临时错误应直接交给
          // 外层恢复输入，避免一次网络抖动悄悄丢掉上下文。
          if (!/session not found/i.test(err?.message || '')) throw err;
        }
      }
      return rememberSession(await gw.request('session.create', await sessionCreateParams()));
    };

    // 一次完整的投递：挂图片 + 提交文本。会话失效时整段重放，
    // 所以图片不会只挂上一半
    const deliver = async (target, outbound) => {
      for (const img of images) {
        const isPdf = img.mime === 'application/pdf' || /\.pdf$/i.test(img.name || '');
        const isImage = imageMimeOf(img);
        if (isPdf) {
          await gw.request('pdf.attach', {
            session_id: target,
            content_base64: img.dataUrl,
            filename: img.name,
          });
        } else if (isImage) {
          await gw.request('image.attach_bytes', {
            session_id: target,
            content_base64: img.dataUrl,
            filename: img.name,
          });
        } else {
          await gw.request('file.attach', {
            session_id: target,
            data_url: img.dataUrl,
            name: img.name,
          });
        }
      }
      if (audio) {
        await gw.request('audio.attach_bytes', {
          session_id: target,
          content_base64: audio.dataUrl,
          filename: audio.name,
        });
        pendingVoiceNotesRef.current.set(target, [
          ...(pendingVoiceNotesRef.current.get(target) || []), notePath.split('/').pop(),
        ]);
        const stored = activeStoredIdRef.current;
        if (stored) writeVoiceRecap(stored, [...(readVoiceRecap()[stored] || []), notePath.split('/').pop()]);
      }
      executionTurnRef.current = {
        live: target, stored: activeStoredIdRef.current, userMessageId: msgId,
        wantsQuiz: buildQuizPrompt({ text, audio: false, projectRoot }).wantsQuiz || review?.kind === 'debt',
        receipts: [],
      };
      await gw.request('prompt.submit', {
        session_id: target,
        text: outbound || (audio ? '请听这段口述' : '请查看我上传的附件'),
      });
    };

    try {
      const spokenText = review?.kind === 'debt'
        ? [review.instruction, text.trim()].filter(Boolean).join('\n')
        : text.trim();
      const voiceLead = audio
        ? [
            '下面附了口述录音，请直接听，不要转写成文字，不要让用户改成打字。',
            '录音才是本轮指令。不要把时长标签当作用户正文。',
            // 录音本身不落库，会话一被回收就永远听不到了；而它留在运行时里，
            // 之后每一轮都要整包重传。所以听完先留一份文字底稿，再把音频丢掉。
            `听完之后、回答之前，先把这段口述写成笔记存到 ${notePath}（用 write_file，一次写完，不要先 ls 或读目录）。`,
            '笔记用四段：`## 我说了什么`（逐条列要点，保留具体数字、题号和人名）、`## 语气与状态`（急躁/困惑/有把握/疲惫，以及听出来的犹豫或强调）、`## 你要做的事`（据此要执行的动作）、`## 值得长期记住的`（只写关于我这个人的稳定事实：目标、时间约束、学习习惯、明确偏好或纠正；没有就写"无"）。',
            '笔记控制在 600 字内，写完直接进入正常回答，不要向我复述笔记内容。',
            '如果这段口述里有该长期记住的事实，用 memory 工具写进 user 画像；只记稳定的，不记一次性情绪和进度流水。',
            '录音内容不限：可能是闲聊、提问、讲题、提要求，按实际说的回应。',
            ...(review ? [] : [`录音涉及学习计划、进度、掌握度、该学什么或出题时，先运行 python3 ${projectRoot}/scripts/learner_snapshot.py --compact 取学情，再按 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/exam-sprint-plan.md 给主攻、短测、题量和验收动作；闲聊不用取学情。`]),
            '讲题、点评作答时口吻：严师。标准严、态度也严、讲解仍耐心。对高频、可避免、直接造成失分的错误明确说“这题不该错/这一步必须纠正”，再把标准动作讲透；只批评行为，不攻击人格。禁止浮夸夸赞。草稿对了只说这一步对，并给下一次验收标准。',
            '若录音要你根据快照选定考点并出题：听完后立刻后台调用出题脚本，题量和考点以录音为准（说10道就10道；说按你刚定的考点出，就出那个考点）。不要先只回复建议再等下一轮。',
            '失败把脚本原文告诉用户。不要 ls / search_files / 自己写 questions.json。',
          ].join('\n')
        : '';
      const persistText = text.trim() || audioLabel;
      const submittedText = review || persistText
        ? `[USER_MESSAGE]\n${persistText}\n[/USER_MESSAGE]`
        : '';
      const { wantsQuiz, quizNudge } = buildQuizPrompt({
        text: spokenText, audio: Boolean(audio && !review), projectRoot,
      });
      const needsLearnerSnapshot = !redoPackingRequested && Boolean(followReview ? wantsQuiz : review || wantsQuiz
        || /今天.*(?:学|练)|接下来.*(?:学|练)|继续学习|学习计划|我的情况|薄弱|掌握|错题|复盘|省考|行测|申论|攻克|知识点|推荐|遗忘|我想学/.test(spokenText));
      let learnerNudge = '';
      if (needsLearnerSnapshot) {
        try {
          const snapshot = await api('/api/learner/snapshot?compact=1');
          if (snapshot?.compact) {
            learnerNudge = [
              '[LEARNER_SNAPSHOT — SYSTEM FACTS]',
              snapshot.compact,
              'Inherit provisional historical performance from this snapshot; missing new-process evidence does not mean starting from zero. Conversational memory may locate original answers/reviews, but generic claims of having learned are activity evidence, not mastery certification. Never duplicate an existing answer to migrate memory.',
              'If the recording asks you to pick a point from this snapshot and then generate, that choice is the named knowledge point.',
              'If a target is listed under 刚练过不宜主攻, or its family was seen within 1 day, and the user did not name it (in text or in the recording), do not make it the main batch; at most mix 2 structural variants. Permutation subskills share one family; date and cycle share one family. Never regenerate the same scenario with swapped numbers.',
              'Candidates are alternatives, not a mandatory daily list or a complete curriculum. Respect a named module; absence from this shortlist does not prove it was never learned. A due date warrants a short retention check, not automatic main-focus priority. Preserve recent task goals and due reviews from the snapshot.',
              '[/LEARNER_SNAPSHOT]',
            ].join('\n');
          }
        } catch { learnerNudge = '当前学情快照获取失败，不得声称已读取最新进度；可以给暂定安排，不能伪造掌握度或要求直接查库绕过。'; }
      }
      const coachToneNudge = needsLearnerSnapshot && !review
        ? [
            `按 ${projectRoot}/hermes-skills/gd-gongkao-coach/references/exam-sprint-plan.md 驱动学习。用户问今天学什么时，你选一个主攻和一个短测，给题量、时间预算、验收动作和停止条件；不要把选择题丢回用户，也不要因画像缺新字段要求全面重测。`,
            '知识债优先，但不禁止其他高收益常考点。连续两轮无改善要换教法或暂缓；不把做题总量、累计错数、到期天数当成考试价值。先检查常考程度和可改善性，再分配时间；缺模块基线用短测，不把没有记录说成不会。',
            '将具体执行任务及验收条件保存到现有 daily_plan_state.py save --merge（仅在形成实际学习计划时）；沿用原任务 id 和 batch_id，不覆盖其他任务或已完成进度，复盘后记录 verdict 和 followup_date。完成题量不等于掌握。',
            '【严师驱动】公考建议只按预期得分收益排序：优先处理高频、可避免、能靠标准动作纠正的失分；学习时长、吃苦和“我很努力”不算掌握证据。指出错误时按“判定→出错起点→唯一标准动作→下一次验收证据”，重复错误要安排最短针对性复做；只批评行为，不攻击人格；没有可复现证据就不表扬。',
          ].join('\n')
        : '';
      const outbound = [
        reviewLead,
        review?.kind === 'practice' && !redoPacking ? canonBlock : '',
        historyBlock,
        redoPackingRequested && !review
          ? '请先让用户在 Hermes 中选中对应的 AI 练题复盘报告，再执行打包。没有来源场次和题目id时不要凭聊天印象造题集。'
          : '',
        voiceRecap,
        followReviewLead,
        voiceLead,
        submittedText,
        redoPackingRequested ? '' : DIAGRAM_NUDGE,
        learnerNudge,
        coachToneNudge,
        masteryNudge,
        quizNudge,
      ].filter(Boolean).join('\n');

      let target = sidRef.current;
      if (!target) {
        target = await acquireSession();
        sidRef.current = target;
        setSid(target);
      }

      setStatus(audio ? '上传录音' : (images.length > 0 ? '上传图片' : '已发送'));
      try {
        await deliver(target, outbound);
      } catch (err) {
        if (!isSessionGone(err)) throw err;
        // 会话被回收了，换一个新的重发一次。只重试一次：
        // 如果新会话也说 not found，那就是别的问题，不该无限重试
        setStatus('会话已过期，正在重连');
        const fresh = await acquireSession();
        sidRef.current = fresh;
        setSid(fresh);
        await deliver(fresh, outbound);
      }
      setStatus('已发送');
    } catch (err) {
      const dropped = /连接已断开|已关闭|尚未连接到/.test(err?.message || '');
      if (dropped) {
        sendingRef.current = false;
        setStatus('后台继续作答');
        return;
      }
      // 没送出去就别把气泡留在那儿膨胀已发送，内容还给输入框方便重发
      setBanner(`发送失败：${err.message}`);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      setInput((cur) => cur || text);
      setPendingImages((cur) => (cur.length > 0 ? cur : images));
      setPendingAudio((cur) => cur || audio);
      setPendingReview((cur) => cur || review);
      sendingRef.current = false;
      setBusy(false);
      setStatus('');
    }
  }, [busy, browsedSessionId, sessionLoading, attaching, input, pendingImages, pendingAudio, pendingReview, recording, rememberSession, sessionCreateParams, newSession]);

  // 小键盘句点开始录音；录音时 Esc 丢弃，第一次 Enter 只完成录音。
  // 音频进入输入区后，再按一次 Enter 才发送，和点右侧勾的行为一致。
  useEffect(() => {
    const onVoiceShortcut = (event) => {
      if (!active || event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      if (event.code === 'NumpadDecimal') {
        event.preventDefault();
        if (!recording && !busy && !attaching) void startRecording();
        return;
      }
      if (!recording) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelRecording();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        stopRecording(false);
      }
    };
    window.addEventListener('keydown', onVoiceShortcut, true);
    return () => window.removeEventListener('keydown', onVoiceShortcut, true);
  }, [active, attaching, busy, recording, startRecording, cancelRecording, stopRecording]);

  const interrupt = useCallback(async () => {
    const gw = gwRef.current;
    if (!gw || !sidRef.current) return;
    try {
      await gw.request('session.interrupt', { session_id: sidRef.current });
      finishStreaming();
      setStatus('');
    } catch (err) {
      // 会话已经被回收的话，也就没有在跑的任务需要打断了，
      // 把界面收干净就行，不用拿这个去烦用户
      if (/session not found/i.test(err?.message || '')) {
        finishStreaming();
        setStatus('');
        return;
      }
      setBanner(`中断失败：${err.message}`);
    }
  }, [finishStreaming]);

  // ---------- 带上练习错题 + 当时的草稿纸 ----------
  const practiceRunsRequest = useRef(null);
  const practiceRunsLoadedAt = useRef(0);
  useEffect(() => { practiceRunsLoadedAt.current = 0; }, [active]);
  const loadPracticeRuns = useCallback((force = true) => {
    if (practiceRunsRequest.current) return practiceRunsRequest.current;
    if (!force && Date.now() - practiceRunsLoadedAt.current < 30000) return Promise.resolve();
    setRunsLoading(true);
    practiceRunsRequest.current = (async () => {
      try {
        const list = await api('/api/practice/sessions?limit=100');
        setPracticeRuns(Array.isArray(list) ? list : []);
        practiceRunsLoadedAt.current = Date.now();
      } catch (err) {
        setBanner(`拉取练习记录失败：${err.message}`);
      } finally {
        setRunsLoading(false);
        practiceRunsRequest.current = null;
      }
    })();
    return practiceRunsRequest.current;
  }, []);

  const openPicker = useCallback(() => {
    setPickerSeed('practice');
    setShowPicker(true);
    void loadPracticeRuns(false);
  }, [loadPracticeRuns]);

  // 把某一场练习的错题拼成 prompt、草稿纸作为附图挂上，然后停在输入框交给用户按发送。
  // 中间留一手是故意的：想追加一句「重点看第 3 题」时不用重新组织上下文。
  const attachPractice = useCallback(async (sessionId) => {
    setAttaching(true);
    setBanner('');
    try {
      const info = await api(`/api/practice/sessions/${sessionId}/md?include=report`);
      const rep = info.report;
      const items = rep?.items || [];
      const noOf = (it) => items.indexOf(it) + 1;
      // Keep every saved draft in question order. The review needs the full session,
      // not a hand-picked subset that can hide a correct-but-slow approach.
      const drafted = items.filter((it) => it.draft_url);

      const images = new Array(drafted.length);
      let nextDraft = 0;
      await Promise.all(Array.from({ length: Math.min(4, drafted.length) }, async () => {
        while (nextDraft < drafted.length) {
          const index = nextDraft++;
          const it = drafted[index];
          try {
            const r = await api(`/api/practice/sessions/${sessionId}/drafts/${it.question_id}/base64`);
            if (r?.data_url) {
              images[index] = {
                id: uid(),
                name: `q${noOf(it)}-draft.png`,
                mime: 'image/png',
                dataUrl: r.data_url,
                contextKind: 'practice',
                contextId: Number(sessionId),
                hidden: true,
              };
            }
          } catch { /* 单张草稿加载失败不阻塞整份复盘 */ }
        }
      }));

      const s = rep.session || {};
      const auditSource = s.audit_of_session_id
        ? await api(`/api/practice/sessions/${s.audit_of_session_id}/md`).catch(() => null)
        : null;
      const auditReview = s.audit_of_session_id
        ? await api(`/api/hermes/review-archive/first?practice_id=${s.audit_of_session_id}`).catch(() => null)
        : null;
      setPendingImages((prev) => [
        ...prev.filter((img) => img.contextKind !== 'practice'),
        ...images.filter(Boolean),
      ]);
      setPendingReview({
        id: Number(sessionId),
        kind: 'practice',
        path: info.path,
        name: info.name,
        title: info.title || `AI 练题复盘：${s.display_title || s.category || '未命名批次'}`,
        label: `AI练题复盘 · ${fmtDateTime(s.ended_at)} · ${s.display_title || s.category || '未命名批次'} · ${s.correct}/${s.total}`,
        draftCount: images.filter(Boolean).length,
        total: Number(s.total || items.length || 0),
        politics: (() => {
          const cats = [...new Set(items.map((it) => it.category).filter(Boolean))];
          return cats.length > 0 && cats.every((cat) => cat === '政治理论' || cat === '常识判断');
        })(),
        moduleLabel: [...new Set(items.map((it) => it.category).filter(Boolean))].join(' / '),
        profileReviewed: Boolean(s.profile_reviewed_at),
        audit: Boolean(s.audit_of_session_id),
        auditSourcePath: auditSource?.path || null,
        auditReviewPath: auditReview?.path || null,
      });
      setShowPicker(false);
      stickToBottom.current = true;
      setTimeout(() => taRef.current?.focus(), 0);
    } catch (err) {
      setBanner(`带上 AI 练题复盘失败：${err.message}`);
    } finally {
      setAttaching(false);
    }
  }, []);

  // ---------- 带上某场真题复盘 ----------
  const loadExamReviews = useCallback(async () => {
    setReviewsLoading(true);
    try {
      const list = await api('/api/exam-analyses');
      setExamReviews((Array.isArray(list) ? list : []).filter((r) => r.status === 'done'));
    } catch (err) {
      setBanner(`拉取复盘记录失败：${err.message}`);
    } finally {
      setReviewsLoading(false);
    }
  }, []);

  const openReviewPicker = useCallback(() => {
    setShowReview(true);
    loadExamReviews();
  }, [loadExamReviews]);

  const attachExamReview = useCallback(async (id) => {
    setAttaching(true);
    setBanner('');
    try {
      const info = await api(`/api/exam-analyses/${id}/md`);
      const g = info.grade;
      const score = g
        ? `对 ${g.correct}/${g.total}`
        : '';
      setPendingReview({
        id,
        kind: 'exam',
        path: info.path,
        name: info.name,
        title: info.title || info.name,
        label: score ? `${info.title || info.name} · ${score}` : (info.title || info.name),
        grade: g || null,
      });
      setShowReview(false);
      stickToBottom.current = true;
      setTimeout(() => taRef.current?.focus(), 0);
    } catch (err) {
      setBanner(`带复盘失败：${err.message}`);
    } finally {
      setAttaching(false);
    }
  }, []);

  const attachUpload = useCallback(async (file) => {
    const date = file?.date;
    const typ = file?.type || 'pdf';
    const name = file?.name;
    if (!date || !name) return;
    setAttaching(true);
    setBanner('');
    try {
      const context = await loadHermesContext();
      const uploadRoot = context?.upload_root;
      if (!uploadRoot) {
        setBanner('无法读取 ExamSystem 项目路径');
        return;
      }
      const abs = `${uploadRoot.replace(/\/+$/, '')}/${date}/${typ}/${name}`;
      const title = String(name).replace(/\.pdf$/i, '');
      setPendingReview({
        id: `${date}/${typ}/${name}`,
        kind: 'upload',
        path: abs,
        name,
        title,
        label: `资料上传 · ${date} · ${title}`,
      });
      setShowUploads(false);
      stickToBottom.current = true;
      setTimeout(() => taRef.current?.focus(), 0);
    } catch (err) {
      setBanner(`带上资料失败：${err.message}`);
    } finally {
      setAttaching(false);
    }
  }, [loadHermesContext]);

  const loadUploads = useCallback(async () => {
    setUploadsLoading(true);
    try {
      const data = await api('/api/uploads');
      const items = [];
      for (const d of data?.dates || []) {
        for (const t of ['pdf', '解析']) {
          for (const f of d[t] || []) {
            items.push({ date: d.date, type: t, name: f.name, size: f.size, mtime: f.mtime });
          }
        }
      }
      items.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
      setUploadFiles(items.slice(0, 20));
    } catch (err) {
      setBanner(`拉取上传资料失败：${err.message}`);
    } finally {
      setUploadsLoading(false);
    }
  }, []);

  const openUploadPicker = useCallback(() => {
    setShowUploads(true);
    loadUploads();
  }, [loadUploads]);

  const loadShenlunSubmissions = useCallback(async () => {
    setShenlunLoading(true);
    try {
      const data = await api('/api/shenlun/submissions');
      setShenlunSubmissions(data?.submissions || []);
    } catch (err) {
      setBanner(`拉取申论交卷失败：${err.message}`);
    } finally {
      setShenlunLoading(false);
    }
  }, []);

  const openShenlunPicker = useCallback(() => {
    setPickerSeed('shenlun');
    setShowPicker(true);
    void loadShenlunSubmissions();
  }, [loadShenlunSubmissions]);

  const attachShenlun = useCallback((sub) => {
    setPendingReview({
      id: sub.id,
      kind: 'shenlun',
      name: `申论交卷 #${sub.id}`,
      title: sub.paper_title,
      label: `申论 · ${sub.paper_title} · 交卷#${sub.id} · ${sub.answered} 题`,
      answered: sub.answered,
      answeredLabels: sub.answered_labels,
      status: sub.status,
    });
    setShowShenlun(false);
    stickToBottom.current = true;
    setTimeout(() => taRef.current?.focus(), 0);
  }, []);

  const loadSpeedMathRuns = useCallback(async () => {
    setSpeedMathLoading(true);
    try {
      const data = await api('/api/speed-math/sessions');
      setSpeedMathRuns(data.sessions.filter(s => s.ended_at));
    } catch (err) { setBanner(`拉取速算练习失败：${err.message}`); }
    finally { setSpeedMathLoading(false); }
  }, []);
  const attachSpeedMath = useCallback((run) => {
    setPendingReview({ id: run.id, kind: 'speedMath', title: run.title, label: `速算练习复盘 · ${run.title} · ${run.correct}/${run.count}` });
    setShowPicker(false);
    stickToBottom.current = true;
    setTimeout(() => taRef.current?.focus(), 0);
  }, []);
  const openSpeedMathPicker = useCallback(() => {
    setPickerSeed('speedMath'); setShowPicker(true); void loadSpeedMathRuns();
  }, [loadSpeedMathRuns]);

  // 知识债与知识点讨论先建新会话并预填；发送由用户确认。
  const debtSeededRef = useRef(null);
  const consumeSeed = useEffectEvent(() => onSeedConsumed?.());
  useEffect(() => {
    if ((!seed?.debtInstruction && !seed?.knowledgeInstruction) || connState !== 'open' || busy) return;
    const key = `d:${seed.nonce}`;
    if (debtSeededRef.current === key) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const created = await newSession();
      if (cancelled) return;
      if (!created) return;
      debtSeededRef.current = key;
      setPendingReview(seed.debtInstruction ? debtReviewOf(seed.debtInstruction) : null);
      setInput(seed.knowledgeInstruction || '');
      stickToBottom.current = true;
      setTimeout(() => taRef.current?.focus(), 0);
      consumeSeed();
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [seed, connState, busy, newSession]);

  // AI 练题交卷后点「让 Hermes 复盘错题」、资料上传点「让 Hermes 复盘」会把上下文递过来
  const seededRef = useRef(null);
  useEffect(() => {
    if (!seed?.nonce) return;
    const key = seed.speedMathId ? `s:${seed.speedMathId}:${seed.nonce}` : seed.sessionId
      ? `p:${seed.sessionId}:${seed.nonce}`
      : seed.upload
        ? `u:${seed.upload.date}:${seed.upload.name}:${seed.nonce}`
        : null;
    if (!key || seededRef.current === key) return;
    const timer = setTimeout(() => {
      seededRef.current = key;
      consumeSeed();
      if (seed.speedMathId) {
        void api(`/api/speed-math/sessions/${seed.speedMathId}`)
          .then(attachSpeedMath).catch(err => setBanner(err.message));
      } else if (seed.sessionId) void attachPractice(seed.sessionId);
      else if (seed.upload) void attachUpload(seed.upload);
    }, 0);
    return () => clearTimeout(timer);
  }, [seed, attachPractice, attachUpload, attachSpeedMath]);

  const onKeyDown = (e) => {
    if (e.defaultPrevented) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (recording) {
        stopRecording(false);
        return;
      }
      send();
    }
  };

  // 收图的公共入口，粘贴和拖拽都走这里；返回是否收到了图片
  const addImageFiles = (fileList) => {
    const files = [...(fileList || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return false;
    for (const f of files) {
      if (f.size > IMAGE_MAX_BYTES) {
        setBanner(`图片过大（上限 ${IMAGE_MAX_BYTES / 1024 / 1024}MB）`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setPendingImages((prev) => [
          ...prev,
          { id: uid(), name: f.name || 'pasted.png', mime: f.type, dataUrl: String(reader.result) },
        ]);
      };
      reader.readAsDataURL(f);
    }
    return true;
  };

  const addAttachmentFiles = (fileList) => {
    const files = [...(fileList || [])];
    if (files.length === 0) {
      setBanner('没有选中文件');
      return false;
    }
    for (const file of files) {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
      const isImage = file.type.startsWith('image/');
      const max = isPdf ? PDF_MAX_BYTES : isImage ? IMAGE_MAX_BYTES : FILE_MAX_BYTES;
      if (file.size > max) {
        setBanner(`${isPdf ? 'PDF' : isImage ? '图片' : '文件'}过大（上限 ${max / 1024 / 1024}MB）`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setPendingImages((prev) => [
          ...prev,
          {
            id: uid(),
            name: file.name || (isPdf ? 'attachment.pdf' : 'pasted.png'),
            mime: isPdf ? 'application/pdf' : (file.type || 'application/octet-stream'),
            dataUrl: String(reader.result),
          },
        ]);
      };
      reader.onerror = () => setBanner(`读取文件失败：${file.name || '未命名文件'}`);
      reader.readAsDataURL(file);
    }
    return true;
  };

  const pickAttachment = () => filePickRef.current?.click();

  // 粘贴图片
  const onPaste = (e) => {
    if (addImageFiles(e.clipboardData?.files)) e.preventDefault();
  };

  // 拖入图片。dragover 不 preventDefault 的话不会触发 drop，
  // 浏览器会走默认行为直接打开这张图、把整个页面顶掉
  const onDragOver = (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragOver(true);
  };

  const onDragLeave = (e) => {
    // 在子元素之间移动也会冒 dragleave，只认真正离开容器的那次
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setDragOver(false);
  };

  const onDrop = (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    setDragOver(false);
    if (connState !== 'open') {
      setBanner('还没连上 Hermes，稍等一下再拖');
      return;
    }
    addAttachmentFiles(e.dataTransfer?.files);
  };

  // Re-measure after returning from another module. display:none reports a
  // scrollHeight of zero, which otherwise leaves the textarea visibly crushed.
  useEffect(() => {
    if (!active) return;
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [input, active]);

  // Restore the live conversation position when Hermes becomes visible again.
  useEffect(() => {
    if (!active) return;
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [viewMessages, active]);

  useEffect(() => {
    const sync = () => setOsFs(!!osFullscreenEl());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const toggleOsFullscreen = () => {
    if (IS_STANDALONE) return;
    if (osFullscreenEl()) {
      exitOsFullscreen().catch(() => {});
      return;
    }
    const enabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (!enabled) {
      setBanner('iOS Edge 网页关不掉地址栏。请用 Safari 打开本站 → 点分享 → 添加到主屏幕，从桌面图标进就没有顶栏。');
      return;
    }
    requestOsFullscreen().catch(() => {
      setBanner('浏览器拒绝了全屏。请用 Safari 打开 → 分享 → 添加到主屏幕。');
    });
  };

  const jumpMessages = viewMessages.filter((message) => (
    message.role === 'user'
      && (message.review || message.content?.trim() || message.attachments?.length || message.images?.length || message.audio || message.audioSec)
  ));

  const updateActiveMessage = () => {
    const host = scrollRef.current;
    if (!host) return;
    const pivot = host.getBoundingClientRect().top + 48;
    let active = null;
    for (const message of jumpMessages) {
      const node = messageRefs.current.get(message.id);
      if (node && node.getBoundingClientRect().bottom >= pivot) {
        active = message.id;
        break;
      }
    }
    if (active != null) setActiveMessageId(active);
  };

  const jumpToMessage = (messageId) => {
    const node = messageRefs.current.get(messageId);
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActiveMessageId(messageId);
    stickToBottom.current = false;
  };

  // 刻度的磁吸放大：离指针越近的刻度越长，做出 Codex 那种波浪。
  // iPad 上没有 hover，所以按住轨道滑动即可预览，松手跳转。
  const measureTicks = () => {
    const rail = railRef.current;
    const centers = rail
      ? [...rail.querySelectorAll('[data-jump-tick]')].map((el) => el.offsetTop + el.offsetHeight / 2)
      : [];
    setTickCenters(centers);
    return centers;
  };

  const focusRailAt = (clientY, measured = tickCenters) => {
    const rail = railRef.current;
    const centers = measured;
    if (!rail || centers.length === 0) return null;
    const y = clientY - rail.getBoundingClientRect().top;
    let index = 0;
    for (let i = 1; i < centers.length; i += 1) {
      if (Math.abs(centers[i] - y) < Math.abs(centers[index] - y)) index = i;
    }
    setRailFocus({ y, index });
    return index;
  };

  const tickWidth = (index) => {
    const center = tickCenters[index];
    if (!railFocus || center == null) return TICK_MIN_W;
    const distance = Math.abs(center - railFocus.y);
    return TICK_MIN_W + TICK_LIFT * Math.exp(-(distance * distance) / (2 * TICK_FALLOFF * TICK_FALLOFF));
  };

  const messagePreview = (message) => {
    if (message.review?.label) return message.review.label;
    const raw = message.content || '';
    if (raw.trim()) {
      return String(raw).replace(/[#>*_`]/g, '').replace(/\s+/g, ' ').trim();
    }
    const names = (message.attachments || []).map((file) => file.name).filter(Boolean);
    return names.join('、') || (message.audio || message.audioSec ? '我的语音' : '我的消息');
  };

  // 导航卡片第二行：这条提问后 Hermes 的回答开头，方便只看一眼就认出是哪一轮
  const replyPreview = (messageId) => {
    const from = viewMessages.findIndex((message) => message.id === messageId);
    if (from < 0) return '';
    for (let cursor = from + 1; cursor < viewMessages.length; cursor += 1) {
      const message = viewMessages[cursor];
      if (message.role === 'user') break;
      if (message.role !== 'assistant') continue;
      const text = visibleAssistantReply(message.content || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[#>*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) return text;
    }
    return '';
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    updateActiveMessage();
  };

  const practiceSessionsByMessage = useMemo(() => {
    const result = new Map();
    let practiceId = null;
    for (const message of viewMessages) {
      if (message.role === 'user' && message.review?.kind === 'practice' && message.review.id) {
        practiceId = Number(message.review.id);
      }
      result.set(message.id, practiceId);
    }
    return result;
  }, [viewMessages]);
  const practiceSessionForMessage = (messageId) => practiceSessionsByMessage.get(messageId) || null;

  // 铅笔草稿只给 AI 练题复盘：粉笔 PDF / 录屏复盘没有当时草稿，盖一层画布只会把题面错位。
  const scratchIdForMessage = (messageId) => (
    practiceSessionForMessage(messageId) ? String(messageId) : undefined
  );

  // 上下文占用。口径完全用网关的：context_used 是当前窗口实际占用，
  // 只有压缩器报出真实值时才有——拿不到就不显示，不编一个 0% 出来。
  const contextGauge = (() => {
    const used = Number(usage?.context_used);
    const max = Number(usage?.context_max);
    if (!Number.isFinite(used) || !Number.isFinite(max) || used < 0 || max <= 0) return null;
    const percent = Math.max(0, Math.min(100, Math.round((used / max) * 100)));
    // 语音是唯一会在后续每轮整包重传的附件，而 token 百分比不会告诉你负担来自哪，
    // 所以把它单独点出来。时长取自消息上的语音标签，resume 之后依然在。
    const voices = messages.filter((m) => m.role === 'user' && (m.audio || m.audioSec > 0 || m.hadAudio));
    const voiceSec = voices.reduce((sum, m) => sum + (Number(m.audioSec) || 0), 0);
    return {
      percent,
      used,
      max,
      level: percent >= 75 ? 'is-high' : percent >= 50 ? 'is-mid' : '',
      detail: [
        `上下文占用 ${percent}%（${used.toLocaleString()} / ${max.toLocaleString()} tokens）`,
        voices.length ? `本会话 ${voices.length} 段语音，共 ${fmtMinutes(voiceSec)}；语音会在之后每一轮整包重传` : '',
        usage?.compressions ? `已自动压缩 ${usage.compressions} 次` : '',
        percent >= 75 ? '偏重了：可以开新会话，或让它先压缩上下文' : '',
      ].filter(Boolean).join('\n'),
    };
  })();

  const connLabel = {
    idle: '未连接', connecting: '连接中…', open: '已连接', closed: '已断开', error: '连接失败',
  }[connState] || connState;
  const connColor = {
    open: 'bg-[#4caf50]', connecting: 'bg-[#ffa726]', error: 'bg-[#ef5350]', closed: 'bg-[#ef5350]',
  }[connState] || 'bg-[#bbb]';

  return (
    <div className={`flex h-full overflow-hidden relative ${
      fullscreen || pickerMode === 'sheet' ? 'gap-0' : 'gap-4 animate-fadeIn'
    }`}>
      <HermesSidebar
        overlay={overlayPicker}
        touch={pickerMode === 'sheet'}
        open={sidebarOpen}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        connState={connState}
        activeStoredId={browsedSessionId || activeStoredId}
        busy={busy || !!browsedSessionId}
        onRefresh={refreshSessions}
        onClose={() => setSidebarOpen(false)}
        onNew={newSession}
        onOpen={openSession}
        onDelete={deleteSession}
        onPrune={pruneSessions}
      />

      {/* ── 对话区 ── */}
      <div
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={`relative flex-1 flex flex-col overflow-hidden min-w-0 ${
          fullscreen ? 'rounded-none border-0 bg-white' : 'rounded-3xl bg-white/70 border border-black/5'
        }`}
      >
        <div className="flex items-center gap-2 px-3 sm:px-5 py-3 border-b border-black/5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            {(pickerMode === 'sheet' || !sidebarOpen) && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className={pickerMode === 'sheet'
                  ? 'flex items-center gap-1.5 min-h-11 px-3 rounded-xl bg-[#f4f0e6] border border-[#e8d5b0] text-[#1a1a1a] font-bold text-[13px]'
                  : 'p-1.5 rounded-lg text-[#999] hover:text-[#1a1a1a] hover:bg-black/5'}
                title="会话列表"
                aria-label="打开会话列表"
              >
                <MessageSquare size={18} />
                {pickerMode === 'sheet' ? <span>会话</span> : null}
              </button>
            )}
            {onToggleFullscreen && (
              <button
                onClick={onToggleFullscreen}
                title={fullscreen ? '退出全屏，显示导航' : '全屏阅读'}
                className={`flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold transition-colors shrink-0 ${
                  fullscreen ? 'bg-[#1a1a1a] text-white' : 'text-[#999] hover:bg-black/5 hover:text-[#1a1a1a]'
                }`}
              >
                {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                <span>{fullscreen ? '退出全屏' : '全屏'}</span>
              </button>
            )}
            {!IS_STANDALONE && (
              <button
                onClick={toggleOsFullscreen}
                title={osFs ? '退出浏览器全屏' : '隐藏浏览器地址栏'}
                className={`flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold transition-colors shrink-0 ${
                  osFs ? 'bg-[#1a1a1a] text-white' : 'text-[#999] hover:bg-black/5 hover:text-[#1a1a1a]'
                }`}
              >
                {osFs ? <Shrink size={16} /> : <Expand size={16} />}
                <span>{osFs ? '退出顶栏' : '隐藏顶栏'}</span>
              </button>
            )}
            <span className={`w-2 h-2 rounded-full shrink-0 ${connColor}`} />
            <span className="text-[15px] font-black tracking-widest text-[#999] shrink-0">
              {connLabel}
            </span>
            {status && (
              <span className="flex items-center space-x-1.5 text-[15px] font-bold text-[#6b5428] truncate max-w-[28vw]">
                <Loader2 size={15} className="animate-spin shrink-0" />
                <span className="truncate">{status}</span>
              </span>
            )}
          </div>

          <div className="flex items-center space-x-1.5 min-w-0 overflow-x-auto [scrollbar-width:none]">
            {headerExtra}
            <QuotaBar />
            <button
              onClick={openPicker}
              onPointerEnter={() => { void loadPracticeRuns(false); }}
              onFocus={() => { void loadPracticeRuns(false); }}
              disabled={attaching}
              title="选择一次 AI 练题结果进行复盘"
              className="flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] transition-colors disabled:opacity-40"
            >
              {attaching
                ? <Loader2 size={16} className="animate-spin" />
                : <FileText size={16} />}
              <span>AI练题复盘</span>
            </button>
            <button
              onClick={openUploadPicker}
              disabled={attaching}
              title="带上资料上传里的练习卷"
              className="flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] transition-colors disabled:opacity-40"
            >
              <Upload size={16} />
              <span>资料上传</span>
            </button>
            <button
              onClick={openReviewPicker}
              disabled={attaching}
              title="带上某场模考的录屏行为复盘"
              className="flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] transition-colors disabled:opacity-40"
            >
              <ScanSearch size={16} />
              <span>真题复盘</span>
            </button>
            <button
              onClick={openSpeedMathPicker}
              disabled={attaching}
              title="选一场速算练习，带上手写草稿复盘"
              className="flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] transition-colors disabled:opacity-40"
            >
              <Calculator size={16} />
              <span>速算复盘</span>
            </button>
            <button
              onClick={openShenlunPicker}
              disabled={attaching}
              title="选一份申论交卷，评分并点评"
              className="flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] transition-colors disabled:opacity-40"
            >
              <NotebookPen size={16} />
              <span>申论复盘</span>
            </button>
            <div className="flex items-center rounded-lg overflow-hidden">
              <button
                onClick={() => setFontScale((v) => FONT_STEPS[Math.max(0, FONT_STEPS.indexOf(v) - 1)])}
                disabled={fontScale === FONT_STEPS[0]}
                title={`缩小正文（现在 ${fontScale}%）`}
                className="px-1.5 py-1 rounded-lg text-[15px] font-black text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-30"
              >
                A-
              </button>
              <button
                onClick={() => setFontScale((v) => FONT_STEPS[Math.min(FONT_STEPS.length - 1, FONT_STEPS.indexOf(v) + 1)])}
                disabled={fontScale === FONT_STEPS[FONT_STEPS.length - 1]}
                title={`放大正文（现在 ${fontScale}%）`}
                className="px-1.5 py-1 rounded-lg text-[17px] font-black text-[#999] hover:bg-black/5 hover:text-[#1a1a1a] disabled:opacity-30"
              >
                A+
              </button>
            </div>
            <button
              onClick={() => setShowThinking((v) => !v)}
              title="显示/隐藏思考过程"
              className={`flex items-center space-x-1 px-2 py-1 rounded-lg text-[15px] font-bold transition-colors ${
                showThinking ? 'bg-[#1a1a1a] text-white' : 'text-[#999] hover:bg-black/5'
              }`}
            >
              <Brain size={16} />
              <span>思考</span>
            </button>
          </div>
        </div>

        {banner && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-xl bg-[#fff4e5] border border-[#ffa726]/30 text-[11px] font-bold text-[#8a5400] flex items-start justify-between">
            <span className="pr-2">{banner}</span>
            <button onClick={() => setBanner('')} className="shrink-0 text-[#8a5400]/60 hover:text-[#8a5400]">
              <X size={12} />
            </button>
          </div>
        )}

        {browsedSession && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-xl bg-black/5 text-xs text-[#666] flex items-center justify-between gap-3">
            <span role="status">
              只读浏览：{browsedSession.title}
              {busy ? ' · 当前复盘继续运行' : ' · 当前会话已结束生成'}
              {browsedSession.loading ? ' · 载入中…' : ''}
              {browsedSession.error ? ` · ${browsedSession.error}` : ''}
            </span>
            <button type="button" onClick={() => { setBrowsedSession(null); setPopout(null); stickToBottom.current = true; }} className="shrink-0 font-bold text-[#1a1a1a] hover:underline">
              返回当前会话
            </button>
          </div>
        )}

        {jumpMessages.length > 0 && (
          <div className="hermes-jumprail">
            <nav
              ref={railRef}
              className={`hermes-jumprail-ticks ${railFocus ? 'is-live' : ''} ${
                jumpMessages.length > 30 ? 'is-dense' : ''
              }`}
              aria-label="消息导航"
              onPointerEnter={(e) => {
                if (e.pointerType !== 'mouse') return;
                focusRailAt(e.clientY, measureTicks());
              }}
              onPointerMove={(e) => {
                if (e.pointerType === 'mouse' || railScrub) focusRailAt(e.clientY);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse' && !railScrub) setRailFocus(null);
              }}
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse') return;
                focusRailAt(e.clientY, measureTicks());
                setRailScrub(true);
                e.currentTarget.setPointerCapture?.(e.pointerId);
              }}
              onPointerUp={(e) => {
                if (!railScrub) return;
                setRailScrub(false);
                const index = focusRailAt(e.clientY);
                if (index != null) jumpToMessage(jumpMessages[index].id);
                setRailFocus(null);
              }}
              onPointerCancel={() => {
                setRailScrub(false);
                setRailFocus(null);
              }}
              // 刻度只有 2px 高，鼠标不必精确命中：点轨道上任意位置都跳到最近那条
              onClick={() => {
                const target = railFocus && jumpMessages[railFocus.index];
                if (target) jumpToMessage(target.id);
              }}
            >
              {jumpMessages.map((message, index) => (
                <button
                  key={message.id}
                  data-jump-tick=""
                  type="button"
                  onClick={() => jumpToMessage(message.id)}
                  onFocus={() => {
                    const center = measureTicks()[index];
                    if (center != null) setRailFocus({ y: center, index });
                  }}
                  onBlur={() => { if (!railScrub) setRailFocus(null); }}
                  style={{ width: tickWidth(index) }}
                  className={`hermes-jump-tick ${activeMessageId === message.id ? 'is-active' : ''} ${
                    railFocus?.index === index ? 'is-focus' : ''
                  }`}
                  aria-label={`跳到第 ${index + 1} 条消息：${messagePreview(message).slice(0, 40)}`}
                />
              ))}

              {railFocus && jumpMessages[railFocus.index] ? (
                <aside className="hermes-jump-card" style={{ top: tickCenters[railFocus.index] ?? railFocus.y }}>
                  <p className="hermes-jump-card-title">
                    <span className="hermes-jump-card-index">{railFocus.index + 1}</span>
                    {messagePreview(jumpMessages[railFocus.index]).slice(0, 90) || '我的消息'}
                  </p>
                  {replyPreview(jumpMessages[railFocus.index].id) ? (
                    <p className="hermes-jump-card-reply">
                      {replyPreview(jumpMessages[railFocus.index].id).slice(0, 150)}
                    </p>
                  ) : null}
                </aside>
              ) : null}
            </nav>
          </div>
        )}

        <div ref={scrollRef} onScroll={onScroll} className="hermes-scroll flex-1 overflow-y-auto">
          <div className="px-5 py-4 space-y-4" style={{ fontSize: `calc(15px * ${fontScale / 100})` }}>
          {viewMessages.length === 0 && !browsedSession && (
            <div className="h-full flex flex-col items-center justify-center text-center px-6">
              <div className="w-12 h-12 rounded-2xl bg-[#1a1a1a] flex items-center justify-center text-white mb-3">
                <MessageSquare size={20} />
              </div>
              <p className="text-sm font-black tracking-tight text-[#1a1a1a]">跟 Hermes 聊</p>
              <p className="mt-1.5 text-[11px] text-[#999] leading-relaxed max-w-xs">
                {pickerMode === 'sheet'
                  ? '点左上角「会话」查看以前的对话，或直接在下方开始新的一聊。'
                  : 'Markdown、代码、LaTeX 公式都能正常显示。左侧可以续接之前的对话。'}
              </p>
              {pickerMode === 'sheet' && (
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="mt-4 min-h-11 px-5 rounded-2xl bg-[#1a1a1a] text-white text-sm font-bold"
                >
                  查看会话
                </button>
              )}
            </div>
          )}

          {viewMessages.map((m) => {
            const reply = m.role === 'assistant' ? visibleAssistantReply(m.content, { streaming: m.streaming }) : m.content;
            const showUserText = Boolean(m.content) && !isAudioLabel(m.content);
            if (
              m.role === 'assistant'
              && !m.streaming
              && !reply && !m.execution?.voice && !m.execution?.quiz
              && !(showThinking && m.thinking)
              && !(m.tools?.length)
            ) return null;
            return (
            <div
              key={m.id}
              ref={(node) => {
                if (node) messageRefs.current.set(m.id, node);
                else messageRefs.current.delete(m.id);
              }}
              className={m.role === 'user' ? 'flex justify-end scroll-mt-2' : 'scroll-mt-2'}
            >
              {m.role === 'notice' ? (
                <BackgroundNotice notice={m.notice} />
              ) : m.role === 'user' ? (
                <div className="max-w-[78%] flex flex-col items-end gap-1.5">
                  {m.sentAt ? (
                    <span className="text-[0.68em] tabular-nums text-[#999] leading-none pr-1">
                      {fmtBubbleTime(m.sentAt)}
                    </span>
                  ) : null}
                  {(m.audio || m.audioSec > 0 || m.hadAudio || isAudioLabel(m.content)) && (
                    <VoiceBubble
                      src={m.audio}
                      sec={m.audioSec > 0 ? m.audioSec : (parseAudioLen(m.content) || 0)}
                      onDuration={(s) => setMessages((prev) => prev.map((x) => (
                        x.id === m.id ? { ...x, audioSec: s } : x
                      )))}
                    />
                  )}
                  {(m.images?.length > 0 || m.attachments?.length > 0 || m.review || showUserText) && (
                    <div className="px-4 py-2.5 rounded-2xl rounded-br-md bg-[#1a1a1a] text-white">
                      {m.images?.length > 0 && (
                        <div className={`flex flex-wrap gap-1.5 ${m.review || showUserText ? 'mb-2' : ''}`}>
                          {m.images.map((src, i) => (
                            <img key={i} src={src} alt="" className="w-20 h-20 object-cover rounded-lg" />
                          ))}
                        </div>
                      )}
                      {m.attachments?.some((file) => !imageMimeOf(file)) && (
                        <div className="mb-2 flex items-center gap-1.5 text-[0.75em] font-bold text-[#f2e4c4]">
                          <FileText size="1em" />
                          <span className="truncate">{m.attachments.filter((file) => !imageMimeOf(file)).map((file) => file.name).join('、')}</span>
                        </div>
                      )}
                      {m.review && (
                        <div className={showUserText ? 'mb-2' : ''}>
                          <ReviewChip review={m.review} onOpen={openReviewPreview} dark />
                        </div>
                      )}
                      {showUserText ? (
                        <p className="text-[1em] whitespace-pre-wrap break-words leading-relaxed">{m.content}</p>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : (
                <div className="max-w-[92%]">
                  <div className="flex items-center space-x-1.5 mb-1.5">
                    <div className="w-[1.07em] h-[1.07em] rounded-md bg-[#2c261c] flex items-center justify-center text-[0.6em] font-black text-white">
                      ⚕
                    </div>
                    <span className="text-[0.68em] font-black uppercase tracking-widest text-[#bbb]">Hermes</span>
                    {reply && (
                      <button
                        type="button"
                        onClick={() => setPopout((cur) => (
                          cur?.id === m.id
                            ? null
                            : {
                                id: m.id,
                                content: reply,
                                practiceSessionId: practiceSessionForMessage(m.id),
                              }
                        ))}
                        title={popout?.id === m.id ? '收起复盘浮框' : '弹出复盘浮框，可拖动、缩放、单独滚动'}
                        className={`ml-1 p-1 rounded-md transition-colors ${
                          popout?.id === m.id
                            ? 'bg-[#1a1a1a] text-white'
                            : 'text-[#bbb] hover:bg-black/5 hover:text-[#1a1a1a]'
                        }`}
                      >
                        <PictureInPicture2 size="0.8em" />
                      </button>
                    )}
                  </div>

                  {showThinking && m.thinking && (
                    <details className="mb-2 rounded-xl bg-black/[0.02] border border-black/5 overflow-hidden">
                      <summary className="px-3 py-1.5 cursor-pointer text-[0.68em] font-black uppercase tracking-widest text-[#999] hover:bg-black/[0.03]">
                        思考过程
                      </summary>
                      <pre className="px-3 pb-2 text-[0.75em] text-[#666] whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                        {m.thinking}
                      </pre>
                    </details>
                  )}

                  {m.streaming && (
                    <ToolCard tool={m.tools?.[m.tools.length - 1]} />
                  )}

                  {(reply || !m.streaming) && (
                    <MarkdownMessage
                      content={reply}
                      streaming={m.streaming}
                      scratchId={popout?.id === m.id ? undefined : scratchIdForMessage(m.id)}
                      practiceSessionId={practiceSessionForMessage(m.id)}
                    />
                  )}
                  {(m.execution?.voice || m.execution?.quiz?.text) && (
                    <p className="mt-2 text-[0.8em] text-[#666] whitespace-pre-wrap break-words">
                      {[m.execution.voice, m.execution.quiz?.text].filter(Boolean).join('\n')}
                    </p>
                  )}
                </div>
              )}
            </div>
            );
          })}
          </div>
        </div>

        {/* ── 输入区 ── */}
        <div
          hidden={!!browsedSessionId}
          className={`px-5 py-3 border-t transition-colors ${
            dragOver ? 'border-[#6b5428] bg-[#2c261c]/10' : 'border-black/5'
          }`}
          style={fullscreen ? { paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' } : undefined}
        >
          {pendingReview && (
            /* 输入区不跟随正文缩放，这里钉回 15px，em 才和 100% 时一致 */
            <div className="flex flex-wrap gap-2 mb-2" style={{ fontSize: '15px' }}>
              <ReviewChip
                review={pendingReview}
                onOpen={openReviewPreview}
                onRemove={() => {
                  if (pendingReview.kind === 'practice') {
                    setPendingImages((prev) => prev.filter((img) => img.contextKind !== 'practice'));
                  }
                  setPendingReview(null);
                }}
              />
            </div>
          )}
          {pendingImages.some((img) => !img.hidden) && (
            <div className="flex flex-wrap gap-2 mb-2">
              {pendingImages.filter((img) => !img.hidden).map((img) => (
                <div key={img.id} className="relative">
                  {!imageMimeOf(img) ? (
                    <div className="w-40 h-14 rounded-lg border border-black/10 bg-black/[0.04] px-2 pr-7 flex items-center gap-2 text-[11px] font-bold text-[#6b5428]">
                      <FileText size={16} className="shrink-0" />
                      <span className="truncate">{img.name}</span>
                    </div>
                  ) : (
                    <img src={img.dataUrl} alt={img.name || ''} className="w-14 h-14 object-cover rounded-lg border border-black/10" />
                  )}
                  <button
                    onClick={() => setPendingImages((prev) => prev.filter((p) => p.id !== img.id))}
                    className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#1a1a1a] text-white flex items-center justify-center"
                  >
                    <X size={9} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {(pendingAudio || recording) && (
            <div className="flex items-center justify-center gap-2 mb-2" style={{ fontSize: '15px' }}>
              {recording ? (
                <div className="flex items-center gap-2 rounded-full bg-[#1a1a1a] text-white px-1 py-1">
                  <button
                    type="button"
                    onClick={cancelRecording}
                    title="取消这次录音（Esc）"
                    className="w-8 h-8 rounded-full bg-white/15 text-white flex items-center justify-center shrink-0 hover:bg-white/25"
                  >
                    <X size={15} strokeWidth={2.6} />
                  </button>
                  <span className="w-2 h-2 rounded-full bg-[#ef5350] animate-pulse shrink-0" />
                  <RecWave stream={recStream} />
                  <span className="text-[11px] font-black tabular-nums opacity-80">{fmtSec(recordSec)}</span>
                  <button
                    type="button"
                    onClick={() => stopRecording(false)}
                    title="说完了，放进对话框（Enter）"
                    className="w-8 h-8 rounded-full bg-white text-[#1a1a1a] flex items-center justify-center shrink-0 hover:bg-[#f2e4c4]"
                  >
                    <Check size={16} strokeWidth={2.6} />
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setPendingAudio(null)}
                    className="w-5 h-5 rounded-full bg-[#1a1a1a] text-white flex items-center justify-center shrink-0"
                  >
                    <X size={10} />
                  </button>
                  <VoiceBubble src={pendingAudio.dataUrl} sec={pendingAudio.sec} />
                </>
              )}
            </div>
          )}

          <div className="flex items-end space-x-2">
            <input
              ref={filePickRef}
              type="file"
              accept="*/*"
              multiple
              className="hidden"
              onChange={(e) => {
                addAttachmentFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={audioPickRef}
              type="file"
              accept="audio/*,.m4a,.mp3,.wav,.webm,.aac,.ogg,.mp4"
              capture="user"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) ingestAudioBlob(file, file.type, file.name);
              }}
            />
            <button
              type="button"
              onClick={startRecording}
              disabled={busy || attaching || recording || voiceSupported === false}
              title={voiceSupported === false
                ? `当前模型（${voiceBlockedLabel || '当前模型'}）不支持语音输入`
                : '口述给 Hermes（小键盘 .）'}
              className="p-3 rounded-2xl shrink-0 bg-white border border-black/10 text-[#1a1a1a] hover:bg-black/5 transition-colors disabled:opacity-30"
            >
              <Mic size={18} />
            </button>
            <textarea
              ref={taRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              rows={1}
              placeholder={connState === 'open'
                ? (dragOver ? '松手就把图片放进来' : 'Enter 发送 · 小键盘 . 录音')
                : '连接中…先写，连上了再发'}
              className="hermes-textarea flex-1 px-4 py-3 rounded-2xl bg-[#e8d5b0]/35 border border-black/10 text-[15px] resize-none outline-none focus:border-[#6b5428] transition-colors"
            />
            <button
              type="button"
              onClick={pickAttachment}
              disabled={busy || attaching || recording}
              title="添加图片或 PDF"
              aria-label="添加图片或 PDF"
              className="p-3 rounded-2xl shrink-0 bg-white border border-black/10 text-[#1a1a1a] hover:bg-black/5 transition-colors disabled:opacity-30"
            >
              <Plus size={18} strokeWidth={2.5} />
            </button>
            {busy ? (
              <button
                onClick={interrupt}
                title="停止生成"
                className="p-3 rounded-2xl bg-[#ef5350] text-white hover:opacity-90 transition-opacity shrink-0"
              >
                <Square size={18} />
              </button>
            ) : (
              <button
                data-hermes-send
                onClick={send}
                disabled={connState !== 'open' || sessionLoading || attaching || recording || (!input.trim() && pendingImages.length === 0 && !pendingReview && !pendingAudio)}
                title="发送"
                className="p-3 rounded-2xl bg-[#1a1a1a] text-white disabled:opacity-30 hover:opacity-90 transition-opacity shrink-0"
              >
                <Send size={18} />
              </button>
            )}
          </div>

          <div className="mt-1.5 px-1 flex items-center gap-2">
            {!fullscreen && (
              <p className="text-[10px] text-[#ccc] flex items-center space-x-1 min-w-0">
                <ImageIcon size={9} />
                <span className="truncate">Hermes 拥有终端与文件权限，请谨慎发送指令</span>
              </p>
            )}
            {contextGauge && (
              <div className={`hermes-ctx ml-auto ${contextGauge.level}`} title={contextGauge.detail}>
                <span className="hermes-ctx-bar" aria-hidden="true">
                  <span style={{ width: `${contextGauge.percent}%` }} />
                </span>
                <span className="hermes-ctx-text">
                  {contextGauge.percent}% · {fmtTokens(contextGauge.used)}/{fmtTokens(contextGauge.max)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
      {reviewPreview && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[80] flex items-center justify-center p-6"
          onClick={closeReviewPreview}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-[2rem] w-full max-w-3xl shadow-2xl max-h-[85vh] overflow-y-auto p-6 md:p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 mb-5">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">{reviewPreview.kind === 'debt' ? '出题附件' : '复盘报告'}</p>
                <p className="text-xl font-black italic truncate">{reviewPreview.label || reviewPreview.title || reviewPreview.name}</p>
              </div>
              <button
                type="button"
                onClick={closeReviewPreview}
                aria-label="关闭附件预览"
                className="w-8 h-8 rounded-full bg-[#e8d5b0] hover:bg-[#e8e6dd] flex items-center justify-center shrink-0"
              >
                <X size={16} />
              </button>
            </div>
            {reviewMdErr ? (
              <p className="text-sm font-bold text-slate-400">{reviewMdErr}</p>
            ) : reviewMd ? (
              <MarkdownMessage
                content={reviewMd}
                practiceSessionId={reviewPreview?.kind === 'practice' ? reviewPreview.id : undefined}
                scratchId={reviewPreview?.kind === 'practice' && reviewPreview?.id
                  ? `preview:${reviewPreview.id}`
                  : undefined}
              />
            ) : (
              <div className="flex items-center gap-2 text-[11px] text-[#999]">
                <Loader2 size={11} className="animate-spin" />
                <span>加载中…</span>
              </div>
            )}
          </div>
        </div>
      )}
      {popout && (
        <ReviewFloater
          content={viewMessages.find((m) => m.id === popout.id)?.content || popout.content}
          streaming={!!viewMessages.find((m) => m.id === popout.id)?.streaming}
          fontScale={fontScale}
          practiceSessionId={popout.practiceSessionId}
          scratchId={popout.practiceSessionId ? String(popout.id) : undefined}
          onClose={() => setPopout(null)}
        />
      )}
      <HermesContextPickers
        showReview={showReview}
        setShowReview={setShowReview}
        reviewsLoading={reviewsLoading}
        examReviews={examReviews}
        attachExamReview={attachExamReview}
        showUploads={showUploads}
        setShowUploads={setShowUploads}
        uploadsLoading={uploadsLoading}
        uploadFiles={uploadFiles}
        attachUpload={attachUpload}
        showPicker={showPicker}
        setShowPicker={setShowPicker}
        runsLoading={runsLoading}
        practiceRuns={practiceRuns}
        attachPractice={attachPractice}
        attaching={attaching}
        loadPracticeRuns={loadPracticeRuns}
        showShenlun={showShenlun}
        setShowShenlun={setShowShenlun}
        shenlunLoading={shenlunLoading}
        shenlunSubmissions={shenlunSubmissions}
        attachShenlun={attachShenlun}
        loadShenlun={loadShenlunSubmissions}
        speedMathRuns={speedMathRuns}
        speedMathLoading={speedMathLoading}
        loadSpeedMath={loadSpeedMathRuns}
        attachSpeedMath={attachSpeedMath}
        seedPracticeKind={pickerSeed}
        practiceKind={pickerSeed}
        setPracticeKind={setPickerSeed}
      />
    </div>
  );
};

export default HermesChat;
