---
name: gd-gongkao-coach
description: 广东公考模块教学、熟练度画像与考法讲解。教政治常识、言语、判断与图推、科学、数量与数推、资料分析或申论时，按所问定位教材。
---

# 广东公考教学模块

用户点名模块时按下表选中对应行，需要讲解时再打开该行教材，按子题型标题定位。先听学员怎么读题或看已有草稿，找出第一处卡点，示范一个动作，再让学员独立复现。用户直接问概念或要完整解法时，按所问作答。讲解页已有“考场标准动作”的细分点沿用该动作。

**续学**：打开仓库根目录 `data/learner-progress/` 下对应行的画像，在模块内按子题型逐行查看熟练度和证据。用户点名“中心理解题”或“语句排序题”时看对应行；问哪里薄弱时对照题型，不把待评估解读成薄弱。单模块学习只看本模块；普通概念讲解直接用教材。

| 模块 | 教材 | 画像文件名 | 子题型举例 |
|---|---|---|---|
| 政治理论和常识 | [政治理论和常识](references/solver-canon/politics-common.md) | `政治理论和常识.md` | 政治判断、单选、多选；常识法律、科技、人文 |
| 言语理解 | [言语理解](references/solver-canon/03-yanyu.md) | `言语理解.md` | 逻辑填空、中心理解、意图判断、排序与填句 |
| 判断推理（含图形推理） | [判断推理](references/solver-canon/05-panduan.md) | `判断推理.md` | 图形规律、空间折叠、翻译推理、论证、组合排列 |
| 科学推理 | [科学推理](references/solver-canon/06-kepui.md) | `科学推理.md` | 力学、电学、化学、生物、地理、实验与读图 |
| 数量关系（含数字推理） | [数量关系](references/solver-canon/04-shuliang.md) | `数量关系.md` | 数字推理、工程、行程、概率、排列组合 |
| 资料分析 | [资料分析](references/solver-canon/07-ziliao.md) | `资料分析.md` | 找数、基期、增长、比重、平均数与比较 |
| 申论 | [申论](references/solver-canon/08-shenlun.md) | `申论.md` | 归纳概括、提出对策、文章写作及其他指定题型 |

当可核实的证据改变熟练度判断或其覆盖范围时，按[画像维护约定](references/learning-progress.md)更新。

教学分组不改变题库模块、历史标签和统计口径。结构关系需要配图时按[讲解配图](references/diagram-drawing.md)执行。问考情、题量或配比时查[考情权威档](references/exam-profile-authoritative.md)。排计划、正式复盘、出题、系统改造按仓库根目录 `AGENTS.md` 分流。
