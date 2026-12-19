import schema from '../docs/ai-quiz-spec/yanyu-5.schema.json' with { type: 'json' };

const fields = schema.definitions.question.properties;
export const yanyuSubtypes = fields.sub_category.enum;
export function yanyuSubtype(group, leaf) {
  if (!yanyuSubtypes.includes(group)) return null;
  return leaf === '细节判断题' ? '细节判断' : group;
}
const mixes = schema.properties.manifest.properties.generation.properties.batch_constraints.properties.subtype_mix.enum;
export const defaultYanyuMix = mixes[0];
const tagPattern = new RegExp(fields.tags.items.pattern);
const compact = text => text.replace(/[\s\u200b]+/gu, '');
const normalized = text => compact(text.normalize('NFKC')).replace(/[。!?]+$/u, '');
const majority = values => values.find(value => values.filter(v => v === value).length >= 3);
// 题面经 NFKC 规范化后，中文逗号变为英文逗号。
const aiCliche = /向来需要在|不出在.{1,16}本身,而在于|极少源于|实则折射出|很大程度上源于|替代性的认知结构|依然在场/u;
const spaced = /\p{Script=Han}[^\S\r\n]+\d|\d[^\S\r\n]+\p{Script=Han}/u;
const aiDisclosure = /(?:作为|我是)(?:一个|一名)?(?:AI|人工智能|(?:大)?语言模型|ChatGPT)|作为一个[^,。!?;]*模型|[本该此]题(?:是|系)?由[^。!?]*生成/iu;
const tell = /让我们(?:一起|来)?(?:一步|分析)|一步一步分析|本题考[查察]|(?:命题|出题)(?:思路|意图)|干扰项设计|盲解(?:记录|结果|意见|[:：])|独立盲解/iu;
const answerHint = /(?:正确答案|正确选项|答案)(?:[是为]:?|:)(?:选项?)?\(?(?:[A-D](?![A-Z])|[甲乙丙丁](?=$|[),。]))|解题提示|[√✔✓]|\[图\]|\$[^$]+\$/iu;
const ban = /(?:不能|不可|无法|不得)(?:(?:与|和|跟)[^，。；！？]{1,15})?(?:搭配|用于|修饰|用来(?:形容|描述|修饰)|形容)/;
const floors = { 4: 175, 5: 200, 6: 220 };
const circles = '①②③④⑤⑥';
const fillPrompt = /(?:(?:依次)?填入(?:[画划]?横线|空[白缺格]|下列|文中|最)|[画划]?横线(?:处|部分)|下列选项中)[^。！？!?\r\n_＿（(]*[是为]\s*(?:[：:]|[：:]?\s*[（(]\s*[）)])\s*[。！？!?]?\s*$/u;
const orderCue = /重新排列|排序|语序|重新组合|排列顺序|正确顺序/u;
const isOrderTag = tag => typeof tag === 'string' && /(?:^|-)语句排序题(?:-@|$)/u.test(tag);

export function validYanyuMix(mix) {
  return mix && typeof mix === 'object' && !Array.isArray(mix)
    && mixes.some(expected => Object.keys(mix).length === Object.keys(expected).length
      && Object.entries(expected).every(([key, count]) => mix[key] === count));
}

function checkFill(stem, texts, explanation, errors, aiRule) {
  // 设问中的“（ ）”只供涂答，不是文段的另一个空。
  const body = stem.replace(fillPrompt, '').trim();
  const blanks = body.match(/[_＿]{2,}|[（(][^\S\r\n]*[）)]/gu) ?? [];
  const rows = texts.map(text => text.trim().split(/[^\S\r\n]+/u));
  const width = rows[0].length;
  if (width > 3 || rows.some(row => row.length !== width || row.some(word => /[\r\n]/.test(word)))) {
    return errors.push('逻辑填空四项须逐空对应，1–3 空，多空选项用空格分隔');
  }
  if (blanks.length !== width) {
    // 旧卷转写有以空白代横线的情况，句首空还可能被裁掉。显式横线和词数冲突始终报错。
    const spaces = body.match(/[^\S\r\n]+/gu) ?? [];
    if (!blanks.length && spaces.length && /填入[画划]?横线/.test(stem)
        && (spaces.length === width || (spaces.length === width - 1 && /依次填入/.test(stem)))) {
      aiRule('逻辑填空原文仅有空白，须用明确的横线标注每一空');
    } else {
      errors.push('逻辑填空题干空数须与每项词数一致，多空选项用空格分隔');
    }
  }
  const majorities = [];
  for (let i = 0; i < width; i++) {
    const words = rows.map(row => row[i]);
    majorities.push(majority(words));
    if (words.some(word => !/\p{Script=Han}/u.test(word))) errors.push('逻辑填空每空须有词语');
    const lengths = words.map(word => [...word.replace(/\p{P}/gu, '')].length);
    if (new Set(lengths).size !== 1 || new Set(words.map(word => [...word].length)).size !== 1) {
      aiRule(`逻辑填空第${i + 1}空四项字数须完全一致`);
    }
  }
  if (width >= 2 && rows.some(row => row.filter((word, i) => word === majorities[i]).length >= 2)) {
    aiRule('逻辑填空禁止多数投票泄露，同一选项至少两空的用词各出现了三次以上');
  }
  if (ban.test(compact(explanation))) aiRule('逻辑填空解析禁止绝对化搭配断言，请比较本题语境下的侧重');
}

function numberedPassage(stem) {
  const labels = stem.match(/[①-⑳]/gu) ?? [];
  if (!labels.length) return { labels, group: '', prompt: '' };
  const start = stem.indexOf(labels[0]);
  const last = stem.lastIndexOf(labels.at(-1)) + 1;
  // 每个编号占一行。末句与设问同一行时保留句末标点和闭引号。
  const tail = stem.slice(last);
  const boundary = /[\r\n]|[。！？!?]+[”’」』）】》]*/u.exec(tail);
  let end = boundary ? boundary.index + boundary[0].length : tail.length;
  // 兼容末句无标点、设问又紧贴正文的转写。
  const line = tail.slice(0, end);
  if (/[（(]\s*[）)]|[：:？?]\s*$/u.test(line)) {
    const prompt = line.search(/请?[将把对](?:以上|以下|上述|下列|上面|下面|这[四五六4-6几])|这[四五六4-6]句话|排列顺序|正确顺序|语序|排序/u);
    if (prompt >= 0) end = prompt;
  }
  return { labels, group: stem.slice(start, last + end), prompt: stem.slice(0, start) + '\n' + tail.slice(end) };
}

function checkOrder({ labels, group }, texts, answer, errors, aiRule) {
  const n = labels.length;
  const expected = circles.slice(0, n);
  if (!floors[n] || labels.join('') !== expected) {
    return errors.push('语句排序须从①起连续编号 4–6 句，每个圈号恰好一次');
  }
  const sentences = group.split(/[①-⑳]/u).slice(1).map(compact);
  if (sentences.some(sentence => !/\p{Script=Han}/u.test(sentence))) errors.push('语句排序每个编号须有句子');
  const length = [...sentences.join('')].length;
  if (length < floors[n]) aiRule(`语句排序${n}句共${length}字，句群至少 ${floors[n]} 字`);
  if (texts.some(text => [...text].sort().join('') !== expected)) {
    return errors.push('语句排序四项须各为题干全部圈号的完整排列，不得重复、遗漏或夹带其他字符');
  }
  // 尾句由正确序列决定，与题面最后一个编号无关。
  const correct = texts['ABCD'.indexOf(answer)];
  const last = correct.at(-1);
  if (texts.filter(text => text[0] === correct[0] && text.at(-1) === last).length === 1) {
    aiRule('语句排序正项首尾组合唯一，须有干扰项与正项首尾均相同');
  }
  if (majority(texts.map(text => text[0])) && majority(texts.map(text => text.at(-1)))) {
    aiRule('语句排序首句和尾句不得同时各有至少三项相同');
  }
  if (/^[、.．:：“”]*因此/.test(sentences[labels.indexOf(last)])) aiRule('语句排序尾句不得机械用“因此”收尾');
}

function shortSummary(sub, primary, stem, texts) {
  if (sub !== '片段阅读' || !texts.every(s => /^\p{Script=Han}{1,6}$/u.test(s))) return false;
  return (typeof primary === 'string' && primary.endsWith('-@概括论述'))
    || /(?:论述|阐述|主要说明|主要介绍|主要概括)[^。!?]*的(?:是)?(?:\(\)|:|_{2,})$/u.test(stem);
}

function inspectFace(q, reference) {
  const { category, sub_category: sub, stem, options, answer } = q;
  const errors = [], warnings = [];
  const aiRule = msg => (reference ? warnings : errors).push('STYLE_TOO_TEMPLATE ' + msg);
  const explanation = typeof q.explanation === 'string' ? q.explanation : '';
  if (category !== fields.category.const) errors.push('category 须为 言语理解与表达');
  if (!yanyuSubtypes.includes(sub)) errors.push('sub_category 须为逻辑填空、片段阅读、细节判断或语句表达');
  if (!fields.answer.enum.includes(answer)) errors.push('标答须为 A–D 单个字母');
  if (typeof stem !== 'string' || !/\p{Script=Han}/u.test(stem)) errors.push('须有非空中文题干');
  if (!Array.isArray(options) || options.length !== 4
      || options.some((o, i) => o?.key !== 'ABCD'[i] || typeof o.text !== 'string' || !compact(o.text))) {
    errors.push('须依次提供 A、B、C、D 四个非空文字选项');
  }
  if (errors.length) return { errors, warnings };

  const texts = options.map(o => o.text);
  const cleanStem = normalized(stem);
  const cleanTexts = texts.map(normalized);
  const face = [cleanStem, ...cleanTexts];
  if (new Set(cleanTexts).size !== 4) errors.push('言语选项内容重复');
  if (face.some(s => answerHint.test(s))) {
    errors.push('言语题面仅限纯文字，不得含答案提示');
  }
  if ([...face, normalized(explanation)].some(s => aiDisclosure.test(s) || tell.test(s))) {
    errors.push('STYLE_TOO_TEMPLATE 禁止 AI 自述、命题或审核套话');
  }
  if (face.some(s => aiCliche.test(s))) aiRule('题干或选项含 AI 高频套话');
  if ([stem, ...texts, explanation].some(s => spaced.test(s))) aiRule('汉字与阿拉伯数字之间不加空格');
  if (/在[^。！？]{1,30}的大背景下|为[^。！？]{1,20}注入强大动能|谱写[^。！？]{1,16}崭新篇章/.test(compact(stem))) {
    aiRule('禁止堆砌 AI 作文套话');
  }

  const tags = Array.isArray(q.tags) ? q.tags : [];
  const passage = numberedPassage(stem);
  // 组合判断也可能有一个“①②③④”选项。排序应有多个圈号序列可供比较。
  const order = tags.some(isOrderTag) || texts.filter(t => /^[①-⑳]{4,}$/u.test(t)).length >= 2
    || (sub === '语句表达' && orderCue.test(passage.prompt));
  if (order) {
    if (sub !== '语句表达' || (!reference && !isOrderTag(tags[0]))) errors.push('语句排序须归入语句表达并使用语句排序题主标签');
    checkOrder(passage, texts, answer, errors, aiRule);
  } else if (sub === '逻辑填空') {
    checkFill(stem, texts, explanation, errors, aiRule);
  } else if (new Set(cleanTexts.map(s => [...s].length)).size === 1 && !shortSummary(sub, tags[0], cleanStem, cleanTexts)) {
    aiRule('文段类四项不得刻意等长，请变化选项长度和句式');
  } else if ([/^只有.+才/, /^只要.+就/, /^不仅.+而且/, /^既.+又/, /^一方面.+另一方面/]
    .some(pattern => texts.every(s => pattern.test(compact(s))))) {
    aiRule('文段类四项不得机械套用同一句式');
  }
  return { errors, warnings };
}

// 只读原库没有 AI 标签和解析。仅此入口识别原库字段，目录中的同名标记不能放宽规则。
export function validateYanyu5Reference({ category = fields.category.const, sub_category, content, stem = content,
  options, correct_answer, answer = correct_answer, explanation, tags }) {
  if (typeof options === 'string') {
    try { options = JSON.parse(options); }
    catch { return { errors: ['options 不是有效 JSON'], warnings: [] }; }
  }
  return inspectFace({ category, sub_category, stem, options, answer, explanation, tags }, true);
}

export function validateYanyu5Question(q) {
  if (!q || typeof q !== 'object') return { errors: ['题目须为对象'], warnings: [] };
  const result = inspectFace(q, false);
  const { errors } = result;
  if (q.question_type !== 'single') errors.push('言语理解仅限 single 文字单选');
  if (typeof q.explanation !== 'string' || !/\p{Script=Han}/u.test(q.explanation)
      || /^(?:(?:正确)?答案[是为:]?[A-D]|故?选[A-D]|(?:解析)?略|暂无解析|待补充)。?$/i.test(normalized(q.explanation))) {
    errors.push('须有中文 explanation，说明原文依据，不可只报答案');
  }
  const tags = Array.isArray(q.tags) ? q.tags : [];
  if (!tags.length || tags.some(tag => typeof tag !== 'string' || !tagPattern.test(tag))) {
    errors.push('言语理解须用粉笔规范三级标签，可附 -@考法');
  } else {
    const [, group, leaf] = tags[0].split('-');
    const sub = yanyuSubtype(group, leaf);
    if (q.sub_category !== sub) errors.push('sub_category 须与 tags[0] 主标签一致，细节判断单独计数');
  }
  if ('material_id' in q || 'spatial' in q) errors.push('言语理解不使用 material_id 或 spatial');
  const options = Array.isArray(q.options) ? q.options : [];
  if ([q.stem_images, q.explanation_images, ...options.map(o => o?.images)].some(v => v !== undefined && (!Array.isArray(v) || v.length))) {
    errors.push('图片字段只可省略或填空数组');
  }
  if (q.difficulty !== undefined && (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5)) {
    errors.push('difficulty 须为 1–5 的整数或省略');
  }
  return result;
}

export function validateYanyu5Batch(questions, error) {
  const errors = [];
  const actual = Object.fromEntries(yanyuSubtypes.map(key => [key, 0]));
  for (const q of questions) {
    if (yanyuSubtypes.includes(q?.sub_category)) actual[q.sub_category]++;
  }
  if (questions.length !== 5 || !validYanyuMix(actual)) {
    errors.push('言语五题须有 2 题逻辑填空，片段阅读和语句表达各至少 1 题，细节判断至多 1 题');
  }
  const letters = new Set(questions.map(q => q?.answer).filter(answer => fields.answer.enum.includes(answer)));
  if (!letters.has('A') && !letters.has('D')) errors.push('言语五题答案至少 1 题选 A 或 D');
  else if (letters.size < 3) errors.push('言语五题答案须至少覆盖 3 个不同字母');
  const stems = questions.map(q => normalized(String(q?.stem ?? '')).replace(/[，,。!?]/g, '').replace(/_+/g, '_'));
  if (new Set(stems).size !== stems.length) errors.push('本套题干重复');
  const motifs = stems.map(s => [...new Set(s.match(/乡村振兴|高质量发展|中国式现代化|新质生产力|基层治理|数字政府|百千万工程|绿美广东/g))]);
  const terms = motifs.flat();
  if (new Set(terms).size < terms.length || motifs.filter(row => row.length).length >= 3) {
    errors.push('STYLE_TOO_TEMPLATE 五题不得重复堆叠政策口号');
  }
  if (error) errors.forEach(error);
  return { errors, warnings: [], actual };
}
