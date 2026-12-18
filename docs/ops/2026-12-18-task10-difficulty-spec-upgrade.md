# Task10 AI 题库难度规范升级与 Neon PASS 审计记录

2026-12-18（UTC+8） · `main` · 基线 `b53c1d0` · 实现提交 `bf99550`

**Neon（`gemini-4-neon-xhigh`）独立只读审计结论为 `VERDICT: PASS`，无阻断问题。** 审计原文见 [`docs/ops/2026-12-18-task10-neon-audit.log`](2026-12-18-task10-neon-audit.log)，与 `/tmp/task10-neon-audit.log` 逐字节一致。

## 受审提交的改动

`b53c1d0..bf99550` 共改动 14 个文件，新增 302 行，删除 42 行。

### 出题规范与 JSON Schema（`docs/ai-quiz-spec/`，11 个文件）

- `README.md`、`guangdong-difficulty-anchors.md`、`neon-blind-solve-rubric.md` 统一出题与盲解的难度标准，新增 7 组对照样例。逐题按 1–5 分独立评分，可打半分。五题中至少 2 题 ≤ 1.5 分，或未取整均分 < 2.5 分，即以 `DIFFICULTY_TOO_LOW` 退回整套。
- `modules/science-reasoning.md`、`kexue-5-schema.md` 要求科推套题至少 2 道物理题采用广东高频考法，纯静态代公式最多 1 道，非物理至少 1 道组合判断或计数题。食物网须有交叉捕食、至少 6 个节点和 6 条完整链。遮图后能排除至少 2 个错项或图注泄题均否决。
- `modules/figure-reasoning.md`、`tuxing-5-schema.md` 禁用裸数面、裸数黑块等简单题型，每套至少含 1 道九宫格或六图分组。连续两套须覆盖立体拼合，单套有至少 2 道空间题时须当套覆盖。展开图须有易混面，截面题须分列四张选项图。
- `full-ratio-5-schema.md`、`full-ratio-5.schema.json`、`kexue-5.schema.json`、`tuxing-5.schema.json` 统一图推、科推选项配图规则，四项全配或全不配。混合卷及图推卷含 `section` 时，四项均须提供 `*.exam.svg` 截面图。

### 校验与测试（`scripts/`，3 个文件）

- `full-ratio-5.mjs` 校验配图选项数，并逐一比对截面选项图与空间内核重放 `section` 的输出。
- `validate-svg.py` 检查 SVG 文字、嵌套元素尾文及解码后的字符引用，禁用 Unicode 上下标，改用 `<tspan>` 排版。
- `test-ai-quiz-spec.mjs` 新增 6 项回归测试，覆盖上下标、截面图来源、四图选项及选项 SVG 的路径、格式、黑白和排版要求。

## 验证结果

Neon 在 `bf99550` 上记录的结果如下。

| 检查 | 结果 |
| --- | --- |
| `node scripts/test-ai-quiz-spec.mjs` | 41/41 通过，失败 0 |
| `npx eslint scripts/full-ratio-5.mjs scripts/test-ai-quiz-spec.mjs scripts/module-5.mjs scripts/validate-batch.mjs` | 0 错误，0 警告 |
| `python3 -m py_compile scripts/validate-svg.py` | 通过，退出码 0 |

## Neon 的两项非阻断观察

1. `full-ratio-5.schema.json` 和 `tuxing-5.schema.json` 的 `if` 条件中，`contains` 子模式未显式要求 `command`。外层 `spatial.items` 已要求 `command` 和 `input`，不影响合法输入。
2. `science-reasoning.md` 直接链接广东难度锚点，`figure-reasoning.md` 经 `tuxing-5-schema.md` 或 `README.md` 间接引导。审计清单要求的链接均已提供。

## 存量数据核对

归档复核与审计记录一致。数据库主文件 SHA-256、图片文件数和排序后的路径清单 SHA-256 均未变化。

| 核对项 | SHA-256 |
| --- | --- |
| `data/exam.db` | `393e864d29078542b071bdb205d8b30efaf57238c3f32aac25c3c74c6a02459e` |
| `public/q-images/` 下 2833 个文件的路径清单（`LC_ALL=C sort`） | `ccb7eeb9f57f39cc504955093f0b49da3adb2c42c17a562832cc2605b84d6073` |
