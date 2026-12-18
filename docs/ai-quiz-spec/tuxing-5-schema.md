# tuxing-5 · 图形推理单模块五题套

[清单样例](examples/tuxing-5.manifest.json) · [JSON Schema](tuxing-5.schema.json) · [配图与空间内核](modules/figure-reasoning.md) · [目录校验](README.md)

## manifest.json

| 字段 | 填法 |
|---|---|
| `batch_id` | `ai-tuxing5-YYYYMMDD-<slug>-<nn>`。保留 `tuxing` 供「图形题目」识别。日期有效，短名由英文字母或数字组成，可用单个短横线分词。序号两位，整个 ID 最多 80 字符 |
| `kind`、`module` | `ai-generated`、`图形题目` |
| `source` | `广东省考行测-图形推理-YYYYMMDD`，日期与 ID 一致 |
| `region`、`year` | `广东-模拟`、整数 `2026` |
| `generation.pipeline` | `ai-quiz-spec-tuxing5` |
| `generation.batch_constraints.question_count` | 整数 `5` |
| `generation.batch_constraints.plane_spatial_mix` | `{"plane":3,"spatial":2}` 或 `{"plane":4,"spatial":1}` |

17 套模拟卷的 85 道图推中有 57 道平面、28 道空间。交付两套时各用一种配比，打乱题序。三道空间题分用不同题型，平面题换用不同规律或细分考法。跨套差异由出题和复核人员核对。

## questions.json

数组恰好五项。每题固定 `category="判断推理"`、`sub_category="图形推理"`。用 `tags[0]` 统计平面与空间题数，须与清单一致。标签用完整粉笔路径，同题不混用平面和空间标签。

| 类型 | 主标签 | 图片和输入 |
|---|---|---|
| 平面 | `判断推理-图形推理-` 后接位置规律、样式规律、属性规律、数量规律、特殊规律或黑白块类 | 自绘 SVG，省略 `spatial` |
| 空间 | `判断推理-图形推理-空间类` | 必填非空清单，如 `"spatial":[{"command":"unfold","input":"q2.json"}]`。命令可用 `unfold`、`project`、`section`、`assembly`，输入文件放在批次根目录 |

- 题号按数组次序写成 `<batch_id>-Q001` 至 `<batch_id>-Q005`。每题有非空 `stem`、`question_type="single"`、A–D 四个不同选项、单个大写字母 `answer` 和中文 `explanation`。题目如写 `source`，须与清单一致。
- 每题 `stem_images` 至少一张图，如平面题 `["images/q1.svg"]`。图片全部为静态 SVG，直接放在 `images/` 下。分图时四项各配图，合版时用 A–D 文字选项。空间题的题干图、选项图和解析图只接受 `*.exam.svg`，须与该题清单重放出的试卷版逐字一致。禁止提交 `*.color.svg`。
- 全部图片须符合[广东省考真题黑白试卷风格](README.md#黑白试卷硬约束)，只用黑、白、中性灰。约 420 px 宽和黑白打印时，凭线型、线宽、填充图案和标记能分清各图元及选项差异。题干、选项、解析不得依赖颜色提示。
- 参看[第 3 题的选项结构](examples/sample-fullratio5/questions.json)。Schema 约束生成格式，运行 `node scripts/validate-batch.mjs <批次目录>` 核对日期、题号、实际配比、知识树、图片安全和内核输出。
