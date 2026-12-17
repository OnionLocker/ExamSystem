---
name: quiz-pipeline
description: >
  出题流水线按需路由入口（AGY / DSH 自写与独立审核）：政治理论、常识判断、数量关系、言语理解、文字逻辑判断、资料分析、图形推理（程序出图、已审原创与新题送审）、申论。
  收到“出题、来几题、测测我、刷题、专项、来一套”时加载本技能，按模块最多读取 2 份文档（通用流程 + 对应模块自包含约束卡），绝不通读无关模块。另支持从新真题提取考法、定位图推与科学推理原卷。
whenToUse: 用户要求出题、安排专项练习、整卷或明确更新真题考法时加载。排计划/复盘/审核不用本 skill。
version: 6.2.0
author: local
license: MIT
metadata:
  tags: [kaogong, 出题, ExamSystem]
  related_skills: [gd-gongkao-coach, politics-source-intake, speed-math]
---

# 出题流水线（按需路由入口）

本体系采用两层按需架构：
1. **规则文档层（每次最多读 2 份）**：先按任务读通用流程 [workflow-core.md](references/workflow-core.md)（资料/申论/图推直接进各自专卡），再只读下表当前模块 **1 份自包含约束卡**。
2. **子考法约束层（脚本自动切片）**：跑 `--plan-only` / `plan` 时，程序自动从网页知识树、`kaofa-variants.json`、真题参照池切出本批每题的子考法定义与变式，无需 AI 手动通读 JSON。

## 一、铁律

1. **绝不绕过流程出题**：自写题目必须经独立盲解/考官审核、预检与闸门脚本入库，不得手写跳过 `check/import`。
2. **失败如实报告**：脚本报错或预检未过按原文返修，不得手改审核证据、虚标难度或换 `batch_id` 绕过。
3. **对话不剧透题目**：出题成功只报批次号、题量、耗时与返修轮数，不打印题干、选项和答案。
4. **出题会话绝不改系统代码**：命中流程缺口记录并报告维护，不就地改 `scripts/**`、`server/**`、`src/**`。
5. **服从用户指定范围与能力边界**：先按 [选题纪律](../gd-gongkao-coach/references/practice-selection.md) 核对范围；科学推理和 12 类表外图推不开放 AI 出题。

## 二、按模块一跳路由（只读当前模块，不跨文件拼图）

| 模块 / 任务 | 必读文档（严格按需） | 核心脚本入口 |
|---|---|---|
| **数量关系（含数推）** | [workflow-core.md](references/workflow-core.md) + [数量约束卡](references/dsh-quantity.md) | `scripts/quiz_lite.py`、`scripts/dsh_kit.py` |
| **文字逻辑判断** | [workflow-core.md](references/workflow-core.md) + [逻辑约束卡](references/dsh-logic.md) | `scripts/quiz_lite.py`、`hermes-skills/quiz-pipeline/scripts/logic_review_round.py`、`scripts/logic_model.py` |
| **言语理解** | [workflow-core.md](references/workflow-core.md) + [言语约束卡](references/dsh-yanyu.md) | `scripts/quiz_lite.py`、`scripts/dsh_kit.py` |
| **政治理论 / 常识判断** | [workflow-core.md](references/workflow-core.md) + [政治常识约束卡](references/dsh-policy.md) | `scripts/policy_sources.py`、`scripts/quiz_lite.py` |
| **资料分析（4篇20题）** | [资料核心约束卡](references/dsh-ziliao.md) + [广东卷面规则](references/ziliao-paper-styles.md) | `scripts/ziliao_dsh_paper.py`、`hermes-skills/quiz-pipeline/scripts/ziliao_batch_scaffold.py`、`ziliao_cards.py`、`ziliao_review_guard.py` |
| **申论（县镇卷/省市卷）** | [申论出题约束卡](references/dsh-shenlun.md) + [申论风格](references/shenlun-style.md) | `scripts/shenlun_quiz.py`（`check_rubric / submit / import`） |
| **平面与空间推理（已审原创、精确点名或新题送审）** | [开放图推共用约束](references/figure-open.md) | `scripts/quiz_lite.py --figure-set plane/space/all` 选已审稿，现场创作单独送审 |
| **图形推理（12类程序出图）** | 下方「三、程序出图清单」+ [两档参数](references/gd-figure-two-tier.json) | `scripts/quiz_lite.py`（自动转 `scripts/figure_quiz.py`，全程不写题） |
| **多套并发 / 混合调度** | 另加读 [多套并发调度](references/dsh-multi-paper.md) | 共用容量队列 |
| **纯算式速算专项** | `.agents/skills/speed-math/SKILL.md` | `node scripts/speed-math.mjs create '<JSON>'` |

## 三、程序出图题型清单（图形推理，仅限 12 类）

由 `scripts/quiz_lite.py` 自动转 `scripts/figure_quiz.py`（支持 `easy/mid`，默认 `mid`，停用 `hard`；不可与文字逻辑混在同一蓝图）：

- **空间类**：`判断推理-图形推理-空间类-六面体` / `三视图` / `立体拼接` / `立体旋转` / `折纸剪纸` / `截面`（或父级 `判断推理-图形推理-空间类`）
- **平面类**：`特殊规律-平面拼接`、`黑白块类`、`数量规律`、`位置规律`、`属性规律`、`样式规律`

### 考法选题与新卷更新

- 用户明确要求从新卷提取、更新考法时，只读[考法选题试点](references/kaofa-pilot.md)走教研流程。普通出题无需加读。闲聊、排学习计划仍不调用工具。
- 出题时要按近期真题、个人薄弱点选题，或点名一个图推细分考法时，用 `python3 hermes-skills/quiz-pipeline/scripts/kaofa_plan.py list --scope '<模块或完整标签>' --query '<关键词>'` 定位，改用 `plan --scope '<范围>' --count N [--method '<唯一编号>'] [--route generate|reference] [--snapshot -]` 选题。快照只用本轮已有原文或允许的 compact 输出。一个范围一批，用户点名优先，缺口如实报告。
- `reference` 只定位原卷，按卷号、页码、题号使用真题，注意原卷可能印有答案。`material` 走资料专卡。纯 `figure` 或同模块纯 `text` 可加 `--blueprint`，交原 `quiz_lite.py --blueprint @文件 --batch-id 批次号 --plan-only` 复核。文字继续按专卡独立审核，核准的程序图推以相同蓝图去掉 `--plan-only` 执行。不得为图推设置外部模型开关。
- 用户点名的细分动作若无法保证，禁止只传大类标签碰运气。尤其要区分堆叠选视图与双色双视图反推。程序族直接出图不接受 `--variant`、主题或额外考法约束。审定题入口支持精确 `--variant`，先用 `python3 scripts/figure_inventory.py` 查询。点名时仅可使用能够兑现的来源。若本机默认 Python 缺绘图依赖，可在仓库根目录先执行 `source tmp/figure-check-venv/activate.sh`（仅本机存在该文件时）。

## 四、常用查询速查

- **当前网页知识目录与稳定 tag**：`node scripts/knowledge-content.mjs catalog '<模块或三级标签>'`
- **考法变式与薄弱变式**：`python3 scripts/kaofa_variants.py list|weak '<知识点>'`（增改删仅走 CLI，不手改 JSON）
- **单题型灵活出题**：`python3 scripts/quiz_gm.py --module '<模块>' --point '<知识点>' [--variant '<变式>'] --count <题量> --actor dsh --plan-only`
