# shuliang-5 · 数学运算单模块五题套

[清单样例](examples/shuliang-5.manifest.json) · [JSON Schema](shuliang-5.schema.json) · [主题与题风](modules/shuliang-5.md) · [目录校验与导入](README.md)

## 新建批次

在仓库根目录运行。目录末段作为批次 ID，脚手架拒绝覆盖已有目录。

```sh
batch=/tmp/ai-shuliang5-20261218-set01
node scripts/module-5.mjs scaffold "$batch"
# 补齐五题。如轮换主题，同步调整 topic_type、tags[0] 和 topic_mix
node scripts/validate-batch.mjs "$batch"
```

空稿不能通过校验。也可按 Schema 生成 `{"manifest": …, "questions": […]}` 后拆成两个 UTF-8 JSON 文件。

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-shuliang5-YYYYMMDD-<slug>`，日期须有效，短名用英文字母、数字，词间可加单个短横线。整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`数量关系` |
| `source` | `广东省考行测-数学运算-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、与批次日期同年的整数，1990–2100 |
| `generation.pipeline` | `ai-quiz-spec-shuliang5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.topic_mix` | [八个主题](modules/shuliang-5.md#每套五个主题)中恰选五个不同的键，值均为整数 `1`。未选主题省略 |

## questions.json

- 五题按顺序给 `external_id`，从 `<batch_id>-Q001` 到 `<batch_id>-Q005`。固定 `category="数量关系"`、`sub_category="数学运算"`、`question_type="single"`。如填 `source`，须与清单相同。
- 必填 `topic_type`。每题的 `tags` 都用完整粉笔三级标签，可附 `-@考法`。例如 `topic_type="工程与产线"` 对应 `tags=["数量关系-数学运算-工程问题-@附带产出"]`。校验器核对主标签与主题，按题统计并与 `topic_mix` 比较。导入后保留粉笔标签。
- `stem` 为有且只有一个全角空位 `（ ）` 或 `（　）` 的中文应用题。题干扣除空白和行内公式命令后，121–145 字提示精简，超过 145 字拒绝。不使用材料、`material_id`、`spatial` 或配图。图片字段只可省略或写空数组。
- `options` 依次写 A、B、C、D 四个对象。题干写“共装（ ）箱”时选项写 `{"key":"A","text":"24"}`。题干写“共获利（ ）。”时写 `{"key":"A","text":"24元"}`，另三项也带“元”。数值严格递增或递减，按数值去重。区间、描述选项交盲解核对。
- 公式用 `$...$`。JSON 中的反斜杠要转义。概率选项如 `{"key":"B","text":"$\\frac{2}{5}$"}`。单次概率和四个选项均须是最简分数。
- `answer` 只填大写 A–D 之一。全套至少出现三个字母，至少一题为 A 或 D。`explanation` 是不超过 180 字符的中文短解析。可选 `difficulty` 为整数 1–5。
- 目录校验通过后按[数学运算盲解表](neon-blind-solve-rubric.md#shuliang-5-数学运算)验收。正式导入前由操作者核对 `SET_VERDICT: PASS`。练题页归入「数量关系」，标题如「广东省考行测-数学运算-20261218 · set01」。

## 真题回放

默认单测只使用隔离样例。本地有广东真题库时可显式运行以下命令。

```sh
SHULIANG_REFERENCE_DB=data/exam.db node --test --test-name-pattern='shuliang-5 Guangdong replay' scripts/test-ai-quiz-spec.mjs
```

Python 以 `mode=ro` 查询广东数学运算全部原始记录，逐条调用 [validateMathReference](../../scripts/shuliang-5.mjs)。接收 `content` 或 `stem`，`options` 可用数组或 JSON 字符串。与新稿共用题面检查，返回 `errors`、`warnings` 和可比较时的 `order`。原卷的超长题面、背景开头、历史空位写法、百分数概率和数值乱序列为格式差异。回放不改写、补全或重排原文，也不要求原库提供 AI 主题和解析。单测会检查原始样本不少于 84 题，任何误拦均报告题号并失败。新稿始终执行严格校验。
