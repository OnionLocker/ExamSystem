# 广东省考行测 · AI 练题五题批次

一套一个目录，恰好五题。先按练题入口选择 `manifest.json` 的 `generation.pipeline`。只有精确匹配才启用对应的附加校验。

| 流程 | generation.pipeline | AI 练题归类 | 每套要求 |
|---|---|---|---|
| [fullratio5（旧版混合）](full-ratio-5-schema.md) · [Schema](full-ratio-5.schema.json) | `ai-quiz-spec-fullratio5` | 混合 | 依次为言语、数量、图推、科学、资料 |
| [yanyu-5](yanyu-5-schema.md) · [Schema](yanyu-5.schema.json) | `ai-quiz-spec-yanyu5` | 言语理解与表达 | 2 逻辑填空 + 1 片段阅读 + 1 语句表达，余下 1 题选片段阅读、语句表达或细节判断 |
| [shutui-5](shutui-5-schema.md) · [Schema](shutui-5.schema.json) | `ai-quiz-spec-shutui5` | 数量关系 / 数字推理 | 六种规律选五种，各 1 题。纯数列或数阵，至多 1 道数阵，单空选项按数值升序或降序 |
| [shuliang-5](shuliang-5-schema.md) · [Schema](shuliang-5.schema.json) | `ai-quiz-spec-shuliang5` | 数量关系 / 数学运算 | 八个主题选五个，各 1 题。题干最多 145 字，数值选项严格单调，概率用最简分数 |
| [luoji-5](luoji-5-schema.md) · [Schema](luoji-5.schema.json) | `ai-quiz-spec-luoji5` | 判断推理 / 逻辑判断 | 2 翻译或演绎 + 1 加强或前提 + 1 削弱或削弱选非 + 1 解释、结构相似或真假话，全部为文字单选 |
| [tuxing-5](tuxing-5-schema.md) · [Schema](tuxing-5.schema.json) | `ai-quiz-spec-tuxing5` | 图形题目 | 3 平面 + 2 空间或 4 平面 + 1 空间，每题有 SVG 题图 |
| [kexue-5](kexue-5-schema.md) · [Schema](kexue-5.schema.json) | `ai-quiz-spec-kexue5` | 科学推理 | 2 物理 + 化、生、地各 1 题，或 3 物理 + 其余三科任选两科各 1 题，每题有 SVG 题图 |
| [ziliao-5](ziliao-5-schema.md) · [Schema](ziliao-5.schema.json) | `ai-quiz-spec-ziliao5` | 资料分析 | 1 篇共享材料 + 5 题，至少 1 道四陈述综合题。图表用黑白 PNG |

以上流程做目录校验时都可省略 `generation.style_marker` 和参考包列表。每套单独校验、盲解、决定是否保留。生成器在项目外运行，任何能读写 UTF-8 文件、运行命令的 AI 或人工作者都可使用。本项目不捆绑模型 API、密钥或 SDK。

## 黑白试卷硬约束

所有新出的带图题一律采用**广东省考真题黑白试卷风格**。图形推理、科学推理、资料图表及今后新增题型的题干图、选项图、材料图和解析图都适用。批次校验会检查所有引用的 SVG 以及 `images/` 下未引用的 SVG，不回查已入库题目。

- **只用黑、白和中性灰。** 十六进制 `#RGB`、`#RGBA`、`#RRGGBB`、`#RRGGBBAA` 和 `rgb()`、`rgba()` 须满足 R = G = B，如 `#000`、`#fff`、`#333`、`#666`、`#999`、`#ccc`、`#f5f5f5`、`rgb(128,128,128)`。`hsl()`、`hsla()` 的饱和度必须为 `0%`，如 `hsl(210,0%,50%)`。透明度不豁免彩色。
- 允许的命名色仅有 `black`、`white`、`gray`、`grey`、`silver`、`dimgray`、`dimgrey`、`darkgray`、`darkgrey`、`lightgray`、`lightgrey`、`gainsboro`、`whitesmoke`。另可用 `none`、`transparent`、`currentColor`、`inherit` 和图内引用 `url(#id)`。继承值和被引用的图案、渐变等也须合规。
- 逐项检查 `fill`、`stroke`、`stop-color`、`flood-color`、`lighting-color`、`color` 属性和内联 `style="..."`。禁止任何彩色（含 `red`、`blue`、`green`、`yellow`、`orange` 等）、`hwb()`、`lab()`、`lch()`、`oklab()`、`oklch()` 和 `color()`。静态 SVG 禁用 `<style>` 块，块内颜色同样受检。`images/` 不得出现 `*.color.svg`，空间题只提交内核的 `*.exam.svg` 原件。
- **SVG 文字禁用 Unicode 上下标。** Linux 字体缺字时会显示为 `☒`。禁用 `U+2070–U+209F`、`U+00B2`、`U+00B3`、`U+00B9`（含 `₀–₉`、`⁰–⁹`、`⁺⁻⁼⁽⁾`、`²³¹`），字符引用也受检。用普通字符配 `<tspan>`，如下标 `R<tspan dy="4" font-size="10">1</tspan>` 或 `R<tspan baseline-shift="sub" font-size="75%">1</tspan>`，上标用负 `dy` 或 `super`。
- **约 420 px 宽显示和黑白打印都要能读。** 用实线、虚线、点线和线宽区分曲线，用白、黑、不同灰阶或 SVG `<pattern>` 斜线阴影、点阵区分区域，用标记、文字或符号标注部件。题干、选项、材料和解析按相同标记指代，如「虚线乙」「斜线区」。不得依赖「红线」「蓝线」「绿色区域」等颜色提示。盲解必须复核这两种条件下的可读性。

## 从空目录到一套题

1. 按上表选择规范和 JSON Schema。生成时可临时组合为 `{"manifest": …, "questions": […], "materials": […]}`，交付时按[样例](examples/README.md)拆成同名 UTF-8 JSON 文件，无 BOM。使用全新的批次 ID。
2. 对照[广东难度锚点](guangdong-difficulty-anchors.md)，按需读[混合卷文字题](modules/text-slots.md)、[言语理解](modules/yanyu-5.md)、[数字推理](modules/shutui-5.md)、[数学运算](modules/shuliang-5.md)、[逻辑判断](modules/luoji-5.md)、[图形推理](modules/figure-reasoning.md)、[科学推理](modules/science-reasoning.md)和[资料分析](modules/ziliao-5.md)。逻辑填空先组近义词，再按语境定最佳项。其他题先选考点、解出唯一答案，再设计干扰项。言语按小类和主标签核对配比，资料核对共享材料、阅读类型和综合题，其他单模块套题按主标签统计配比，题型顺序可变。
3. [言语理解](yanyu-5-schema.md#新建批次)、[数字推理](shutui-5-schema.md#新建批次)、[数学运算](shuliang-5-schema.md#新建批次)和[逻辑判断](luoji-5-schema.md#新建批次)可用脚手架创建空稿，跳过配图。[资料分析脚手架](ziliao-5-schema.md#新建批次)另建必填的 `materials.json`。统计表、柱图、折线图和饼图用 [render_ziliao_figure.py](../../scripts/render_ziliao_figure.py) 生成 PNG，正文不渲染 Markdown 表格，另按 320 px 宽核图。图推和科学题自绘黑白平面图和科学线图。每道空间题都要写内核输入 JSON，调用 `node scripts/spatial-kernel.mjs`，核对输出数据并只复制所需的 `*.exam.svg` 原件。混合卷可只选平面题，tuxing-5 必须能执行内核。
4. 在独立目录写 `manifest.json`、`questions.json`，按需加 `images/`、`materials.json` 和空间输入。以下命令从仓库根目录运行，使用项目的 Node 22 环境、已安装的 npm 依赖和 Python 3 标准库。

```sh
batch=/tmp/ai-fullratio5-20261217-river-01
node scripts/validate-batch.mjs "$batch"
```

5. 校验退出码须为 0，逐条处理警告。把隐藏答案和解析的题面交给独立人工或 Neon，按[盲解表](neon-blind-solve-rubric.md)先解五题并逐题评难度，再对照答案、配比和题型。任一题失败、至少两题难度 ≤ 1.5 分或整套难度均分未达标，均退回整套。`yanyu-5`、`shutui-5`、`shuliang-5`、`luoji-5` 和 `ziliao-5` 均须盲解 5/5，难度均分 ≥ 3.0/5，题风单题 ≥ 3.0/5 且均分 ≥ 3.5/5。其他套型难度均分须 ≥ 2.5/5。判定时各项均分不四舍五入。改过文字、选项、数据或图片就重新校验和盲解。

## 五题套的导入步骤

**获准入库的操作者须先核对本套盲解报告，确认结论为 `SET_VERDICT: PASS` 后再执行以下命令。** 命令会写数据库、复制图片。生成器交付目录后即停止。

```sh
node scripts/import-batch.mjs "$batch"
```

导入会再次执行结构校验，批次、题目或材料 ID 已存在时中止。脚本不读取盲解报告，也不要求旧流程的 `.gate.json` 或参考题包 ID。其他 AI 流程沿用自己的闸门。导入后在「AI 练题 → 默认」按上表归类查找，也可在「时间」按批次日期查找。同日各套用标题末尾的名称和序号区分。
