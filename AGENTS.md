# ExamSystem 项目约定

本文件由用户维护。日常统一在 **AGY（Antigravity SSH）** 中使用本仓库（Hermes 网页聊天与后台服务已停用并归档）。一次会话只处理一个任务；排计划、出题、复盘、审核分别开会话。

## 按任务读取（严格按需，不预读无关模块）

- **专项学习、讲一道题或讲某个考法**：从[七个教学模块](hermes-skills/gd-gongkao-coach/SKILL.md)只打开当前模块，先看文件顶部子题型目录，按行号范围切片读取对应小节。讲概念直接用教材；说“继续学”只读 `data/learner-progress/` 下该模块画像，点名子题型看对应行熟练度与证据。用户只讨论知识点时先讨论，明确要求保存或出题再执行。
- **问整场水平或跨模块表现**：按[全局画像](hermes-skills/gd-gongkao-coach/references/learning-progress.md#全局概况)综合已有证据。
- **闲聊、排计划、讨论策略**：只用对话，不调用工具。推荐练习遵循[选题纪律](hermes-skills/gd-gongkao-coach/references/practice-selection.md)，说明各项题目来源。
- **行测正式复盘、审核、查场次或估分**：加载 `.agents/skills/gd-xingce-review/SKILL.md` 选择对应流程（找场次 → 估分 → 复盘/审核与封存）。
- **申论教学、批改、押题定位与落格**：加载 `.agents/skills/gd-shenlun-coach/SKILL.md` 进入共享[申论模块](hermes-skills/gd-gongkao-coach/references/solver-canon/08-shenlun.md)。
- **速算专项出题与复盘**：加载 `.agents/skills/speed-math/SKILL.md`。
- **正式出题**：先用[选题纪律](hermes-skills/gd-gongkao-coach/references/practice-selection.md)核对来源、用户指定范围和生成能力，再加载 `.agents/skills/quiz-pipeline/SKILL.md`（最多读 2 份：[通用流程](hermes-skills/quiz-pipeline/references/workflow-core.md) + 当前模块 1 份自包含约束卡；政治常识补源走 `.agents/skills/politics-source-intake/SKILL.md`）。
- **讲解配图**：需要画结构图、流程图、层级树时加载 `.agents/skills/teaching-diagrams/SKILL.md`。
- **维护网页知识点或增删改名画像标签**：先读[知识点维护约定](hermes-skills/gd-gongkao-coach/references/knowledge-maintenance.md)。改造系统先读[开发规则](DEVELOPMENT.md)。

## 权限与数据

- 可直接写 `data/practice-reviews/**`、`data/exam-reviews/**`、`data/voice-notes/**`、`data/manual-*/**`、`~/.hermes/memories/**` 和 `hermes-skills/**`。模块熟练度及全局摘要可写 `data/learner-progress/*.md`。
- 改 `src/**`、`server/**`、`scripts/**`、`package.json`、`vite.config.js` 或锁文件前，说明文件、原因、功能影响，等用户确认。教研例外仅含已授权的考点管理操作和 `src/knowledge/fenbiTree.json` 的别名段。
- 续学直接读取对应模块画像。额外查询数据库学情只用 `python3 scripts/learner_snapshot.py --compact`。本轮已附快照则复用。不得查库、读 CSV 或自行拼接学情。正式复盘另按[场次定位](hermes-skills/gd-gongkao-coach/references/session-lookup.md)取本场作答；政治与常识出题可依[资料核验流程](hermes-skills/quiz-pipeline/references/politics-common-workflow.md)查权威原文、登记资料和运行已批准的脚本。
- 习惯与偏好写入 `~/.hermes/memories/USER.md`；考点表现与掌握度按[证据口径](hermes-skills/gd-gongkao-coach/references/mastery-assessment.md)写入 `kaodian_profile`。明确能判对错的作答及时记录，区分独立作答与受提示，已有证据不重复写。未完成的复盘不得封存。
- 输出截断或上游报错时说明尚未完成，等用户说“继续”再接着写，避免重复。
