# EXA-20　第二站 · 数字推理（shutui-5）混测校准

2026-12-19，`main`，基线 `a983748`。广东数字推理 5 题专练模块两套共 10 题通过 Neon 独立审核并入库。末轮纯广东卷盲混测中，Neon 对其中 5 题的 AI 来源判断降至中等置信度（Medium）。

## 第一阶段 · 规范与工程

- 新增[出题规范](../ai-quiz-spec/modules/shutui-5.md)、[字段说明](../ai-quiz-spec/shutui-5-schema.md)、[JSON Schema](../ai-quiz-spec/shutui-5.schema.json)、[清单示例](../ai-quiz-spec/examples/shutui-5.manifest.json) 和 `scripts/shutui-5.mjs`。更新 `scripts/validate-batch.mjs`、`scripts/module-5.mjs`、`src/aiPractice/practiceModules.js`、[广东难度锚点](../ai-quiz-spec/guangdong-difficulty-anchors.md)、[Neon 盲解表](../ai-quiz-spec/neon-blind-solve-rubric.md)及配套测试。
- `test-ai-quiz-spec.mjs` 61/61 通过，`test-practice-modules.mjs` 通过。广东数字推理真题回放 44/44，0 误拦。Neon 只读审核结论为 `VERDICT: PASS`。

## 三轮盲混测与校准

- **R1 · set01 v1**　Neon 独立审核通过，盲解 5/5，平均难度 3.00/5，题风均分 4.20/5。将 5 道 AI 题与 5 道广东省考真题混排后，发现五处痕迹，分别为答案全落在 B、C，错项穷举组合或间距悬殊，数列刻意拉长，各组同一位置的独立取值意外成等差，滥用 LaTeX 或照搬教科书规律。Codex 将五条写入 `shutui-5.md`，批次校验器要求五题答案至少覆盖 3 个字母，且至少 1 题选 A 或 D。
- **R2 · set01 v2**　已修订 Q001–Q004，Q004 题风 5.0/5。Neon 独立审核发现 Q005 四项首尾固定为 `6__9`。混测另发现 Q003 两空各取出现最多的值，取交集就能猜中正解。
- **R3 · set01 v3、set02**　set01 将 Q003 改为对称 2×2 配对，换掉 Q005，新题为 `546，9612，9113，488，8517，（ ）`，答案 `7218`，选项按 2+2 配对。set02 另选规律组合，含幂次数列和小数机械划分。Neon 对两套的独立审核结论均为 `VERDICT: PASS`。

| 批次 | 盲解 | 平均难度 | 题风均分（最低分） | 难度 ≤ 1.5 | 跨套同构 |
|---|---:|---:|---:|---:|---:|
| `ai-shutui5-20261219-set01` v3 | 5/5 | 3.20/5 | 4.30/5（4.0） | 0 题 | 0 题 |
| `ai-shutui5-20261219-set02` | 5/5 | 3.10/5 | 3.70/5（3.0） | 0 题 | 0 题 |

末轮盲混测（Clean）将两套题分别与 5 道广东省考真题混排。Neon 对 5 题的判断置信度降至 Medium，分别为 set01 的 Q004、Q005 和 set02 的 Q001、Q003、Q004。三处次要线索也已写入规范，分数选项不得固定分子，双空避免按两列众数取交集，小数和机械划分取数时穿插降序、重复数字和少量零。

## 入库与线上验证

- 入库前将 `data/exam.db` 备份至 `/tmp/exa20/exam.db.bak`。上述两批各导入 5 题，`questions` 从 9032 行增至 9042 行（+10）。`reference_questions` 的 1367 条记录均未改动。
- 两批均通过 `scripts/validate-batch.mjs` 校验，各 5 题。按计划，本记录写毕后随即重建前端、重启服务并推送至 `origin/main`。
