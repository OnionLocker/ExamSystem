# kexue-5 · 科学推理单模块五题套

[清单样例](examples/kexue-5.manifest.json) · [JSON Schema](kexue-5.schema.json) · [线图和难度](modules/science-reasoning.md) · [目录校验](README.md)

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-kexue5-YYYYMMDD-<slug>-<nn>`。保留 `kexue` 供「科学推理」识别。日期有效，短名由英文字母或数字组成，可用单个短横线分词。避免触发「图形题目」的 `tuxing` 关键词。序号两位，整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`科学推理` |
| `source` | `广东省考行测-科学推理-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、整数 `2026` |
| `generation.pipeline` | `ai-quiz-spec-kexue5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.subject_mix` | 只用物理、化学、生物、地理四个科名。物理 2 或 3 题，另外三科各 0 或 1 题，合计 5 题。零题的科目可省略 |

17 套模拟卷的 85 道科学题中有物理 40 道，化学、生物、地理各 15 道。交付两套时可分别用下列配比，打乱题序。第二套可随机选择另外两门非物理学科。复核时逐题核对物理细分方向，避免重复。

| 套次 | subject_mix 示例 |
|---|---|
| A | `{"物理":2,"化学":1,"生物":1,"地理":1}` |
| B | `{"物理":3,"化学":1,"生物":1,"地理":0}` |

## questions.json

- 数组恰好五项。每题固定 `category="科学推理"`、`sub_category="科学推理"`。按数组次序写 `external_id`，从 `<batch_id>-Q001` 到 `<batch_id>-Q005`。题目如写 `source`，须与清单一致。
- `tags[0]` 用完整粉笔路径，如 `判断推理-科学推理-科学推理-物理`。末尾学科仅限物理、化学、生物、地理，禁用「科技」。按解析后的主标签逐题计数，须与 `subject_mix` 完全一致。可选的 `subject` 须与主标签一致。
- 每题有非空 `stem`、`question_type="single"`、A–D 四个不同选项、单个大写字母 `answer` 和中文 `explanation`。每题 `stem_images` 至少一张必要的线图，如 `["images/q1.svg"]`。选项或解析中的图不能代替题干图。所有图片用静态 SVG，直接放在 `images/` 下。
- 全部图片须符合[广东省考真题黑白试卷风格](README.md#黑白试卷硬约束)，只用黑、白、中性灰。约 420 px 宽和黑白打印时，凭线型、线宽、填充图案和文字或符号标记能区分曲线、部件和区域。题干、选项、解析不得依赖颜色提示。
- 参看[第 4 题的字段结构](examples/sample-fullratio5/questions.json)。Schema 约束生成格式，运行 `node scripts/validate-batch.mjs <批次目录>` 核对日期、题号、实际配比、知识树和图片安全。图文是否一致、题目是否有唯一解由盲解人员复核。
