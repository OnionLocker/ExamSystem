# 政治理论与常识判断出题约束（自包含模块卡）

与 [workflow-core.md](workflow-core.md) 配合使用；本文收拢政治理论与常识判断的**原文准入、查新动作、子题型规范与审核字段**。需要补充新原文准入边界时，另加载 `.agents/skills/politics-source-intake/SKILL.md`。

---

## 一、原文驱动与查新动作（出题前置硬门槛）

政治与常识强制以**已核验权威原文快照**为唯一事实依据，**绝不凭模型记忆或搜索摘要出题**，亦不调旧 `quiz_generator.py`。

```bash
# 1. 查当前已登记原文库存及 update_review_due 状态
python3 scripts/policy_sources.py status

# 2. 读已缓存原文正文与段落 ID（切勿猜内部文件路径）
python3 scripts/policy_sources.py show <来源ID>

# 3. 联网读官方原文与最新发布栏目（补源/查新）
python3 scripts/policy_sources.py inspect '<HTTPS权威地址>'

# 4. 补登新源（只接受政府/人大/主管部门/求是/权威机构 HTTPS 原文）
python3 scripts/policy_sources.py add @data/manual-policy-sources/spec-<topic>.json

# 5. 完成查新后登记核验回执（每个 URL 须含 20–500 字连续原文 quote 与具体 finding）
python3 scripts/policy_sources.py review-updates @data/manual-policy-sources/review-<date>.json
```
- **选源参数**：单批通过 `--sources id1,id2` 选择 1–8 份相关来源（默认 `--as-of` 今天）；废止或被替代文件须标 `expires_at` / `superseded_by`，现行法律须核实 `effective_at`，不得拿旧法答现行法。
- **禁止伪造核验**：HTTP 200 不等于无修订；未验证的 `candidates.json` 候选不能直接参与出题。

---

## 二、子模块与题型硬约束

### 1. 模块题型配比与答案编码
- **政治理论**：默认 10 题（回忆版参考 `4 判断 + 4 单选 + 2 多选`；每日卷判断题 ≤2 成用 `2 判断 + 6 单选 + 2 多选`），5 题用 `2/2/1`，1 题默认单选；用户指定题型优先。
- **常识判断**：默认 5 题，全单选（覆盖法律、科技、经济、史地人文、广东省情，跨卷平衡优先于强凑每卷五类）。
- **答案编码**：判断固定 `A`=正确 / `B`=错误（不打乱）；单选 `A–D`；多选为完整排序字母串（少选错选均不得分）。

### 2. 命题质量红线
- **先定知识辨析点，再绑原文段落**：每个槽位绑定具体 `source_id` 与 `policy_point` 段落，题目只能引用所绑来源；不因文章权威就拿普通句子硬凑题。
- **禁止纯修辞近义词互换题**：仅靠评论文章里“分歧/争执/隔阂”这类修辞搭配分胜负、知识含义无实质冲突的，考官以 `style_ok=false` 退回。
- **严防逻辑误判**：
  - “原文未提及”不等于事实为假；
  - “超过 25%”可推出“超过 20%”，除精确原文阈值设问外，**禁止把仍被原文蕴含的弱化表述当错项**；
  - 不得给选项擅加“仅/单向/逐一”等限定后判错；科技题须严格区分「科学事实 / 政策目标 / 阶段进展 / 已取得成果」；法律题须同时核对一般规则、例外与生效时点。
- **默认难度 `mid`**：来自概念关系、责任主体、目标与手段、适用条件或情境应用辨析，不靠生僻死记凑难；古语主旨题须有原文依据且唯一。
- **解析固定三段式**：`【依据】`（对应原文条款/事实）→ `【易混对照】`（点清最易误选项的混淆点）→ `【记忆钩子】`。

---

## 三、独立审核口径（`policy_quiz.py`）

独立盲解与考官须严格按 `policy_quiz.py` 的 `BLIND` / `EXAMINER` / `CHECK_SCHEMA` 输出完整证据，**不得简化为通用五维标志**：
- 每个选项（判断题为 `statement`）必须填写 `checks`、主体/前提/强度对照、`source_relation` 与**原文连续引文**；
- 双方均须给出 `selection_rule`；有 `policy_point` 时必须核验指定段落；
- 考官另须核对 `source_ok`（出处真实支持标答且无断章取义）与 `unsupported_analysis_claims`（解析不得夹带未证断言）；
- `--dsh-check` 与服务器审核共用同一校验闸门，缺引文、错引或无依据断言均直接拦截。
