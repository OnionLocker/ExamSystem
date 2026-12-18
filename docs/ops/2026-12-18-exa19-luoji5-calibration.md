# EXA-19　第一站 · 逻辑判断（luoji-5）混测校准

2026-12-18，`main`，基线 `8871ede`。三轮混测后，两套共 10 题通过 Neon 独立审核并入库。末轮混测未发现结构性模板痕迹，Neon 仍识别出全部 AI 题（5/5）。

## 第一阶段 · 规范与工程

- 新增[出题规范](../ai-quiz-spec/modules/luoji-5.md)、[字段说明](../ai-quiz-spec/luoji-5-schema.md)、[JSON Schema](../ai-quiz-spec/luoji-5.schema.json) 和 `scripts/luoji-5.mjs`。更新 `scripts/module-5.mjs`、`scripts/validate-batch.mjs`、`scripts/import-batch.mjs`、`src/aiPractice/practiceModules.js` 及配套测试。
- 测试 50/50 通过，2020–2027 年广东省考逻辑判断真题回放 133/133，0 错误。Neon 审核结论为 `VERDICT: PASS`。

## 三轮盲混测与校准

- **R1 · set01 v1**　独立审核通过。混测发现五处痕迹，分别为题材扎堆、跨题复用连接词、设问不似广东卷、选项偏长且分两段、修饰语生硬。
- **R2 · set01 v2**　Neon 独立审核发现 Q2 将“储能电站梯次利用”扩大为“梯次利用”。混测另发现 20/20 个选项都用逗号分句、同题选项长短差不超过 2 字、设问漏写“如果为真”、翻译推理用“；而”串起多条前提、时下政策热词扎堆。前两轮发现均已写入 `luoji-5.md`。
- **R3 · set01 v3、set02 v2**　set02 已统一 Q2 的谓词，避免混淆物理状态与认知状态。Neon 对两套的独立审核结论均为 `VERDICT: PASS`。

| 批次 | 盲解 | 平均难度 | 题风均分（最低分） | 反模板违规 | 无逗号选项 | 同题选项长短差 |
|---|---:|---:|---:|---:|---:|---:|
| `ai-luoji5-20261218-set01` v3 | 5/5 | 3.10/5 | 3.70/5（3.0） | 0 | 10/20 | 8–12 字 |
| `ai-luoji5-20261218-set02` v2 | 5/5 | 3.10/5 | 3.70/5（3.5） | 0 | 10/20 | 6–12 字 |

末轮每次将 5 道 AI 题与随机抽取的 5 道 2025–2027 年广东省考真题混排。Neon 主要依据真题库的 OCR／转录痕迹（如“不知疲卷”、引号混用、句号后多余空格），以及 AI 套题固定的 2 + 1 + 1 + 1 配比与随机样本的差异。两处次要措辞线索也已写入规范，设问优先用“下列选项如果为真”，同套避免反复使用“据此认为”。

## 入库与线上验证

- 入库前将 `data/exam.db` 备份至 `/tmp/exa19/exam.db.bak`（46 MB）。用 `scripts/import-batch.mjs` 导入上述两批，`questions` 从 9022 行增至 9032 行（+10，ID 16857–16866）。原有 9022 道题和 `reference_questions` 的 1367 条记录均未改动。
- 执行 `npm run build` 重建前端并重启 `examsystem-web.service`。`examsystem-web.service` 和 `examsystem.service` 均为 `active`，`:5173` 和 `:3001/api/health` 均返回 HTTP 200。
