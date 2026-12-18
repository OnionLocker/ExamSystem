// 仅拦截可由文字结构确认的模板。推理是否成立、四项的作用和题风分由独立盲解复核。
const compact = text => text.replace(/[\s\u200b]+/gu, '');
// 保留小数点、百分号等会改变数值的符号。
const normalized = text => compact(text.normalize('NFKC')).replace(/[。,:;!?、()“”‘’"]|\.(?!\d)/gu, '');

function hasConditionRun(stem) {
  // 逗号既可隔开前后件，也可分隔两条规则。遇下一条规则再切，普通叙述句打断连续计数。
  let run = 0;
  let templated = false;
  for (const part of stem.split(/[。；;！？!?]+|(?=如果|只有)/)) {
    if (!part) continue;
    // 前瞻切分后，编号、引号和衔接词会单独成段，不能让它们打断条件链。
    if (/^(?:[①-⑳“”‘’「」『』"'、，,]|[（(]\d+[）)]|\d+[.、]|此外|同时|而且|另外)+$/u.test(part)) {
      templated = true;
      continue;
    }
    const rule = part.match(/^(?:如果(.+?)就|只有(.+?)才).+/);
    if (!rule) {
      run = 0;
      templated = false;
      continue;
    }
    // 广东 2024 Q51 的每个后件都有“……的……”主语，区别于“，就”“，那么就”等模板。
    if (!/[，,][^，,]+的[^，,]+$/.test(rule[1] ?? rule[2])) templated = true;
    if (++run >= 3 && templated) return true;
  }
  return false;
}

function isQuestion(text) {
  return /^(?:则?(?:以下|下列|要推出)|由此|根据(?:以上|上述)|对上述|补充(?:以下|下列))/.test(text)
    || /^(?:要使上述|要使(?:以上|该|这一).+成立|上述(?:论证(?:的|最)|研究的推论))/.test(text)
    || /^如果(?:(?:以下|下列)(?:选项|各项|哪一?项)为真|.+[，,]则(?:以下|下列|.+是[（(]))/.test(text);
}

function bodySentenceCount(stem) {
  const sentences = stem.split(/[。！？!?]+[”’」』"']*/).filter(s => /[\p{L}\p{N}]/u.test(s));
  // 广东 2021 县级 Q61 将“要使上述推论成立。可以补充的前提为……”断成两句。
  const last = sentences.at(-1);
  if (/^(?:可以|必须|需要)补充的前提/.test(last)) {
    sentences.pop();
    if (/^要使.+成立$/.test(sentences.at(-1))) sentences.pop();
  } else if (isQuestion(last)) sentences.pop();

  // 连续发言或一组编号猜测合计一段，题设和结果仍各自计句。
  let count = 0;
  let inDialogue = false;
  for (const sentence of sentences) {
    const entry = sentence.split(/(?:猜测|预测|意见|发言|陈述|说法)(?:如下)?[：:]/).at(-1);
    const unnumbered = entry.replace(/^(?:[①-⑳]|[（(]\d+[）)])/, '');
    const speaker = /(?:^|[：:])(?:[甲乙丙丁戊己庚辛壬癸A-D]|[\p{Script=Han}]{1,4}说)[：:]/u.test(unnumbered);
    const prediction = (inDialogue || entry !== sentence) && unnumbered !== entry;
    const statement = speaker || prediction;
    if (!statement || !inDialogue) count++;
    inDialogue = statement;
  }
  return count;
}

function hasSubjectShell(stem) {
  // 真假话中甲乙丙各有独立陈述，不能仅凭人名拒题。
  if (!stem.includes('甲') || !stem.includes('乙') || stem.includes('丙')) return false;
  const rules = stem.match(/如果|只有|只要|若|除非/g) || [];
  const status = /[甲乙](?:公司|单位|同学|项目|队|组|市|村)?(?:已|尚未|并未|未|没有|没|不)/g;
  const states = new Set([...stem.matchAll(status)].map(m => m[0][0]));
  return rules.length >= 2 || states.size === 2
    || (rules.length === 1 && states.size === 1 && /甲.*乙.*甲|乙.*甲.*乙/.test(stem));
}

function oppositePair(clauses) {
  // 用否定词定位谓语，只在相同主语后比较“去了／没去”“已经开放／未开放”等形式。
  for (const value of new Set(clauses)) {
    for (const match of value.matchAll(/并非|并不|没有|尚未|并未|不是|不|没|未|非|¬/g)) {
      const before = value.slice(0, match.index);
      const after = value.slice(match.index + match[0].length);
      if (!after) continue;
      const signs = clauses.map(other => {
        if (other === value) return '-';
        if (!other.startsWith(before)) return null;
        const positive = other.slice(before.length).replace(/^(?:已经|已|曾经)/, '');
        if (positive === after || positive === '是' + after || positive.replace(/(?<=.)了/u, '') === after) return '+';
        return null;
      });
      if (signs.every(Boolean)) return signs;
    }
  }
  return null;
}

function isBooleanGrid(choices) {
  if (choices.length !== 4) return false;
  const pairs = choices.map(text => {
    // 连同逗号一起消费“，但”等连接成分，保留“并未／并不”等否定词。
    const separator = /(?:[，,∧]|但是?|而且?|同时|并且|且|并(?!非|不|未|没))+/;
    // 只有“P并非Q”这类无其他分隔的写法才把“并非”拆成“并”和“非”。
    const parts = text.split(separator.test(text) ? separator : /(?<=.)并/).map(normalized);
    if (parts.length === 2) parts[1] = parts[1].replace(/^[也又]+/, '');
    return parts;
  });
  if (pairs.some(parts => parts.length !== 2 || !parts[0] || !parts[1])) return false;
  const [p, q] = [0, 1].map(i => oppositePair(pairs.map(pair => pair[i])));
  if (!p || !q) return false;
  return new Set(p.map((sign, i) => sign + q[i])).size === 4;
}

export function validateLogicStyle(rawStem, options, seen, error, warn) {
  if (typeof rawStem !== 'string') return;
  const stem = compact(rawStem);
  const key = normalized(stem);
  if (seen.has(key)) error('本套题干重复');
  seen.add(key);
  const choices = options.map(o => typeof o?.text === 'string' ? compact(o.text).replace(/^[A-D][.．、:：]/, '') : '');
  const distinct = new Set(choices.map(normalized));
  if (distinct.has('')) error('逻辑判断四项均须有文字');
  else if (distinct.size !== choices.length) error('逻辑判断选项内容重复');

  const reject = reason => error('STYLE_TOO_TEMPLATE ' + reason);
  if (isBooleanGrid(choices)) reject('禁止同一对命题的 2×2 正负排列');
  // 2025–2027 广东回忆版最长约 178 字。给自然叙述留余量，优先拦截长篇研究摘要。
  if (stem.length > 240 || (stem.length > 180 && /研究|样本|实验组|对照组|显著性|回归分析|置信区间/.test(stem))) {
    return reject('题干过长，请删去研究摘要和无关背景');
  }
  if (stem.length > 180) warn('逻辑判断题干超过 180 字，请复核是否精练');
  if (hasConditionRun(stem)) reject('禁止连续三条或更多“如果…就…”或“只有…才…”');
  if (hasSubjectShell(stem)) reject('禁止甲乙双主体条件或状态套壳');
  if (/①.*②.*③/.test(stem) && (stem.match(/所有|有的|有些|每个|任何|一切|凡是/g) || []).length >= 2) {
    reject('禁止①②③全称、特称三段论清单');
  }
  if (bodySentenceCount(stem) > 4) reject('题干正文限 1–4 个自然句');
}
