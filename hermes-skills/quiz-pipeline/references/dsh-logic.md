# DSH 文字逻辑判断出题补充

与 [agent-mode.md](agent-mode.md) 通用流程配合使用；本文只含文字逻辑判断专属要求（2026-11-05 自 agent-mode.md 原样拆出）。

## 组合排列与演绎题的出题方法（2026-11-06）

- **先定答案，再加条件**：先写出唯一的完整安排（如6人座位、4人对应4项），再从中取2—4条自然条件（相对左右、相邻、隔一个、至多/至少），每加一条就用 `python3 scripts/logic_model.py formal.json --answer X` 自查；判定唯一即停，多解再补一条、无解就删最后一条。广东真题此类题通常2—4条条件。
- **不要写穷举脚本搜条件组合**：组合数动辄上百万，跑不完还要手动终止，实测一次浪费数分钟。条件少、表述自然比“恰好唯一的奇特组合”更像真题。
- 设问追加“如果……”的条件同样写进 `constraints`，先确认不加时多解、加上后唯一，体现定桩作用。

## 推理量与审核补充

盲解官、考官模板（见 agent-mode.md）另加以下要求：

- formal 判定 PASS 的演绎题：考官项加 `formal_ok: true` 与 `formal_reason`（逐条对照题干条件、选项与设问的依据），不写 `usage_checks`、`question_check`；闸门会按题目里的 `formal` 亲自重判。
## 演绎题 formal

写在题目对象里，与 stem 同级：

```json
"formal": {
  "vars": [{"name": "甲", "values": ["1", "2", "3", "4"]}, {"name": "考核", "values": ["bool"]}],
  "background": ["distinct(甲, 乙, 丙, 丁)"],
  "constraints": ["甲 != 1", "implies(证书, 考核)", "exactly(1, 甲真, 乙真, 丙真)"],
  "options": {"A": "丁 == 1", "B": "甲 == 4", "C": "丙 == 4", "D": "乙 == 2"},
  "ask": "must_true"
}
```

- 表达式用 Python 写法：and/or/not、比较、in、+ - * %，函数 implies/iff/count/exactly/atleast/atmost/distinct/adjacent/abs/int/min/max。数字写成字符串，程序自动当整数；类别值在表达式里加英文双引号。取值组合 ≤40 万。
- 真假推理：每人一句话设布尔量，`iff(甲真, 该句完整内容)` 绑定，再写真话人数。全称句对每个对象分别建模；“或”默认相容。
- `ask`：must_true（一定为真/可以推出）、must_false（一定为假）、possible（可能为真）、not_must_true（不能推出）、sufficient_premise（补充哪项能推出，另写 `conclusion`）、max/min（另写 `target`，选项写整数）。
- 自查命令：`python3 scripts/logic_model.py formal.json --answer B`。

## 论证结构题 formal

新批次的论证结构题必须带 `formal.ask="same_structure"`，缺失或多项同构即退回。题干前提放 `constraints`，结论放 `conclusion`；每个选项的全部前提用 `and` 连接后放 `options`，结论分别放 `option_conclusions`。不使用 `background`。例如：

```json
"formal": {
  "vars": {"P": ["bool"], "Q": ["bool"]},
  "ask": "same_structure",
  "constraints": ["implies(P,Q)", "Q"],
  "conclusion": "P",
  "options": {"A": "implies(P,Q) and Q", "B": "implies(P,Q) and P", "C": "implies(Q,P) and not P", "D": "implies(P,Q) and not P"},
  "option_conclusions": {"A": "P", "B": "Q", "C": "not Q", "D": "not Q"}
}
```

写题工具的 `vars` 按数组格式提交，与上文演绎格式相同。每项内独立解释命题名，程序比较时允许一致重命名；“只有P才Q”统一译成 `implies(Q,P)`。全称、特称分别用 `all(P,Q)`、`some(P,Q)`，不得省略量词或否定；程序也归一量词取反与全称逆否，避免换种表述隐藏第二个同构项。最多六个符号；不支持的结构报告失败，不伪造支持的形式化。

程序只比较提交的结构，不能替代题面翻译检查。考官必须给出 `formal_ok`、`formal_reason`，独立核查官的 `usage_checks`、`question_check` 继续保留。`--dsh-claims`、`--dsh-check`、正式入库共用判定；新证据版本10在入库前重算，不采信写入的PASS。旧批次按冻结计划保留原协议。

- **文字逻辑按广东真题的推理量出，默认mid**（与 Hermes 命题要求同源，全文见 `scripts/quiz_reasoning.py` 的 `REAL_LEVEL`、`DEDUCTION_DEPTH`、`ARGUMENT_DEPTH`）：
  - 翻译推理围绕必要充分、逆否、短链或补充前提，不硬凑条件条数和句式；一次关键转换加核对可为常规中档。题干不得替考生翻译（“即……”“也就是说”“换言之”“等价于”会被程序退回）。
  - 组合排列优先相邻、不能同组、高低位、对应等固定模型，保留必要条件，允许排除法；不要求每条条件都参与选项判定，不另造复杂规则。
  - 真假推理至少 3 人表态且含复合命题，需借助矛盾、反对关系或假设代入。
  - 论证题围绕搭桥、必要前提、强化论点、另因和解释冲突等常见骨架变形，不强制隐蔽缺口、研究数据或多个高度相似错项。必要前提按完整否定检验，普通支持比较力度，不混用标准。
  - formal 的结构设定（每人一个、只选一人、无并列）写进 `background`；逐条删条件只提供诊断，各条可单独删除不等于可同时删除，更不能据此推断解题步数。唯一性仍由程序硬核验，难度按完整最短解法审核。
  - 共用 `gd-verbal-logic-reference.json` 的考点/模型与解题动作参照（`--dsh-claims`也会输出）。材料学、测量技术等主题及术语允许使用；不要求字数、文风复制原卷，只处理无关重复信息及题外知识依赖。
- 判断按最短充分推理评档：easy 原句直接对应；mid 普通逆否、短链、一次假设或缺口比较；hard 多层隐含转换、较多分支或复杂交叉约束。两步、短假言链及核对两个错项不自动算hard。
- actual_difficulty：判断推理按思考动作清单评档（与盲解官同一口径：easy 原样给出一步可得；mid 一次等价转换/反对关系/一次假设代入；hard 两个及以上相互依赖的动作），difficulty_reason 写出本题实际用到的动作。
考官审带 formal 的演绎题时，另附该题 `formal` 与 `--dsh-claims` 返回的 `items[].formal`，并加一句：“核对 formal 是否忠实于题面：每个题干条件都有对应约束、无题干之外的条件、选项表达式与选项文字意思一致（全称/特称、或的相容、端点、主体）、ask 与设问一致；返回 formal_ok 与 formal_reason，不忠实则 REJECT。”
