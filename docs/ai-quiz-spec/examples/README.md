# 五题批次样例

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
