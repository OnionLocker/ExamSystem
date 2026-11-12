# 数量卷质量闸（2026-11-11 实测沉淀）

> 适用：DSH 自己写数量关系题、并由子 agent 审核的批次。
> 配合 [dsh-quantity.md](dsh-quantity.md) 与 [dsh-multi-paper.md](dsh-multi-paper.md) 使用；本文只加“怎么把质量和配额验收住”。
> 背景：2026-11-11 连出 11 套 165 题，前 9 套落库 60%+ easy、末级严重重复，原因是**没有验收口**，不是写不出来。

## 0. 一句话结论

**难度不是写不上去，是之前没有验收口。** 验收口越紧，返工越多，落档越准：

| 验收方式 | 落库 easy 占比 | 轮次 |
|---|---|---|
| 无守卫 | 61.7% | 1–5 |
| BRIEF 加压 | 60.0% | 2 |
| 整卷守卫（easy≤7/mid≥6/hard≥2） | 46.7% | 2–3 |
| 逐槽守卫（15/15 必须一致） | 40.0% | 4 |
| 整卷守卫 + 末级互斥 | **43.3%** | 4 / 7 |

## 1. 选点：末级互斥

问题：知识树有 87 个末级，但 `--plan-only` 的默认选点会集中在少数几个；多套并行时同一末级反复出现，
写出来就是“一个框架换数字”。

规则：
- **同一批 N 套内，末级考法（`-@` 后的 tag）最多出现 1 次**；父考点可以重复，末级不行。
- 唯一例外：数推压轴。全库较难真题只有 5 道，数推 hard 只有 `multiple-modify` 一个，允许重复。
- **每套 15 题用 15 个不同父考点**（套内不撞父级）。
- 优先级：三年连考的 7 个父考点（分数、机械、递推、和差倍比、工程、排列组合、行程）优先，
  但每次换末级；一年考过的（幂次、容斥、星期日期、年龄）降频——实测它们被用得比骨架还多，是反的。

做法：手写 blueprint 的 `slots`（`tag` + `count` + `difficulty`），不让脚本自由抽。
选点时先跑一次 `node scripts/knowledge-content.mjs catalog '数量关系'` 拿全部 87 个末级，
排掉本批已用的，再挑。

## 2. 验收：落档守卫（2026-11-11 起已内置，默认生效）

数量题落库档位 = 两位审核中 **easy/mid 取较低、hard 取较高**。
`--plan-only` 的申报档位对结果没有约束力，必须按落档验。

### 2.1 整卷守卫：已进 `--dsh-check` / `--dsh-import`，不用手跑

`quiz_lite.quantity_quota_issues()` 在预检和入库前自动执行，命中即抛错阻断，条件：

- 模块 `数量关系` + `gd-quantity-two-tier-v1` + 整批 15 题；
- 要求 `easy ≤ 7` 且 `mid ≥ 6` 且 `hard ≥ 2`。

报错会给出落档三元组和整改口径（重写被点名题，只加第二层结构，不许加条件抬档、不许改 plan 降档）。
**不要再手工贴守卫脚本**——除非要跑逐槽。

### 2.2 逐槽守卫（验收卷/压轴卷才需要手跑）

要求 15 个槽位**逐个**等于申报档；mid 槽必须两位审核都判 ≥mid。返工量约为整卷守卫的 1.5 倍。

```bash
python3 - "__BID__" <<'GUARD_END'
import json, sys, collections
bid = sys.argv[1]; w = f'data/manual-dsh/{bid}'
rank = {'easy': 0, 'mid': 1, 'hard': 2}; inv = {0: 'easy', 1: 'mid', 2: 'hard'}
plan = json.load(open(f'{w}/plan.json', encoding='utf-8'))
rv = json.load(open(f'{w}/kit/review.json', encoding='utf-8'))['review']
land = collections.Counter(); bad = []
for i, sl in enumerate(plan['slots'], 1):
    a = rv['examiner'].get(str(i), {}).get('actual_difficulty')
    b = rv['blind'].get(str(i), {}).get('actual_difficulty')
    if a not in rank or b not in rank:
        bad.append(f'Q{i} 缺档位'); continue
    agg = min(rank[a], rank[b]) if sl['difficulty'] != 'hard' else max(rank[a], rank[b])
    land[inv[agg]] += 1
    if inv[agg] != sl['difficulty']:
        bad.append(f'Q{i} 申报{sl["difficulty"]} 实际{inv[agg]}（考官{a}/盲解{b}）')
ok = land['easy'] <= 7 and land['mid'] >= 6 and land['hard'] >= 2
print('落档', dict(land), '达标' if ok else '未达标')
for x in bad: print('  ', x)
sys.exit(0 if ok else 1)
GUARD_END
```

### 2.2 逐槽守卫（验收卷/压轴卷用）

要求 15 个槽位**逐个**等于申报档；mid 槽必须两位审核都判 ≥mid。返工量约为整卷守卫的 1.5 倍。
脚本同上，把 `ok` 改成 `not bad`。

### 2.3 守卫不过怎么办

- 只改被点名的题，已达标的不动；
- 最多 4 轮（逐槽 6 轮）；仍不达标就**停下回报，不许改 plan 降档、不许硬导**；
- 若同一题内容一字未改、只是盲解偶发判 hard（mid 槽），可重派**一次**校准，不得反复重掷。

## 3. 难度口径（写进 BRIEF 才有用）

- **easy**：两步内可解，单模型，不需要中间量。
- **mid**：必须有第二个相互制约条件（整数、封顶、严格排序、时间边界、总量守恒之一），
  解析里要有一句“第二个条件为什么不可省”。写不出这句 → 说明只有一层，改题。
- **hard**：3~4 步，且**必须跨段/跨条件联立**——至少一个总量（总工期、交接点、总工作量、总利润）
  与另一段的条件耦合。实测：工程题哪怕做了三次反解，只要各段数据直给，考官一律判 mid；
  引入“总工期 → 反解在场天数 → 反解效率”才判 hard。**步数多不等于难。**

### 反注水
重写只许加“必须用上的第二层结构”，禁止：拆步、加无关条件、加干扰数字、加长题干、把选项写成近似值。
可用手段只有：关键量需二次使用 / 双约束耦合 / 分类讨论 / 反求 / 边界陷阱。

## 4. 数推专项

- 只给数列与填空提示，不带场景；项数 3–11；首项必须参与规律；至少一个“只满足一层”的陷阱项。
- **三三分组禁止常数修正**：`a×b±常数` 判不合格，必须修正项与元素挂钩（`a×b+b`）或三列各自递进。
- **分数数列必须给未约分形式**，先反约才看出两列；相邻成固定比 = 不合格（这是“分数题永远软”的根源）。
- 数表两列的商/差必须递增，不能是常数。
- 数推 mid 可用末级只有 3–4 个（小数拆分、数表、三三分组、分数），**两套以上必然重复**，
  要么接受，要么扩 2019–2023 真题锚。

## 5. 执行纪律

- 一套一个套长；主会话只规划派单，不进单套执行（见 dsh-multi-paper 第 0 节）。
- 派子 agent **必须显式传 `cwd`**，否则 SSH 工作区把 `/home/ubuntu/ExamSystem` 解析成 `C:\home\ubuntu\ExamSystem` 直接失败。
- 审核输出 JSON 里未转义的 LaTeX 反斜杠（`\cdots`、`\div`）会让 `assemble` 解析失败：按“单反斜杠加倍”纯格式修复，**不改结论**。
- 解析严禁：余弦定理、正弦定理、导数、行列式、微积分、洛必达。几何一律“补角→作垂线→特殊三角形→勾股”。
- 经济利润禁止“算几组连乘比大小”，必须有设未知量的代数平衡式。

## 6. 结构性限制（2026-11-11 状态）

1. ~~**硬档只能挂 5 个考法**~~ **已修**：`hard_reference` 支持跨考法回退（`reference_scope=hard-cross`），
   取同大类任一较难真题作**难度下限**，按 tag CRC 散开避免全锚到同一道。
   实测 `@extreme-heding` / `@faulty-clock-rate` / `@geometric-extremum` 现在都能出 hard 槽。
2. ~~**参照题会串动作**~~ **已修**：跨考法/同考点他变式（`hard-cross`/`sibling`/`family`）时
   `brief` 只给难度下限句，不拼“只考：参照动作”，考法动作由槽位自己的末级定义提供。
3. ~~**mid 槽盲解 hard 一票否决**~~ **已修**：`lite_reasoning_issues` 对数量 mid 槽的盲解档位
   不再审查（落在 easy/mid 取低，盲解判 hard 抬不高记录档位）。
4. **`hard` 的门槛是跨段联立**（已写进 hard 槽 floor 文案）：至少一个总量为约束与另一段联立，
   缺联立即为 mid。写题时先找“哪两段靠哪个总量接通”，不要靠加步数。
5. **仍未修**：入库后题目顺序与槽位顺序不一致（B-13），卷面顺序可能与设计不符，复盘按 `tags` 对齐。
6. **数推 mid 池浅**：可用末级只有 3–4 个，两套以上必然重复；要么接受，要么扩 2019–2023 真题锚。

## 7. 改过的代码位置（维护轨备查）

| 文件 | 改动 |
|---|---|
| `scripts/quiz_quantity.py` | `hard_reference` 跨考法回退；`_hard_slot` 跨考法只给 floor；`reference_for` 认 `hard_anchor`；`quantity_review_issues` 放行 `hard-cross` |
| `scripts/generation_gate.py` | 数量 mid 槽解除盲解 hard 否决 |
| `scripts/quiz_lite.py` | 新增 `quantity_quota_issues`，接入 `--dsh-check` 与 `--dsh-import` |

## 8. 解法负担与同母题限频（2026-11-12 用户口径）

**判据：**广东的难 = 一个“说破即归零”的转换点 + 说破后 ≤2 步；不是分类多、对象多、数字大。
出事样本：11-11 的 4 人各抽 2 题覆盖题——3 人版只有 1 种重复结构（(2,1,1,1,1)），
4 人版变成 3 种、只能四层容斥；答案 64/125 是对的，但换掉的是洞察，换成枚举。

### 8.1 写题时必须先填三项

| 字段 | 含义 | 上限 |
|---|---|---|
| `insight` | 一句话说破本题结构（说不破就是没有转换点） | 必填 |
| `steps` | 说破后还要走几步 | ≤ 参照 `steps_after_insight` + 1 |
| `classes` | 必须互斥分类的类数（不分类写 1） | ≤ 参照 `classes`，且最多 2 类 |
| `extra_unknowns` | 相对参照新增的未知量 | 必须 0 |

参照表（`gd-quantity-sprint-reference.json`）已给 5 道 hard 登记 `insight / steps_after_insight / classes`。
超出上限 `quantity_review_issues` 直接退回：**答案对也不放行**。

### 8.2 hard 槽不再钉参照母题

`_hard_slot` 原写法是「只考：{参照 brief}」，等于把参照那一道的骨架钉成考法，
11-11 五套的概率 hard 槽因此全部落在“人各抽 k、恰 1 个未覆盖”上。
现在改为「考法按本槽位末级执行；参照只卡难度上限，不照搬其情境与解法」。
数推例外：规律就是考法，仍钉 `只考：{规律}`。

### 8.3 同母题限频 4 套

`kaofa_variants.repeat_key` = 末级 + 题干小整数集合（去掉“恰有 1”这类设问数）+ 设问类型。
`quiz_lite.quantity_repeat_issues` 取最近 4 套已入库数量题比对，命中即拦：
`第N题与 Bxxx 第M题同母题（末级 …、参数 …、设问 …）：最近4套内同一骨架只能出现一次`。
换名词不换参数画像照样命中（10669/10683、10729/10772 就是同参数换名词）。

### 8.4 出题前先出表

```bash
python3 scripts/quantity_quota_report.py --plan data/manual-dsh/<batch>/plan.json
```

列出每个末级/大类的「本批计划次数 vs 近三年跨套次数」，超配只报告不自动放行；
补配额不得靠重复母题、加容斥或加分类。

### 8.5 变式必须全覆盖

`assign_variants` 原先遇到 brief 里的“只考/固定”就跳过变式分配，11-11 十五个槽位只有两个钉了变式，
记账为空、轮换失效。现在脚本生成的 `auto_brief` 不再阻止分配；只有用户手写锁定才跳过。

## 9. 并行出两套的实测（2026-11-12）

两套各 15 题、各派一个子 agent 并行写，走 `--plan-file + --dsh-check → --dsh-import`。结果：
两套 30 题全部入库，档位 6/7/2 与 7/6/2，题干中位 47/55 字（最长 95），跨套同母题命中 0，
15 个槽位全部由 `assign_variants` 钉了变式并记账（修复前 11-11 那批只有 2 个有变式）。

**踩到的七个硬要求**（命题模板里必须提前写清，否则要来回改）：

| # | 要求 | 报错原文 |
|---|---|---|
| 1 | 每题必带 `theme_meta`（domain/scene/actors/core_issue/argument_structure/seed_id） | 缺少 theme_meta（大领域/具体场景/参与对象/核心矛盾/论证结构） |
| 2 | `variant_match` 除 `ok/reason` 还要 `quote`，从题干原样摘 ≥6 字 | 考官变式核对缺少本题原文引用 |
| 3 | `necessity_checks` 必须是对象数组；本批 claims 为空就写 `[]`，写字符串会被判“存在非对象条目” | 存在非对象条目 |
| 4 | 数推项数 3–11 项 | 数推项数 14 项，超出广东真题区间 3–11 项 |
| 5 | 概率选项用最简分数，题干单次概率也用分数 | 概率题选项须用最简分数 |
| 6 | 星期日期用具体年份，且不得直接给月天数 | 须用具体公历年份 / 题干不得直接给出月天数 |
| 7 | `removable_text` 是数组，没有就 `[]`，不要写说明文字 | 题面仍有可删除文字 |

另：`auto_brief` 的“另需满足用户要求：只考…{参照规律}”与冻结变式会互相矛盾，已改为
剥掉“只考”前缀并标成“同槽位要求”。
