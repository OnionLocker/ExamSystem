# AGY / DSH 出题通用流程（精简核心版）

本文件规定**所有文字题（数量 / 言语 / 文字逻辑 / 政治 / 常识）**共用的自写、独立审核与脚本入库步骤。具体模块的题型与子考法约束，只再读对应的一份 `dsh-*.md` 即可。

> **专用入口（不走下文 6 步）**：
> - 资料分析（4 篇 20 题）：只读 [dsh-ziliao.md](dsh-ziliao.md) + [ziliao-paper-styles.md](ziliao-paper-styles.md)
> - 申论（县镇卷 / 省市卷）：只读 [dsh-shenlun.md](dsh-shenlun.md) + [shenlun-style.md](shenlun-style.md)
> - 图形推理（12 类程序出图）：直接调用 `scripts/quiz_lite.py`（自动转 `figure_quiz.py`，全程不写题）
> - 多套并发 / 混合模块调度：另读 [dsh-multi-paper.md](dsh-multi-paper.md)

---

## 一、参数与目录规范

- **工作目录**：`W=/home/ubuntu/ExamSystem/data/manual-dsh/<batch_id>/`
- **批次号格式**：`YYYYMMDD_dsh_<模块或考点>_<两位序号>`（如 `20261207_dsh_数量_01`）。失败重导沿用原 `batch_id`，绝不换号绕过。
- **模块名**：`数量关系` / `言语理解与表达` / `判断推理` / `政治理论` / `常识判断`
- **动态知识目录查询**：用户点父知识点直接传完整三级标签；点细分考法先运行：
  ```bash
  node scripts/knowledge-content.mjs catalog '<模块或完整三级标签>'
  ```
- **灵活专项入口**（点名考点/变式/题量）：
  ```bash
  python3 scripts/quiz_gm.py --module '<模块>' --point '<知识点>' [--variant '<变式>'] --count <题量> --actor dsh --plan-only
  ```

---

## 二、文字题标准 6 步（`--dsh-import`）

### 第 1 步：生成蓝图并冻结 `plan.json`
- 综合卷（默认 15 题，与每日卷同一配比与轮换）：
  ```bash
  mkdir -p "$W"
  python3 -c "import sys,datetime; sys.path.insert(0,'scripts'); import daily_paper_scheduler as d; print(d.blueprint_of('<模块>', datetime.date.today()))" > "$W/blueprint.json"
  ```
  数量/逻辑多套综合卷传 `rotation_index=round_index`；专项或用户指定范围则直接构造 `{"slots":[...]}`。
- 冻结计划（**必存 `plan.json`**，后续全部命令统一加 `--plan-file "$W/plan.json"`，避免入库其他套后变式与题材被重算）：
  ```bash
  python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' \
    --blueprint "$(cat "$W/blueprint.json")" --plan-only > "$W/plan.json"
  ```
- 读 `plan.json`：每题的 `kaofa_variant_name`、`definition`（讲解卡）、`gd_references` / `gd_anchor`、`theme_plan` 均已由程序按子考法切片下发。

### 第 2 步：按子考法变式写题到 `W/questions.json`
- 逐题按冻结的 `kaofa_variant_name` 与 `theme_plan` 命题，同时带齐字段：`stem`、`options`、`answer`、`analysis`、`question_type`、`theme_meta`（`domain / scene / actors / core_issue / argument_structure(逻辑必填) / seed_id`；库外新场景写 `seed_id: "custom"`）。
- 题材避重以 `theme_plan` 为准；**子模块/子考法的硬约束**严格按对应 `dsh-*.md` 执行。

### 第 3 步：打乱正确项字母（仅文字单选）
```bash
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' \
  --blueprint "$(cat "$W/blueprint.json")" --plan-file "$W/plan.json" \
  --balance-options "$W/questions.json" > "$W/balanced.json"
```
- 数量/资料的纯数值选项必须保持升序或降序，程序会自动跳过换位（答案字母分布须在写题时通过挑档位均衡，任一字母 ≤40%）；判断正误题固定 A/B 含义不打乱。
- 禁止原地重定向覆盖输入文件；此后若再改任何选项，必须重跑第 4 步。

### 第 4 步：机械预检与生成审核包（`--dsh-claims --dsh-kit`）
```bash
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' \
  --blueprint "$(cat "$W/blueprint.json")" --plan-file "$W/plan.json" \
  --dsh-claims "$W/balanced.json" --dsh-kit "$W/kit"
```
- `precheck_issues` 非空前**不派审**（字数上限、formal 唯一解、必填字段、撞题、数量解析算式复算均在此拦截）；逐项核对 `precheck_warnings` 防止解析字母错位。
- 新逻辑每轮写入全新 `W/review-rN/kit` 并走 `logic_review_round.py prepare`（见 `dsh-logic.md`）。

### 第 5 步：派独立子 Agent 审核（干净上下文）
- **角色隔离**：作者不得兼任本套审核；每个审核子 Agent 用无历史上下文，只读本组 `*.prompt.md` 与对应输入/模板，不读规则文档或旧轮审核结论。
- **盲解官**：只给题干与选项（严禁泄露答案、解析、作者设计或目标难度）；输出 `answer / steps / also_valid / unsolvable / actual_difficulty / difficulty_reason`。
- **考官**：给题干、选项、标答、解析、讲解卡、`kaofa_variant_name`、`claims` 及真题锚点；输出五维标志、`variant_match`、模块专属核查字段及 `issues`。
- **独立核查官**：言语按 kit 派第三角色核对 `usage_checks`；新逻辑采用两审制（`two-role-v1`），由考官承接 `usage_checks` 与 `question_check`。
- **返修原则**：缺字段交原角色补齐（绝不手工补 `true`）；改题只修被点名的题并重跑第 4 步，按实际变更范围重审。仅存在“盲解与标答不一致”且其余检查全过时，可派一次独立中立裁决官。

### 第 6 步：组装、预检与入库
```bash
# 组装 review.json（新逻辑改用 logic_review_round.py collect）
python3 scripts/dsh_kit.py assemble "$W/kit"

# 预检（不入库、不占 batch_id，含题材语义审计与闸门全校验）
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' \
  --blueprint "$(cat "$W/blueprint.json")" --plan-file "$W/plan.json" \
  --dsh-check "$W/kit/review.json"

# 预检 status=checked 且完成模块终验后正式入库
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' \
  --blueprint "$(cat "$W/blueprint.json")" --plan-file "$W/plan.json" \
  --dsh-import "$W/kit/review.json"
```
- 正式导入若失败，证据会自动移入 `_dsh-failed/` 留档；沿用原 `batch_id` 与 `plan.json` 修复后重导。
- 成功后汇报：**批次号、入库题数、总用时、返修轮数**，不在对话中打印题干、选项或答案。
