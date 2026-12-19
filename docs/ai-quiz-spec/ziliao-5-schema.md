# ziliao-5 · 资料分析单模块五题套

[清单样例](examples/ziliao-5.manifest.json) · [JSON Schema](ziliao-5.schema.json) · [题风、标签与核算](modules/ziliao-5.md) · [目录校验与导入](README.md)

## 新建批次

从仓库根目录运行。脚手架只建空稿，拒绝覆盖现有目录。按 Schema 生成的组合对象须按键拆成 `manifest.json`、`materials.json`、`questions.json` 三份 UTF-8 文件，无 BOM。

```sh
batch=/tmp/ai-ziliao5-20261218-set01
node scripts/module-5.mjs scaffold "$batch"
# 完成共享材料、所需图片和五道题，再运行目录校验
node scripts/validate-batch.mjs "$batch"
```

## manifest.json

| 字段 | 约束 |
|---|---|
| `batch_id` | `ai-ziliao5-YYYYMMDD-<slug>`，日期有效，短名为英数字，可用单个短横线分词，整个 ID 至多 80 字符 |
| `profile`、`kind`、`module` | `ziliao-5`、`ai-generated`、`资料分析` |
| `source` | `广东省考行测-资料分析-YYYYMMDD`，日期与批次号一致 |
| `region`、`year` | `广东-模拟`、批次年份整数（1990–2100） |
| `generation.pipeline` | `ai-quiz-spec-ziliao5`，精确匹配 |
| `generation.batch_constraints` | `{"question_count":5,"material_count":1}` |

题目和材料可继承清单的 `source`、`region` 和 `year`，显式填写时须一致。资料统计期可以早于批次年份。`generation.style_marker` 和旧流程参考包可省略。

## materials.json

只放一个对象，`external_id` 为 `<batch_id>-M001`。`reading_profile` 必填，按[阅读类型](modules/ziliao-5.md#阅读类型与图片)控制正文长度和是否附图。`content` 为正文或导语，`images` 为按显示顺序排列的本地 PNG 路径数组。至少一项非空。纯图可省略 `content` 或写 `""`。以下片段只示意文件结构。

```json
[
  {
    "external_id": "ai-ziliao5-20261218-set01-M001",
    "reading_profile": "table_only",
    "content": "",
    "images": ["images/table.png"]
  }
]
```

## 从底稿到练题页

**练题与复盘的材料区都不解析 Markdown 表格。** 管道符、HTML 表格和 Markdown 图片语法无法生成预期图表。表和图先画成黑白 PNG，正文单独存放。

1. 用 [render_ziliao_figure.py](../../scripts/render_ziliao_figure.py) 的 `table`、`bars`、`line`、`pie` 子命令生成 PNG。需要 Pillow。脚本依次尝试 Noto Serif CJK、Noto Sans CJK、文泉驿正黑，使用文泉驿时优先选等宽字形。示例只演示制表。

```sh
python3 scripts/render_ziliao_figure.py table --title '公共文化设施服务情况' \
  --headers '年份,场馆数（个）,接待（万人次）' \
  --rows '2022,80,160' '2023,90,171' '2024,100,210' '2025,120,240' \
  --out "$batch/images/table.png"
```

2. 路径写成 `images/文件名.png`，直接位于本批次的 `images/` 下。禁止绝对路径、上跳、链接、远端 URL、重名覆盖。通用校验对单图超过 500 KB 发警告，超过 2 MB 拒绝。本站另核查 PNG 文件头、尺寸字段和重复的选项图文件内容，图面可读性与数据准确性由独立审核确认。
3. [import-batch.mjs](../../scripts/import-batch.mjs) 先校验目录和查重，按文件名复制到 `public/q-images/<batch_id>/`，库内 `materials.images` 为 `["/q-images/<batch_id>/table.png"]` 形式的 JSON 文本。事务先写材料，缺正文存空串以满足 `NOT NULL`。再以外部 ID 查出 `materials.id`，把同一个整数写到五行 `questions.material_id`。
4. [questions.js](../../server/routes/questions.js) 对有材料的批次按 `material_id, id` 排序，`attachMaterials` 查出材料、解析图片数组并附到每题的 `material`。报告与重练走 [practice.js](../../server/routes/practice.js) 的 `LEFT JOIN materials` 和 `parseOptions`，正文或图任一非空都能保留材料。
5. [AIQuizSession.jsx](../../src/aiPractice/AIQuizSession.jsx) 不随机打乱带材料的题组或 `ai-ziliao5-` 批次。作答区和报告区均先显示 `MaterialText`，再用 `ImageList wide` 按数组顺序显示 `<img>`。新布局按空行分段，保留段内换行。旧笔迹布局合并空行。[MathText.jsx](../../src/aiPractice/MathText.jsx) 处理普通文本、`**加粗**` 和 KaTeX。图片集中在全部正文之后，不会插入段落之间。
6. 材料图宽度不超过容器，高度上限 480 px。`OptionRow` 另用 `ImageList` 显示选项图，高度上限 320 px，字母由界面提供。按 320 px 宽复核每张原图，缩放系数 `min(320/原宽, 高度上限/原高, 1)`，显示字号至少 12 px。核对表头、单位、年份、数据标签、线型和图例，不得遮挡。

## questions.json

- 恰好五个对象。`external_id` 依次为 `<batch_id>-Q001` 至 `-Q005`，全部 `material_id` 填材料的**外部 ID 字符串**，如 `ai-ziliao5-20261218-set01-M001`。共享正文、表图不重复放进题干。
- 固定 `category="资料分析"`、`question_type="single"`。`sub_category` 与 `tags[0]` 按[标签表](modules/ziliao-5.md#题面与标签)对应。`stem` 为中文设问。`options` 依次给 A、B、C、D 四个互异选项，如 `{"key":"A","text":"12.5%"}`。图形匹配用四个图选项，如 `{"key":"A","images":["images/a.png"]}`。不填 `spatial`。
- `answer` 为单个大写字母，导入后存入 `questions.correct_answer`。不要在题稿中另填 `correct_answer`。至少出现 A 或 D 之一，五题共用至少三个不同字母。`explanation` 为非空中文解析，不能只报答案。`difficulty` 可省略或填整数 1–5。
- 至少一题 `sub_category="综合分析"` 且主标签 `资料分析-综合分析-综合分析题`，不限题位。四项写独立陈述。解析用 `A项，…。B项，…。C项，…。D项，…。` 分别给出引用或计算依据。
- 结构通过后按[资料分析盲解表](neon-blind-solve-rubric.md#ziliao-5-资料分析)独立复核。只有获准入库的操作者核对 `SET_VERDICT: PASS` 后才运行导入命令。练题页归入「资料分析」，标题如「广东省考行测-资料分析-20261218 · set01」。

## 真题回放

默认测试只使用隔离样例。指定参考库后，Python 以 SQLite `mode=ro` 和 `query_only` 读取 `category='资料分析' AND region LIKE '%广东%'` 的全部记录。

```sh
ZILIAO_REFERENCE_DB=data/exam.db node --test --test-name-pattern='ziliao-5 Guangdong replay' scripts/test-ai-quiz-spec.mjs
```

[validateZiliao5Reference](../../scripts/ziliao-5.mjs) 保留原始顺序与图文，接收 `content` 或 `stem`、数组或 JSON 字符串形式的 `options`、`correct_answer` 或 `answer`。题干、选项、标答等结构错误仍报 `errors`。原库材料常并在题干内，无需五题清单、材料外键、新标签、解析或本地 PNG。新稿的汉字数字间距、排序、格式、教材腔等 `aiRule` 差异只记 `warnings`。目录校验始终严格，题稿不能通过 `isReplay` 等字段切换回放。

测试分别统计全部广东记录和 2024–2027 年 `zhenti-` 回忆版，逐年检查 Q71–Q90。当前 103 条中有 80 道真题，另有 10 条规范样例和 13 条模拟题。2026 Q74 选项混用整数与一位小数，回放保留格式警告。

测试另按原卷题号选出 18 道四陈述题，调用新稿校验 `validateZiliao5Question`。保留原设问、四项文字、附图和标答，测试时补入规范主标签和缺失的分项解析结构。2025 Q77 的 B 项有分数附图，四项文字均完整。附图不能代替陈述，也不能用来区分相同的陈述。回放衡量结构误拦，不复判原卷答案或解析。
