# 五道整体配比 · 批次格式

一个目录存一套题。JSON 使用 UTF-8，无 BOM，无注释。文件清单见[可校验样例](examples/README.md)。[机器可读草案](full-ratio-5.schema.json)的输入是临时对象 `{"manifest": …, "questions": […], "materials": […]}`，生成后把各值写入同名 JSON 文件。实际命令读取目录。文件存在性、安全性、跨文件 ID、知识树和内核重放以 `validate-batch.mjs` 为准。

## manifest.json

```json
{
  "batch_id": "ai-fullratio5-20261217-river-01",
  "kind": "ai-generated",
  "module": "混合",
  "source": "广东省考行测-五道整体配比-20261217",
  "region": "广东-模拟",
  "year": 2026,
  "generation": {
    "pipeline": "ai-quiz-spec-fullratio5",
    "batch_constraints": {
      "question_count": 5,
      "full_ratio_slots": [1, 2, 3, 4, 5]
    }
  }
}
```

- `batch_id` 用 `ai-fullratio5-YYYYMMDD-<slug>-<nn>`，全局唯一，总长不超过 80。用有效日期、英文字母或数字组成的短名（可用单个短横线分词）和两位序号。来源末尾日期与 ID 一致。导入前会检查批次、题目和材料 ID 冲突。
- `module` 可省略，填写时固定为「混合」。`region` 和整数 `year` 是通用必填项，模拟卷按示例写并使用出题年份。题目和材料继承批次来源。
- `generation.pipeline` 与两个约束按示例原样填写。槽位 ID 就是 **1 至 5 的整数**。省略 `style_marker`、`generation_contexts`、`evaluation_contexts` 即可，后两者也可用空数组。不要编造 refctx、填 `figure.reviewed_id` 或启用 `experimental_images`。

## questions.json

顶层为数组。下表的顺序、类别和题型固定，每题独立作答。

| ID | category | sub_category 或考法 | 题面媒体 |
|---|---|---|---|
| 1 | 言语理解与表达 | 逻辑填空、中心理解、细节判断三选一。可省略子类，由主标签识别 | 纯文字 |
| 2 | 数量关系 | 数学运算 | 文字，可含 LaTeX |
| 3 | 判断推理 | 图形推理 | 题干必须有 SVG。平面自由绘制，空间由内核生成 |
| 4 | 科学推理 | 科学推理 | 题干必须有 SVG 线图。物理、化学、生物、地理、科技选一 |
| 5 | 资料分析 | 省略子类。单篇材料，问增长、比重、平均数等基础量 | 文字或表格，可配 SVG |

每题写以下字段，完整对象见 [questions.json](examples/sample-fullratio5/questions.json)。

| 字段 | 约定 |
|---|---|
| `external_id` | `<batch_id>-Q001` 至 `<batch_id>-Q005`，与数组位置一致 |
| `category`、`sub_category` | 使用上表原文 |
| `question_type` | 必填 `"single"` |
| `stem` | 非空中文题干，包含指令和必要条件。导入后显示为 `content` |
| `tags` | 字符串数组，首项为知识树主标签。直接选用各模块指南中的完整拼写。科学的 `subject` 可省略，填写时须匹配主标签 |
| `options` | 四个对象，`key` 各用一次 A、B、C、D，按字母排。每项有非空 `text` 或 `images` 数组，或两者兼有。图推、科学的选项图为 0 或 4 项。合版图用 `{"key":"A","text":"A"}` 等。含 `section` 时四项必须各有内核截面图 `*.exam.svg` |
| `answer`、`explanation` | 唯一正确项的大写字母字符串和中文解题依据。逐项排除可能的第二解 |
| `difficulty` | 可选，1 至 5 的整数。按广东常规难度拟题 |
| `stem_images`、`explanation_images` | 可选路径数组，第三、四题必须有 `stem_images`。第一、二题各字段都不放图 |
| `spatial` | 空间题必填内核输入清单，详见[图推指南](modules/figure-reasoning.md) |
| `material_id` | 仅第五题可填，值为材料的 `external_id` |

## materials.json 和图片

第五题可把简易材料直接写入题干并省略材料文件。另存时，文件为单元素数组，元素含唯一字符串 `external_id`（建议 `<batch_id>-M001`）、非空正文 `content` 和可选的 `images`。第五题通过 `material_id` 引用它。不要在其他题复用材料。

- 图片字段用 `["images/figure.svg"]` 这样的相对路径。直接放在 `images/` 下，用不同的简短文件名和小写 `.svg`，避免空格、百分号、问号、井号和软链接。导入按文件名复制为 `/q-images/<batch_id>/<文件名>`，只复制被引用的图片。
- 图推、科学、资料图表等全部配图须符合[广东省考真题黑白试卷风格](README.md#黑白试卷硬约束)，只用黑、白、中性灰。空间题只提交内核的 `*.exam.svg` 原件。`images/` 中未引用的 SVG 也要过检，禁止放入 `*.color.svg`。
- 约 420 px 宽和黑白打印时，凭线型、线宽、填充图案和文字或符号标记能区分曲线、部件、区域和图例。题干、选项、材料、解析不得依赖颜色提示。
- 静态 UTF-8 SVG 须有 `xmlns="http://www.w3.org/2000/svg"` 和合适的 `viewBox`。用元素属性写线宽、颜色和字体大小。禁止脚本、事件属性、动画、外部资源、嵌入网页、样式块、DTD 和外部 XML 指令。只允许图内 `#id` 引用。单图超过 500 KiB 会警告，超过 2 MiB 会拒绝。
- 结构通过后仍须[独立盲解](neon-blind-solve-rubric.md)。校验器能检查答案格式和重复选项，语义正确性、科学难度、图意和真正的唯一解由复核者判断。
