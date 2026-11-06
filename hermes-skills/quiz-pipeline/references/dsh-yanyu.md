# DSH 言语出题补充

与 [agent-mode.md](agent-mode.md) 通用流程配合使用；本文只含言语专属要求（2026-11-05 自 agent-mode.md 原样拆出）。另需读 `SKILL.md` 的「言语质量核查（2026-11-05）」「逻辑填空选项质量（2026-11-04）」两段。

## 逻辑填空选项（流程第 2 步）

言语逻辑填空不再由词库指定正确项，`vocab_word`/`vocab_brief` 已停用；改为先出同一语义场的常见近义/易混词，再写文段。同一空的四项必须等长、同表达类型（实词/成语/熟语/关联词），词性尽量一致（2026-11-05 真题校准后不再要求词性完全相同），多空逐空对齐并用空格分隔；等长仍须有真实近项，不要求三个错项完整成立，不以生造词和冷僻词凑难度。新批次考官须补blank_checks逐空核对；排序须给可复算的order_checks，全部解析原句独立核查，字段格式见主SKILL的“言语质量核查（2026-11-05）”。

## 证据字段与子 agent 补充

盲解官、考官模板（见 agent-mode.md）另加以下要求：

## 话题/句式避让（言语）

```bash
cd /home/ubuntu/ExamSystem && python3 -c "import sys; sys.path.insert(0,'scripts'); from yanyu_variety import recent_yanyu_avoid; import json; print(json.dumps(recent_yanyu_avoid('data/exam.db'), ensure_ascii=False))"
```

按返回的 `recent_molds`（连用 ≥2 次的句式套路）、`recent_openings`（开头 22 字）、`recent_topics`（主题指纹）避开。`blocked_families` 里的主题族必须换主题（近 14 天重复 ≥5 次的族，2026-10-27 起由 3 放宽到 5、主题族扩到 30 个；全部族同时超限时只拦最高频的前 10 个，未列出的族可用）。10 题是一批，不要拆成两次 5 题；某一题不过就只改那一题。

- **新批次逻辑填空的考官项必须有 `option_group_check`**：`{"form_ok":true,"form_reason":"整组形式是否突出答案","competitive":true,"closest_distractor":"B","contrast_reason":"指出最近错项与正项的可比之处及题内差别","context_quote":"当前题干原文至少6字"}`。最近干扰项须是错项，不得指向正项；`context_quote` 不得沿用旧稿或只抄选项。mid/hard 无真实竞争近项、形式不成组或字段/依据缺失均退回；显式 easy 可 `competitive:false`、`closest_distractor:""`，仍须检查形式并解释依据。普通片段和语句题不要求此字段，旧批次签名保持兼容。
- **2026-11-05起新增逐空与排序证据**：上述选项审核另含 `blank_checks`，逐空给A至D的 `words`、`kinds`、`parts_of_speech` 数组，同一空必须等长、同类型（`parts_of_speech` 照实填写，词性不同不再退回）；不同空可不同类型。排序另给 `order_checks`，用 before/adjacent/first/last 和实际圈号说明排除了哪些选项，引用当前解析原句；全部排序解析原句纳入独立核查。字段缺失、错引或排除关系与实际序列不符，预检与入库均拒绝。
- 言语按最短充分辨析评档：easy 线索直接对应且错项明显；mid 一次语境、搭配或近项比较；hard 多层隐含推断或复杂交叉约束，明显超过常规模型。多空、一空定项再验证、概括后比较或核对两个错项不自动算hard。
- 逻辑填空另给上述 `option_group_check`：先独立判断整组选项是否可比，指出最近干扰项为何具有迷惑性，再引用题干原文说明具体取舍；不因答案唯一或四项字数一致自动通过。形式明显突出、mid/hard 只有一个相关项时须如实退回。
