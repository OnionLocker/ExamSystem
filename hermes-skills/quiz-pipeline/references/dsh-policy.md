# DSH 政治理论/常识判断出题补充

与 [agent-mode.md](agent-mode.md) 通用流程配合使用；原文资料准备见 [politics-common-workflow.md](politics-common-workflow.md) 与 `SKILL.md` 政治/常识一节。

## 审核口径

政治理论/常识判断的独立审核按 `policy_quiz.py` 的 `BLIND` / `EXAMINER` / `CHECK_SCHEMA` 口径输出：每个选项（判断题用 `statement`）须有 `checks`、主体/前提/强度对照、`source_relation`、原文连续引文，双方给 `selection_rule`；考官另给 `source_ok` 和 `unsupported_analysis_claims`。有 `policy_point` 时必须实际核验指定段落。`--dsh-check` 与服务器审核共用相同检查，不把政治审核简化成只有通用五维标志的证据。
