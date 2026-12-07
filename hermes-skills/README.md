# ExamSystem 共享教研资料

日常教学由 agy 使用[七模块索引](gd-gongkao-coach/SKILL.md)，Hermes 共用同一份模块教材。仓库目录是维护位置，程序仍通过原有文件名读取解法卡。按任务选择入口：

- `speed-math/SKILL.md` — 纯算式速算练习、草稿复盘与新题验收；Hermes/DSH 共用程序，不走资料整卷出题

- `quiz-pipeline/SKILL.md` — 出题流水线、正确性/质量闸门
- `quiz-pipeline/references/reference-style-principles.md` — 命题硬规则
- `quiz-pipeline/references/reference-style-profile.md` — 真题风格画像
- `quiz-pipeline/references/module-hard-rules.md` — 各模块广东卷面锁定规则与【GATE】校验清单
- `quiz-pipeline/references/quality.md`、`quality-feedback.md`、`correctness.md`
- `quiz-pipeline/references/ziliao-paper-styles.md` — 资料分析卷面
- [行测复盘流程](gd-gongkao-coach/references/practice-review.md) — 报告、过程评估与封存
- `politics-source-intake/SKILL.md` — 政治/常识原文资料的准入与更新口径（补资料、换资料、出题报缺原文时先读）
- `gd-gongkao-coach/references/solver-canon/` — 各模块解题步骤

本机 Hermes 仍可用 `skill_view('quiz-pipeline')`；没有 Hermes 时直接读这些文件。
脚本（`reference_style.py`、`quality_orchestrator.py` 等）优先读本目录。

「图形题目」是外采带图日练包（slug `tuxing`），不是 AI 绘图模块；不要往 Gemini 日更配额里加。详见 `quiz-pipeline/references/module-hard-rules.md`。
