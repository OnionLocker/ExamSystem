# Helium 细分知识点专项 4 套 40 题 · 终审、入库与上线验证

2026-12-19（UTC+8），EXA-38，仓库 `/home/russellyuan/ExamSystem`，分支 `main`，基线 `0abbc77`。翻译推理、行程问题、逻辑填空、比重 4 套专项均通过独立终审并入库，每套 10 题，共 40 题，新增 2 篇材料。资料分析 3 张图表均可从线上下载，未重新构建或重启服务。

## 专项出题耗时、盲解与终审

本轮采用专项模式（focused drill），保留目标考法，覆盖同一知识点下的不同细分考法，仅对题材和数字去重。4 套并发出题，最早于 18:02:59 开始，最晚于 18:36:09 通过终审，出题阶段实际用时约 33 分钟。各模块用时有重叠，不能相加。

4 套定稿均通过独立 Helium Stage-2 终审，结论均为 `SET_VERDICT: PASS`。

| 模块·专项 | 批次 | 出题耗时 | 盲解 | 难度均分 | 题风均分 | 终审通过日志 |
|---|---|---:|---:|---:|---:|---|
| 判断推理·翻译推理 | `ai-helium-luoji-20261219-drill-fanyi01` | 19.9 分钟 | 10/10 | 3.10 | 3.85 | `/tmp/exa34/stage2_audit_r1.log` |
| 数量关系·行程问题 | `ai-helium-shuliang-20261219-drill-xingcheng01` | 27.9 分钟 | 10/10 | 3.15（单题最低 3.0） | 3.95（最低 3.5） | `/tmp/exa35/stage2_audit.log` |
| 言语理解·逻辑填空 | `ai-helium-yanyu-20261219-drill-tiankong01` | 31.4 分钟 | 10/10 | 3.15（最低 3.0） | 4.25（最低 3.5，Q007） | `/tmp/exa36/stage2_audit.log` |
| 资料分析·比重 | `ai-helium-ziliao-20261219-drill-bizhong01` | 18.5 分钟 | 10/10 | 3.15 | 4.10（最低 3.5） | `/tmp/exa37/stage2_audit.log` |

- 翻译推理首审判定为 `FAIL`，难度均分 3.00 压线，开头句式单一等问题见首审日志 `/tmp/exa34/stage2_audit.log`。单题修订后通过复审，Python 穷举核验 10/10。
- 行程问题通过 Python 精确核验，结果为 10/10。
- 逻辑填空经 4 轮单题修订，套内 48 个选项词均不重复。
- 比重首轮通过，0 返工。全套含 2 篇材料、3 张图，Python 核验 10/10，舍入区间稳定。

## 导入前校验与导入

发布步骤于 2026-12-19 18:37:31（UTC+8）开始。按上表顺序逐批执行 `node scripts/validate-batch.mjs` 和 `node scripts/import-batch.mjs`。4 个批次均通过校验，每批 10 题。导入均输出「Helium 多题套校验通过，按独立盲解终审放行」，退出码均为 0。资料分析批次同时复制了 3 张图片。

本轮未修改 `scripts/`、`src/` 或任何已终审题目内容。

## 备份与入库核验

入库前用 Python `sqlite3` 的 `src.backup` 将 `data/exam.db` 备份至 `/tmp/exa38/exam.db.bak`，备份文件的 SHA-256 为 `efd2e763271d5f47d56aeec85d1f1d48009b684c71f50fac2bbea21c9b6d324e`。备份与入库后的数据库执行 `PRAGMA integrity_check` 均返回 `ok`。

入库后使用全列 `EXCEPT` 与备份逐行比对，三张表的原有行均未改动或删除。

| 表 | 备份时行数 | 入库后行数 | 原有行改动或删除 | 新增行 |
|---|---:|---:|---:|---:|
| `questions` | 9202 | 9242 | 0 | +40 |
| `materials` | 424 | 426 | 0 | +2 |
| `reference_questions` | 1367 | 1367 | 0 | 0 |

逐题将入库的题干（`stem`）、选项、答案（`answer`）和解析与各批次的 `questions.json` 比对，4 套的 `mismatches` 均为 0。新增的 2 篇材料正文与 `materials.json` 比对，`mismatches` 为 0。

| 批次 | 题数 | 题目 ID | `sub_category` 分布 | 材料 ID |
|---|---:|---|---|---|
| `ai-helium-luoji-20261219-drill-fanyi01` | 10 | 17037–17046 | 逻辑判断 10 | 无 |
| `ai-helium-shuliang-20261219-drill-xingcheng01` | 10 | 17047–17056 | 数学运算 10 | 无 |
| `ai-helium-yanyu-20261219-drill-tiankong01` | 10 | 17057–17066 | 逻辑填空 10 | 无 |
| `ai-helium-ziliao-20261219-drill-bizhong01` | 10 | 17067–17076 | 比重 7、综合分析 2、盐水类 1 | 768、769 |

## 资料分析图表

逐张核对 `batches/ai-helium-ziliao-20261219-drill-bizhong01/images/` 下的批次原图和 `public/q-images/ai-helium-ziliao-20261219-drill-bizhong01/` 下的发布文件，再从 `http://127.0.0.1:5173/q-images/ai-helium-ziliao-20261219-drill-bizhong01/<文件>` 下载。3 张图均返回 HTTP 200，`Content-Type` 均为 `image/png`。每张图的原图、发布文件与线上下载内容的 SHA-256 完全一致。

| 材料 | 材料 ID | 文件 | 大小 | SHA-256 |
|---|---:|---|---:|---|
| M001 | 768 | `m01-table.png` | 92402 B | `a6c8806b376393741c82205f91effa15f2603524595a72c103e89c79e216c3cb` |
| M002 | 769 | `m02-bars.png` | 32326 B | `c5b8acaa0880e8d32b2beaf4ca16fede3c6744ccf38f54126f1b049f2467eade` |
| M002 | 769 | `m02-pie.png` | 32797 B | `93f6a2f23b71fd03448ee2608e4b72b45cdc8b1bee433acaafbfd303f585b0ea` |

## 线上验证

通过 HTTP 和 HTTPS 访问首页，并核验后端健康检查接口，均返回 HTTP 200。

| 地址 | HTTP 状态码 | 内容类型或响应正文 |
|---|---:|---|
| `http://127.0.0.1:5173/` | 200 | `text/html` |
| `https://127.0.0.1:5173/`（`curl -k`） | 200 | `text/html` |
| `http://127.0.0.1:3001/api/health` | 200 | `{"ok":true,"service":"exam-system-backend"}` |
