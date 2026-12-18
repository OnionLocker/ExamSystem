import schema from '../docs/ai-quiz-spec/shuliang-5.schema.json' with { type: 'json' };

export const mathTopics = schema.definitions.topic.enum;
export const mathTopicTags = {
  方程与比例: ['和差倍比问题', '不定方程问题', '平均数问题', '计数模型问题', '溶液问题', '数列问题'],
  工程与产线: ['工程问题', '牛吃草问题'],
  行程与周期: ['行程问题'],
  经济利润与最值: ['经济利润问题', '分段计算问题'],
  排列组合与概率: ['排列组合问题', '概率问题'],
  几何: ['几何问题'],
  容斥与极值: ['容斥原理问题', '最值问题'],
  年龄日期与统筹: ['年龄问题', '星期日期问题', '统筹规划问题', '钟表问题'],
};
const fields = schema.definitions.question.properties;
const tagPattern = new RegExp(fields.tags.items.pattern);
const blankPattern = new RegExp('^' + fields.stem.pattern + '$');
const compact = text => text.normalize('NFKC').replace(/\s/g, '').replaceAll('−', '-');
const preamble = /^(?:为(?:了)?(?:进一步|深入|全面|积极|大力|切实|贯彻|落实|响应|推进|推动|助力|践行|支持|促进|加强|提升|提高|优化|加快|鼓励)|随着|近年来|当前[，,]|在.{1,24}(?:背景|号召|引领|指导)下|根据.{0,20}(?:政策|部署|要求)|(?:某[市区县]|我市)?(?:深入贯彻|积极响应|大力推进))/u;
const tell = /作为(?:一个|一名)?AI|语言模型|ChatGPT|AI生成|让我们|一步一步|本题考[查察]|命题思路|出题意图|干扰项设计|盲解/i;

const grouping = /(?:相邻|站在一起|排在一起|挨在一起|紧挨)/;
const separation = new RegExp('不紧?' + grouping.source + '|不能|不得|不可|不要|不许|不与|不和|不准|不允许');

function bareTemplate(text) {
  if (/每隔?.{1,8}米.{0,8}(?:种|栽|植).{0,6}树/.test(text)
      && !/顶点|拐角|重合|路口|缺口|预留|出入口|交叉/.test(text)) return '裸植树';
  if (/浓度/.test(text) && /加[入进]?了?(?:(?:\d+(?:\.\d+)?|\(\)|多少)(?:克|毫升|升|g|mL|ml|L|千克|kg))?(?:清|纯)?水/.test(text)
      && !/取出|倒出|蒸发|损耗|补充|排出|泄漏/.test(text)) return '裸浓度';
  if (/(?:排成|站成|排队|排一排)/.test(text) && grouping.test(text)
      && !separation.test(text) && !/两端|首尾|轮换|间隔|交替/.test(text)) return '裸捆绑';
  if (/(?:敲|响)\d+(?:次|下|声)/.test(text) && /秒/.test(text) && !/同时|重合|间歇/.test(text)) return '裸响铃';
}

// 精确比较有限小数和分数，保留单位以区分数值选项与区间、日期、判断句。
function parseValue(text) {
  const match = /^([+-]?(?:\$[^$]+\$|\d+(?:\.\d+|\/\d+)?))([%‰°\p{Script=Han}a-zA-Z]+(?:\/[a-zA-Z\p{Script=Han}]+)?[23]?)?$/u.exec(text);
  if (!match) return null;
  const unit = match[2] ?? '';
  const value = match[1].replaceAll('$', '');
  const tex = /^([+-]?)(\d*)\\[dt]?frac\{(-?\d+)\}\{(\d+)\}$/.exec(value);
  if (tex) {
    const [, sign, whole, numerator, denominator] = tex;
    const d = BigInt(denominator);
    const n = BigInt(whole || '0') * d + BigInt(numerator);
    return { n: sign === '-' ? -n : n, d, unit, fraction: true };
  }
  const fraction = /^([+-]?\d+)\/(\d+)$/.exec(value);
  if (fraction) return { n: BigInt(fraction[1]), d: BigInt(fraction[2]), unit, fraction: true };
  const decimal = /^[+-]?\d+(?:\.(\d+))?$/.exec(value);
  if (!decimal) return null;
  return { n: BigInt(value.replace('.', '')), d: 10n ** BigInt(decimal[1]?.length ?? 0), unit };
}

const compare = (a, b) => a.n * b.d - b.n * a.d;

function reducedProbability(value) {
  if (!value?.fraction || value.unit || value.n < 0n || value.n > value.d || !value.d) return false;
  let { n, d } = value;
  while (d) [n, d] = [d, n % d];
  return n === 1n;
}

const inlineMath = /\$[^$\n]+\$/g;

function invalidFormula(text) {
  const plain = text.replace(inlineMath, '');
  return /\$|\\(?:[dt]?frac|sqrt|pi)|π|√|\d+\/\d+/.test(plain);
}

function checkTypography(raw, options, aiRule) {
  // 保留公式边界，避免把两侧文字拼成新的数字或单位。
  const prose = text => text.replace(inlineMath, '…');
  const stem = prose(raw);
  const spaced = /[\u4e00-\u9fff] +\d|\d +[\u4e00-\u9fff]/;
  if (spaced.test(stem) || (Array.isArray(options)
      && options.some(o => typeof o?.text === 'string' && spaced.test(prose(o.text))))) {
    aiRule('汉字与阿拉伯数字之间不加空格');
  }
  if (/(?<!\d)\d+\.0+(?=[\u4e00-\u9fff])/.test(stem)) {
    aiRule('整数不写凑位小数（如 4.0千米 应写 4千米）');
  }
}

const probabilityTerm = /(?:概率|几率|可能性|发生率|合格率|命中率|成功率)/;
const preNominalProbability = new RegExp('^的' + probabilityTerm.source);
const nonProbabilityUnit = /^(?:倍|万元|万|元|小时|分钟|分|秒|天|日|周|月|年|千米|公里|厘米|毫米|米|平方米|立方米|公顷|亩|千克|克|吨|毫升|升|kg|g|mL|ml|L|km|cm|mm|人|名|个|件|台|辆|棵|次|种|项|张|页|道|场)/;
const probabilityBlank = new RegExp(probabilityTerm.source
  + /(?:之[和差]|比[^,。;()]{0,12}[高低多少])?/.source
  + /(?:的?(?:最大值?|最小值?)|至少|至多|最多|最少|最高|最低|恰好|正好|不低于|不高于|不大于|不小于|不超过|不少于|大于|小于|高于|低于|超过)?/.source
  + /(?:大?约)?(?:是|为|等于|达到?|最接近(?:于|的是)?|落?在(?:[^,。;()]*范围内)?)?\(\)/.source);
const dimensionlessBlank = /(?:比值|比例|系数|比重|占比|浓度|几分之几|[率比数]|第[^,。;()]+项|之[和差积]|乘积)(?:的?(?:最大值?|最小值?|至少|至多))?(?:大?约)?(?:是|为|等于)?\(\)|[\d$]等于\(\)/;

function checkProbabilityGivens(stem, probabilityQuestion, errors, aiRule) {
  const givens = [];
  for (const clause of stem.split(/[,。;()]/)) {
    const cue = clause.search(probabilityTerm);
    if (cue < 0) continue;
    for (const match of clause.matchAll(/[+-]?(?:\$[^$]+\$|\d+(?:\.\d+)?%|\d+\.\d+)/g)) {
      const [value] = match;
      const after = clause.slice(match.index + value.length);
      // “有…的命中率”等明确给出的概率也可能出现在求数量的题中。
      const isGiven = (probabilityQuestion && match.index >= cue) || preNominalProbability.test(after);
      if (!isGiven || nonProbabilityUnit.test(after)) continue;
      givens.push(value);
    }
  }
  const reason = '题干给出的单次概率须用最简分数';
  if (givens.some(s => s.endsWith('%'))) aiRule(reason);
  if (givens.some(s => !s.endsWith('%') && !reducedProbability(parseValue(s)))) errors.push(reason);
}

function hasBlankUnit(prefix, suffix) {
  // 仅在有明确时点线索时把“时”当作单位，其余情况按条件从句处理。
  if (suffix.startsWith('时')) {
    if (/^时[间刻候长段速]/.test(suffix)) return false;
    if (/^时(?:\d+分|整|半)/.test(suffix)) return true;
    if (/(?:(?:发车|出发|到达|开始|结束|截止|上班|下班|营业|开馆|闭馆|开放)时间|时刻|几点)(?:为|是)?$/.test(prefix)) return true;
    // “售价达到（ ）时开始降价”等条件句中，事件动词不能单独确定时点。
    if (/(?:为|是|(?:[降升涨提减增调缩达]|缩短|延长)[到至]|[高低大小多少等]于|超过|不足|满|达)$/.test(prefix)) return false;
    return /(?:每天|每日|上午|下午|中午|凌晨|早上|晚上|傍晚|夜间|次日|当日|当天|某天|某日|今早|明早|清晨|正午|午夜)$/.test(prefix)
      || /(?:(?:持续|一直|延迟|推迟|提前|延后|顺延|延|改)[到至]|[在于从自])$/.test(prefix)
      || /^时(?:出发|到达|发车|开出|开始|结束|截止|下班|上班|营业|打烊|关门)/.test(suffix);
  }
  return /^[\p{Script=Han}a-zA-Z%‰°]/u.test(suffix)
    && !/^(?:后|前|才|就|可|能|即|左右|以上|以下|之间|之后|之前|以内|之内|的|范围内)/.test(suffix);
}

function checkOptions(stem, options, probabilityQuestion, result, aiRule) {
  const { errors } = result;
  if (!Array.isArray(options) || options.length !== 4
      || options.some((o, i) => o?.key !== 'ABCD'[i] || typeof o.text !== 'string' || !o.text.trim())) {
    return errors.push('须依次提供 A、B、C、D 四个非空文字选项');
  }
  const texts = options.map(o => compact(o.text));
  if (texts.some(t => /正确答案|正确选项|答案[是为:]|[√✔✓]|\[图\]/.test(t))) errors.push('选项不得含答案提示或图占位符');
  if (texts.some(invalidFormula)) errors.push('选项中的分数、根号和 π 须用 $...$ 行内公式');
  const values = texts.map(parseValue);
  const numbers = values.filter(Boolean);
  if (numbers.some(v => !v.d)) return errors.push('分母不能为 0');
  if (new Set(texts).size !== 4 || numbers.some((v, i) =>
    numbers.slice(0, i).some(prev => v.unit === prev.unit && compare(v, prev) === 0n))) {
    errors.push('数学运算选项内容重复（含等值表示）');
  }
  const unit = numbers[0]?.unit ?? '';
  const blank = stem.indexOf('()');
  const suffix = blank < 0 ? '' : stem.slice(blank + 2);
  const hasUnit = blank >= 0 && hasBlankUnit(stem.slice(0, blank), suffix);
  const asksProbability = probabilityQuestion && probabilityBlank.test(stem) && (!hasUnit || /^[%‰时]/.test(suffix));
  if (asksProbability && /^[%‰]/.test(suffix)) {
    aiRule('概率选项须为最简分数，空位后不得加 % 或 ‰');
  } else if (asksProbability && !values.every(reducedProbability)) {
    const reason = '概率选项须为 0 到 1 之间的最简分数';
    if (texts.every(t => t.includes('%'))) aiRule(reason);
    else errors.push(reason);
  }
  if (!numbers.length) return;
  if (numbers.some(v => v.unit !== unit)) return errors.push('数值选项单位须四项一致，不能混用或漏写');
  if (unit && hasUnit && (!suffix.startsWith('时') || /^小?时$/.test(unit))) {
    errors.push('单位只写一处，题干空位后与选项不得重复标注单位');
  }
  if (numbers.length !== 4) return;
  if (!unit && !hasUnit && blank >= 0 && !asksProbability && !dimensionlessBlank.test(stem)) {
    errors.push('有量纲的数值须在空位后或四个选项中标明单位');
  }
  const diffs = numbers.slice(1).map((v, i) => compare(v, numbers[i]));
  result.order = diffs.every(d => d > 0n) ? 'ascending' : diffs.every(d => d < 0n) ? 'descending' : 'unordered';
  if (result.order === 'unordered') aiRule('数值选项须严格单调递增或递减');
}

// 同一题面检查用于目录和只读回放。原卷中确有的新稿格式差异单列，不能由题目字段自行豁免。
function inspectFace(raw, options, probabilityTag, reference) {
  const result = { errors: [], warnings: [] };
  const { errors, warnings } = result;
  const aiRule = msg => (reference ? warnings : errors).push(msg);
  if (typeof raw !== 'string' || !/\p{Script=Han}/u.test(raw)) {
    errors.push('题干须为中文应用题');
    return result;
  }
  checkTypography(raw, options, aiRule);
  const stem = compact(raw);
  const length = [...raw.replace(/\s/g, '').replace(/\$[^$]+\$/g, s => s.replace(/\\[a-zA-Z]+/g, ''))].length;
  if (length > 145) aiRule('题干最多 145 字');
  else if (length > 120 && !reference) warnings.push('题干建议控制在 120 字以内，请检查可删的背景');
  const blanks = raw.match(/[（(]\s*[）)]/gu) ?? [];
  if (blanks.length !== 1 || !blankPattern.test(blanks[0])) {
    if ((blanks.length === 1 && /^（[^\S\r\n]*）$/u.test(blanks[0]))
        || (!blanks.length && /(?:多少[^。]*？|为：)$/.test(raw))) {
      aiRule('新题须使用一个全角空位（ ）');
    } else errors.push('题干须有且仅有一个全角空位（ ）');
  }
  if (/_{2,}|\(\?+\)|\[图\]|正确答案|解题提示/.test(stem) || tell.test(stem)) errors.push('题干不得含其他空位、提示或套话');
  if (preamble.test(stem)) aiRule('直接给出对象和条件，禁止政策导语或装饰背景');
  const template = bareTemplate(stem);
  if (template) errors.push('禁止课本裸模板：' + template);
  if (invalidFormula(stem)) errors.push('题干中的分数、根号和 π 须用 $...$ 行内公式');
  const probabilityQuestion = probabilityTag || /概率|几率|可能性/.test(stem);
  checkProbabilityGivens(stem, probabilityQuestion, errors, aiRule);
  checkOptions(stem, options, probabilityQuestion, result, aiRule);
  return result;
}

export function validateMathReference({ content, stem = content, options, correct_answer }) {
  if (typeof options === 'string') {
    try { options = JSON.parse(options); }
    catch { return { errors: ['options 不是有效 JSON'] }; }
  }
  const result = inspectFace(stem, options, false, true);
  if (correct_answer !== undefined && !/^[A-D]$/.test(correct_answer)) result.errors.push('标答须为 A–D');
  return result;
}

export function validateMathQuestion(q) {
  const tags = Array.isArray(q.tags) ? q.tags : [];
  const primary = String(tags[0] ?? '').split('-')[2];
  const result = inspectFace(q.stem, q.options, primary === '概率问题', false);
  const { errors } = result;
  const explanation = typeof q.explanation === 'string' ? q.explanation : '';
  if (!/\p{Script=Han}/u.test(explanation) || [...explanation].length > fields.explanation.maxLength
      || tell.test(compact(explanation)) || /^(?:(?:正确)?答案[是为:]?[A-D]|故?选[A-D]|(?:解析)?略|暂无解析|待补充)。?$/i.test(compact(explanation))) {
    errors.push('解析须给出关键计算，最多 180 字符，禁止套话或只报答案');
  }
  if (invalidFormula(explanation)) errors.push('解析中的分数、根号和 π 须用 $...$ 行内公式');
  result.errors = errors.map(msg => 'STYLE_TOO_TEMPLATE ' + msg);
  if (!mathTopics.includes(q.topic_type) || !mathTopicTags[q.topic_type].includes(primary)) {
    result.errors.push('topic_type 须为指定的八种主题之一，并与 tags[0] 一致');
  }
  if (tags.some(tag => !tagPattern.test(tag))) result.errors.push('数学运算须用规范三级标签，可附 -@考法');
  if ('material_id' in q || 'spatial' in q) result.errors.push('数学运算不使用 material_id 或 spatial');
  const options = Array.isArray(q.options) ? q.options : [];
  if ([q.stem_images, q.explanation_images, ...options.map(o => o?.images)].some(v => v !== undefined && (!Array.isArray(v) || v.length))) {
    result.errors.push('图片字段只可省略或填空数组');
  }
  if (q.difficulty === null) result.errors.push('difficulty 须为 1–5 的整数或省略');
  return result;
}

export function validateMathBatch(questions, error) {
  const topics = new Set(questions.map(q => q?.topic_type));
  if (topics.size !== 5) error('数学运算五题 topic_type 不得重复，须覆盖 5 个不同主题');
  const stems = questions.map(q => compact(String(q?.stem ?? '')));
  if (new Set(stems.map(s => s.replace(/[，,。！？!?]/g, ''))).size !== stems.length) error('本套题干重复');
  const motifs = stems.map(s => s.match(/某市(?!场)|某区(?!间)|某县|某街道|政务服务|市政|乡村振兴|高质量发展|智慧城市|基层治理|数字政府|百千万工程|绿色发展/g) ?? []);
  const repeated = motifs.some((terms, i) => terms.some(term => motifs.slice(0, i).some(prev => prev.includes(term))));
  if (repeated || motifs.filter(terms => terms.length).length >= 3) {
    error('STYLE_TOO_TEMPLATE 五题不得重复堆叠市政或政策词，请分散场景');
  }
}
