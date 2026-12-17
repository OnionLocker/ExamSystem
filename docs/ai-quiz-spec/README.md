# 广东省考行测 · 五道整体配比

交付物是一个独立的 AI 练题批次目录，每套恰好五题，依次为言语、数量、图推、科学、资料。每套单独校验、盲解、决定是否保留。生成器在项目外运行，任何能读写 UTF-8 文件、运行命令的 AI 或人工作者都可使用。本项目不捆绑模型 API、密钥或 SDK。

## 从空目录到一套题

1. 阅读[字段和固定题序](full-ratio-5-schema.md)。可用 [JSON Schema](full-ratio-5.schema.json) 约束生成器的输出，按[样例目录](examples/README.md)拆成文件。用全新的批次 ID，不复用样例 ID。
2. 读[文字题](modules/text-slots.md)、[图形推理](modules/figure-reasoning.md)和[科学推理](modules/science-reasoning.md)。先选考点、解出唯一答案，再设计干扰项。跨套记录科学学科和细分方向。
3. 画平面图和科学线图。若第 3 题是空间题，先写内核输入 JSON，调用 `node scripts/spatial-kernel.mjs`，核对输出数据并复制 SVG 原件。生成器不能执行 CLI 时只能选平面题。
4. 在独立目录写 `manifest.json`、`questions.json`、`images/`，按需加 `materials.json` 和空间输入。以下命令从仓库根目录运行，使用项目的 Node 22 环境、已安装的 npm 依赖和 Python 3 标准库。

```sh
batch=/tmp/ai-fullratio5-20261217-river-01
node scripts/validate-batch.mjs "$batch"
```

5. 校验退出码须为 0，逐条处理警告。把隐藏答案和解析的题面交给独立人工或 Neon，按[盲解表](neon-blind-solve-rubric.md)先解五题再对照。任一题失败即退回整套。改过文字、选项、数据或图片就重新校验和盲解。
6. **仅由获准入库的操作者在本套收到 `SET_VERDICT: PASS` 后执行**。下列命令会写数据库、复制图片。生成器交付目录后即停止。

```sh
node scripts/import-batch.mjs "$batch"
```

导入会再次执行结构校验。该流程的盲解报告由操作者在导入前核对，脚本不读取报告，也不要求旧流程的 `.gate.json` 或参考题包 ID。其他 AI 流程沿用自己的闸门。导入后在「AI 练题 → 默认」按生成时间找「混合」题组，也可在「时间」按批次日期查找。同日各套用标题末尾的名称和序号区分。
