import { createHash } from 'node:crypto';

export const SPEED_TYPES = {
  mixed: '薄弱点组合', ratio: '比例与倍数', percent: '百分数乘法与加减',
  base: '基期量', compound: '两步复合计算', threshold: '阈值与精度', units: '单位与数量级',
};
const number = (n) => Number(n.toFixed(6)).toString();
const rounded = (n, d, places) => {
  const scaled = BigInt(n) * 10n ** BigInt(places);
  return (scaled * 2n + BigInt(d)) / (BigInt(d) * 2n);
};
export const answerText = (q) => {
  if (q.relation) return q.relation;
  const value = rounded(q.n, q.d, q.places).toString().padStart(q.places + 1, '0');
  return q.places ? `${value.slice(0, -q.places)}.${value.slice(-q.places)}` : value;
};

// Decimal strings are compared as rationals: floating point must not decide a rounding boundary.
export function gradeSpeedAnswer(q, raw) {
  const text = String(raw ?? '').trim().replaceAll('％', '%');
  if (q.relation) return text === q.relation;
  if (text.endsWith('%') && q.unit !== '%') return false;
  const match = text.match(/^\+?(\d+)(?:\.(\d{1,8}))?%?$/);
  if (!match) return false;
  const digits = match[2] || '';
  const inputN = BigInt(match[1] + digits), inputD = 10n ** BigInt(digits.length);
  if (q.tolerance) {
    const diff = inputN * BigInt(q.d) - BigInt(q.n) * inputD;
    return (diff < 0n ? -diff : diff) * 10n <= BigInt(q.tolerance * 10) * inputD * BigInt(q.d);
  }
  return inputN * 10n ** BigInt(q.places) === rounded(q.n, q.d, q.places) * inputD;
}

export function createSpeedPaper({ seed, focus = 'mixed', count = 12 } = {}) {
  if (!Object.hasOwn(SPEED_TYPES, focus)) throw new Error('不支持的训练类型');
  if (!Number.isInteger(count) || count < 4 || count > 24 || count % 4) throw new Error('题量须为4—24之间的4的倍数');
  if (typeof seed !== 'string' || seed.length < 1 || seed.length > 100) throw new Error('seed 不合法');
  let state = createHash('sha256').update(seed).digest().readUInt32LE(0);
  const rand = (low, high) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return low + Math.floor(state / 4294967296 * (high - low + 1));
  };
  const schedule = ['percent', 'ratio', 'ratio', 'threshold', 'base', 'ratio', 'base', 'percent', 'compound', 'compound', 'compound', 'units'];
  const seen = new Set(), questions = [];
  while (questions.length < count) {
    const type = focus === 'mixed' ? schedule[questions.length % schedule.length] : focus;
    const variant = rand(0, 2);
    let q = { type, places: 1, unit: '', n: 0, d: 1 };
    if (type === 'ratio') {
      const b = rand(50, 240) * 4, a = Math.round(b * (variant ? 0.75 : 0.5)) + rand(-18, 18);
      q = { ...q, prompt: `${a} ÷ ${b} ≈ 百分之几？`, unit: '%', n: a * 100, d: b, tolerance: 0.5,
        method: `先取${variant ? '75%' : '50%'}锚点：${b} × ${variant ? '75%' : '50%'} = ${b * (variant ? 0.75 : 0.5)}。再把分子与锚点的差换成百分数；${b}的1%是${number(b / 100)}。` };
      if (variant === 2) {
        const a2 = rand(120, 850), b2 = rand(20, 90);
        q = { ...q, prompt: `${a2} ÷ ${b2} = 多少倍？`, unit: '倍', n: a2, d: b2, tolerance: null,
          method: `先用分母的整数倍夹住分子，再用余数补十分位；需要确认舍入时，乘回分母核对。` };
      }
    } else if (type === 'percent') {
      const a = rand(100, 980), bp = rand(25, 245);
      q = { ...q, prompt: `${a} × ${number(bp / 10)}% = ？`, n: a * bp, d: 1000,
        method: `把${number(bp / 10)}%拆成${Math.floor(bp / 10)}%和${number(bp % 10 / 10)}%，分别乘，再相加。先检查结果应是原数的几成。` };
      if (variant === 2) {
        const b = rand(100, 980), c = rand(100, 980);
        q = { ...q, prompt: `${a} + ${b} + ${c} = ？`, n: a + b + c, d: 1, places: 0,
          method: '先凑整十或整百，补回借走的数，最后检查和的大致范围。' };
      }
    } else if (type === 'base') {
      const a = rand(1200, 18000), bp = variant ? rand(20, 99) : [125, 200, 250][rand(0, 2)];
      q = { ...q, prompt: `现期量 ${a}，同比增长 ${number(bp / 10)}%。求基期量。`, n: a * 1000, d: 1000 + bp,
        method: variant ? `先定方向：基期小于${a}。列${a} ÷ ${number(1 + bp / 1000)}。可用现期减估计增量起步，再乘回核验精度；B(1−r)只是近似，其相对误差为r²，不能直接当精确答案。`
          : `把${number(bp / 10)}%化成1/${1000 / bp}，基期 = ${a} × ${1000 / bp} ÷ ${1000 / bp + 1}。可先求增量，再从现期扣除。` };
    } else if (type === 'compound') {
      const a = rand(6000, 15000), b = rand(1000, 4000), r = rand(20, 90), s = rand(10, 80);
      if (variant === 0) q = { ...q, prompt: `现期量分别为${a}、${b}，各增长${number(r / 10)}%、${number(s / 10)}%。求两个基期量之差。`,
        n: a * 1000 * (1000 + s) - b * 1000 * (1000 + r), d: (1000 + r) * (1000 + s),
        method: `分两行求${a}/(${number(1 + r / 1000)})与${b}/(${number(1 + s / 1000)})，再相减。中间量多留两位，最后统一舍入；相减会放大近似误差。` };
      else if (variant === 1) {
        const c = rand(15, 45), e = rand(16, 48);
        q = { ...q, prompt: `甲总量${a}、${c}个单位；乙总量${b}、${e}个单位。甲的单位平均量是乙的多少倍？`, unit: '倍',
          n: a * e, d: b * c, method: `写成(${a}/${b}) × (${e}/${c})，先算总量比，再乘单位数的反比；别把第一步当最终答案。` };
      } else {
        const c = rand(15, 35), totalRate = rand(110, 220), countRate = rand(20, 90);
        q = { ...q, prompt: `总量${a}万人次，增长${number(totalRate / 10)}%；活动${c}万场，增长${number(countRate / 10)}%。平均每场比上年增加多少人次？`, unit: '人次',
          n: a * (totalRate - countRate), d: c * (1000 + totalRate),
          method: `先算现期均值${a}/${c}（万相消），再乘(${number(totalRate / 10)}%−${number(countRate / 10)}%)/${number(1 + totalRate / 1000)}。分别写两行，中间值保留精度，最后乘起来。` };
      }
    } else if (type === 'threshold') {
      const b = rand(40, 190) * 10, threshold = [25, 30, 50, 75][rand(0, 3)];
      const a = b * threshold / 100 + rand(-10, 10);
      q = { ...q, prompt: `${number(a)} ÷ ${b} 是否超过 ${threshold}%？`, relation: a * 100 > b * threshold ? '超过' : '不超过',
        method: `不用除法：比较${number(a)}与${b} × ${threshold}% = ${number(b * threshold / 100)}；等于时也属于“不超过”。` };
    } else {
      const a = rand(100, 9000), b = rand(2, 90);
      q = variant ? { ...q, prompt: `${a}万人次 ÷ ${b}万场 = 每场多少人次？`, unit: '人次', n: a, d: b,
        method: '先把“万人次÷万场”的两个万抵消，再计算商。不要把结果再乘或除一万。' }
        : { ...q, prompt: `${a}亿元 ÷ ${b}万人 = 每人多少元？`, unit: '元/人', n: a * 10000, d: b,
          method: '先处理单位：亿÷万=万，因此数字相除后还要乘10000，换成元/人。先定数量级再运算。' };
    }
    if (seen.has(q.prompt)) continue;
    seen.add(q.prompt);
    q.id = `q${questions.length + 1}`;
    q.group = Math.floor(questions.length / 4);
    q.requirement = q.relation ? '选择“超过”或“不超过”' : q.tolerance ? `填百分数的数值，允许误差±${q.tolerance}个百分点` : `四舍五入保留${q.places}位小数${q.unit ? `，单位：${q.unit}` : ''}`;
    questions.push(q);
  }
  return { version: 1, seed, focus, title: SPEED_TYPES[focus], source: '系统生成·速算专项', group_size: 4, questions };
}

