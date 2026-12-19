// AI 练题 / Hermes 复盘共用的日练模块识别与命名。
// 「图形题目」是外采带图包（slug: tuxing），不是 Gemini 日更科目。
// 顺序按广东省考行测卷面：政治 1–10、常识 11–15、言语 16–30、数量 31–45、判断 46–65、科学 66–70、资料 71–90；
// 图形题目是判断推理里的图形专项，紧跟在判断推理后面。

export const MODULES = [
  '政治理论',
  '常识判断',
  '言语理解与表达',
  '数量关系',
  '判断推理',
  '图形题目',
  '科学推理',
  '资料分析',
];

export function isMockPaperBatch(batchId) {
  return String(batchId || '').startsWith('collected-original-mock-');
}

export const DAILY_SLUG = {
  yanyu: '言语理解与表达',
  verbal: '言语理解与表达',
  panduan: '判断推理',
  judg: '判断推理',
  kepui: '科学推理',
  kexue: '科学推理',
  tuxing: '图形题目',
  shuliang: '数量关系',
  quantity: '数量关系',
  ziliao: '资料分析',
  'data-analysis': '资料分析',
  zhengzhi: '政治理论',
  politics: '政治理论',
  changshi: '常识判断',
  commonsense: '常识判断',
};

const DAILY_DATE_RE = /^daily-(\d{8})-/;
const FULL_RATIO_RE = /^ai-fullratio5-(\d{4})(\d{2})(\d{2})-(.+)$/;
const MODULE_5_RE = /^ai-(?:tuxing5|kexue5|luoji5|shutui5|shuliang5|yanyu5|ziliao5)-(\d{4})(\d{2})(\d{2})-(.+)$/;
const ZILIAO_5_RE = /^ai-ziliao5-/;
const YANYU_5_RE = /^ai-yanyu5-/;
const LOGIC_5_RE = /^ai-luoji5-/;
const SEQUENCE_5_RE = /^ai-shutui5-/;
const MATH_5_RE = /^ai-shuliang5-/;
const DAILY_SLUG_RE = /^daily-\d{8}-([a-z]+(?:-[a-z]+)*)-/i;
const FIGURE_RE = /图形题目|(?:^|[^a-z])tuxing(?:[^a-z]|$)/i;

const blobOf = (item = {}) =>
  [
    item.module,
    item.category,
    item.source,
    item.batch_id,
    item.display_title,
  ].map((value) => String(value || '')).join(' ');

export function moduleFromBatchId(batchId) {
  const match = String(batchId || '').match(DAILY_SLUG_RE);
  if (!match) return '';
  return DAILY_SLUG[match[1].toLowerCase()] || '';
}

export function dailySourceName(module, compactDate) {
  return `广东省考行测-${module}-${compactDate}`;
}

export function dailySourceFromBatchId(batchId, fallbackModule = '') {
  const match = String(batchId || '').match(DAILY_DATE_RE);
  if (!match) return '';
  const module = moduleFromBatchId(batchId) || fallbackModule;
  if (!module) return '';
  return dailySourceName(module, match[1]);
}

export function moduleOf(item = {}) {
  // 批次接口的 category 是组内 MAX(category)，单题收藏仍按原学科归类。
  if (FULL_RATIO_RE.test(item.batch_id)) return item.question_type ? item.category : '混合';
  if (ZILIAO_5_RE.test(item.batch_id)) return '资料分析';
  if (YANYU_5_RE.test(item.batch_id)) return '言语理解与表达';
  if (LOGIC_5_RE.test(item.batch_id)) return '判断推理';
  if (SEQUENCE_5_RE.test(item.batch_id) || MATH_5_RE.test(item.batch_id)) return '数量关系';
  const text = blobOf(item);
  if (FIGURE_RE.test(text)) return '图形题目';
  if (MODULES.includes(item.module)) return item.module;
  if (MODULES.includes(item.category)) return item.category;
  const fromId = moduleFromBatchId(item.batch_id || item.category);
  if (fromId) return fromId;
  const lower = text.toLowerCase();
  if (lower.includes('政治理论')) return '政治理论';
  if (lower.includes('常识判断') || lower.includes('常识应用')) return '常识判断';
  if (lower.includes('言语理解与表达') || lower.includes('yanyu') || lower.includes('verbal')) {
    return '言语理解与表达';
  }
  if (lower.includes('科学推理') || lower.includes('kepui') || lower.includes('kexue')) {
    return '科学推理';
  }
  if (lower.includes('判断推理') || lower.includes('panduan') || lower.includes('judg')) {
    return '判断推理';
  }
  if (lower.includes('数量关系') || lower.includes('shuliang') || lower.includes('quantity')) {
    return '数量关系';
  }
  if (lower.includes('资料分析') || lower.includes('ziliao') || lower.includes('data-analysis')) {
    return '资料分析';
  }
  return '';
}

export function dailyDateOf(item = {}) {
  const planned = String(item.daily_plan_date || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(planned)) return planned;
  const match = FULL_RATIO_RE.exec(item.batch_id)
    || MODULE_5_RE.exec(item.batch_id)
    || `${item.batch_id || ''} ${item.category || ''}`.match(/daily-(\d{4})(\d{2})(\d{2})-/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  return '';
}

const TIER_LABELS = { easy: '简单', mid: '中等', hard: '困难', ladder: '综合', auto: '综合', 自主难度: '综合' };

function normalizeTierTitle(source) {
  return String(source || '').replace(
    /-(easy|mid|hard|ladder|auto|自主难度)-(\d{8})$/,
    (_, tier, day) => `-${TIER_LABELS[tier]}-${day}`,
  );
}

export function nameOf(item = {}) {
  const mixed = FULL_RATIO_RE.exec(item.batch_id);
  if (mixed) return `${item.source || '五道整体配比'} · ${mixed[4]}`;
  const single = MODULE_5_RE.exec(item.batch_id);
  if (single) {
    const subject = LOGIC_5_RE.test(item.batch_id) ? '逻辑判断'
      : SEQUENCE_5_RE.test(item.batch_id) ? '数字推理'
      : MATH_5_RE.test(item.batch_id) ? '数学运算' : moduleOf(item);
    return `${item.source || item.display_title || subject} · ${single[4]}`;
  }
  const date = dailyDateOf(item);
  const module = moduleOf(item);
  let source = item.source || item.display_title || '';
  // 历史「广东省考行测-资料分析-综合训练」是教材 10×2 计算卷，展示改为轨B，避免错配粤考日练。
  if (/资料分析-综合训练/.test(source)) {
    source = source.replace(/^广东省考行测-资料分析-综合训练/, '经典计算加练-资料分析');
  }
  if (source.startsWith('粤考日练-') || source.startsWith('经典计算加练-')) {
    return normalizeTierTitle(source);
  }
  // A targeted drill can be on today's plan without becoming a whole-module paper.
  if (!DAILY_DATE_RE.test(String(item.batch_id || item.category || ''))
      && source.startsWith('广东省考行测-')) {
    // Older signed batches keep their original evidence; normalize only their display.
    const title = normalizeTierTitle(
      source.replace(/问题综合-(?=(?:(?:easy|mid|hard|ladder|auto|自主难度)-)?\d{8}$)/, '问题-'),
    );
    return /-(简单|中等|困难|综合)-\d{8}$/.test(title)
      ? title : title.replace(/-(\d{8})$/, '-综合-$1');
  }
  if (date && module) return `广东省考行测-${module}-${date.replaceAll('-', '')}`;
  return item.source || item.display_title || item.batch_id || '未命名题组';
}

export function stampDailySource(manifest, questions, materials) {
  const name = dailySourceFromBatchId(
    manifest?.batch_id,
    manifest?.module || manifest?.category || '',
  );
  if (!name) return name;
  manifest.source = name;
  const module = moduleFromBatchId(manifest.batch_id) || manifest.module;
  if (module) manifest.module = module;
  for (const question of questions || []) {
    if (question && typeof question === 'object') question.source = name;
  }
  for (const material of materials || []) {
    if (material && typeof material === 'object') material.source = name;
  }
  return name;
}
