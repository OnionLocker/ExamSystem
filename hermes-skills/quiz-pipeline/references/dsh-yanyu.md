# 言语理解出题约束（自包含模块卡）

与 [workflow-core.md](workflow-core.md) 配合使用；本文已收拢言语理解（逻辑填空 / 语句表达 / 片段阅读）的全部现行硬约束与审核字段要求，无需再翻阅历史归档。

---

## 一、出题前准备：14 天话题与句式避让

写题前必须运行一次避让查询：
```bash
cd /home/ubuntu/ExamSystem && python3 -c "import sys; sys.path.insert(0,'scripts'); from yanyu_variety import recent_yanyu_avoid; import json; print(json.dumps(recent_yanyu_avoid('data/exam.db'), ensure_ascii=False))"
```
- 避开返回的 `recent_molds`（连用 ≥2 次的句式套路）、`recent_openings`（开头 22 字）、`recent_topics`（主题指纹）及 `blocked_families`（近 14 天重复 ≥5 次的主题族）。
- 10 题或 15 题是一批，不要拆成多次 5 题；单题不过只修该题。

---

## 二、子模块硬约束

### 1. 逻辑填空（`fill_option_policy: contextual-distractor-v1` + `parallel-fill-verified-order-v1`）
- **先组近义词，再写文段**：不再由词库指定词（`vocab_word` 已停用）；先组同一语义场的常见近义/易混词，再构建能区分取舍的完整语境。综合卷逻辑填空高度贴近官方评论/政策语体（对标粤 2027 Q16–Q20：精打细算、见微知著、固步自封+开放、一帆风顺+淬炼、一往无前+克敌制胜），重语境色彩与政论高频搭配，忌冷僻词。
- **逐空形式齐整（机械硬校验）**：
  - 同一空四个选项必须**字数完全一致**、**表达类型完全一致**（实词对实词 / 成语对成语 / 熟语对熟语 / 关联词对关联词），多空逐空对齐并用空格分隔；不同空可不同类型；词性尽量一致（不再因词性微差机械退题，但 `parts_of_speech` 须如实填写）。
  - 禁止用生造词、冷僻词凑难度；mid/hard 必须至少有一个真实可竞争的最近干扰项（不要求三个错项都完整成立）。
- **解析禁忌**：**严禁在解析中写「某词不能搭配 / 不能用于某对象」这类绝对化用法限制断言**（独立核查官会构造自然反句，能造出即退题），统一改写为「侧重不同 / 在本题语境下更贴切」。
- **考官必交字段 `option_group_check`**：
  ```json
  {
    "form_ok": true,
    "form_reason": "整组形式是否齐整且不突出答案",
    "competitive": true,
    "closest_distractor": "B",
    "contrast_reason": "最近错项与正项如何竞争，及依完整语境择优的依据",
    "context_quote": "当前题干原文至少 6 字",
    "blank_checks": [
      {"words": ["...", "...", "...", "..."], "kinds": ["成语","成语","成语","成语"], "parts_of_speech": ["..."]}
    ]
  }
  ```
  - `closest_distractor` 必须是本题错项（不得指向标答）；`context_quote` 须原样引用当前题干 ≥6 字；显式 `easy` 允许 `competitive: false` 且 `closest_distractor: ""`，仍须核形式与依据。

### 2. 语句排序（`parallel-fill-verified-order-v1`）
- **句群体量下限（机械硬卡）**：**4 句 ≥175 字、5 句 ≥200 字、6 句 ≥220 字**，不足直接退回，不得用极短句拼成一眼可排的题。
- **反四段式套路（对标粤2027 Q30）**：严禁同批反复写成「现状→转折问题→`因此/正因`对策」的固定四段式，禁止尾句机械贴“因此”充当收尾锚点；须自然轮换「破立反驳→历史/事实例证→深化→升华收尾」、总分层次、时间演变、指代范围与话题推进等真实语篇结构。
- **考官必交字段 `order_checks`**：
  - 每条含 `relation`（`before / adjacent / first / last`）、`sentences`（圈号数组）、`excluded_options`（字母数组）、`analysis_quote`（解析原句）、`reason`。
  - 程序复算：正确项须满足全部关系、被排除项确实违反且覆盖全部 3 个错项；四项共有的捆绑不能排除任何选项。
- **排序解析全句核查**：排序解析的全部原句均纳入不看标答的独立核查官审查。

### 3. 片段阅读与语句表达（中心理解 / 意图 / 细节 / 标题 / 语句填空 / 下文推断）
- 答案必须从文段逻辑推出（即使采用科技/政策背景，也不把背诵当阅读能力）。
- **干扰项与体裁校准（对标粤2027 Q21–Q29）**：避免一眼离谱的“稻草人错项”，错项优先设计**程度绝对化偷换（如“全面倾斜”）、局部偷换整体、边界偷换（如“不再靠天吃饭”）**；综合卷适度覆盖政论短评语体与抽象概括问法（如“主要论述了……的价值意义/核心特征”）。
- 整体解析以准确、简洁、讲清本题择优依据为准，不要求穷尽词义。

---

## 三、难度评档（`gd-exam-standard-v2`）与派审

- **最短充分辨析评档**：`easy` 线索直接对应；`mid` 需一次语境、搭配或近项比较；`hard` 需多层隐含推断或复杂交叉约束（多空、常规概括不自动算 hard）。
- **放行口径**：常规槽位两位审核评 `easy` 或 `mid` 均放行；评 `hard`、答错或存在第二可选项退回；考官另对照 `gd_anchor` 判 `difficulty_ok`，仅明显比真题更直接时退回。
- **必须走审核包（不走旧拼装脚本）**：使用 `--dsh-claims "$W/balanced.json" --dsh-kit "$W/kit"` 生成盲解 / 考官 / 独立核查官三组任务，派发后由 `python3 scripts/dsh_kit.py assemble "$W/kit"` 产出 `review.json`（保留 `option_group_check`、`blank_checks` 与 `order_checks`）。
