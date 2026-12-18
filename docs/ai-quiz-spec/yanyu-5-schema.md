# yanyu-5 · 言语理解单模块五题套

[清单样例](examples/yanyu-5.manifest.json) · [JSON Schema](yanyu-5.schema.json) · [配比与题风](modules/yanyu-5.md) · [目录校验与导入](README.md)

## 新建批次

在仓库根目录运行。目录末段作为批次 ID，脚手架拒绝覆盖已有目录。

```sh
batch=/tmp/ai-yanyu5-20261218-set01
node scripts/module-5.mjs scaffold "$batch"
# 填写五题。调整配比时同步修改 sub_category、tags[0] 和 subtype_mix
node scripts/validate-batch.mjs "$batch"
```

空稿不能通过校验。也可按 Schema 生成 `{"manifest": …, "questions": […]}` 后拆成两个 UTF-8 JSON 文件。

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-yanyu5-YYYYMMDD-<slug>`，日期须有效，短名用英文字母、数字，词间可加单个短横线。整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`言语理解与表达` |
| `source` | `广东省考行测-言语理解与表达-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、与批次日期同年的整数，1990–2100 |
| `generation.pipeline` | `ai-quiz-spec-yanyu5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.subtype_mix` | 逻辑填空 2、片段阅读 ≥1、语句表达 ≥1、细节判断 0 或 1，合计 5。各值为整数，0 题的键可省略 |

脚手架默认 `{"逻辑填空":2,"片段阅读":1,"细节判断":1,"语句表达":1}`。不出细节判断时，将这一个名额给片段阅读或语句表达。

## questions.json

- 五题按顺序给 `external_id`，从 `<batch_id>-Q001` 到 `<batch_id>-Q005`。固定 `category="言语理解与表达"`、`question_type="single"`。如填 `source`，须与清单相同。
- `sub_category` 填[四个小类](modules/yanyu-5.md#每套五题)之一。所有 `tags` 用完整粉笔三级标签，可附 `-@考法`。主标签须与小类相符。特别注意 `sub_category="细节判断"` 对应 `tags=["言语理解与表达-片段阅读-细节判断题"]`，不占片段阅读名额。意图判断可用 `言语理解与表达-片段阅读-中心理解题-@意图判断`。
- `stem` 包含完整中文文段和设问。只用纯文字，不用材料、`material_id`、`spatial` 或配图。图片字段只可省略或填空数组。汉字与阿拉伯数字之间不加空格。
- `options` 依次写 A、B、C、D 四个对象，文字非空且互异。片段阅读、细节判断、语句填空和接语选择的四项长短与句式要有变化。
- **逻辑填空**每空用一段连续的 `____` 或 `＿＿＿＿`（至少两个下划线），也识别正文中的 `（ ）`。末尾“依次填入画横线处最恰当的是（ ）。”中的括号不计。选项如 `{"key":"A","text":"见微知著 洞察"}`，按空格切成两词，另三项第一空也须四字、第二空也须两字。表达类型逐空一致，见[选词规则](modules/yanyu-5.md#逻辑填空)。
- **语句排序**在题干用 ① 至 ④、⑤ 或 ⑥ 标完整句，每句一行。正文去掉设问、圈号和空白后，4／5／6 句分别至少 175／200／220 字。选项如 `{"key":"B","text":"④②①③"}`，只写圈号，不加分隔符。按标答的最后一个圈号检查尾句。
- `answer` 只填大写 A–D 之一。全套至少出现三个字母，至少一题为 A 或 D。`explanation` 写出原文依据及最关键的取舍，禁止绝对化搭配断言、题型提示和 AI 套话。可选 `difficulty` 为整数 1–5。
- 目录校验通过后按[言语理解盲解表](neon-blind-solve-rubric.md#yanyu-5-言语理解)复核。审核证据留在报告。正式导入前由操作者核对 `SET_VERDICT: PASS`。练题页归入「言语理解与表达」，标题如「广东省考行测-言语理解与表达-20261218 · set01」。

## 真题回放

默认单测只用隔离样例。本地有广东真题库时显式运行以下命令。

```sh
YANYU_REFERENCE_DB=data/exam.db node --test --test-name-pattern='yanyu-5 Guangdong replay' scripts/test-ai-quiz-spec.mjs
```

Python 以 `mode=ro` 读取广东言语理解全部原始记录，逐条调用 [validateYanyu5Reference](../../scripts/yanyu-5.mjs)。接收 `content` 或 `stem`、数组或 JSON 字符串形式的 `options`、`correct_answer` 或 `answer`。不补写题干、重排选项或要求原库有 AI 标签和解析。题干缺失、显式空数与词数冲突、非法标答、选项缺漏或重复、排序圈号错误仍记入 `errors`。

原卷仅留空白的横线、旧关联词选项不等长、等长文段选项和短句群等新稿差异列入 `warnings`。测试按四类分别检查样本下限 50、39、11、19 题，逐条报告误拦的 ID。目录只走严格的 `validateYanyu5Question` 和 `validateYanyu5Batch`，题稿字段不能开启回放。
