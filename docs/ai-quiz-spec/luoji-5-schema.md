# luoji-5 · 逻辑判断单模块五题套

[清单样例](examples/luoji-5.manifest.json) · [JSON Schema](luoji-5.schema.json) · [题型与反模板硬禁令](modules/luoji-5.md) · [目录校验与导入](README.md)

## 新建批次

从仓库根目录运行。目录末段即批次 ID，须使用新目录，已有目录不会被覆盖。

```sh
batch=/tmp/ai-luoji5-20261218-set01
node scripts/module-5.mjs scaffold "$batch"
# 补齐五道题的题干、四项、答案、解析，并核对主标签和清单配比
node scripts/validate-batch.mjs "$batch"
```

脚手架生成 `manifest.json` 和 `questions.json`。空稿不能通过校验。也可按 Schema 生成 `{"manifest": …, "questions": […]}` 后拆成这两个 UTF-8 文件。

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-luoji5-YYYYMMDD-<slug>`。日期有效，短名用英文字母、数字，可用单个短横线分词，无须另加两位序号。整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`判断推理` |
| `source` | `广东省考行测-逻辑判断-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、与批次日期同年的整数，如 `2026` |
| `generation.pipeline` | `ai-quiz-spec-luoji5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.subtype_mix` | `{"翻译推理":2,"加强题型":1,"削弱题型":1,"原因解释":1}`。最后一项可整项替换为 `"论证结构":1` 或 `"真假推理":1`，只填四个键 |

## questions.json

- 恰好五题，按数组次序写 `external_id`，从 `<batch_id>-Q001` 到 `<batch_id>-Q005`。每题固定 `category="判断推理"`、`sub_category="逻辑判断"`、`question_type="single"`。题目如写 `source`，须与清单一致。
- `tags` 使用完整粉笔路径，如 `["判断推理-逻辑判断-翻译推理"]`。末级只用上表六种子题型。每题按 `tags[0]` 计数，须与清单完全一致。谬误相似与论证方式相似都计入论证结构，真假话计入真假推理。
- 每题写非空 `stem`，`options` 含 A–D 四个不同的文字选项，如 `{"key":"A","text":"…"}`，`answer` 为单个大写字母，`explanation` 用中文说明唯一解及错项。可选 `difficulty` 为 1–5 的整数。全套不引用图片、材料或空间内核输入。
- 目录校验忽略空白、全半角和标点差异检查套内重复题干与题内重复选项。正文限 1–4 句，末尾独立设问另计。按含设问、去空白后的长度，超过 180 字提示复核，超过 180 字且含研究摘要特征或超过 240 字直接退回。其他可识别模板见[硬禁令](modules/luoji-5.md#反模板硬禁令)。
- 校验通过后按[逻辑盲解表](neon-blind-solve-rubric.md#luoji-5-逻辑判断)审核。正式导入前由操作者核对 `SET_VERDICT: PASS`。练题页归入「判断推理」，标题如「广东省考行测-逻辑判断-20261218 · set01」。
