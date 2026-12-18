# EXA-21　第三站 · 数学运算（shuliang-5）混测校准

2026-12-19，`main`，基线 `7187801`。广东数学运算 5 题专练模块两套共 10 题通过 Neon 独立审核并入库。两套合计覆盖 8/8 个主题，跨套同构 0 题。

## 第一阶段 · 规范与工程

- 新增[出题规范](../ai-quiz-spec/modules/shuliang-5.md)、[字段说明](../ai-quiz-spec/shuliang-5-schema.md)、[JSON Schema](../ai-quiz-spec/shuliang-5.schema.json)、[清单示例](../ai-quiz-spec/examples/shuliang-5.manifest.json)和确定性校验器 `scripts/shuliang-5.mjs`。接入 `scripts/module-5.mjs` 和 `scripts/validate-batch.mjs`，前端 `src/aiPractice/practiceModules.js` 将数学运算专练归入「数量关系」。
- `test-ai-quiz-spec.mjs` 86/86 通过，`test-practice-modules.mjs` 通过。广东数学运算真题回放 84/84，0 误拦。Neon 只读审核结论为 `VERDICT: PASS`。

## 两轮盲混测与校准

- **R1 · set01 v2**　将 5 道 AI 题与 5 道广东省考真题混排。Neon 发现 AI 题设问常省略“则”，题干为排除例外反复补充限制，还出现“三灯均按”“均分派往……调研点驻点”等过于简略的说法。
- **R2 · set02 v2 → v3**　v2 的 Q001 仅凭影长 `s > 10` 就能锁定 D（12米），无需使用平移条件，难度 2.0/5，题风 2.5/5。Hydrogen 将 v3 题干精简至 77 字，选项改为 10、12、15、20，边界排除后仍有三项可选。统一排版后再与 5 道广东省考真题混排，Neon 仍能从课本用语、冒号和分号的用法、选项间距突变辨认来源。两轮发现已写入[题风建议](../ai-quiz-spec/modules/shuliang-5.md#纯广东卷盲混测后的写作建议)，未收紧校验器。

两套定稿均通过 `scripts/validate-batch.mjs` 校验和 Python 精确复算。Neon 分两阶段独立盲解、对照复核，两套结论均为 `SET_VERDICT: PASS`。

| 批次 | 盲解 | 平均难度 | 题风均分（最低分） | 难度 ≤ 1.5 | 跨套同构 |
|---|---:|---:|---:|---:|---:|
| `ai-shuliang5-20261219-set01` v2 | 5/5 | 3.10/5 | 4.10/5（3.5） | 0 题 | 0 题 |
| `ai-shuliang5-20261219-set02` v3 | 5/5 | 3.10/5 | 4.00/5（3.5） | 0 题 | 0 题 |

## 入库与线上验证

- 入库前将 `data/exam.db` 主文件备份至 `/tmp/exa21/exam.db.bak`。**该备份单独打开仅有 9037 题，缺少上一站 `ai-shutui5-20261219-set02` 的 5 题，不能单独用于回滚。**
- 通过 `scripts/import-batch.mjs` 从 `batches/` 依次导入上述两批，各 5 题。用主文件和 WAL 的隔离副本核对，`questions` 从 9042 行增至 9052 行（+10），原有题目及 `reference_questions` 的 1367 条记录均未改动。
- 记录时 `:5173` 首页与 `:3001/api/health` 均返回 HTTP 200。按计划，本记录写毕后由编排器重建前端、重启服务，复核两处均返回 HTTP 200 后提交并推送至 `origin/main`。
