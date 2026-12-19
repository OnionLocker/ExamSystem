# 五题批次样例

单模块提供[言语清单](yanyu-5.manifest.json)、[数推清单](shutui-5.manifest.json)、[数学运算清单](shuliang-5.manifest.json)、[逻辑清单](luoji-5.manifest.json)、[图形清单](tuxing-5.manifest.json)和[科学清单](kexue-5.manifest.json)。复制到各自目录并命名为 `manifest.json`，按[言语规范](../yanyu-5-schema.md)、[数推规范](../shutui-5-schema.md)、[数学运算规范](../shuliang-5-schema.md)、[逻辑规范](../luoji-5-schema.md)、[图形规范](../tuxing-5-schema.md)或[科学规范](../kexue-5-schema.md)另备题目和所需的图片、内核输入。言语理解、数字推理、数学运算和逻辑判断只需两个 JSON 文件。`node --test scripts/test-ai-quiz-spec.mjs` 会在临时目录中为清单配上结构测试用题，检查通过和拒绝的情况。

[资料分析清单](ziliao-5.manifest.json)须配 [一篇材料和五题](../ziliao-5-schema.md)。脚手架同时创建 `manifest.json`、`materials.json` 和 `questions.json`。五题 `material_id` 都写同一个 `<batch_id>-M001`。图表通过 `images/*.png` 引用，纯文字省略图片。

## 混合卷完整目录

[sample-fullratio5](sample-fullratio5/) 是供格式测试的微型样例，未进行正式盲解。**只做校验，不入正式库。** 在仓库根目录运行以下命令，期望看到题目数 5 和退出码 0。

```sh
node scripts/validate-batch.mjs docs/ai-quiz-spec/examples/sample-fullratio5
```

```text
sample-fullratio5/
├── manifest.json
├── questions.json
├── materials.json
└── images/
    ├── sequence.svg
    ├── a.svg
    ├── b.svg
    ├── c.svg
    ├── d.svg
    └── lever.svg
```

[清单](sample-fullratio5/manifest.json)定义整套 ID、来源和顺序。[五题](sample-fullratio5/questions.json)中第 3 题把题干和选项分图，第 4 题引用线图，第 5 题通过材料 ID 关联[正文](sample-fullratio5/materials.json)。

最小目录只需前两个 JSON 文件和两张题干 SVG。第 3 题可用标明 A–D 的合版图，第 4 题有独立线图，第 5 题把材料写进题干并省略 `material_id` 和材料文件。改成空间题时另加[内核输入及清单](../modules/figure-reasoning.md)。制作新卷时替换所有 ID、日期、题文、答案、解析和图片，再按[入口流程](../README.md)校验与送审。
