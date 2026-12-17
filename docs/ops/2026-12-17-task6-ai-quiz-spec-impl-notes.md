# Task 6 Phase 2 · 五道整体配比和 SVG

2026-12-17，基于本地 main 的 `00fb185`。本阶段交付外部生成规范、目录校验、导入兼容和前端显示。没有集成任何模型客户端，没有生成正式题组、执行 Neon 审核、推送或部署。

## 文件和行为

| 位置 | 变化 |
|---|---|
| [规范入口](../ai-quiz-spec/README.md) | 字段说明、JSON Schema、三个模块指南、盲解表和可校验的五题目录 |
| `scripts/validate-batch.mjs`、`scripts/validate-svg.py` | 沿用 500 KiB 警告和 2 MiB 上限。用 Python 标准库按批解析所有引用的 SVG，拒绝损坏的 XML、脚本、事件属性、外链等。文件直接放在 images/ 下 |
| `scripts/full-ratio-5.mjs` | 限定五槽、顺序、ID、题型、答案格式、中文解析、学科和图片。第 3 题标为空间类时重放现有 CLI，逐张比对 SVG。未改动空间内核 |
| `scripts/import-batch.mjs` | 新流程独立盲解，允许省略参考包与 style_marker。导入前检查 ID 冲突，沿用图片复制和路径重写。其他 AI 流程继续查旧闸门，日练来源规则不变 |
| `src/aiPractice/practiceModules.js`、`AIQuizHome.jsx`、`AIQuizSession.jsx` | 默认按创建时间列出，时间页按批次日期查找。显示「混合」、来源和套号，合版 SVG 使用紧凑选项。沿用现有 img、FigureImage 与生产端 image/svg+xml |
| `scripts/test-ai-quiz-spec.mjs` | 新流程正反例、SVG、四个空间子命令、普通文字批次和题组展示测试 |

## 后续生成和入库

外部作者从[规范入口](../ai-quiz-spec/README.md)开始，为每套分配新 ID。设置 `generation.pipeline=ai-quiz-spec-fullratio5`、`question_count=5` 和 `full_ratio_slots=[1,2,3,4,5]`。按言语、数量、图推、科学、资料写五题。空间题按[图推指南](../ai-quiz-spec/modules/figure-reasoning.md)保存输入并调用 `scripts/spatial-kernel.mjs`。科技标签只在第 4 槽兼容，跨五套保留的学科配比由生成方核对。

```sh
batch=/tmp/ai-fullratio5-20261217-river-01
node scripts/validate-batch.mjs "$batch"
```

由人工或 Neon 按[盲解表](../ai-quiz-spec/neon-blind-solve-rubric.md)先独立解完五题，后对照答案与解析。**只有获准入库且本套结论为 `SET_VERDICT: PASS`，才执行下面的写入命令。** 该流程导入时重跑结构和 SVG 校验，不要求旧版 `.gate.json`。脚本不验证外部盲解报告，操作者须核对报告与最终文件一致。示例仅供测试。

```sh
node scripts/import-batch.mjs "$batch"
```

## 本阶段实测

- `node scripts/validate-batch.mjs docs/ai-quiz-spec/examples/sample-fullratio5` 通过，5 题，无警告。验证环境将 `EXAM_DB` 指向临时路径。JSON Schema 接受样例并拒绝 5 个反例，文档链接、投影示例和隐藏答案导出命令通过检查。
- `node --test scripts/test-ai-quiz-spec.mjs` 27/27，`node --test scripts/test-spatial-*.mjs` 53/53。改动的 JS、JSX、MJS 文件 ESLint 通过。
- 在临时源码副本中使用全新的临时 SQLite 和独立 public 目录运行真实导入命令。按样例 batch_id 核对 5 道题、1 篇材料、6 张逐字节一致的 SVG、来源及题干和选项的公开路径。该批次没有日练或参考包绑定，重复导入被拒绝。
- `npm run build` 在临时源码副本通过。Vite 提示部分分包超过 500 kB。项目构建脚本会发布入口页，故将输出隔离在临时 dist，仓库不跟踪 dist，本机生产目录未改。
- Playwright Chromium 1440×1050，临时构建、模拟 API 和临时导入结果。默认页和时间页可见，图形题目页无误收，五题顺序正确，六张 SVG 正常解码，图推放大和资料显示可用，pageerror 为 0。未连接正式 API。

## 正式库只读计数

开发前后只用 SQLite URI `file:data/exam.db?mode=ro&immutable=1` 查询以下六项 `COUNT(*)`。未对正式库执行写入、初始化、迁移或导入，未更改题库和学情。

| 表 | 开始前 | 完成后 |
|---|---:|---:|
| questions | 8987 | 8987 |
| practice_sessions | 404 | 404 |
| practice_answers | 5844 | 5844 |
| practice_drafts | 3847 | 3847 |
| mistakes | 1160 | 1160 |
| materials | 414 | 414 |

## Neon 首轮审核修复

[首轮审核日志](2026-12-17-task6-neon-audit-round1.log)指出紧凑选项误触发了题干隐藏。做题和复盘页现用 `hasChoiceSheet` 控制选项布局，仅当 `stemEmbeddedInImage` 识别出审定版 `-question.png` 合版题时才给文字题干加 `sr-only`。合版 SVG 和单张空间内核 SVG 均保留可见题干与紧凑字母选项。

`scripts/test-inline-review.mjs` 新增三种题图的 SSR 回归断言。隔离 Chromium 使用模拟 API 验证两页共 6 种组合均通过，AI 规范 27/27、空间 53/53、改动文件 ESLint 均通过。
