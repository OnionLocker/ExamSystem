# shutui-5 · 数字推理单模块五题套

[清单样例](examples/shutui-5.manifest.json) · [JSON Schema](shutui-5.schema.json) · [规律分配与题风](modules/shutui-5.md) · [目录校验与导入](README.md)

## 新建批次

从仓库根目录运行。目录末段即批次 ID，已有目录不会被覆盖。

```sh
batch=/tmp/ai-shutui5-20261218-set01
node scripts/module-5.mjs scaffold "$batch"
# 补齐五题，核对 pattern_type、主标签和清单配比
node scripts/validate-batch.mjs "$batch"
```

脚手架生成 `manifest.json` 和 `questions.json`，空稿校验失败。也可按 Schema 生成 `{"manifest": …, "questions": […]}` 后拆成两个 UTF-8 文件。

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-shutui5-YYYYMMDD-<slug>`，有效日期，短名用英文字母、数字，词间可加单个短横线，整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`数量关系` |
| `source` | `广东省考行测-数字推理-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、与批次日期同年的整数，1990–2100 |
| `generation.pipeline` | `ai-quiz-spec-shutui5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.pattern_mix` | 如 `{"多级数列":1,"递推数列":1,"分数数列":1,"多重数列":1,"机械划分":1}`。任一键可换成 `幂次数列`，只填五个不同的键，值均为整数 1 |

## questions.json

- 恰好五题，按顺序写 `external_id`，从 `<batch_id>-Q001` 到 `<batch_id>-Q005`。每题固定 `category="数量关系"`、`sub_category="数字推理"`、`question_type="single"`。如写 `source`，须与清单一致。
- 必填 `pattern_type`，取[六种规律](modules/shutui-5.md#每套五种规律)中的一种。每题只计一次，套内不得重复，合计须与 `pattern_mix` 一致。所有 `tags` 用完整粉笔路径，可附 `-@考法`。如 `pattern_type="多重数列"` 配 `tags=["数量关系-数字推理-多重数列"]`。导入后由主标签保留规律归属。
- `stem` 只写数列或数阵，不重复题干。单行数列给 3–11 个已知项，如 `4，9，17，28，（　），59`，双空如 `2，3，4，6，6，12，（ ），（ ）`。每套至多一道数阵，按组、按行从左到右填空。多组十字数阵用空白或换行分隔各组的 `$$\\begin{array}{ccc}...\\end{array}$$`，每组四角留空，整题至少给出 3 个数和 1 个待填项。下方为两种等价的 JSON 字符串，TeX 解码后的行分隔 `\\` 后须有半角空格、制表符或换行。
- `options` 按 A–D 顺序写四个对象，如 `{"key":"A","text":"1，36"}`。整数、小数、分数均写字符串，可用 `-2`、`0.50`、`3/7` 或 JSON 中的 `"$\\frac{3}{7}$"`。单空按数值严格升序或降序。多空各项用中文逗号分隔，数值个数等于空位数，不对组合排序。等值表示如 `0.5` 和 `2/4` 算重复。
- `answer` 为单个大写字母 A–D，`explanation` 为非空中文短解析，最多 180 字符。可选 `difficulty` 为 1–5 的整数。不引用材料、图片或 `spatial`。目录校验将 [seq_rules.py](../../scripts/seq_rules.py) 的启发式检查结果列为警告，盲解时复核首项用途和规律支撑度。
- 通过后按[数推盲解表](neon-blind-solve-rubric.md#shutui-5-数字推理)审核。正式导入前由操作者核对 `SET_VERDICT: PASS`。练题页归入「数量关系」，标题如「广东省考行测-数字推理-20261218 · set01」。

```json
"2　5　4　3\n2　0　2　?\n4　1　16　27"
```

```json
"$$\\begin{array}{cccc}2&5&4&3\\\\ 2&0&2&?\\\\ 4&1&16&27\\end{array}$$"
```

## 真题回放

本地有真题库时可显式运行。默认单测只使用隔离样例。

```sh
SHUTUI_REFERENCE_DB=data/exam.db node --test --test-name-pattern='shutui-5 Guangdong replay' scripts/test-ai-quiz-spec.mjs
```

Python 以只读模式取出全部广东数字推理记录，逐条调用 [validateSequenceReference](../../scripts/shutui-5.mjs)。可传原始行或含 `stem`、`options` 的对象，选项可用数组或 JSON 字符串。返回 `errors`、可比较时的 `order`，遇图占位符标记 `partial`。有文字同时有配图时仍检查文字。回放兼容旧双空空格分隔、表前填空提示及原卷乱序，报告原始顺序，不重排数据。新题始终走严格目录校验，回放不替代盲解。
