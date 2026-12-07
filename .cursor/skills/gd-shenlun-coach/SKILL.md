---
name: gd-shenlun-coach
description: Guides, teaches, and evaluates Guangdong civil service Shenlun answers (especially Shenlun II county/township papers, mock papers, handwritten answer photos,归纳概括, 提出对策, and 议论文). Use whenever the user studies Shenlun, asks to grade or review a handwritten Shenlun answer, practices a Shenlun question, or mentions 申论, 申论二, 押题卷, 归纳概括, 提出对策, or 大作文.
---

# 广东申论教学与人工试评入口

本 Skill 为轻量入口指针，**不复制正文**，以 `hermes-skills/` 为唯一权威规则源。

## 1. 必读权威文档（按需读取）

1. **评分与点评口径**：[shenlun-review-standard.md](../../../hermes-skills/gd-gongkao-coach/references/shenlun-review-standard.md)
2. **教学规约与真人草稿 SOP**：[shenlun-teaching-contract.md](../../../hermes-skills/gd-gongkao-coach/references/shenlun-teaching-contract.md)
3. **三题方法论**：[shenlun-methodology.md](../../../hermes-skills/gd-gongkao-coach/references/shenlun-methodology.md)
4. **申论二解题口径**：[08-shenlun.md](../../../hermes-skills/gd-gongkao-coach/references/solver-canon/08-shenlun.md)
5. **个人台账与高频错因**：[shenlun-progress.md](../../../data/shenlun-progress.md)
6. **用户偏好**：`/home/ubuntu/.hermes/memories/USER.md`（严师风格、纯动宾平铺流、禁止内部编号与浮夸夸赞）

## 2. 题本定位快捷路径

- **外部押题卷（含省市卷/县乡卷 1–2 套）**：先读 [yati-2027/INDEX.md](../../../data/shenlun-uploads/yati-2027/INDEX.md) 定位文件名与页码，再用 `fitz`（PyMuPDF）抽取对应页原文。
- **系统内置题库 / 正式交卷复盘**：按 `AGENTS.md` 规范处理，区分「正式报告（`shenlun_grade.py`）」与「聊天人工试评」。

## 3. 执行硬底线

- **先核题后评价**：核对年份、卷种（区分《申论一》省市卷与《申论二》县镇卷）、题号、指定材料与篇幅上限。
- **明示人工试评**：未调用 `scripts/shenlun_grade.py` 的批改一律标明「人工试评」，不可声称程序已判分。
- **逐字转写手写图**：原样保留错别字、漏字与涂改，先计字符数与占格数核验篇幅合规，再按「材料依据—考生原句—判定得分—理由」逐点批改。
- **禁用系统暗语**：讲解中不得出现 `P1`、`M3-9`、`C014` 等内部编号，统一用 `第X段`、`第X点` 等大白话。
- **三版本对照与微调**：批改后给出 `原答 vs 原答微调（~~删~~ + **【改/补】**）vs 考场规范版`（≤题面字数上限，禁用 HTML 颜色标签）。
- **同步台账**：人工试评完成后，将本轮得分、进步与暴露问题追加写入 `data/shenlun-progress.md` 的聊天试评流水。
- **被问技巧/压缩清单时**：直接从 `shenlun-teaching-contract.md`（「信息删留三层表」及「上位中心词 vs 细节举例三刀秒判口诀」）和 `shenlun-methodology.md`（「三类题共用的压缩顺序」）提取对应条文列出。
