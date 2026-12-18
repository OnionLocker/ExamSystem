# EXA-22　第四站 · 言语理解（yanyu-5）混测校准

2026-12-19，`main`，基线 `737db9a`。广东言语理解 5 题专练模块两套共 10 题通过 Neon 独立审核并入库。两套均定稿于 v8，跨套同构 0 题。

## 第一阶段 · 规范与工程

- 新增[出题规范](../ai-quiz-spec/modules/yanyu-5.md)、[字段说明](../ai-quiz-spec/yanyu-5-schema.md)、[JSON Schema](../ai-quiz-spec/yanyu-5.schema.json)、[清单示例](../ai-quiz-spec/examples/yanyu-5.manifest.json)和确定性校验器 `scripts/yanyu-5.mjs`。接入 `scripts/module-5.mjs` 和 `scripts/validate-batch.mjs`，前端 `src/aiPractice/practiceModules.js` 将专练归入「言语理解与表达」。同步更新[盲解表](../ai-quiz-spec/neon-blind-solve-rubric.md#yanyu-5-言语理解)、[广东真题锚点](../ai-quiz-spec/guangdong-difficulty-anchors.md#言语理解难度与题风锚点)和规范、示例目录的 README。
- Neon 初审 `VERDICT: FAIL`，Codex 修复 6 项阻断问题后复审 `VERDICT: PASS`。补齐反模板规则后，`test-ai-quiz-spec.mjs` 104/104 通过，`test-practice-modules.mjs` 通过。广东言语真题回放 119/119，0 误拦。

## 两轮盲混测与校准

- **R1 · set01 v3**　将 5 道 AI 题与 5 道广东省考真题混排，Neon 以高置信度识出全部 5 道 AI 题。真题多取材于当代中国，AI 题缺少具体时地，常以“在……与……之间寻找平衡”起笔，泛称“研究表明”，多用“实则”“锚定”“依然在场”，设问和排版雷同。三空各取出现 3 次的词即可拼出正项，排序的首句和尾句均呈 3∶1，细节题选项按原文顺序排列，错项直接换成反义词。
- **R2 · set02 v1**　Neon 再次识出全部 5 道 AI 题（4 道高置信度、1 道中置信度）。线索包括“弥合这种空间错配”、刻意点明地域、“近年来……与此同时，多地……”四段式政论和千篇一律的“这段文字……”设问。双空四项按 2×2 穷举，空旁的“关键节点”直接提示选“嵌入”。

Codex 补入[广东题面与反模板硬禁令](../ai-quiz-spec/modules/yanyu-5.md#广东题面与反模板硬禁令)。每套至少 3 题取材于当代中国或中国具体地域文化，保留报刊截段感，轮换问法，禁用高频分析套话。细节判断须打乱选项与原句的对应次序，避免直接替换反义词。片段阅读正项不得照抄尾句。

校验器新增三类 `aiRule` 检查并配套单元测试。题面拦截部分高频套话。逻辑填空防止多数投票泄露，同一选项若有至少两空的词在各自列中出现 ≥3 次，即退回。排序禁止首尾泄露与 2×2 首尾塌缩，首句和尾句不得同时各有至少三项相同，且须有干扰项与正项同首同尾。

Hydrogen 将 set01 从 v3、set02 从 v1 分别改至 v8。两套定稿均通过 `scripts/validate-batch.mjs` 校验。Neon 分两阶段独立盲解、对照复核，两套结论均为 `SET_VERDICT: PASS`。下表按 Q001–Q005 列出第二阶段复核结果。

| 批次 | 盲解及答案 | 逐题难度 | 平均难度 | 逐题题风 | 题风均分（最低分） | 难度 ≤ 1.5 |
|---|---|---|---:|---|---:|---:|
| `ai-yanyu5-20261219-set01` v8 | 5/5，D/C/B/A/B | 3.5、3.0、3.0、2.5、3.5 | 3.10/5 | 4.5、4.5、4.5、4.0、4.5 | 4.40/5（4.0） | 0 题 |
| `ai-yanyu5-20261219-set02` v8 | 5/5，B/C/A/C/D | 3.0、2.5、3.0、3.5、3.0 | 3.00/5 | 4.0、4.0、4.5、4.5、4.0 | 4.20/5（4.0） | 0 题 |

set02 v8 第一阶段难度均分 3.00/5、题风均分 4.20/5，与复核一致。set01 v8 复核时对照的是 set02 v5。Neon 在 set02 v8 复核时逐题对照 set01 v8，确认两套定稿同构 0 题。

## 入库与线上验证

- 编排器在入库前通过 Python `sqlite3` 的 `backup()` 备份 `data/exam.db` 至 `/tmp/exa22/exam.db.bak`，包含 WAL 中已提交的数据。备份含 `questions` 9052 行、`reference_questions` 1367 行。
- 通过 `scripts/import-batch.mjs` 从 `batches/` 依次导入上述两批，各 5 题。`questions` 从 9052 行增至 9062 行（+10），`reference_questions` 的 1367 条记录未改动。`ai-yanyu5-20261219-set01-Q001` 至 `Q005` 对应 ID 16887–16891，`ai-yanyu5-20261219-set02-Q001` 至 `Q005` 对应 ID 16892–16896。
- 本记录写毕后，编排器计划重建前端、重启服务，核验 `:5173` 首页与 `:3001/api/health` 均返回 HTTP 200 后提交并推送至 `origin/main`。
