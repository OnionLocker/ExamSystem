# Task 8 Step 3 · 图形与科学单模块五题套

基于 `main` 的 `625e4e0`。[规范入口](../ai-quiz-spec/README.md)列出旧混合卷和两种单模块卷，附独立 Schema 和清单样例。

- [tuxing-5](../ai-quiz-spec/tuxing-5-schema.md) 按主标签核对 3 平面 + 2 空间或 4 平面 + 1 空间。每道空间题重放自己的内核输入，逐张比对 SVG。
- [kexue-5](../ai-quiz-spec/kexue-5-schema.md) 按规范化后的主标签核对物理 2 或 3 题，化学、生物、地理各 0 或 1 题。零值可省略。拒绝「科技」和会被练题页识别为图形题目的批次短名。
- `scripts/validate-batch.mjs` 按精确的 pipeline 调用 `scripts/module-5.mjs`。沿用五题卷的日期、身份字段、单选、解析、SVG 和空间校验，每题须有 SVG 题图。单次校验只读本套，跨套题型、规律和物理方向由复核人员检查。

## 验证

- `node scripts/validate-batch.mjs docs/ai-quiz-spec/examples/sample-fullratio5` 通过，5 题无警告。
- `node --test scripts/test-ai-quiz-spec.mjs scripts/test-practice-modules.mjs scripts/test-spatial-*.mjs` 共 89 项通过。临时源码副本和临时库中的 `scripts/test-batch-tag-gate.mjs` 通过。改动的四个脚本通过 ESLint。
- 在临时目录用 Ajv 和批次 CLI 分别检查 40 个正反例，覆盖 2 种图形配比、7 种科学配比写法及非法清单、错题型、缺图等情况。模块归类用现有 `moduleOf` 验证。

只交付规范与校验。保留原有导入闸门和前端行为，未做新流程入库或浏览器实测。未生成正式题组，未访问正式题库。

## Step 3b · 导入与展示

- `tuxing-5` 和 `kexue-5` 沿用 `fullratio5` 的独立盲解放行流程。导入方核对 Neon 结论，脚本校验后检查批次、题目和材料 ID，冲突时在复制图片前中止。其他 AI 流程仍须通过原闸门。
- 练题页从批次 ID 解析日期，按「来源 · 短名和序号」区分同日套题，归类不变。32 项规范测试和练题模块测试通过。临时副本与临时库中验证了无回执导入、重复导入拦截、其他流程缺回执拒绝及标签和溯源回归。
