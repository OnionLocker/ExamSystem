import { READ_SPOT_GENERATORS, READ_SPOT_CATEGORY } from './readSpot.js';

// ---------------- 题目生成器 ----------------
// 每个生成器返回 { prompt, answer, displayAnswer?, tolerance?, answerKind? }
// - prompt: 题干字符串
// - answer: 标准答案（数字，或分数串如 3/8）
// - answerKind: 'frac' 时按最简分数/比判题
// - tolerance: 可选，允许的误差（如估算/资料分析）
// - displayAnswer: 可选，用于显示"正确答案"时的格式化函数

const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
const lcm = (a, b) => (a * b) / gcd(a, b);

const shuffle = (arr) => {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rand(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const parseFrac = (s) => {
  const t = String(s).trim().replace(/\s/g, '').replace(/：/g, ':').replace(/／/g, '/');
  const m = t.match(/^(-?\d+)[/:](-?\d+)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!b) return null;
  const g = gcd(Math.abs(a), Math.abs(b));
  const sign = (a < 0) !== (b < 0) ? -1 : 1;
  return [sign * (Math.abs(a) / g), Math.abs(b) / g];
};

const fracEqual = (a, b) => {
  const pa = parseFrac(a);
  const pb = parseFrac(b);
  if (pa && pb) return pa[0] === pb[0] && pa[1] === pb[1];
  return String(a).trim() === String(b).trim();
};

const simplifyFrac = (num, den) => {
  const g = gcd(Math.abs(num), Math.abs(den));
  const n = num / g;
  const d = den / g;
  return d < 0 ? `${-n}/${-d}` : `${n}/${d}`;
};

const seqPrompt = (terms) => `数列：${terms.join('、')}、？  求下一项`;

// 审计 CUT：UI / 九宫格 / 弱项填充均不可见，生成器保留
export const NUMERIC_CUT_SUB_IDS = new Set([
  'carryAdd', 'borrowSub',
  'mulBy2', 'mulBy3', 'mulBy4', 'mulBy5', 'mulBy6',
  'spotLogic', 'spotVerbal',
  'amgm', 'hanxin', 'gcdQ', 'lcmQ', 'weekday',
  'chickenRabbit', 'planting', 'squareFormation',
]);

export const isSubAvailable = (sub) => Boolean(sub) && sub.available !== false;
export const visibleSubs = (cat) => (cat?.subs || []).filter(isSubAvailable);

// 给乘/除速算题统一加误差容忍：默认 ±1%，最少 ±1
// pctMin=0.01 表示 1%，floor=1 表示最少 ±1
const withTol = ({ prompt, answer }, pctMin = 0.01, floor = 1) => {
  const tol = Math.max(floor, Math.round(Math.abs(answer) * pctMin));
  // 题面尾部追加"允许误差 ±X"，避免歧义
  const tagged = `${prompt}（速算：允许误差 ±${tol}）`;
  return {
    prompt: tagged,
    answer,
    tolerance: tol,
    displayAnswer: (n) => `${n}（精确值，允许 ${answer - tol} ~ ${answer + tol}）`,
  };
};

// 常见分数 ↔ 小数 ↔ 百分数 对照表（资料分析常用，非"百化分"专用）
const FRAC_TABLE = [
  { num: 1, den: 2, dec: 0.5, pct: 50 },
  { num: 1, den: 3, dec: 0.333, pct: 33.3 },
  { num: 2, den: 3, dec: 0.667, pct: 66.7 },
  { num: 1, den: 4, dec: 0.25, pct: 25 },
  { num: 3, den: 4, dec: 0.75, pct: 75 },
  { num: 1, den: 5, dec: 0.2, pct: 20 },
  { num: 2, den: 5, dec: 0.4, pct: 40 },
  { num: 3, den: 5, dec: 0.6, pct: 60 },
  { num: 4, den: 5, dec: 0.8, pct: 80 },
  { num: 1, den: 6, dec: 0.167, pct: 16.7 },
  { num: 5, den: 6, dec: 0.833, pct: 83.3 },
  { num: 1, den: 7, dec: 0.143, pct: 14.3 },
  { num: 2, den: 7, dec: 0.286, pct: 28.6 },
  { num: 3, den: 7, dec: 0.429, pct: 42.9 },
  { num: 1, den: 8, dec: 0.125, pct: 12.5 },
  { num: 3, den: 8, dec: 0.375, pct: 37.5 },
  { num: 5, den: 8, dec: 0.625, pct: 62.5 },
  { num: 7, den: 8, dec: 0.875, pct: 87.5 },
  { num: 1, den: 9, dec: 0.111, pct: 11.1 },
  { num: 2, den: 9, dec: 0.222, pct: 22.2 },
  { num: 1, den: 11, dec: 0.091, pct: 9.1 },
  { num: 1, den: 12, dec: 0.083, pct: 8.3 },
  { num: 1, den: 13, dec: 0.077, pct: 7.7 },
];

// 百化分固定专用：1/3 ~ 1/19 的分数对照表
// 百分比保留 1 位小数（用于背诵与做题判题）
export const BAI_HUA_FEN_TABLE = (() => {
  const list = [];
  for (let d = 3; d <= 19; d++) {
    const dec = 1 / d;
    list.push({
      num: 1,
      den: d,
      dec: Math.round(dec * 100) / 100, // 小数保留 2 位（内部使用）
      pct: Math.round(dec * 100 * 10) / 10, // 百分比保留 1 位
    });
  }
  return list;
})();

// 常见平方数对照表：11² ~ 29²（背诵用）
export const SQUARE_TABLE = (() => {
  const list = [];
  for (let n = 11; n <= 29; n++) {
    list.push({ n, sq: n * n });
  }
  return list;
})();

export const generators = {
  // ======================================================================
  // 基本计算（basic）
  // ======================================================================
  add3: () => {
    const a = rand(100, 999);
    const b = rand(100, 999);
    return { prompt: `${a} + ${b} =`, answer: a + b };
  },
  sub3: () => {
    const a = rand(200, 999);
    const b = rand(100, a);
    return { prompt: `${a} − ${b} =`, answer: a - b };
  },
  addsub3: () => {
    let a = rand(100, 999);
    let b = rand(100, 999);
    let c = rand(100, 999);
    const op1 = pick(['+', '-']);
    const op2 = pick(['+', '-']);
    let step1 = op1 === '+' ? a + b : a - b;
    if (step1 < 0) {
      [a, b] = [b, a];
      step1 = op1 === '+' ? a + b : a - b;
    }
    let final = op2 === '+' ? step1 + c : step1 - c;
    if (final < 0) {
      c = rand(0, step1);
      final = op2 === '+' ? step1 + c : step1 - c;
    }
    const sign1 = op1 === '+' ? '+' : '−';
    const sign2 = op2 === '+' ? '+' : '−';
    return { prompt: `${a} ${sign1} ${b} ${sign2} ${c} =`, answer: final };
  },
  // 三位数加减（两数）：a + b 或 a - b，二选一
  addOrSub3: () => {
    const op = pick(['+', '-']);
    if (op === '+') {
      const a = rand(100, 999);
      const b = rand(100, 999);
      return { prompt: `${a} + ${b} =`, answer: a + b };
    }
    const a = rand(200, 999);
    const b = rand(100, a);
    return { prompt: `${a} − ${b} =`, answer: a - b };
  },
  add4: () => {
    const nums = Array.from({ length: 4 }, () => rand(100, 999));
    return {
      prompt: nums.join(' + ') + ' =',
      answer: nums.reduce((a, b) => a + b, 0),
    };
  },
  mul3x1: () => {
    const a = rand(100, 999);
    const b = rand(2, 9);
    return withTol({ prompt: `${a} × ${b} =`, answer: a * b });
  },
  div3by1: () => {
    const b = rand(2, 9);
    const q = rand(100, 999);
    const a = q * b;
    return { prompt: `${a} ÷ ${b} =`, answer: q };
  },
  mul2x2: () => {
    const a = rand(11, 99);
    const b = rand(11, 99);
    return withTol({ prompt: `${a} × ${b} =`, answer: a * b });
  },
  big99: () => {
    const a = rand(11, 19);
    const b = rand(11, 19);
    return withTol({ prompt: `${a} × ${b} =`, answer: a * b });
  },
  mulEst: () => {
    const a = rand(120, 980);
    const b = rand(120, 980);
    const exact = a * b;
    return {
      prompt: `${a} × ${b} ≈ ?（估算，误差 ±2%）`,
      answer: exact,
      tolerance: Math.max(1000, exact * 0.02),
      displayAnswer: (n) =>
        `${n}（精确值，范围 ${Math.round(exact * 0.98)} ~ ${Math.round(exact * 1.02)}）`,
    };
  },
  div5by3: () => {
    const b = rand(150, 999);
    const minQ = Math.max(11, Math.ceil(10000 / b));
    const q = rand(minQ, 99);
    const a = q * b;
    return withTol({ prompt: `${a} ÷ ${b} =`, answer: q });
  },

  // ======================================================================
  // 计算辅助（aux）
  // ======================================================================
  // 进位加法：一位数 + 一位数，必须进位（结果 ≥ 10）
  carryAdd: () => {
    let a, b;
    do {
      a = rand(2, 9);
      b = rand(2, 9);
    } while (a + b < 10);
    return { prompt: `${a} + ${b} =`, answer: a + b };
  },
  // 退位减法：两位数（十几~十几）− 一位数，必须退位（被减数个位 < 减数）
  borrowSub: () => {
    let a, b;
    do {
      a = rand(11, 18);
      b = rand(2, 9);
    } while (a % 10 >= b); // 要求个位不够减，必须退位
    return { prompt: `${a} − ${b} =`, answer: a - b };
  },
  // 2-9 的乘法（两位数 × 一位数，一位因子固定）
  mulBy: (n) => () => {
    const a = rand(10, 99);
    return withTol({ prompt: `${a} × ${n} =`, answer: a * n });
  },
  mulBy2: null, // 占位，下面统一赋值
  mulBy3: null,
  mulBy4: null,
  mulBy5: null,
  mulBy6: null,
  mulBy9: null,
  // 两位数 × 11（尾首相加法）
  mulBy11: () => {
    const a = rand(10, 99);
    return withTol({ prompt: `${a} × 11 =`, answer: a * 11 });
  },
  // 两位数 × 15
  mulBy15: () => {
    const a = rand(10, 99);
    return withTol({ prompt: `${a} × 15 =`, answer: a * 15 });
  },
  // 分数化小数：如 3/8 = ? 保留 3 位
  fracToDec: () => {
    const f = pick(FRAC_TABLE);
    return {
      prompt: `${f.num}/${f.den} ≈ ?（小数，保留 3 位）`,
      answer: f.dec,
      tolerance: 0.005,
      displayAnswer: (n) => n.toString(),
    };
  },
  // 小数化最简分数（如 0.375 → 3/8）
  decToFrac: () => {
    const f = pick(FRAC_TABLE);
    const g = gcd(f.num, f.den);
    const num = f.num / g;
    const den = f.den / g;
    return {
      prompt: `把 ${f.dec.toFixed(3)} 化成最简分数`,
      answer: `${num}/${den}`,
      answerKind: 'frac',
      displayAnswer: () => `${num}/${den}`,
    };
  },
  // 百化分（固定）：给百分比，回答分数（分母 3~19）
  pctToFrac: () => {
    const f = pick(BAI_HUA_FEN_TABLE);
    return {
      prompt: `${f.pct}% ≈ 1/?`,
      answer: f.den,
    };
  },
  // 分化百（固定）：给分数，回答百分比
  fracToPct: () => {
    const f = pick(FRAC_TABLE);
    return {
      prompt: `${f.num}/${f.den} ≈ ?%（保留 1 位小数）`,
      answer: f.pct,
      tolerance: 0.3,
    };
  },
  // 百化分估算：覆盖省考高频非标准百分数（4.2% ~ 38%），填最接近整数分母并给偏大/偏小提示
  pctToFracEst: () => {
    const seeds = [4.5, 5.2, 5.8, 6.4, 7.3, 8.1, 8.8, 9.5, 9.8, 10.6, 11.4, 12.1, 13.6, 14.8, 15.6, 17.5, 18.8, 21.3, 23.5, 26.8, 31.2, 36.4];
    const base = pick(seeds);
    const noise = rand(-4, 4) / 10;
    const pct = Math.max(4.1, round1(base + noise));
    const exactDen = 100 / pct;
    const den = Math.max(2, Math.round(exactDen));
    const stdPct = round1(100 / den);
    const dir = pct > stdPct ? '略大于' : pct < stdPct ? '略小于' : '等于';
    return {
      prompt: `${pct}% ≈ 1/?（填最接近的整数分母）`,
      answer: den,
      displayAnswer: () => `1/${den}（精确分母 ${exactDen.toFixed(1)}，${pct}% ${dir} ${stdPct}%）`,
      explain: `1/${den} ≈ ${stdPct}%，本题 ${pct}% ${dir} 1/${den}，套算增长量时按方向微调即可`,
    };
  },
  // 常见平方数：11~29（与对照表一致）
  square: () => {
    const n = rand(11, 29);
    return { prompt: `${n}² =`, answer: n * n };
  },

  // ======================================================================
  // 数量关系（quant）
  // ======================================================================
  // 比例应用：过滤 a=b、未约分/过整倍数废题
  ratio: () => {
    let a;
    let b;
    let k;
    do {
      a = rand(2, 12);
      b = rand(2, 12);
      k = rand(3, 16);
    } while (a === b || gcd(a, b) !== 1 || k === a || k === b);
    const scenes = [
      () => ({
        prompt: `甲乙投资比为 ${a}:${b}，乙投资 ${b * k} 万，甲投资多少万？`,
        answer: a * k,
      }),
      () => ({
        prompt: `一笔资金按 ${a}:${b} 分给甲乙两人，总额 ${(a + b) * k} 元，甲分得多少元？`,
        answer: a * k,
      }),
      () => ({
        prompt: `溶液中溶质与溶剂之比为 ${a}:${b}，溶剂 ${b * k} 克，溶质多少克？`,
        answer: a * k,
      }),
      () => ({
        prompt: `甲乙两地到丙地的路程比为 ${a}:${b}。甲地到丙地 ${a * k} 千米，乙地到丙地多少千米？`,
        answer: b * k,
      }),
    ];
    return pick(scenes)();
  },
  // 工程问题：甲 a 天、乙 b 天，合作几天？
  engineering: () => {
    const choices = [
      [6, 3], [6, 4], [8, 4], [10, 6], [12, 6], [12, 8], [10, 15], [20, 30],
      [6, 12], [8, 24], [15, 10],
    ];
    const [a, b] = pick(choices);
    const t = (a * b) / (a + b);
    return {
      prompt: `一项工程甲单独 ${a} 天、乙单独 ${b} 天，合作需要几天？（保留 1 位小数）`,
      answer: round1(t),
      tolerance: 0.1,
    };
  },
  // 均值不等式：a + b = S，求 a·b 的最大值（当 a=b=S/2）
  amgm: () => {
    const half = rand(4, 30);
    const S = 2 * half;
    const maxProd = half * half;
    return {
      prompt: `已知 a + b = ${S}（a,b > 0），求 ab 的最大值 =`,
      answer: maxProd,
    };
  },
  // 韩信点兵：除以 p 余 r1，除以 q 余 r2，求最小正整数
  hanxin: () => {
    // 取两个互素的小模，0~m-1 内的随机余数
    const pairs = [[3, 5], [3, 7], [4, 5], [4, 7], [5, 7], [5, 8], [3, 8], [5, 9]];
    const [p, q] = pick(pairs);
    const r1 = rand(0, p - 1);
    const r2 = rand(0, q - 1);
    // 暴力找最小正整数
    let ans = null;
    for (let n = 1; n < p * q * 2; n++) {
      if (n % p === r1 && n % q === r2) {
        ans = n;
        break;
      }
    }
    return {
      prompt: `一个数除以 ${p} 余 ${r1}，除以 ${q} 余 ${r2}，求最小正整数 =`,
      answer: ans,
    };
  },
  // 不定方程：应用包装，不裸写 ax+by=c
  diophantine: () => {
    let a;
    let b;
    let x;
    let y;
    let c;
    const tryGen = () => {
      a = rand(3, 9);
      b = rand(3, 9);
      if (gcd(a, b) !== 1 || a === b) return false;
      x = rand(1, 10);
      y = rand(1, 10);
      c = a * x + b * y;
      const sols = [];
      for (let i = 1; i * a < c; i += 1) {
        const rest = c - a * i;
        if (rest > 0 && rest % b === 0) sols.push([i, rest / b]);
      }
      return sols.length === 1;
    };
    for (let i = 0; i < 50; i += 1) if (tryGen()) break;
    const wraps = [
      `钢笔每支 ${a} 元、本子每本 ${b} 元，一共花了 ${c} 元，两种都买了至少 1 件，钢笔买了几支？`,
      `成人票 ${a} 元、儿童票 ${b} 元，一笔收入共 ${c} 元，两种票都卖出至少 1 张，成人票几张？`,
      `大瓶饮料 ${a} 元、小瓶 ${b} 元，共花 ${c} 元，两种都买了至少 1 瓶，大瓶买了几瓶？`,
      `甲每天做 ${a} 件、乙每天做 ${b} 件，若干天后共完成 ${c} 件（两人开工天数均为正整数），甲做了几天？`,
    ];
    return { prompt: pick(wraps), answer: x };
  },
  // 最大公约数
  gcdQ: () => {
    const a = rand(20, 200);
    const b = rand(20, 200);
    return { prompt: `gcd(${a}, ${b}) =`, answer: gcd(a, b) };
  },
  // 最小公倍数
  lcmQ: () => {
    const a = rand(4, 30);
    const b = rand(4, 30);
    return { prompt: `lcm(${a}, ${b}) =`, answer: lcm(a, b) };
  },
  // 星期日期：某一天是周 X，过 N 天是周几？（答 1~7，周日=7）
  weekday: () => {
    const w = rand(1, 7); // 当前周几
    const days = rand(8, 365);
    const wName = ['一', '二', '三', '四', '五', '六', '日'];
    let ans = ((w - 1 + days) % 7) + 1;
    return {
      prompt: `今天是周${wName[w - 1]}，再过 ${days} 天是周几？（周一=1, 周日=7）`,
      answer: ans,
    };
  },
  // ----- 行程问题 -----
  // 相遇问题：甲乙相向而行，初始相距 d 米，速度 va, vb（米/秒），求相遇时间（秒，保留 1 位小数）
  encounter: () => {
    const va = rand(3, 12);
    const vb = rand(3, 12);
    const t = rand(8, 60);
    const d = (va + vb) * t;
    return {
      prompt: `甲乙两人相向而行，初始相距 ${d} 米，甲速 ${va} 米/秒，乙速 ${vb} 米/秒，几秒后相遇？`,
      answer: t,
      tolerance: 0.5,
    };
  },
  // 追及问题：甲在前，乙在后，相距 d 米，乙快 va > vb，几秒追上
  pursue: () => {
    const vb = rand(3, 8);
    const diff = rand(2, 6);
    const va = vb + diff;
    const t = rand(10, 60);
    const d = (va - vb) * t;
    return {
      prompt: `甲在前乙在后相距 ${d} 米，甲速 ${vb} 米/秒，乙速 ${va} 米/秒（同向追击），几秒后乙追上甲？`,
      answer: t,
      tolerance: 0.5,
    };
  },
  // 流水行船：船静水速 v，水流速 w（v>w），顺水/逆水走 d 千米需多久（小时，保留 1 位）
  boat: () => {
    const v = rand(10, 30);
    const w = rand(2, Math.max(3, Math.floor(v / 3)));
    const direction = pick(['顺', '逆']);
    const speed = direction === '顺' ? v + w : v - w;
    const t = rand(2, 8);
    const d = speed * t;
    return {
      prompt: `船在静水中速度 ${v} 千米/小时，水流速度 ${w} 千米/小时，${direction}水行驶 ${d} 千米需要几小时？（保留 1 位）`,
      answer: round1(t),
      tolerance: 0.15,
    };
  },
  // ----- 浓度问题 -----
  // 浓度混合：m_a 克 a%，m_b 克 b%，混合后浓度（保留 1 位小数）
  mixture: () => {
    const ma = rand(50, 300);
    const mb = rand(50, 300);
    const ca = rand(5, 30);
    const cb = rand(5, 30);
    const c = (ma * ca + mb * cb) / (ma + mb);
    return {
      prompt: `${ma} 克 ${ca}% 的盐水与 ${mb} 克 ${cb}% 的盐水混合，新浓度 ≈ ?%（保留 1 位小数）`,
      answer: round1(c),
      tolerance: 0.15,
    };
  },
  // 浓度稀释：m 克 c% 的盐水加 w 克水，新浓度
  dilute: () => {
    const m = rand(100, 500);
    const c = rand(8, 40);
    const w = rand(50, 300);
    const newC = (m * c) / (m + w);
    return {
      prompt: `${m} 克 ${c}% 的盐水中加入 ${w} 克水，新浓度 ≈ ?%（保留 1 位小数）`,
      answer: round1(newC),
      tolerance: 0.15,
    };
  },
  // ----- 集合容斥 -----
  // 两集合：总人数 n，喜欢 A 的 a 人，喜欢 B 的 b 人，都不喜欢 z 人，问 A∩B
  inclusion2: () => {
    const n = rand(40, 100);
    const both = rand(5, 20);
    const onlyA = rand(8, 30);
    const onlyB = rand(8, 30);
    const z = n - both - onlyA - onlyB;
    if (z < 0) {
      // 兜底：重新构造一个保证非负的
      const n2 = onlyA + onlyB + both + rand(3, 15);
      const a = onlyA + both;
      const b = onlyB + both;
      const z2 = n2 - both - onlyA - onlyB;
      return {
        prompt: `班上 ${n2} 人，喜欢数学的 ${a} 人，喜欢英语的 ${b} 人，都不喜欢的 ${z2} 人，两科都喜欢多少人？`,
        answer: both,
      };
    }
    const a = onlyA + both;
    const b = onlyB + both;
    return {
      prompt: `班上 ${n} 人，喜欢数学的 ${a} 人，喜欢英语的 ${b} 人，都不喜欢的 ${z} 人，两科都喜欢多少人？`,
      answer: both,
    };
  },
  // ----- 排列组合（应用场景） -----
  permutation: () => {
    const n = rand(5, 9);
    const k = rand(2, Math.min(4, n));
    let ans = 1;
    for (let i = 0; i < k; i += 1) ans *= n - i;
    const scenes = [
      `从 ${n} 名选手中选 ${k} 人站成一排合影，有多少种排法？`,
      `${n} 本不同的书要选 ${k} 本按顺序排上书架，有多少种排法？`,
      `${n} 人中挑 ${k} 人按先后顺序领奖，有多少种排法？`,
    ];
    return { prompt: pick(scenes), answer: ans };
  },
  combination: () => {
    const n = rand(5, 10);
    const k = rand(2, Math.min(4, n - 1));
    let num = 1;
    let den = 1;
    for (let i = 0; i < k; i += 1) {
      num *= n - i;
      den *= i + 1;
    }
    const scenes = [
      `从 ${n} 本书中选 ${k} 本，有多少种选法？`,
      `${n} 人中选 ${k} 人组成小组，有多少种选法？`,
      `从 ${n} 道菜里点 ${k} 道（不分先后），有多少种点法？`,
    ];
    return { prompt: pick(scenes), answer: num / den };
  },
  // 古典概型：不考「只取一个」；答案用最简分数
  probability: () => {
    const r = rand(3, 8);
    const w = rand(3, 8);
    const n = r + w;
    const mode = pick(['twoRed', 'oneEach', 'seqRW', 'atLeastOne']);
    if (mode === 'twoRed') {
      const num = r * (r - 1);
      const den = n * (n - 1);
      return {
        prompt: `袋中 ${r} 个红球、${w} 个白球，不放回连取 2 个，两球都是红球的概率是多少？（最简分数）`,
        answer: simplifyFrac(num, den),
        answerKind: 'frac',
        displayAnswer: () => simplifyFrac(num, den),
      };
    }
    if (mode === 'oneEach') {
      const num = 2 * r * w;
      const den = n * (n - 1);
      return {
        prompt: `袋中 ${r} 个红球、${w} 个白球，不放回连取 2 个，恰好一红一白的概率是多少？（最简分数）`,
        answer: simplifyFrac(num, den),
        answerKind: 'frac',
        displayAnswer: () => simplifyFrac(num, den),
      };
    }
    if (mode === 'seqRW') {
      const num = r * w;
      const den = n * (n - 1);
      return {
        prompt: `袋中 ${r} 个红球、${w} 个白球，不放回依次取 2 个，先红后白的概率是多少？（最简分数）`,
        answer: simplifyFrac(num, den),
        answerKind: 'frac',
        displayAnswer: () => simplifyFrac(num, den),
      };
    }
    const noneRed = w * (w - 1);
    const den = n * (n - 1);
    const num = den - noneRed;
    return {
      prompt: `袋中 ${r} 个红球、${w} 个白球，不放回连取 2 个，至少有 1 个红球的概率是多少？（最简分数）`,
      answer: simplifyFrac(num, den),
      answerKind: 'frac',
      displayAnswer: () => simplifyFrac(num, den),
    };
  },
  // ----- 鸡兔同笼 -----
  // 头共 h 个，脚共 f 只，求兔子数
  chickenRabbit: () => {
    const rabbits = rand(3, 25);
    const chickens = rand(3, 25);
    const h = rabbits + chickens;
    const f = rabbits * 4 + chickens * 2;
    return {
      prompt: `鸡兔同笼，共 ${h} 个头 ${f} 只脚，问兔子有几只？`,
      answer: rabbits,
    };
  },
  // ----- 年龄问题 -----
  // 当前父年龄 P，子 S（P=k*S 或 P-S 已知）；几年后父是子 m 倍
  age: () => {
    // 现在父子年龄差 d 不变；m 年后父是子的 k 倍
    const childNow = rand(5, 12);
    const k = rand(2, 5);
    const dadNow = childNow * (k + rand(1, 3)); // 现在父>k倍
    const targetK = rand(2, k);
    // 几年后父是子的 targetK 倍：dadNow + y = targetK * (childNow + y) → y = (dadNow - targetK*childNow) / (targetK - 1)
    const y = (dadNow - targetK * childNow) / (targetK - 1);
    if (!Number.isInteger(y) || y <= 0) {
      // 兜底：重新生成（少见情况）
      const y2 = rand(3, 10);
      const newDad = dadNow + y2;
      const newChild = childNow + y2;
      const ratio = newDad / newChild;
      return {
        prompt: `父亲今年 ${dadNow} 岁，儿子今年 ${childNow} 岁，${y2} 年后父亲年龄是儿子的几倍？（保留 1 位小数）`,
        answer: round1(ratio),
        tolerance: 0.1,
      };
    }
    return {
      prompt: `父亲今年 ${dadNow} 岁，儿子今年 ${childNow} 岁，几年后父亲年龄是儿子的 ${targetK} 倍？`,
      answer: y,
    };
  },
  // ----- 盈亏问题 -----
  // n 个人分东西：每人发 a 个剩 m 个，每人发 b 个少 n_short 个，求人数
  profit: () => {
    const people = rand(5, 30);
    const a = rand(3, 8);
    const b = a + rand(1, 4);
    const total = people * a + rand(2, 15); // 每人 a 个剩 m 个
    const m = total - people * a;
    const shortage = people * b - total;
    if (shortage <= 0) {
      // 兜底：相同 a 不变，更大的 b
      const b2 = a + Math.ceil((m + 5) / people);
      const sh2 = people * b2 - total;
      return {
        prompt: `若每人发 ${a} 个则剩余 ${m} 个，若每人发 ${b2} 个则缺 ${sh2} 个，共有几人？`,
        answer: people,
      };
    }
    return {
      prompt: `若每人发 ${a} 个则剩余 ${m} 个，若每人发 ${b} 个则缺 ${shortage} 个，共有几人？`,
      answer: people,
    };
  },
  // ----- 植树问题 -----
  // 一条 L 米的路两端都栽，每隔 d 米栽一棵，需要几棵？答 = L/d + 1
  planting: () => {
    const d = pick([2, 3, 4, 5, 6, 8, 10]);
    const k = rand(8, 30);
    const L = d * k;
    const mode = pick(['两端都栽', '两端都不栽', '环形']);
    let ans;
    if (mode === '两端都栽') ans = k + 1;
    else if (mode === '两端都不栽') ans = k - 1;
    else ans = k;
    return {
      prompt: `一条 ${L} 米的${mode === '环形' ? '环形跑道' : '道路'}，每隔 ${d} 米栽一棵树（${mode}），共需几棵？`,
      answer: ans,
    };
  },
  // ----- 方阵问题 -----
  // 方阵：实心 n×n 共 n² 人；空心方阵外层 = 4(n-1)；总人数 = n² - (n-2k)² (k 为层数)
  squareFormation: () => {
    const n = rand(5, 25);
    const mode = pick(['solid', 'outer', 'twoLayer']);
    if (mode === 'solid') {
      return {
        prompt: `${n} × ${n} 实心方阵共有几人？`,
        answer: n * n,
      };
    }
    if (mode === 'outer') {
      return {
        prompt: `${n} × ${n} 方阵的最外层共有几人？`,
        answer: 4 * (n - 1),
      };
    }
    // 双层：外两层人数
    const inner = Math.max(1, n - 4);
    return {
      prompt: `${n} × ${n} 方阵的最外两层共有几人？`,
      answer: n * n - inner * inner,
    };
  },

  // ======================================================================
  // 数字推理（numReason）—— 只给数列，不写规律
  // 变式含隔项、分数、多重修正（广东常见），禁止题干剧透
  // ======================================================================
  arithSeq: () => {
    const a0 = rand(1, 30);
    const d = pick([2, 3, 4, 5, 6, 7, -3, -4, -5]);
    const seq = Array.from({ length: 5 }, (_, i) => a0 + d * i);
    return { prompt: seqPrompt(seq), answer: a0 + d * 5 };
  },
  geoSeq: () => {
    const a0 = pick([1, 2, 3, 4, 5, 6]);
    const q = pick([2, 3, -2]);
    const seq = Array.from({ length: 5 }, (_, i) => a0 * Math.pow(q, i));
    return { prompt: seqPrompt(seq), answer: a0 * Math.pow(q, 5) };
  },
  sumSeq: () => {
    const mode = pick(['fib', 'triple', 'plusC', 'skip']);
    if (mode === 'skip') {
      const o0 = rand(1, 8);
      const od = pick([2, 3, 4, 5]);
      const e0 = rand(2, 12);
      const ed = pick([2, 3, 4, 5, 6]);
      const seq = [];
      for (let i = 0; i < 6; i += 1) {
        seq.push(i % 2 === 0 ? o0 + od * (i / 2) : e0 + ed * ((i - 1) / 2));
      }
      return { prompt: seqPrompt(seq), answer: o0 + od * 3 };
    }
    if (mode === 'triple') {
      const seq = [rand(1, 5), rand(1, 5), rand(1, 5)];
      for (let i = 3; i < 6; i += 1) seq.push(seq[i - 1] + seq[i - 2] + seq[i - 3]);
      return { prompt: seqPrompt(seq.slice(0, 5)), answer: seq[5] };
    }
    if (mode === 'plusC') {
      const c = pick([1, 2, 3, -1]);
      const seq = [rand(1, 6), rand(1, 6)];
      for (let i = 2; i < 6; i += 1) seq.push(seq[i - 1] + seq[i - 2] + c);
      return { prompt: seqPrompt(seq.slice(0, 5)), answer: seq[5] };
    }
    const seq = [rand(1, 8), rand(1, 8)];
    for (let i = 2; i < 6; i += 1) seq.push(seq[i - 1] + seq[i - 2]);
    return { prompt: seqPrompt(seq.slice(0, 5)), answer: seq[5] };
  },
  productSeq: () => {
    const mode = pick(['pair', 'timesN', 'skip']);
    if (mode === 'timesN') {
      const seq = [pick([1, 2, 3])];
      for (let i = 1; i < 5; i += 1) seq.push(seq[i - 1] * (i + 1));
      return { prompt: seqPrompt(seq), answer: seq[4] * 6 };
    }
    if (mode === 'skip') {
      const o0 = pick([1, 2]);
      const e0 = pick([1, 2, 3]);
      const eq = pick([2, 3]);
      const seq = [];
      for (let i = 0; i < 6; i += 1) {
        seq.push(i % 2 === 0 ? o0 * (2 ** (i / 2)) : e0 * (eq ** ((i - 1) / 2)));
      }
      return { prompt: seqPrompt(seq), answer: o0 * (2 ** 3) };
    }
    const seq = [pick([1, 2, 2, 3]), pick([1, 2, 2, 3])];
    for (let i = 2; i < 5; i += 1) seq.push(seq[i - 1] * seq[i - 2]);
    return { prompt: seqPrompt(seq.slice(0, 4)), answer: seq[3] * seq[4] };
  },
  powerSeq: () => {
    const mode = pick(['n2c', 'n3c', 'n2n', 'fracDen', 'fracFib']);
    if (mode === 'fracDen') {
      const start = rand(2, 4);
      const shown = Array.from({ length: 4 }, (_, i) => `1/${(start + i) ** 2}`);
      const nextDen = (start + 4) ** 2;
      return {
        prompt: `${seqPrompt(shown)}（最简分数）`,
        answer: `1/${nextDen}`,
        answerKind: 'frac',
        displayAnswer: () => `1/${nextDen}`,
      };
    }
    if (mode === 'fracFib') {
      const fib = [1, 2, 3, 5, 8, 13];
      const shown = Array.from({ length: 4 }, (_, i) => `${fib[i]}/${fib[i + 1]}`);
      return {
        prompt: `${seqPrompt(shown)}（最简分数）`,
        answer: `${fib[4]}/${fib[5]}`,
        answerKind: 'frac',
        displayAnswer: () => `${fib[4]}/${fib[5]}`,
      };
    }
    if (mode === 'n2n') {
      const start = rand(2, 5);
      const sign = pick([1, -1]);
      const seq = Array.from({ length: 5 }, (_, i) => {
        const n = start + i;
        return n * n + sign * n;
      });
      const n = start + 5;
      return { prompt: seqPrompt(seq), answer: n * n + sign * n };
    }
    const power = mode === 'n3c' ? 3 : 2;
    const start = rand(1, 4);
    const c = rand(-3, 3);
    const seq = Array.from({ length: 5 }, (_, i) => (start + i) ** power + c);
    return { prompt: seqPrompt(seq), answer: (start + 5) ** power + c };
  },
  multiArith: () => {
    const mode = pick(['second', 'skip', 'third']);
    if (mode === 'skip') {
      const a0 = rand(1, 10);
      const da = rand(2, 6);
      const b0 = rand(1, 10);
      const db = rand(2, 6);
      const seq = [];
      for (let i = 0; i < 6; i += 1) {
        seq.push(i % 2 === 0 ? a0 + da * (i / 2) : b0 + db * ((i - 1) / 2));
      }
      return { prompt: seqPrompt(seq), answer: a0 + da * 3 };
    }
    if (mode === 'third') {
      const seq = [rand(1, 8)];
      let d = rand(1, 4);
      let e = rand(1, 3);
      const f = rand(1, 2);
      for (let i = 1; i < 6; i += 1) {
        seq.push(seq[i - 1] + d);
        d += e;
        e += f;
      }
      return { prompt: seqPrompt(seq.slice(0, 5)), answer: seq[5] };
    }
    const seq = [rand(1, 10)];
    let curD = rand(1, 5);
    const dd = rand(1, 4);
    for (let i = 1; i < 6; i += 1) {
      seq.push(seq[i - 1] + curD);
      curD += dd;
    }
    return { prompt: seqPrompt(seq.slice(0, 5)), answer: seq[5] };
  },

  // ======================================================================
  // 资料分析（data）
  // ======================================================================
  // 基期量粗算 = 现期量 / (1 + r)，保留整数
  baseQtyRough: () => {
    const current = rand(1000, 99999);
    const rPct = round1(rand(5, 300) / 10);
    const base = current / (1 + rPct / 100);
    return {
      prompt: `现期 ${current}，同比增长 ${rPct}%，基期 ≈ ?（保留整数，误差 ±1%）`,
      answer: Math.round(base),
      tolerance: Math.max(5, base * 0.01),
    };
  },
  // 基期量精算 = 现期量 / (1 + r)，保留 1 位小数
  baseQtyExact: () => {
    const current = round1(rand(1000, 99999) / 10);
    const rPct = round1(rand(5, 300) / 10);
    const base = current / (1 + rPct / 100);
    return {
      prompt: `现期 ${current}，同比增长 ${rPct}%，基期 =（保留 1 位小数）`,
      answer: round1(base),
      tolerance: 0.3,
    };
  },
  // 增长量 = 现期 × r / (1 + r)
  growthAmt: () => {
    const current = round1(rand(1000, 99999) / 10);
    const rPct = round1(rand(5, 400) / 10);
    const g = (current * (rPct / 100)) / (1 + rPct / 100);
    return {
      prompt: `现期 ${current}，同比增长 ${rPct}%，增长量 =（保留 1 位小数）`,
      answer: round1(g),
      tolerance: 0.3,
    };
  },
  // 增长率 = (现期 - 基期) / 基期
  growthRate: () => {
    const base = rand(500, 9999);
    const curr = Math.round(base * (1 + rand(-30, 60) / 100));
    const r = ((curr - base) / base) * 100;
    return {
      prompt: `基期 ${base}，现期 ${curr}，增长率 ≈ ?%（保留 1 位小数）`,
      answer: round1(r),
      tolerance: 0.15,
    };
  },
  // 基期差：资料实战包装（进出口/产值差额的两年变化）
  baseDiff: () => {
    const a = rand(500, 9999);
    const b = rand(500, 9999);
    const aCurr = Math.round(a * (1 + rand(-20, 50) / 100));
    const bCurr = Math.round(b * (1 + rand(-20, 50) / 100));
    const diff = (aCurr - bCurr) - (a - b);
    const y0 = rand(2020, 2024);
    return {
      prompt: `${y0} 年甲进口 ${a}、乙出口 ${b}；${y0 + 1} 年甲进口 ${aCurr}、乙出口 ${bCurr}。甲减乙的差额比上年增加多少？`,
      answer: diff,
    };
  },
  // 乘积增长率 = r1 + r2 + r1·r2 / 100
  prodGrowth: () => {
    const r1 = round1(rand(10, 300) / 10);
    const r2 = round1(rand(10, 300) / 10);
    const r = r1 + r2 + (r1 * r2) / 100;
    return {
      prompt: `A 增长 ${r1}%，B 增长 ${r2}%，则 A×B 增长 ≈ ?%（保留 1 位小数）`,
      answer: round1(r),
      tolerance: 0.15,
    };
  },
  // 除式增长率（两率相除）= (r1 - r2) / (1 + r2)
  divGrowth: () => {
    const r1 = round1(rand(10, 300) / 10);
    const r2 = round1(rand(10, 300) / 10);
    const r = ((r1 - r2) / (1 + r2 / 100));
    return {
      prompt: `A 增长 ${r1}%，B 增长 ${r2}%，则 A/B 增长 ≈ ?%（保留 1 位小数）`,
      answer: round1(r),
      tolerance: 0.25,
    };
  },
  // 平均数增长率 = (r_总 - r_个) / (1 + r_个)
  avgGrowth: () => {
    const rTot = round1(rand(30, 300) / 10);
    const rItem = round1(rand(10, 200) / 10);
    const r = (rTot - rItem) / (1 + rItem / 100);
    return {
      prompt: `总量增长 ${rTot}%，个体数增长 ${rItem}%，则平均数增长 ≈ ?%（保留 1 位小数）`,
      answer: round1(r),
      tolerance: 0.25,
    };
  },
  // 基期比重 = 现期比重 × (1 + r总) / (1 + r部)
  baseRatio: () => {
    const ratioNow = round1(rand(100, 800) / 10); // 现期比重 %
    const rPart = round1(rand(10, 300) / 10);
    const rTot = round1(rand(10, 300) / 10);
    const baseR = ratioNow * (1 + rTot / 100) / (1 + rPart / 100);
    return {
      prompt: `现期部分占 ${ratioNow}%，部分增长 ${rPart}%，整体增长 ${rTot}%，基期占比 ≈ ?%（保留 1 位小数）`,
      answer: round1(baseR),
      tolerance: 0.3,
    };
  },
  // 两期比重差 = 现期比重 × (r部 - r总) / (1 + r部)
  ratioDiff: () => {
    const ratioNow = round1(rand(100, 800) / 10);
    const rPart = round1(rand(10, 300) / 10);
    const rTot = round1(rand(10, 300) / 10);
    const diff = ratioNow * ((rPart - rTot) / 100) / (1 + rPart / 100);
    return {
      prompt: `现期部分占 ${ratioNow}%，部分增长 ${rPart}%，整体增长 ${rTot}%，现期比重 − 基期比重 ≈ ?（百分点，保留 2 位小数）`,
      answer: round2(diff),
      tolerance: 0.12,
    };
  },
  // 年均增长率：资料年份口径 + 总增速/年数略下调的近似口诀
  annualGrowth: () => {
    const years = rand(2, 5);
    const r0 = rand(10, 80) / 100;
    const base = 100;
    const end = round2(base * Math.pow(1 + r0, years));
    const ans = Math.pow(end / base, 1 / years) - 1;
    const y0 = rand(2018, 2022);
    const totalPct = round1(end - base);
    return {
      prompt:
        `${y0} 年末某指标为 ${base}，${y0 + years} 年末为 ${end}（间隔 ${years} 年）。` +
        `年均增长率 ≈ ?%（保留 1 位小数；口诀：总增速约 ${totalPct}%，${years} 年年均略低于 ${totalPct}/${years}）`,
      answer: round1(ans * 100),
      tolerance: 0.3,
    };
  },
  // 拉动增长率 = 部分增长量 / 整体基期
  pullGrowth: () => {
    const partBase = rand(100, 5000);
    const partCurr = Math.round(partBase * (1 + rand(10, 60) / 100));
    const totBase = rand(partBase * 3, partBase * 10);
    const pull = ((partCurr - partBase) / totBase) * 100;
    return {
      prompt: `部分基期 ${partBase}，现期 ${partCurr}，整体基期 ${totBase}，部分拉动整体 ≈ ?%（保留 2 位小数）`,
      answer: round2(pull),
      tolerance: 0.1,
    };
  },
  // 贡献率 = 部分增长量 / 整体增长量
  contribute: () => {
    const partG = rand(100, 2000);
    const totG = rand(partG + 100, partG * 5);
    const c = (partG / totG) * 100;
    return {
      prompt: `部分增长量 ${partG}，整体增长量 ${totG}，贡献率 ≈ ?%（保留 1 位小数）`,
      answer: round1(c),
      tolerance: 0.2,
    };
  },
  // 混合增长率：按基期量加权（资料口径，不是现期份额）
  mixedGrowth: () => {
    const mode = pick(['share', 'qty']);
    const r1 = round1(rand(10, 200) / 10);
    const r2 = round1(rand(10, 200) / 10);
    if (mode === 'qty') {
      const baseA = rand(200, 900) * 10;
      const baseB = rand(200, 900) * 10;
      const r = (baseA * r1 + baseB * r2) / (baseA + baseB);
      return {
        prompt:
          `部分 A 基期 ${baseA}、增速 ${r1}%；部分 B 基期 ${baseB}、增速 ${r2}%。` +
          `总体增速（按基期量加权）≈ ?%（保留 1 位小数）`,
        answer: round1(r),
        tolerance: 0.2,
      };
    }
    const wA = rand(20, 80);
    const wB = 100 - wA;
    const r = (wA * r1 + wB * r2) / 100;
    return {
      prompt:
        `A、B 基期量分别占总量 ${wA}%、${wB}%，增速分别为 ${r1}%、${r2}%。` +
        `总体增速（按基期量加权）≈ ?%（保留 1 位小数）`,
      answer: round1(r),
      tolerance: 0.2,
    };
  },
  // 倍数关系辨析：A=300, B=100 → A 是 B 的 3 倍 / A 比 B 多 2 倍
  // 题目随机问"是几倍"或"多几倍"，考查辨析
  multipleOf: () => {
    const small = rand(50, 500);
    const k = rand(2, 9);
    const big = small * k;
    const mode = pick(['是几倍', '多几倍']);
    return {
      prompt: `${big} ${mode} ${small}？`,
      answer: mode === '是几倍' ? k : k - 1,
    };
  },
  // 百分点辨析：从 a% 涨到 b%，是涨了 (b-a) 个百分点；相对涨幅 = (b-a)/a 这是百分比
  // 这道题考"是百分点还是百分比"
  percentagePoint: () => {
    const a = round1(rand(20, 200) / 10);
    const delta = round1(rand(10, 80) / 10);
    const b = round1(a + delta);
    const mode = pick(['百分点', '百分比']);
    let answer, prompt;
    if (mode === '百分点') {
      answer = round1(b - a);
      prompt = `某指标从 ${a}% 上升到 ${b}%，涨了几个百分点？（保留 1 位小数）`;
    } else {
      answer = round1(((b - a) / a) * 100);
      prompt = `某指标从 ${a}% 上升到 ${b}%，相对涨幅 ≈ ?%（保留 1 位小数）`;
    }
    return { prompt, answer, tolerance: 0.15 };
  },
  // ======================================================================
  // 补数与滚加（speedOps）—— 行测实战心算路径
  // ======================================================================
  // 100 以内补数闪电：给 X∈[11,99]，答 100−X
  complement100: () => {
    const x = rand(11, 99);
    return {
      prompt: `${x} 的百补数（100 − ${x}）=`,
      answer: 100 - x,
    };
  },
  // 三位数凑整多减加回：强制产生退位感的减法，解析给补数路径
  subComplement3: () => {
    // 被减数；减数凑到「整百」后需加回补数
    const minuend = rand(320, 980);
    // 减数取「个位≥5 或 十位偏大」的三位数，且 < 被减数
    let subtrahend;
    let rounded;
    let complement;
    do {
      const hundreds = rand(1, Math.floor((minuend - 30) / 100));
      const tens = rand(5, 9);
      const ones = rand(5, 9);
      subtrahend = hundreds * 100 + tens * 10 + ones;
      rounded = Math.ceil(subtrahend / 100) * 100; // 向上凑整百
      complement = rounded - subtrahend; // 多减了就要加回
    } while (subtrahend >= minuend || complement === 0 || rounded - minuend > 200);

    const answer = minuend - subtrahend;
    // 路径：A − B = A − round(B) + (round(B)−B)
    const path = `${minuend} − ${rounded} + ${complement} = ${answer}`;
    return {
      prompt: `${minuend} − ${subtrahend} =`,
      answer,
      displayAnswer: () => `${answer}（凑整：${path}）`,
      hint: `凑整：${path}`,
    };
  },
  // 高位滚加：2~3 个三位数，提示从高位往低位加；答案正常读数输入即可
  rollingAdd3: () => {
    const n = pick([2, 3]);
    const nums = Array.from({ length: n }, () => rand(108, 897));
    return {
      prompt: `${nums.join(' + ')} =（高位→低位滚加）`,
      answer: nums.reduce((a, b) => a + b, 0),
    };
  },

  // ======================================================================
  // 资料分析·实战秒杀定性（dataKill）
  // 选项一律回填 1~4；对错看 answer 数字
  // ======================================================================
  // 增量比重 vs 现期比重：结论只看 a ? b
  growthShareEst: () => {
    const share = round1(rand(80, 750) / 10); // 现期比重 %
    let a = round1(rand(5, 350) / 10);
    let b = round1(rand(5, 350) / 10);
    // 偶尔相等，多数不相等
    if (rand(1, 10) === 1) b = a;
    else if (Math.abs(a - b) < 0.5) b = round1(a + pick([1.5, -1.5, 2.2, -2.2]));

    let rel; // 1更大 2更小 3相等
    if (a > b) rel = 1;
    else if (a < b) rel = 2;
    else rel = 3;

    const labels = ['更大', '更小', '相等', '无法判定'];
    return {
      prompt:
        `现期比重 ${share}%，部分增速 a=${a}%，整体增速 b=${b}%\n` +
        `增量比重 ΔA/ΔB 相对现期比重？\n` +
        `1)更大  2)更小  3)相等  4)无法判定`,
      answer: rel,
      displayAnswer: () =>
        `${rel}（${labels[rel - 1]}；口诀：a>b 则增量比重更大，a<b 更小，a=b 相等）`,
    };
  },
  // 两期比重差：升降看 a?b；|差| 必然 < |a−b| 个百分点
  twoPeriodRatioDiff: () => {
    let a = round1(rand(20, 400) / 10);
    let b = round1(rand(20, 400) / 10);
    if (Math.abs(a - b) < 1) b = round1(a + pick([2, -2, 3.5, -3.5]));
    const gap = round1(Math.abs(a - b));
    const rise = a > b;
    const correctText = rise
      ? `上升，且差值 < ${gap} 个百分点`
      : `下降，且差值 < ${gap} 个百分点`;
    const options = shuffle([
      `上升，且差值 < ${gap} 个百分点`,
      `上升，且差值可能 ≥ ${gap} 个百分点`,
      `下降，且差值 < ${gap} 个百分点`,
      `下降，且差值可能 ≥ ${gap} 个百分点`,
    ]);
    const answer = options.indexOf(correctText) + 1;
    return {
      prompt:
        `部分增速 a=${a}%，整体增速 b=${b}%\n` +
        `两期比重差（现期−基期）如何判定？\n` +
        options.map((t, i) => `${i + 1})${t}`).join('  '),
      answer,
      displayAnswer: () =>
        `${answer}（${correctText}；升降看 a?b，|差| 必然 < |a−b|=${gap} 个百分点）`,
    };
  },
  // 混合增长率线段法：部分 A 增速相对整体，定性另一部分 B
  mixtureRateEstimate: () => {
    const total = rand(200, 900) * 10; // 总量
    const shareA = rand(25, 75); // A 占总量 %
    const amtA = Math.round((total * shareA) / 100);
    const amtB = total - amtA;
    const r = round1(rand(20, 250) / 10); // 整体增速
    // A 增速刻意偏离整体，便于定性
    const delta = round1(pick([2, 3, 4, 5, 6, 8, 10]) * pick([1, -1]));
    const a = round1(Math.max(0.5, r + delta));
    // 线段法：A 在 r 一侧，则 B 必在另一侧
    let relB; // 1 B>r  2 B<r  3 B=r  4 无法判定
    if (a > r) relB = 2;
    else if (a < r) relB = 1;
    else relB = 3;

    // 精确 b 供解析（不要求学员算出）
    const bExact = round1((r * total - a * amtA) / amtB);

    const labels = ['大于整体', '小于整体', '等于整体', '无法判定'];
    return {
      prompt:
        `总量 ${total}（增速 ${r}%），其中 A=${amtA}（增速 ${a}%），其余为 B\n` +
        `B 的增速相对整体？\n` +
        `1)大于整体  2)小于整体  3)等于整体  4)无法判定`,
      answer: relB,
      displayAnswer: () =>
        `${relB}（${labels[relB - 1]}；线段法：A 在整体${a > r ? '上方' : a < r ? '下方' : '重合'}，则 B 在另一侧。B≈${bExact}%）`,
    };
  },
  ...READ_SPOT_GENERATORS,

  // 百化分双向互译（百分数 → 分数 & 分数 → 百分数 随机混合）
  baihuafenMix: () => (Math.random() < 0.5 ? generators.pctToFrac() : generators.fracToPct()),

  // ======================================================================
  // 广东省考资料分析实战四选项专项（2026 升级版）
  // 统一返回 { prompt, choices: [4], answer: 1..4, displayAnswer, explain, badge }
  // ======================================================================

  // 1. 审题防呆闪电判：多几倍减1 / 降幅扩大收窄反推 / 双分母骨架 / 累计与跨年口径 / 量级与术语
  trapGuard: () => {
    const mode = pick(['multiMinus1', 'reverseRate', 'doubleDen', 'periodCaliber', 'unitTerm']);

    if (mode === 'multiMinus1') {
      const k = pick([1.8, 2.2, 2.5, 2.8, 3.3, 3.5, 4.2, 4.6]);
      const b = rand(140, 680);
      const a = Math.round(b * k);
      const askMore = Math.random() < 0.72; // 重点抽打“多/增长几倍”
      const askPhrase = askMore ? pick(['比乙多约多少倍', '比乙增长了约多少倍']) : '约是乙的多少倍';
      const ansVal = askMore ? round1(k - 1) : k;
      const candSet = new Set([ansVal, askMore ? k : round1(k - 1)]);
      const extras = [round1(k + 0.6), round1(k - 0.5), round1(k + 1), round1(k - 1.4), round1(k + 0.4)];
      for (const v of extras) {
        if (candSet.size >= 4) break;
        if (v > 0.2 && !candSet.has(v)) candSet.add(v);
      }
      const sorted = [...candSet].sort((x, y) => x - y);
      const choices = sorted.map((v) => `${v.toFixed(1)} 倍`);
      const correctText = `${ansVal.toFixed(1)} 倍`;
      return makeChoiceQ({
        badge: '审题防呆 · 倍数陷阱',
        prompt: `已知甲为 ${a}，乙为 ${b}，则甲${askPhrase}？`,
        choices,
        correctText,
        keepOrder: true,
        explain: askMore
          ? `现期倍数 ${a} ÷ ${b} ≈ ${k.toFixed(1)} 倍；问“多/增长几倍”必须减 1 → ${k.toFixed(1)} − 1 = ${ansVal.toFixed(1)} 倍`
          : `问“是几倍”直接相除不减 1：${a} ÷ ${b} ≈ ${k.toFixed(1)} 倍`,
      });
    }

    if (mode === 'reverseRate') {
      const sub = pick(['dropNarrow', 'dropWiden', 'riseUp', 'riseDown']);
      const cur = round1(rand(65, 240) / 10); // 6.5% ~ 24.0%
      const delta = round1(rand(12, Math.min(48, Math.floor((cur - 2) * 10))) / 10);
      const sumVal = round1(cur + delta);
      const diffVal = round1(cur - delta);
      if (sub === 'dropNarrow') {
        const correctText = `下降 ${sumVal.toFixed(1)}%`;
        return makeChoiceQ({
          badge: '审题防呆 · 降幅反推',
          prompt: `前三季度某行业营收同比下降 ${cur.toFixed(1)}%，降幅较上半年收窄 ${delta.toFixed(1)} 个百分点，则上半年同比变化为？`,
          choices: [`下降 ${diffVal.toFixed(1)}%`, `下降 ${sumVal.toFixed(1)}%`, `增长 ${diffVal.toFixed(1)}%`, `增长 ${sumVal.toFixed(1)}%`],
          correctText,
          keepOrder: true,
          explain: `降幅收窄 = 现在降得比原来少 → 原来降得更多 → 做加法：${cur.toFixed(1)}% + ${delta.toFixed(1)}% = 下降 ${sumVal.toFixed(1)}%`,
        });
      }
      if (sub === 'dropWiden') {
        const correctText = `下降 ${diffVal.toFixed(1)}%`;
        return makeChoiceQ({
          badge: '审题防呆 · 降幅反推',
          prompt: `前三季度某地区工业增加值同比下降 ${cur.toFixed(1)}%，降幅较上半年扩大 ${delta.toFixed(1)} 个百分点，则上半年同比变化为？`,
          choices: [`下降 ${diffVal.toFixed(1)}%`, `下降 ${sumVal.toFixed(1)}%`, `增长 ${diffVal.toFixed(1)}%`, `增长 ${sumVal.toFixed(1)}%`],
          correctText,
          keepOrder: true,
          explain: `降幅扩大 = 现在降得比原来多 → 原来降得更少 → 做减法：${cur.toFixed(1)}% − ${delta.toFixed(1)}% = 下降 ${diffVal.toFixed(1)}%`,
        });
      }
      if (sub === 'riseUp') {
        const correctText = `增长 ${diffVal.toFixed(1)}%`;
        return makeChoiceQ({
          badge: '审题防呆 · 增速反推',
          prompt: `2024年前三季度某市出口同比增长 ${cur.toFixed(1)}%，增速较上半年提高 ${delta.toFixed(1)} 个百分点，则上半年同比增速为？`,
          choices: [`增长 ${diffVal.toFixed(1)}%`, `增长 ${sumVal.toFixed(1)}%`, `下降 ${diffVal.toFixed(1)}%`, `下降 ${sumVal.toFixed(1)}%`],
          correctText,
          keepOrder: true,
          explain: `增速提高 = 现在涨得更快 → 原来涨得更慢 → 做减法：${cur.toFixed(1)}% − ${delta.toFixed(1)}% = 增长 ${diffVal.toFixed(1)}%`,
        });
      }
      const correctText = `增长 ${sumVal.toFixed(1)}%`;
      return makeChoiceQ({
        badge: '审题防呆 · 增速反推',
        prompt: `2024年前三季度某省投资同比增长 ${cur.toFixed(1)}%，增速较上半年回落 ${delta.toFixed(1)} 个百分点，则上半年同比增速为？`,
        choices: [`增长 ${diffVal.toFixed(1)}%`, `增长 ${sumVal.toFixed(1)}%`, `下降 ${diffVal.toFixed(1)}%`, `下降 ${sumVal.toFixed(1)}%`],
        correctText,
        keepOrder: true,
        explain: `增速回落 = 现在涨得比原来慢 → 原来涨得更快 → 做加法：${cur.toFixed(1)}% + ${delta.toFixed(1)}% = 增长 ${sumVal.toFixed(1)}%`,
      });
    }

    if (mode === 'doubleDen') {
      const scenes = [
        { span: '前三季度', spanN: 3, spanUnit: '季度', group: '4 个省市', groupN: 4, item: '每省市每季度' },
        { span: '上半年', spanN: 6, spanUnit: '个月', group: '5 个园区', groupN: 5, item: '每园区每月' },
        { span: '全年', spanN: 12, spanUnit: '个月', group: '3 个地市', groupN: 3, item: '每地市每月' },
        { span: '一季度', spanN: 3, spanUnit: '个月', group: '8 家企业', groupN: 8, item: '每家企业每月' },
        { span: '上半年', spanN: 2, spanUnit: '季度', group: '6 个县区', groupN: 6, item: '每县区每季度' },
      ];
      const sc = pick(scenes);
      const val = rand(1800, 7600);
      const r = round1(rand(60, 180) / 10);
      const askBase = Math.random() < 0.7;
      const prod = sc.spanN * sc.groupN;
      if (askBase) {
        const correctText = `${val} ÷ (1 + ${r}%) ÷ (${sc.groupN} × ${sc.spanN})`;
        return makeChoiceQ({
          badge: '审题防呆 · 双分母骨架',
          prompt: `2024年${sc.span}，某区域 ${sc.group} 合计营收 ${val} 亿元（同比增长 ${r}%）。求 2023 年${sc.span}平均${sc.item}营收，正确列式骨架是？`,
          choices: [
            correctText,
            `${val} ÷ (1 + ${r}%) ÷ ${sc.groupN}`,
            `${val} ÷ (1 + ${r}%) ÷ ${sc.spanN}`,
            `${val} ÷ (${sc.groupN} × ${sc.spanN})`,
          ],
          correctText,
          explain: `两个“每”必须锁死双分母 ÷ (${sc.groupN} × ${sc.spanN}) = ÷ ${prod}，且问上年须同步除 (1 + ${r}%)`,
        });
      }
      const correctText = `${val} ÷ (${sc.groupN} × ${sc.spanN})`;
      return makeChoiceQ({
        badge: '审题防呆 · 双分母骨架',
        prompt: `2024年${sc.span}，某区域 ${sc.group} 合计营收 ${val} 亿元（同比增长 ${r}%）。求 2024 年${sc.span}平均${sc.item}营收，正确列式骨架是？`,
        choices: [
          correctText,
          `${val} ÷ ${sc.groupN}`,
          `${val} ÷ ${sc.spanN}`,
          `${val} ÷ (1 + ${r}%) ÷ (${sc.groupN} × ${sc.spanN})`,
        ],
        correctText,
        explain: `问当年现期不用除 (1+r)，但两个“每”缺一不可，分母必须是 ${sc.groupN} × ${sc.spanN} = ${prod}`,
      });
    }

    if (mode === 'periodCaliber') {
      const sub = pick(['monthFromYtd', 'gapBase', 'stockToNew']);
      if (sub === 'monthFromYtd') {
        const m10 = rand(2100, 4800);
        const add = rand(220, 680);
        const m11 = m10 + add;
        const correctText = `${m11} − ${m10} = ${add}`;
        return makeChoiceQ({
          badge: '审题防呆 · 累计与当月',
          prompt: `已知 1—11 月累计产值 ${m11} 亿元，1—10 月累计产值 ${m10} 亿元，则 11 月当月产值列式应为？`,
          choices: [correctText, `${m11} ÷ 11`, `(${m11} − ${m10}) ÷ 11`, `${m10} ÷ 10`],
          correctText,
          explain: `当月值 = 本月累计 − 上月累计，绝不能拿累计值直接除以月份数`,
        });
      }
      if (sub === 'gapBase') {
        const val = rand(3200, 8900);
        const r1 = round1(rand(50, 180) / 10);
        const r2 = round1(rand(50, 180) / 10);
        const correctText = `${val} ÷ (1 + ${r1}% + ${r2}% + ${r1}%×${r2}%)`;
        return makeChoiceQ({
          badge: '审题防呆 · 隔年基期',
          prompt: `2024年某指标为 ${val} 亿元，2024 年同比增 ${r1}%，2023 年同比增 ${r2}%，求 2022 年该指标最省心的列式是？`,
          choices: [
            correctText,
            `${val} ÷ (1 + ${r1}% + ${r2}%)`,
            `${val} ÷ (1 + ${r1}%)`,
            `${val} × (1 − ${r1}% − ${r2}%)`,
          ],
          correctText,
          explain: `先合成隔年增速 R = r1 + r2 + r1×r2，再做一次基期除法；漏掉 r1×r2 是常见陷阱`,
        });
      }
      const prev = rand(80, 180);
      const add = rand(18, 55);
      const cur = prev + add;
      const correctText = `${cur} − ${prev} = ${add} 万个`;
      return makeChoiceQ({
        badge: '审题防呆 · 存量与增量',
        prompt: `截至 2024 年末累计建成充电桩 ${cur} 万个，截至 2023 年末累计建成 ${prev} 万个，则 2024 年当年新建多少？`,
        choices: [correctText, `${cur} 万个`, `${cur} ÷ 12 万个`, `${cur} + ${prev} 万个`],
        correctText,
        explain: `“截至某年末累计建成”是时点存量，当年新建量 = 年末存量 − 上年末存量`,
      });
    }

    // mode === 'unitTerm'
    const sub = pick(['surplusBase', 'yiDivWan', 'pctVsPp']);
    if (sub === 'surplusBase') {
      const cur = rand(12000, 32000);
      const drop = rand(2100, 6800);
      const correctText = `${cur} + ${drop} = ${cur + drop} 亿元`;
      return makeChoiceQ({
        badge: '审题防呆 · 增减方向',
        prompt: `2024年贸易顺差 ${cur} 亿元，比上年减少 ${drop} 亿元，则 2023 年贸易顺差为？`,
        choices: [correctText, `${cur} − ${drop} = ${cur - drop} 亿元`, `${cur} ÷ (1 − ${round1((drop / cur) * 100)}%)`, `${drop} 亿元`],
        correctText,
        explain: `现期比上年“减少”了 ${drop}，说明上年基期更大 → 基期 = 现期 + 减少量`,
      });
    }
    if (sub === 'yiDivWan') {
      const unitVal = rand(11, 48) * 1000 + rand(1, 9) * 100; // e.g. 12900 元/人
      const popWan = round1(rand(350, 960) / 10); // 35.0 ~ 96.0 万人
      const totYi = round1((unitVal * popWan) / 10000); // 亿元
      const exact = Math.round((totYi * 10000) / popWan);
      const exactStr = `${exact} 元/人`;
      return makeChoiceQ({
        badge: '审题防呆 · 亿万量级',
        prompt: `某市总营收 ${totYi} 亿元，从业人员 ${popWan} 万人，则人均营收的正确量级约是？`,
        choices: [
          `${Math.round(exact / 100)} 元/人`,
          `${Math.round(exact / 10)} 元/人`,
          exactStr,
          `${exact * 10} 元/人`,
        ],
        correctText: exactStr,
        keepOrder: true,
        explain: `1 亿 ÷ 1 万 = 1 万元，${totYi} ÷ ${popWan} ≈ ${(totYi / popWan).toFixed(2)} 万元/人 ≈ ${exact} 元/人`,
      });
    }
    const a = pick([8, 10, 12, 16, 20, 25]);
    const step = pick([2, 4, 5]);
    const b = a + step;
    const askPp = Math.random() < 0.5;
    const relPct = round1((step / a) * 100);
    if (askPp) {
      const correctText = `上升 ${step} 个百分点`;
      return makeChoiceQ({
        badge: '审题防呆 · 百分点',
        prompt: `某项比重由 ${a}% 上升至 ${b}%，表述正确的是？`,
        choices: [correctText, `上升 ${relPct}%`, `上升 ${step}%`, `上升 ${relPct} 个百分点`],
        correctText,
        explain: `两个百分数直接做差得到的是“百分点”（${b} − ${a} = ${step} 个百分点），不是百分比`,
      });
    }
    const correctText = `${relPct}%`;
    const cand = new Set([relPct, step, round1((step / b) * 100), b, round1(relPct + 10), round1(relPct / 2)]);
    const pctOpts = [...cand].slice(0, 4).sort((x, y) => x - y).map((v) => `${v}%`);
    return makeChoiceQ({
      badge: '审题防呆 · 相对涨幅',
      prompt: `某项率从 ${a}% 升到 ${b}%，其相对涨幅（增长率）是？`,
      choices: pctOpts,
      correctText,
      keepOrder: true,
      explain: `相对涨幅 = (${b} − ${a}) ÷ ${a} = ${step} ÷ ${a} = ${relPct}%，注意分母是基期 ${a}`,
    });
  },

  // 2. 秒杀定性综合（统一四选项结构：两期比重差 + 混合增速线段 + 增量比重）
  qualitativeKill: () => {
    const mode = pick(['twoPeriod', 'mixSide', 'mixBias', 'growthShare']);

    if (mode === 'twoPeriod') {
      const a = round1(rand(25, 360) / 10);
      let b = round1(rand(25, 360) / 10);
      if (Math.abs(a - b) < 1.2) b = round1(a + pick([2.4, -2.4, 3.8, -3.8]));
      const gap = round1(Math.abs(a - b));
      const rise = a > b;
      const correctText = rise ? `上升，且差值 < ${gap} 个百分点` : `下降，且差值 < ${gap} 个百分点`;
      return makeChoiceQ({
        badge: '定性秒杀 · 两期比重差',
        prompt: `部分增速 a = ${a}%，整体增速 b = ${b}%，两期比重差（现期 − 基期）如何判定？`,
        choices: [
          `上升，且差值 < ${gap} 个百分点`,
          `上升，且差值 ≥ ${gap} 个百分点`,
          `下降，且差值 < ${gap} 个百分点`,
          `下降，且差值 ≥ ${gap} 个百分点`,
        ],
        correctText,
        explain: `升降只看 a 与 b：a ${rise ? '>' : '<'} b 故比重${rise ? '上升' : '下降'}；且 |差值| 必小于 |a − b| = ${gap} 个百分点`,
      });
    }

    if (mode === 'mixSide') {
      const total = rand(240, 860) * 10;
      const shareA = rand(28, 72);
      const amtA = Math.round((total * shareA) / 100);
      const r = round1(rand(30, 220) / 10);
      const delta = round1(pick([2.2, 3.5, 4.8, 6.2, 8.4]) * pick([1, -1]));
      const a = round1(Math.max(0.8, r + delta));
      const bMore = a < r;
      const amtB = total - amtA;
      const bApprox = round1((r * total - a * amtA) / amtB);
      const correctText = bMore ? `大于 ${r}%` : `小于 ${r}%`;
      return makeChoiceQ({
        badge: '定性秒杀 · 混合增速',
        prompt: `总量 ${total}（增速 ${r}%），由 A、B 两部分组成，其中 A = ${amtA}（增速 ${a}%），则 B 的增速一定？`,
        choices: [`大于 ${r}%`, `小于 ${r}%`, `等于 ${r}%`, `介于 ${Math.min(a, r)}% 与 ${Math.max(a, r)}% 之间`],
        correctText,
        explain: `混合居中原则：A 增速（${a}%）在整体（${r}%）${a > r ? '上方' : '下方'}，则 B 必在另一侧（实算约 ${bApprox}%）`,
      });
    }

    if (mode === 'mixBias') {
      const r1 = round1(rand(40, 120) / 10);
      const r2 = round1(r1 + pick([6, 8, 10, 12]));
      const mid = round1((r1 + r2) / 2);
      const bigFirst = Math.random() < 0.5;
      const baseA = bigFirst ? rand(550, 900) : rand(180, 360);
      const baseB = bigFirst ? rand(180, 360) : rand(550, 900);
      const correctText = bigFirst ? `介于 ${r1}% 与 ${mid}% 之间` : `介于 ${mid}% 与 ${r2}% 之间`;
      return makeChoiceQ({
        badge: '定性秒杀 · 混合偏向',
        prompt: `整体由 A、B 组成：A 基期 ${baseA}（增速 ${r1}%），B 基期 ${baseB}（增速 ${r2}%），则整体增速位于哪一区间？`,
        choices: [
          `小于 ${r1}%`,
          `介于 ${r1}% 与 ${mid}% 之间`,
          `介于 ${mid}% 与 ${r2}% 之间`,
          `大于 ${r2}%`,
        ],
        correctText,
        keepOrder: true,
        explain: `两率中点为 ${mid}%，${bigFirst ? 'A' : 'B'} 基期更大，整体增速居中且偏向基期大的一侧 → ${correctText}`,
      });
    }

    const share = round1(rand(120, 680) / 10);
    const a = round1(rand(30, 300) / 10);
    let b = round1(rand(30, 300) / 10);
    if (Math.abs(a - b) < 1) b = round1(a + pick([2.1, -2.1, 3.4, -3.4]));
    const correctText = a > b ? `大于 ${share}%` : `小于 ${share}%`;
    return makeChoiceQ({
      badge: '定性秒杀 · 增量比重',
      prompt: `某部分现期占比 ${share}%，部分增速 a = ${a}%，整体增速 b = ${b}%（均为正增长），则增量比重（部分增量 ÷ 整体增量）与现期比重相比？`,
      choices: [`大于 ${share}%`, `小于 ${share}%`, `等于 ${share}%`, '无法判定'],
      correctText,
      explain: `正增长下，增量比重 = 现期比重 × [a/(1+a)] ÷ [b/(1+b)]；因 a ${a > b ? '>' : '<'} b，故增量比重${a > b ? '大于' : '小于'}现期比重`,
    });
  },

  // 3. 估商代入与拆分：近距除法四选项，专练“拿中间界线反乘分母”与“基准数拆分”
  quotientSub: () => {
    const mode = pick(['pctClose', 'pctClose', 'pctClose', 'unitClose', 'order10']);

    if (mode === 'pctClose') {
      const den = rand(3200, 18500);
      const truePct = round1(rand(185, 845) / 10); // 18.5% ~ 84.5%
      const num = Math.round((den * truePct) / 100);
      const exact = (num / den) * 100;
      const step = round1(Math.max(1.2, exact * (rand(34, 46) / 1000))); // 相邻差 3.4%~4.6%
      const pos = rand(0, 3);
      const vals = [0, 1, 2, 3].map((i) => round1(exact + (i - pos) * step));
      const choices = vals.map((v) => `${v.toFixed(1)}%`);
      const correctText = `${vals[pos].toFixed(1)}%`;
      const neighbor = pos < 3 ? vals[pos + 1] : vals[pos - 1];
      const mid = round1((vals[pos] + neighbor) / 2);
      const prod = Math.round((den * mid) / 100);
      const cmp = num > prod ? '>' : '<';
      return makeChoiceQ({
        badge: '估商代入 · 近距比重',
        prompt: `${num} ÷ ${den} ≈ ?`,
        choices,
        correctText,
        keepOrder: true,
        explain: `相邻选项约差 ${step.toFixed(1)} 个百分点（禁用截两位）；拿界线 ${mid.toFixed(1)}% 反乘：${den} × ${mid.toFixed(1)}% ≈ ${prod}，分子 ${num} ${cmp} ${prod} → 精确约 ${exact.toFixed(2)}%，选 ${correctText}`,
      });
    }

    if (mode === 'unitClose') {
      const den = rand(115, 890);
      const q = round2(rand(120, 680) / 100); // 1.20 ~ 6.80
      const num = round1(den * q);
      const exact = num / den;
      const step = round2(Math.max(0.05, exact * (rand(36, 52) / 1000)));
      const pos = rand(0, 3);
      const vals = [0, 1, 2, 3].map((i) => round2(exact + (i - pos) * step));
      const choices = vals.map((v) => v.toFixed(2));
      const correctText = vals[pos].toFixed(2);
      const neighbor = pos < 3 ? vals[pos + 1] : vals[pos - 1];
      const mid = round2((vals[pos] + neighbor) / 2);
      const prod = round1(den * mid);
      const cmp = num > prod ? '>' : '<';
      return makeChoiceQ({
        badge: '估商代入 · 反向乘法',
        prompt: `${num} ÷ ${den} ≈ ?`,
        choices,
        correctText,
        keepOrder: true,
        explain: `拿界线 ${mid.toFixed(2)} 反乘分母：${den} × ${mid.toFixed(2)} ≈ ${prod}，被除数 ${num} ${cmp} ${prod} → 精确约 ${exact.toFixed(3)}，选 ${correctText}`,
      });
    }

    // 10倍量级 + 近距混合（如 5.5 / 5.9 / 55 / 59）
    const den = rand(1120, 3850);
    const small = round1(rand(24, 82) / 10); // 2.4 ~ 8.2
    const isBig = Math.random() < 0.6;
    const delta = round1(Math.max(0.3, small * 0.075));
    const pairSmall = [small, round1(small + delta)];
    const pairBig = [round1(small * 10), round1((small + delta) * 10)];
    const pickHigh = Math.random() < 0.5;
    const target = isBig ? (pickHigh ? pairBig[1] : pairBig[0]) : (pickHigh ? pairSmall[1] : pairSmall[0]);
    const num = Math.round(den * target);
    const exact = num / den;
    const allVals = [pairSmall[0], pairSmall[1], pairBig[0], pairBig[1]];
    const choices = allVals.map((v) => `${v.toFixed(1)} 倍`);
    const correctText = `${target.toFixed(1)} 倍`;
    const otherSameOrder = isBig ? (pickHigh ? pairBig[0] : pairBig[1]) : (pickHigh ? pairSmall[0] : pairSmall[1]);
    const mid = round1((target + otherSameOrder) / 2);
    return makeChoiceQ({
      badge: '估商代入 · 量级与近距',
      prompt: `${num} 是 ${den} 的约多少倍？`,
      choices,
      correctText,
      keepOrder: true,
      explain: `先定量级排除一半（结果在 ${isBig ? '几十倍' : '几倍'}），再拿 ${mid.toFixed(1)} 反乘 ${den} 得 ${Math.round(den * mid)} 对比 ${num} → 精确 ${exact.toFixed(2)} 倍`,
    });
  },

  // 4. 分数比较（倍数法 / 差分法）
  fracCompare: () => {
    const askMax = Math.random() < 0.72;
    const baseRate = rand(65, 360) / 1000; // 6.5% ~ 36.0%
    const d1 = rand(3200, 9800);
    const n1 = Math.max(120, Math.round(d1 * baseRate));
    const r1 = n1 / d1;

    // 强对手：分母拉开 1.35~2.3 倍，比值只差 4%~10%，逼出倍数法/差分法
    const scale = Math.random() < 0.5 ? rand(135, 225) / 100 : rand(45, 72) / 100;
    const d2 = Math.max(1800, Math.round(d1 * scale));
    const gapFactor = askMax ? rand(900, 958) / 1000 : rand(1045, 1110) / 1000;
    const n2 = Math.max(80, Math.round(d2 * r1 * gapFactor));
    const r2 = n2 / d2;

    // 另外两个弱干扰项（一眼可排，贴近考场四选一）
    const makeWeak = (multMin, multMax) => {
      const d = rand(2400, 12500);
      const mult = rand(multMin, multMax) / 1000;
      const n = Math.max(60, Math.round(d * r1 * mult));
      return { n, d, r: n / d };
    };
    const w3 = askMax ? makeWeak(720, 840) : makeWeak(1180, 1340);
    const w4 = askMax ? makeWeak(640, 790) : makeWeak(1260, 1460);

    const items = [
      { n: n1, d: d1, r: r1 },
      { n: n2, d: d2, r: r2 },
      w3,
      w4,
    ];
    // 按真实值重新确定真正冠军和亚军，防止取整后顺序翻转
    const sortedByVal = [...items].sort((a, b) => (askMax ? b.r - a.r : a.r - b.r));
    const best = sortedByVal[0];
    const second = sortedByVal[1];
    const fmtF = (x) => `${x.n} / ${x.d}`;
    const choices = shuffle(items).map(fmtF);
    const correctText = fmtF(best);

    // 构造倍数法示范（明确写出大分子分数相对小分子分数的倍数，杜绝“前者/后者”歧义）
    const bigN = best.n >= second.n ? best : second;
    const smlN = bigN === best ? second : best;
    const nRatio = (bigN.n / smlN.n).toFixed(2);
    const dRatio = (bigN.d / smlN.d).toFixed(2);
    const biggerOne = Number(nRatio) > Number(dRatio) ? bigN : smlN;
    return makeChoiceQ({
      badge: '分数比较 · 倍数/差分',
      prompt: `以下四个分数中，数值${askMax ? '最大' : '最小'}的是？`,
      choices,
      correctText,
      keepOrder: true, // choices already shuffled
      explain: `核心对决 ${fmtF(best)}（${(best.r * 100).toFixed(2)}%）与 ${fmtF(second)}（${(second.r * 100).toFixed(2)}%）；倍数法看 ${fmtF(bigN)} 相对 ${fmtF(smlN)}：分子 ${nRatio} 倍 vs 分母 ${dRatio} 倍 → ${fmtF(biggerOne)} 更大`,
    });
  },

  // 5. 基期量（带四选项 + 误差分档）
  baseQtyChoice: () => {
    const isNeg = Math.random() < 0.25;
    const current = rand(1800, 9600);
    const rAbs = round1(rand(42, 320) / 10); // 4.2% ~ 32.0%
    const r = isNeg ? -rAbs : rAbs;
    const exact = current / (1 + r / 100);
    const tier = pick(['wide', 'mid', 'trap']);

    let vals;
    let badge;
    if (tier === 'wide') {
      badge = '基期量 · 宽松估算';
      vals = spreadAround(exact, rand(95, 130) / 1000, 0);
    } else if (tier === 'trap') {
      badge = '基期量 · 方向与防坑';
      const wrongDir = Math.round(current * (1 + r / 100)); // 乘反方向陷阱
      vals = spreadWithTrap(exact, wrongDir, rand(42, 62) / 1000, 0);
    } else {
      badge = '基期量 · 常规精度';
      vals = spreadAround(exact, rand(42, 58) / 1000, 0);
    }
    const ansNum = Math.round(exact);
    const choices = vals.map((v) => String(v));
    const correctText = String(ansNum);

    let tip;
    if (rAbs <= 10) {
      const approx = Math.round(current * (1 - r / 100));
      tip = `|r|≤10% 用化除为乘：${current} × (1 ${isNeg ? '+' : '−'} ${rAbs}%) ≈ ${approx}（真值略大，约 ${ansNum}）`;
    } else {
      const nExact = round1(100 / rAbs);
      const nInt = Math.max(2, Math.round(nExact));
      const stdPct = round1(100 / nInt);
      const rough = Math.round((current * nInt) / (isNeg ? nInt - 1 : nInt + 1));
      const bias =
        Math.abs(rAbs - stdPct) < 0.4
          ? ''
          : rAbs > stdPct
            ? (isNeg ? '，因降幅略大于 ' + stdPct + '% 须上调' : '，因增速略大于 ' + stdPct + '% 须下调')
            : (isNeg ? '，因降幅略小于 ' + stdPct + '% 须下调' : '，因增速略小于 ' + stdPct + '% 须上调');
      tip = `${rAbs}% ≈ 1/${nExact}（近 1/${nInt}=${stdPct}%），粗算 ${current} × ${nInt}/${isNeg ? nInt - 1 : nInt + 1} ≈ ${rough}${bias}`;
    }
    return makeChoiceQ({
      badge,
      prompt: `现期量 ${current}，同比${isNeg ? '下降' : '增长'} ${rAbs}%，基期量约为？`,
      choices,
      correctText,
      keepOrder: true,
      explain: `${tip}（精确 ${exact.toFixed(1)}）`,
    });
  },

  // 6. 增长量（带四选项 + 漏除 1+r 陷阱）
  growthAmtChoice: () => {
    const isNeg = Math.random() < 0.22;
    const current = rand(1200, 8800);
    const rAbs = round1(rand(45, 360) / 10);
    const r = isNeg ? -rAbs : rAbs;
    const exact = Math.abs((current * (r / 100)) / (1 + r / 100));
    const trapNoDiv = current * (rAbs / 100); // 漏除 1±r 陷阱
    const useTrap = rAbs >= 4.5 && rAbs <= 16 && Math.abs(trapNoDiv - exact) / exact >= 0.035;
    const decimals = exact < 100 ? 1 : 0;
    const ansVal = decimals === 1 ? round1(exact) : Math.round(exact);
    const trapVal = decimals === 1 ? round1(trapNoDiv) : Math.round(trapNoDiv);
    const vals = useTrap
      ? spreadWithTrap(exact, trapVal, rand(45, 75) / 1000, decimals)
      : spreadAround(exact, rand(55, 95) / 1000, decimals);
    const fmt = (v) => (decimals === 1 ? v.toFixed(1) : String(v));
    const choices = vals.map(fmt);
    const correctText = fmt(ansVal);
    const nExact = round1(100 / rAbs);
    const n = Math.max(2, Math.round(nExact));
    const stdPct = round1(100 / n);
    const den = isNeg ? n - 1 : n + 1;
    const bhfEst = (current / den).toFixed(decimals);
    const bias =
      Math.abs(rAbs - stdPct) < 0.35
        ? ''
        : rAbs > stdPct
          ? `，因 ${rAbs}% > ${stdPct}% 须上调`
          : `，因 ${rAbs}% < ${stdPct}% 须下调`;
    const trapNote = useTrap ? `；注意 ${fmt(trapVal)} 是漏除 (1${isNeg ? '−' : '+'}r) 的陷阱！` : '';
    return makeChoiceQ({
      badge: useTrap ? '增长量 · 防漏除陷阱' : '增长量 · 百化分直算',
      prompt: `现期量 ${current}，同比${isNeg ? '下降' : '增长'} ${rAbs}%，同比${isNeg ? '减少量' : '增长量'}约为？`,
      choices,
      correctText,
      keepOrder: true,
      explain: `${rAbs}% ≈ 1/${nExact}（近 1/${n}=${stdPct}%）→ ${current} ÷ ${den} ≈ ${bhfEst}${bias}（精确 ${exact.toFixed(1)}）${trapNote}`,
    });
  },

  // 7. 一般增长率与间隔增长率（带四选项）
  growthRateChoice: () => {
    const mode = pick(['generalBase', 'generalDelta', 'interval', 'interval']);

    if (mode === 'interval') {
      const r1 = round1(rand(60, 260) / 10);
      const r2 = round1(rand(50, 240) / 10);
      const prod = round2((r1 * r2) / 100);
      const exact = round1(r1 + r2 + prod);
      const trapSum = round1(r1 + r2);
      const vals = spreadWithTrap(exact, trapSum, rand(40, 65) / 1000, 1);
      const choices = vals.map((v) => `${v.toFixed(1)}%`);
      const correctText = `${exact.toFixed(1)}%`;
      return makeChoiceQ({
        badge: '间隔增长率 · 防漏乘积项',
        prompt: `2024 年同比增长 ${r1}%，2023 年同比增长 ${r2}%，则 2024 年较 2022 年增长约？`,
        choices,
        correctText,
        keepOrder: true,
        explain: `R = ${r1}% + ${r2}% + ${r1}%×${r2}% = ${trapSum.toFixed(1)}% + ${prod.toFixed(2)}% ≈ ${exact.toFixed(1)}%（${trapSum.toFixed(1)}% 漏了乘积项）`,
      });
    }

    if (mode === 'generalDelta') {
      const base = rand(1200, 7600);
      const delta = Math.round(base * (rand(85, 420) / 1000));
      const cur = base + delta;
      const exact = round1((delta / base) * 100);
      const trapCurDen = round1((delta / cur) * 100); // 拿现期当分母的经典错误
      const vals = spreadWithTrap(exact, trapCurDen, rand(48, 75) / 1000, 1);
      const choices = vals.map((v) => `${v.toFixed(1)}%`);
      const correctText = `${exact.toFixed(1)}%`;
      return makeChoiceQ({
        badge: '一般增长率 · 基期作分母',
        prompt: `现期量 ${cur}，比上年增加 ${delta}，同比增长率约为？`,
        choices,
        correctText,
        keepOrder: true,
        explain: `基期 = ${cur} − ${delta} = ${base}，增长率 = ${delta} ÷ ${base} ≈ ${exact.toFixed(1)}%（注意 ${trapCurDen.toFixed(1)}% 是误用现期作分母的陷阱）`,
      });
    }

    const base = rand(1100, 6800);
    const rate = rand(120, 580) / 1000;
    const cur = Math.round(base * (1 + rate));
    const exact = round1(((cur - base) / base) * 100);
    const vals = spreadAround(exact, rand(42, 68) / 1000, 1);
    const choices = vals.map((v) => `${v.toFixed(1)}%`);
    const correctText = `${exact.toFixed(1)}%`;
    return makeChoiceQ({
      badge: '一般增长率 · 拆分速算',
      prompt: `基期量 ${base}，现期量 ${cur}，同比增长率约为？`,
      choices,
      correctText,
      keepOrder: true,
      explain: `增量 = ${cur - base}，增长率 = ${cur - base} ÷ ${base} ≈ ${exact.toFixed(1)}%`,
    });
  },

  // 8. 基期比重与平均数增长率（带四选项 + 方向/漏除陷阱）
  ratioAvgChoice: () => {
    const mode = pick(['baseRatio', 'avgGrowth']);

    if (mode === 'baseRatio') {
      const ratioNow = round1(rand(180, 720) / 10);
      const a = round1(rand(35, 260) / 10);
      let b = round1(rand(35, 260) / 10);
      if (Math.abs(a - b) < 3.5) b = round1(Math.max(1.5, a + pick([5.5, -5.5, 7.2, -7.2])));
      const exact = round1((ratioNow * (1 + b / 100)) / (1 + a / 100));
      const revDir = round1((ratioNow * (1 + a / 100)) / (1 + b / 100)); // 分子分母颠倒的反向陷阱
      const diff = Math.max(0.8, round1(Math.abs(exact - ratioNow)));
      const further = exact < ratioNow ? round1(Math.max(1, exact - diff * 1.15)) : round1(exact + diff * 1.15);
      const candSet = new Set([exact, ratioNow, revDir, further]);
      while (candSet.size < 4) {
        candSet.add(round1(exact + (candSet.size + 1) * 1.3));
      }
      const sorted = [...candSet].sort((x, y) => x - y);
      const choices = sorted.map((v) => `${v.toFixed(1)}%`);
      const correctText = `${exact.toFixed(1)}%`;
      const baseLower = a > b;
      return makeChoiceQ({
        badge: '基期比重 · 先定方向再微调',
        prompt: `现期部分占比 ${ratioNow}%，部分增速 ${a}%，整体增速 ${b}%，则基期比重约为？`,
        choices,
        correctText,
        keepOrder: true,
        explain: `部分增速 ${a}% ${baseLower ? '>' : '<'} 整体 ${b}% → 基期比重比现期 ${ratioNow}% ${baseLower ? '低' : '高'}（先砍两项）；微调 ${ratioNow}% × (1+${b}%)/(1+${a}%) ≈ ${exact.toFixed(1)}%`,
      });
    }

    const a = round1(rand(45, 280) / 10);
    let b = round1(rand(20, 220) / 10);
    if (Math.abs(a - b) < 2.8) b = round1(Math.max(1.2, a + pick([4.6, -4.6, 6.4, -6.4])));
    const diff = round1(a - b);
    const exact = round1((a - b) / (1 + b / 100));
    const vals = spreadWithTrap(exact, diff, rand(55, 85) / 1000, 1, false);
    const choices = vals.map((v) => `${v >= 0 ? '' : ''}${v.toFixed(1)}%`);
    const correctText = `${exact.toFixed(1)}%`;
    return makeChoiceQ({
      badge: '平均数增长率 · 防漏除 (1+b)',
      prompt: `总量增长 ${a}%，份数增长 ${b}%，则平均数同比增长率约为？`,
      choices,
      correctText,
      keepOrder: true,
      explain: `公式 (a − b) ÷ (1 + b) = ${diff.toFixed(1)}% ÷ ${(1 + b / 100).toFixed(3)} ≈ ${exact.toFixed(1)}%（注意 ${diff.toFixed(1)}% 是漏除 1+b 的陷阱）`,
    });
  },
};

// ---------------- 四选项辅助构造（保证唯一、有序、无边界歧义） ----------------
function makeChoiceQ({ prompt, choices, correctText, explain, badge, keepOrder = false }) {
  const finalChoices = keepOrder ? choices : shuffle(choices);
  const answer = finalChoices.indexOf(correctText) + 1;
  const letter = ['A', 'B', 'C', 'D'][answer - 1] || String(answer);
  return {
    prompt,
    choices: finalChoices,
    answer,
    explain,
    badge,
    displayAnswer: () => `${letter}. ${correctText}`,
  };
}

function fmtRound(val, decimals) {
  if (decimals <= 0) return Math.round(val);
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function spreadAround(exact, stepPct, decimals, positiveOnly = true) {
  const ans = fmtRound(exact, decimals);
  const step = Math.max(decimals > 0 ? 0.4 : 2, Math.abs(exact) * stepPct);
  let pos = rand(0, 3);
  if (positiveOnly && exact - pos * step <= 0) pos = 0;
  const set = new Set();
  for (let i = 0; i < 4; i += 1) {
    const v = i === pos ? ans : fmtRound(exact + (i - pos) * step, decimals);
    set.add(v);
  }
  let bump = 1;
  while (set.size < 4) {
    set.add(fmtRound(ans + bump * step, decimals));
    bump += 1;
  }
  return [...set].sort((a, b) => a - b);
}

function spreadWithTrap(exact, trap, stepPct, decimals, positiveOnly = true) {
  const ans = fmtRound(exact, decimals);
  const tr = fmtRound(trap, decimals);
  const minGap = Math.max(decimals > 0 ? 0.3 : 2, Math.abs(exact) * 0.025);
  if (Math.abs(tr - ans) < minGap || (positiveOnly && tr <= 0)) {
    return spreadAround(exact, stepPct, decimals, positiveOnly);
  }
  const set = new Set([ans, tr]);
  const step = Math.max(minGap * 1.35, Math.abs(tr - ans));
  const candidates = [
    fmtRound(ans - step, decimals),
    fmtRound(ans + step, decimals),
    fmtRound(tr + (tr > ans ? step : -step), decimals),
    fmtRound(ans + step * 2, decimals),
    fmtRound(ans - step * 2, decimals),
  ];
  for (const c of candidates) {
    if (set.size >= 4) break;
    if (positiveOnly && c <= 0) continue;
    const tooClose = [...set].some((x) => Math.abs(x - c) < minGap * 0.8);
    if (!tooClose) set.add(c);
  }
  let k = 1;
  while (set.size < 4) {
    const c = fmtRound(Math.max(...set) + step * k, decimals);
    if (![...set].some((x) => Math.abs(x - c) < minGap * 0.8)) set.add(c);
    k += 1;
  }
  return [...set].sort((a, b) => a - b);
}

// 动态生成 mulByN（避免重复代码）
[2, 3, 4, 5, 6, 9].forEach((n) => {
  generators[`mulBy${n}`] = () => {
    const a = rand(10, 99);
    return { prompt: `${a} × ${n} =`, answer: a * n };
  };
});

// ---------------- 分类 / 子分类结构 ----------------
// weight 1-5：子项在真实省考里的出题频率（5=每年必考，3=中频，1-2=偶尔/冷门）
// 分类的 weight 是百分比，4 个加起来 = 100，反映各类在真实考试里的分值占比
export const CATEGORIES = [
  {
    id: 'basic',
    name: '基本计算',
    desc: '训练最基本的加减乘除，打好数资基础',
    available: true,
    weight: 10, // 是技能基础，不是考点；段位整体权重低
    subs: [
      { id: 'add3', name: '三位数加法', gen: 'add3', weight: 3 },
      { id: 'sub3', name: '三位数减法', gen: 'sub3', weight: 3 },
      { id: 'addOrSub3', name: '三位数加减（两数）', gen: 'addOrSub3', weight: 3 },
      { id: 'addsub3', name: '三数加减（混合）', gen: 'addsub3', weight: 3 },
      { id: 'add4', name: '四数相加', gen: 'add4', weight: 3 },
      { id: 'mul3x1', name: '三位数乘一位数', gen: 'mul3x1', weight: 4 },
      { id: 'div3by1', name: '三位数除一位数', gen: 'div3by1', weight: 4 },
      { id: 'mul2x2', name: '两位数乘两位数', gen: 'mul2x2', weight: 4 },
      { id: 'big99', name: '大九九乘法表', gen: 'big99', weight: 3 },
      { id: 'mulEst', name: '乘法估算', gen: 'mulEst', weight: 3 },
      { id: 'div5by3', name: '五位数除三位数', gen: 'div5by3', weight: 3 },
    ],
  },
  {
    id: 'aux',
    name: '计算辅助',
    desc: '提供计算练习的辅助针对性训练',
    available: true,
    weight: 15, // 工具类，部分（百化分）资料分析高频用
    subs: [
      { id: 'carryAdd', name: '进位加法', gen: 'carryAdd', weight: 2, available: false },
      { id: 'borrowSub', name: '退位减法', gen: 'borrowSub', weight: 2, available: false },
      { id: 'mulBy2', name: '2 的乘法', gen: 'mulBy2', weight: 2, available: false },
      { id: 'mulBy3', name: '3 的乘法', gen: 'mulBy3', weight: 2, available: false },
      { id: 'mulBy4', name: '4 的乘法', gen: 'mulBy4', weight: 2, available: false },
      { id: 'mulBy5', name: '5 的乘法', gen: 'mulBy5', weight: 2, available: false },
      { id: 'mulBy6', name: '6 的乘法', gen: 'mulBy6', weight: 2, available: false },
      { id: 'mulBy9', name: '9 的乘法', gen: 'mulBy9', weight: 2 },
      { id: 'mulBy11', name: '两位数乘 11', gen: 'mulBy11', weight: 3 },
      { id: 'mulBy15', name: '两位数乘 15', gen: 'mulBy15', weight: 3 },
      { id: 'fracToDec', name: '分数化小数', gen: 'fracToDec', weight: 3 },
      { id: 'decToFrac', name: '化成最简分数', gen: 'decToFrac', weight: 3 },
      { id: 'pctToFrac', name: '百化分固定', gen: 'pctToFrac', weight: 4 },
      { id: 'fracToPct', name: '分化百固定', gen: 'fracToPct', weight: 4 },
      { id: 'pctToFracEst', name: '百化分估算', gen: 'pctToFracEst', weight: 4 },
      { id: 'square', name: '常见平方数', gen: 'square', weight: 3 },
    ],
  },
  {
    id: 'speedOps',
    name: '补数与滚加',
    desc: '【补数与滚加】消灭借位：百补数闪电、凑整多减加回、高位滚加',
    available: true,
    weight: 12,
    tag: '补数与滚加',
    subs: [
      { id: 'complement100', name: '100以内补数闪电', gen: 'complement100', weight: 5 },
      { id: 'subComplement3', name: '三位数凑整多减加回', gen: 'subComplement3', weight: 5 },
      { id: 'rollingAdd3', name: '高位滚加（2~3个数）', gen: 'rollingAdd3', weight: 4 },
    ],
  },
  {
    id: 'dataKill',
    name: '秒杀定性',
    desc: '【秒杀定性】资料分析实战口诀：增量比重、两期比重差、混合增速线段法',
    available: true,
    weight: 18,
    tag: '秒杀定性',
    subs: [
      { id: 'growthShareEst', name: '增量比重放缩定性', gen: 'growthShareEst', weight: 5 },
      { id: 'twoPeriodRatioDiff', name: '两期比重差秒判定', gen: 'twoPeriodRatioDiff', weight: 5 },
      { id: 'mixtureRateEstimate', name: '混合增长率定性线段', gen: 'mixtureRateEstimate', weight: 5 },
    ],
  },
  READ_SPOT_CATEGORY,
  {
    id: 'quant',
    name: '数量关系专项',
    desc: '通过大量训练提高数字的敏感性',
    available: true,
    weight: 30, // 行测 15 题
    subs: [
      { id: 'ratio', name: '比例应用', gen: 'ratio', weight: 4 },
      { id: 'engineering', name: '工程问题', gen: 'engineering', weight: 3 },
      { id: 'amgm', name: '均值不等式', gen: 'amgm', weight: 2, available: false },
      { id: 'hanxin', name: '韩信点兵', gen: 'hanxin', weight: 2, available: false },
      { id: 'diophantine', name: '不定方程应用', gen: 'diophantine', weight: 3 },
      { id: 'gcdQ', name: '最大公约数', gen: 'gcdQ', weight: 2, available: false },
      { id: 'lcmQ', name: '最小公倍数', gen: 'lcmQ', weight: 2, available: false },
      { id: 'weekday', name: '星期日期问题', gen: 'weekday', weight: 3, available: false },
      { id: 'encounter', name: '行程·相遇', gen: 'encounter', weight: 5 },
      { id: 'pursue', name: '行程·追及', gen: 'pursue', weight: 5 },
      { id: 'boat', name: '行程·流水', gen: 'boat', weight: 3 },
      { id: 'mixture', name: '浓度·混合', gen: 'mixture', weight: 5 },
      { id: 'dilute', name: '浓度·稀释', gen: 'dilute', weight: 3 },
      { id: 'inclusion2', name: '两集合容斥', gen: 'inclusion2', weight: 5 },
      { id: 'permutation', name: '排列应用', gen: 'permutation', weight: 5 },
      { id: 'combination', name: '组合应用', gen: 'combination', weight: 5 },
      { id: 'probability', name: '概率应用', gen: 'probability', weight: 5 },
      { id: 'chickenRabbit', name: '鸡兔同笼', gen: 'chickenRabbit', weight: 3, available: false },
      { id: 'age', name: '年龄问题', gen: 'age', weight: 3 },
      { id: 'profit', name: '盈亏问题', gen: 'profit', weight: 3 },
      { id: 'planting', name: '植树问题', gen: 'planting', weight: 2, available: false },
      { id: 'squareFormation', name: '方阵问题', gen: 'squareFormation', weight: 2, available: false },
    ],
  },
  {
    id: 'numReason',
    name: '数字推理',
    desc: '广东省考行测必考 5 题，找数列规律',
    available: true,
    weight: 15, // 5 题数推，难度高、区分度大
    subs: [
      { id: 'arithSeq', name: '等差数列', gen: 'arithSeq', weight: 5 },
      { id: 'geoSeq', name: '等比数列', gen: 'geoSeq', weight: 5 },
      { id: 'sumSeq', name: '和数列（斐波那契式）', gen: 'sumSeq', weight: 4 },
      { id: 'productSeq', name: '积数列', gen: 'productSeq', weight: 3 },
      { id: 'powerSeq', name: '平方立方数列', gen: 'powerSeq', weight: 4 },
      { id: 'multiArith', name: '多级等差', gen: 'multiArith', weight: 5 },
    ],
  },
  {
    id: 'data',
    name: '资料分析专项',
    desc: '提供实际做题中常用公式的专项练习',
    available: true,
    weight: 30, // 行测 10 题资料分析，分值最重之一
    subs: [
      { id: 'baseQtyRough', name: '基期量（粗算）', gen: 'baseQtyRough', weight: 5 },
      { id: 'baseQtyExact', name: '基期量（精算）', gen: 'baseQtyExact', weight: 5 },
      { id: 'growthAmt', name: '增长量', gen: 'growthAmt', weight: 5 },
      { id: 'growthRate', name: '增长率', gen: 'growthRate', weight: 5 },
      { id: 'baseDiff', name: '基期差', gen: 'baseDiff', weight: 3 },
      { id: 'prodGrowth', name: '乘积增长率', gen: 'prodGrowth', weight: 4 },
      { id: 'divGrowth', name: '除式增长率', gen: 'divGrowth', weight: 3 },
      { id: 'avgGrowth', name: '平均数增长率', gen: 'avgGrowth', weight: 3 },
      { id: 'baseRatio', name: '基期比重', gen: 'baseRatio', weight: 4 },
      { id: 'ratioDiff', name: '两期比重差', gen: 'ratioDiff', weight: 4 },
      { id: 'pullGrowth', name: '拉动增长率', gen: 'pullGrowth', weight: 3 },
      { id: 'contribute', name: '贡献率', gen: 'contribute', weight: 4 },
      { id: 'annualGrowth', name: '年均增长率', gen: 'annualGrowth', weight: 3 },
      { id: 'mixedGrowth', name: '混合增长率', gen: 'mixedGrowth', weight: 3 },
      { id: 'multipleOf', name: '倍数辨析', gen: 'multipleOf', weight: 4 },
      { id: 'percentagePoint', name: '百分点辨析', gen: 'percentagePoint', weight: 4 },
    ],
  },

];

export const getCategory = (id) => CATEGORIES.find((c) => c.id === id);
export const getSub = (catId, subId) => {
  const cat = getCategory(catId);
  if (cat) {
    const hit = cat.subs.find((s) => s.id === subId);
    if (hit) return hit;
  }
  return findDrillItem(subId);
};

// 精选「资料分析快训」矩阵（4 组 × 4 项 = 16 项，严格对齐 4 列无缺口：基础加减乘除 + 防呆找数 + 估算底功 + 实战四选一）
export const ZILIAO_DRILL_GROUPS = [
  {
    id: 'basicFourOps',
    name: '基础手速 · 加减乘除',
    desc: '每天 3 分钟手速发动机：表格求和、差值防错、估商反乘与直除保底',
    subs: [
      { id: 'rollingAdd3', catId: 'speedOps', name: '加法 · 高位滚加', gen: 'rollingAdd3', kind: 'input', hint: '2~3 个三位数从高位往低位连加，提速表格多行求和' },
      { id: 'subComplement3', catId: 'speedOps', name: '减法 · 凑整消借位', gen: 'subComplement3', kind: 'input', hint: '三位数多减加回消灭借位，杜绝增量与顺差减错十位' },
      { id: 'mul2x2', catId: 'basic', name: '乘法 · 两位快算', gen: 'mul2x2', kind: 'input', hint: '估商代入反乘与拆分乘法的直接心算底功（允许 ±1% 误差）' },
      { id: 'div5by3', catId: 'basic', name: '除法 · 五位除三位', gen: 'div5by3', kind: 'input', hint: '选项极近时截三位直除求前两位，考场保底基本功' },
    ],
  },
  {
    id: 'spotAndGuard',
    name: '审题防呆与找数',
    desc: '先止住白丢分与长文找数失速，锁死列式骨架再动笔',
    subs: [
      { id: 'trapGuard', catId: 'dataKill', name: '审题防呆闪电判', gen: 'trapGuard', kind: 'choice', recommended: true, hint: '多几倍减 1、降幅反推、双分母、累计当月与量级陷阱' },
      { id: 'findBasic', catId: 'readSpot', name: '找数 · 基础', gen: 'findBasic', kind: 'selfReport', hint: '长段材料快速锁定指标、增速与时间口径' },
      { id: 'findAdv', catId: 'readSpot', name: '找数 · 进阶', gen: 'findAdv', kind: 'selfReport', hint: '多组数据联动定位并核对列式要点' },
      { id: 'qualitativeKill', catId: 'dataKill', name: '秒杀定性综合', gen: 'qualitativeKill', kind: 'choice', hint: '两期比重差、混合增速线段与增量比重 5 秒定性' },
    ],
  },
  {
    id: 'coreEstimate',
    name: '核心估算底功',
    desc: '练就选项反乘、倍数比较与非标准百化分，压缩单题用时',
    subs: [
      { id: 'quotientSub', catId: 'data', name: '估商代入与拆分', gen: 'quotientSub', kind: 'choice', recommended: true, hint: '3%~5% 近距除法，用选项界线反乘分母一刀定音' },
      { id: 'fracCompare', catId: 'data', name: '分数比较闪电战', gen: 'fracCompare', kind: 'choice', recommended: true, hint: '一大一小先排，再用倍数法/差分法 10 秒决胜负' },
      { id: 'baihuafenMix', catId: 'aux', name: '百化分双向互译', gen: 'baihuafenMix', kind: 'input', hint: '1/3 ~ 1/19 百分数与分数双向条件反射' },
      { id: 'pctToFracEst', catId: 'aux', name: '百化分非标准估算', gen: 'pctToFracEst', kind: 'input', hint: '非标准百分数就近转化并判断偏大/偏小修正方向' },
    ],
  },
  {
    id: 'highFreqChoice',
    name: '省考高频实战算（带选项）',
    desc: '全部带四选项与常见陷阱值，逼出“先看选项间距再动手”本能',
    subs: [
      { id: 'baseQtyChoice', catId: 'data', name: '基期量 · 实战', gen: 'baseQtyChoice', kind: 'choice', hint: '正负增速覆盖，按选项宽窄在化除为乘与百化分间切换' },
      { id: 'growthAmtChoice', catId: 'data', name: '增长量 · 实战', gen: 'growthAmtChoice', kind: 'choice', hint: '百化分直算 A ÷ (n ± 1)，专破漏除 1+r 陷阱' },
      { id: 'growthRateChoice', catId: 'data', name: '增长率与间隔增速', gen: 'growthRateChoice', kind: 'choice', hint: '一般增速防错分母 + 间隔增速防漏乘积项' },
      { id: 'ratioAvgChoice', catId: 'data', name: '基期比重与平均数增速', gen: 'ratioAvgChoice', kind: 'choice', hint: '先判方向排两项，再破漏除 1+b 与现期陷阱' },
    ],
  },
];

// 兼容旧任务跳转别名（历史链接或计划仍指向旧 ID 时平滑落到新版对应项）
const LEGACY_DRILL_ALIAS = {
  add3: 'rollingAdd3',
  add4: 'rollingAdd3',
  addOrSub3: 'rollingAdd3',
  addsub3: 'rollingAdd3',
  sub3: 'subComplement3',
  mul3x1: 'mul2x2',
  mulEst: 'mul2x2',
  div3by1: 'div5by3',
  twoPeriodRatioDiff: 'qualitativeKill',
  mixtureRateEstimate: 'qualitativeKill',
  baseQtyRough: 'baseQtyChoice',
  growthAmt: 'growthAmtChoice',
  growthRate: 'growthRateChoice',
  baseRatio: 'ratioAvgChoice',
  avgGrowth: 'ratioAvgChoice',
};

export const findDrillItem = (subId) => {
  const targetId = LEGACY_DRILL_ALIAS[subId] || subId;
  for (const group of ZILIAO_DRILL_GROUPS) {
    const hit = group.subs.find((s) => s.id === targetId);
    if (hit) return { ...hit, groupId: group.id, groupName: group.name };
  }
  return null;
};
export const isNumericPoolSub = (catId, subId) => {
  const cat = getCategory(catId);
  if (!cat?.available) return false;
  return isSubAvailable(getSub(catId, subId));
};
export const generate = (genKey) => generators[genKey]();

// ---------------- 判题 ----------------
export const judge = (question, userInput) => {
  if (userInput === '' || userInput == null) return false;
  const raw = String(userInput).trim();
  if (
    question.answerKind === 'frac'
    || (typeof question.answer === 'string' && /[/:]/.test(question.answer))
  ) {
    return fracEqual(raw, String(question.answer));
  }
  const n = Number(raw);
  if (Number.isNaN(n)) return false;
  const tol = question.tolerance ?? 0;
  return Math.abs(n - question.answer) <= tol;
};
