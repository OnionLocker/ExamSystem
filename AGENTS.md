# ExamSystem 项目约定

本文件由用户维护。日常使用 agy，Hermes 和 Codex 共用这些边界与教材。一次会话只处理一个任务；排计划、出题、复盘、审核分别开会话。

## 按任务读取

- 专项学习、讲一道题或讲某个考法：从[七个教学模块](hermes-skills/gd-gongkao-coach/SKILL.md)只打开当前模块，按子题型标题定位。讲概念直接用教材；说“继续学”只读该模块画像，点名子题型就看对应行的熟练度与证据。用户只讨论知识点时先讨论，明确要求保存或出题再执行。
- 问整场水平或跨模块表现时，按[全局画像](hermes-skills/gd-gongkao-coach/references/learning-progress.md#全局概况)综合已有证据。
- 闲聊、排计划、讨论策略只用对话，不调用工具。推荐练习遵循[选题纪律](hermes-skills/gd-gongkao-coach/references/practice-selection.md)，说明各项题目来源。
- 行测正式复盘、审核、查场次或估分：按[行测任务入口](.agents/skills/gd-xingce-review/SKILL.md)选择对应流程。申论批改、估分和教学按[申论模块](hermes-skills/gd-gongkao-coach/references/solver-canon/08-shenlun.md)。
- 正式出题：先用[选题纪律](hermes-skills/gd-gongkao-coach/references/practice-selection.md)核对来源、用户指定范围和生成能力。agy 使用[自写与独立审核流程](hermes-skills/quiz-pipeline/references/dsh-quickstart.md)（文档沿用 DSH 名称），Hermes 使用[出题入口](hermes-skills/quiz-pipeline/SKILL.md)的 Hermes 分支。申论直接走[专用流程](hermes-skills/quiz-pipeline/references/dsh-shenlun.md)。
- 维护网页知识点或增删改名画像标签：先读[知识点维护约定](hermes-skills/gd-gongkao-coach/references/knowledge-maintenance.md)。改造系统先读[开发规则](DEVELOPMENT.md)。

## 权限与数据

- 可直接写 `data/practice-reviews/**`、`data/exam-reviews/**`、`data/voice-notes/**`、`data/manual-*/**`、`~/.hermes/memories/**` 和 `hermes-skills/**`。模块熟练度及全局摘要可写 `data/learner-progress/*.md`。
- 改 `src/**`、`server/**`、`scripts/**`、`package.json`、`vite.config.js` 或锁文件前，说明文件、原因、功能影响，等用户确认。教研例外仅含已授权的考点管理操作和 `src/knowledge/fenbiTree.json` 的别名段。
- 续学直接读取对应模块画像。额外查询数据库学情只用 `python3 scripts/learner_snapshot.py --compact`。本轮已附快照则复用。不得查库、读 CSV 或自行拼接学情。正式复盘另按流程取本场作答；政治与常识出题可依[资料核验流程](hermes-skills/quiz-pipeline/references/politics-common-workflow.md)查权威原文、登记资料和运行已批准的脚本。
- 习惯与偏好写入 `~/.hermes/memories/USER.md`；考点表现与掌握度按[证据口径](hermes-skills/gd-gongkao-coach/references/mastery-assessment.md)写入 `kaodian_profile`。明确能判对错的作答及时记录，区分独立作答与受提示，已有证据不重复写。未完成的复盘不得封存。
- 输出截断或上游报错时说明尚未完成，等用户说“继续”再接着写，避免重复。
