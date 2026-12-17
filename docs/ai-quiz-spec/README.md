# 广东省考行测 · AI 练题五题批次

一套一个目录，恰好五题。先按练题入口选择 `manifest.json` 的 `generation.pipeline`。只有精确匹配才启用对应的附加校验。

| 流程 | generation.pipeline | AI 练题归类 | 每套要求 |
|---|---|---|---|
| [fullratio5（旧版混合）](full-ratio-5-schema.md) · [Schema](full-ratio-5.schema.json) | `ai-quiz-spec-fullratio5` | 混合 | 依次为言语、数量、图推、科学、资料 |
| [tuxing-5](tuxing-5-schema.md) · [Schema](tuxing-5.schema.json) | `ai-quiz-spec-tuxing5` | 图形题目 | 3 平面 + 2 空间或 4 平面 + 1 空间，每题有 SVG 题图 |
| [kexue-5](kexue-5-schema.md) · [Schema](kexue-5.schema.json) | `ai-quiz-spec-kexue5` | 科学推理 | 2 物理 + 化、生、地各 1 题，或 3 物理 + 其余三科任选两科各 1 题，每题有 SVG 题图 |

三种流程做目录校验时都可省略 `generation.style_marker` 和参考包列表。每套单独校验、盲解、决定是否保留。生成器在项目外运行，任何能读写 UTF-8 文件、运行命令的 AI 或人工作者都可使用。本项目不捆绑模型 API、密钥或 SDK。

## 从空目录到一套题

1. 按上表选择规范和 JSON Schema。生成时可临时组合为 `{"manifest": …, "questions": […], "materials": […]}`，交付时按[样例](examples/README.md)拆成同名 UTF-8 JSON 文件，无 BOM。使用全新的批次 ID。
2. 按需读[文字题](modules/text-slots.md)、[图形推理](modules/figure-reasoning.md)和[科学推理](modules/science-reasoning.md)。先选考点、解出唯一答案，再设计干扰项。单模块套题按主标签统计配比，题型顺序可变。
3. 自绘平面图和科学线图。每道空间题都要写内核输入 JSON，调用 `node scripts/spatial-kernel.mjs`，核对输出数据并复制 SVG 原件。混合卷可只选平面题，tuxing-5 必须能执行内核。
4. 在独立目录写 `manifest.json`、`questions.json`、`images/`，按需加 `materials.json` 和空间输入。以下命令从仓库根目录运行，使用项目的 Node 22 环境、已安装的 npm 依赖和 Python 3 标准库。

```sh
batch=/tmp/ai-fullratio5-20261217-river-01
node scripts/validate-batch.mjs "$batch"
```

5. 校验退出码须为 0，逐条处理警告。把隐藏答案和解析的题面交给独立人工或 Neon，按[盲解表](neon-blind-solve-rubric.md)先解五题再对照。单模块卷把表中五槽顺序检查换为对应配比和每题图意检查。任一题失败即退回整套。改过文字、选项、数据或图片就重新校验和盲解。

## 仅 fullratio5 的导入步骤

两个单模块流程本阶段只提供规范和目录校验。导入脚本仍执行原有 AI 闸门，不能凭单模块校验通过或盲解结论直接入库。

**以下命令仅由获准入库的操作者在混合卷收到 `SET_VERDICT: PASS` 后执行**。命令会写数据库、复制图片。生成器交付目录后即停止。

```sh
node scripts/import-batch.mjs "$batch"
```

导入会再次执行结构校验。该流程的盲解报告由操作者在导入前核对，脚本不读取报告，也不要求旧流程的 `.gate.json` 或参考题包 ID。其他 AI 流程沿用自己的闸门。导入后在「AI 练题 → 默认」按生成时间找「混合」题组，也可在「时间」按批次日期查找。同日各套用标题末尾的名称和序号区分。
