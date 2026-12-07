# DSH 快速流程（收到“出一套××题”时先读本文，2026-11-06）

用户只说“出一套逻辑/言语/数量/资料题”等自然语言时，按本文执行，不另行规划。用户给了具体蓝图、题量或考点时，以用户为准替换第 1 步。

**新资料、新逻辑及含它们的混合请求**先遵守 [共用容量队列](dsh-multi-paper.md#capacity-queue)，其他模块多套请求再读该文对应分支。资料按篇滚动，逻辑保留完整卷送审屏障，各模块质量与入库接口不混用。

## 谁执行（2026-11-10 起）

**新逻辑r9与资料r9**：接单会话直接协调，分别按dsh-logic第0节与dsh-ziliao第0节派作者和独立审核，不增只转派的套长。全部任务占同一容量预算，完成补位。以下两段的另派套长只适用于其他模块；混合请求里的实质写题套长保留，派审经共用队列。

其他模块的独立请求中，主会话**只做规划与派单**：定批次号、蓝图画布、跑 `--plan-only` 并把输出存成 `W/plan.json`，然后把「出一套并入库」整体交给一个子 agent（**套长**）。套长按本文第 1—10 步执行，自己派盲解/考官/核查、自己 `--dsh-check`、自己 `--dsh-import`，成功只回一行「已入库 N 题，批次 X」。

上述其他模块独立请求中，主会话不写题、不派单张审核卡、不读审核输出、不给作者改题指令、不改 `plan.json` 或 `theme_meta`；混合请求需要按共用队列派审，不受“不派单张审核卡”限制。**只出一套也照此办理**，不因为“只有一套”就自己上手；多套时按 [dsh-multi-paper.md](dsh-multi-paper.md) 第 0 节派 N 个套长。

## 只读这些

1. 本文
2. [agent-mode.md](agent-mode.md)（通用流程）
3. 对应模块一份：逻辑 [dsh-logic.md](dsh-logic.md)｜言语 [dsh-yanyu.md](dsh-yanyu.md)｜数量 [dsh-quantity.md](dsh-quantity.md)｜政治常识 [dsh-policy.md](dsh-policy.md)｜资料 [dsh-ziliao.md](dsh-ziliao.md)｜申论 [dsh-shenlun.md](dsh-shenlun.md)。资料另读 [ziliao-paper-styles.md](ziliao-paper-styles.md) 的共用与gd两节。
4. `SKILL.md` 只查「铁律」「批次命名与推进节奏」「1. 抽出参数」三节；言语另查「言语质量核查（2026-11-05）」「逻辑填空选项质量（2026-11-04）」，数量另查「数量三档训练与真题参照」。数量与逻辑还读 [冲刺质量规范](sprint-question-quality.md)（共用`gd-sprint-quality-20261113-r3`）；逻辑专项质量以[dsh-logic.md](dsh-logic.md)的`gd-logic-quality-20261113-r9`为准；数量执行[dsh-quantity.md](dsh-quantity.md)的`gd-quantity-quality-20261113-r4`。
5. 按需查 [dsh-authoring.md](dsh-authoring.md)：改题重审、各模块实测与时间账（第十至十三节）、数量的下次检查清单（13.4）。不通读。

不读源码或无关模块文档。原规划者在冻结前、套长在最终复核时，为语义避重可读同模块最近2套完整题面及本轮相邻计划；数推必须覆盖，资料同时读材料，不通读历史审核流水。审核员仍只读分配的材料和模板，不读历史问题题答案。读写文件优先用文件工具直接操作远端绝对路径；仅当文件工具报路径错误（如把 `/home/...` 解析成 `C:\home\...`）时改用 shell（`cat`/重定向），不要反复试。

## 文字题（逻辑 / 言语 / 数量），默认 15 题

| 模块 | `--module` | 批次号示例 |
|---|---|---|
| 逻辑判断 | `判断推理` | `YYYYMMDD_dsh_逻辑判断_01` |
| 言语 | `言语理解与表达` | `YYYYMMDD_dsh_言语_01` |
| 数量 | `数量关系` | `YYYYMMDD_dsh_数量_01` |

工作目录 `W=/home/ubuntu/ExamSystem/data/manual-dsh/<批次号>/`。审核目录以下记为`K`（命令中替换为实际路径）：新逻辑每轮直接生成到`W/review-rN/kit`，保留旧轮目录；其他模块仍用`W/kit`。

1. 蓝图（与每日卷同一配比与考法轮换）：
   `cd /home/ubuntu/ExamSystem && mkdir -p W && python3 -c "import sys,datetime; sys.path.insert(0,'scripts'); import daily_paper_scheduler as d; print(d.blueprint_of('<模块>', datetime.date.today()))" > W/blueprint.json`
   数量/逻辑综合卷按冲刺规范在该调用传`rotation_index=round_index`，套序写入BRIEF，重试不变；其他模块沿原调用。规划者先对照前2套写一句本槽拟训练的关系/转换/误判点；只换场景、扩分倍数或空位的重复不能靠冻结后加难解决。数量按dsh-quantity第1节以正式题external_id/槽位与原文核对，历史BRIEF或草稿不替代终版；仅用现有合法参数规划，容量冲突在写题派单前报告，不手改冻结plan。
2. `python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<批次号>' --blueprint "$(cat W/blueprint.json)" --plan-only`
   **输出存成 `W/plan.json`**；此后 `--dsh-claims / --dsh-check / --dsh-import` 全部加 `--plan-file W/plan.json`，否则每入库一套，后面各套的变式与题材会被重算（见 dsh-multi-paper.md 2.3）。
3. 新逻辑按dsh-logic第0—1节把冻结槽位分给作者，各写独立分片；作者只拿本组分工、相关锚题与避重、作者短卡及需用的formal格式。协调者合并整套题（默认15题）到`W/questions.json`，交第4步统一一次balance，不拿5题片段伪造整套plan。其他模块按每题`kaofa_variant_name`与`theme_plan`写题到`W/questions.json`。先写真实最短解/论证缺口与具体错路，再形成选项；数量按dsh-quantity第1节先从具体错误操作算出错项，不倒编邻值错因；逻辑按dsh-logic第1节检验本题适用的关系、语义/分母和最近候选，必要前提查同机制反例，formal题查可表达性，不能写完再用解析挽救关系；逻辑组合排列先定合法安排和唯一答案、再设计必要的自然条件，条件数不作配额，用`scripts/logic_model.py`自查，不写穷举脚本搜条件；言语先取避让清单。
4. 同一组参数加 `--balance-options W/questions.json`。新逻辑按dsh-logic第0节将stdout另存为`W/balanced.json`，后续claims使用这份题稿，不原地重定向覆盖输入。之后再改任何选项须重跑第 5 步。
5. 同一组参数加 `--dsh-claims W/questions.json --dsh-kit K`（新逻辑的题稿路径替换为`W/balanced.json`）。`precheck_issues` 清空前不派审（含题干字数、撞题、答案字母集中、数量解析里的算式复算）；`precheck_warnings` 逐项核对解析字母。
6. 新逻辑按[dsh-logic第2节](dsh-logic.md)执行`logic_review_round.py prepare`，按返回的full/pending/none派对应kit.tasks，工具替换实际卡、冻结输入并裁切待审；不手工合并证据。作者不兼任审核，审核用独立上下文。其他模块保留本模块kit分工，数量直接使用共用代码生成卡；全部任务沿容量队列完成补位，等待完成通知，不sleep。缺字段由原角色补，不补true。
7. 只有“盲解与标答不一致”一条问题时，逻辑按[dsh-logic第3节](dsh-logic.md)执行一次中立裁决并留存实际prompt/input/output；其他模块按 agent-mode.md 第 5 步派裁决官。
8. 新逻辑运行`python3 hermes-skills/quiz-pipeline/scripts/logic_review_round.py collect K`；其他模块运行`python3 scripts/dsh_kit.py assemble K`。前者收齐原证据不等于可入库。
9. 同一组参数加`--dsh-check K/review.json`。新逻辑缺陷按dsh-logic第3节修复：完整claims/kit写新轮，round prepare带当前`--previous`与逐题`--changes`，只派其返回的待审任务；一次修复后仍失败须重设计，重设计失败阻断。其他模块沿其现行重审规则。
10. 数量/逻辑由套长完成冲刺规范的BRIEF「最终质量验收」（真实短解、套内及前2套避重、未决问题），再用同一组参数加 `--dsh-import K/review.json`。逻辑另按dsh-logic第3节核对本题适用的反例、语义/分母、定答短解和前2套关系题对；缺证据交原角色补审，关系硬伤按该节有限返修，达到边界仍不成立则报告阻断。数量按dsh-quantity第3节核对两位算式/错项落点、锚题不可省的动作与正式历史题对；矛盾交原角色补核，内容缺陷回设计，不代改证据。单题全PASS不能覆盖明确的内容缺陷；返修后数量沿共用生成卡，逻辑按dsh-logic第2节round prepare/collect。

## 资料分析

一句“出一套广东资料分析”默认执行 [dsh-ziliao.md](dsh-ziliao.md) 的 `gd-ziliao-core-20261113-r10`（接单先跑 `ziliao_batch_scaffold.py`，kit 后用 `ziliao_cards.py`，归并前过 `ziliao_review_guard.py`）。DSH自写，接单会话直接协调，不走服务器写题，不索取长提示词。批次目录为 `data/manual-ziliao-dsh/<批次号>/`。

1. `ziliao_dsh_paper.py plan --batch-id '<批次号>' --difficulty mid` 一次取得四篇，无plan --paper。协调者按三年校准摘要先写四篇训练意图；四篇作者沿容量队列联合设计材料与五题，五行自检后直接成稿，不固定等待草案确认。作者卡全文派发留档，近套题对一次读取复用。
2. 每篇 `check --dir W --paper M01` 后即 `kit --fragment W/papers/M01.json --out W/review-r1/kit_M01`。kit仍有r6前缀，按核心流程第4节一次替换为r9对应短卡、保持动态输入/PNG/模板后缀；留存实际卡后派干净上下文的独立盲解/考官，不等其他篇。审核中冻结本篇稿和PNG，不能边改边审。
3. 四篇完成后 `assemble --dir W`、`check --dir W --require-review`；协调者引用原角色证据写style-review，核四篇全部20题的实际任务与拟训练判断，点名前Q号/具体复用量及剩余动作，关闭问题、核近套变化与终版图。覆盖标准和复用处置按核心流程第2、5节；已有合格题承担同一任务可调整归属，确有缺口才局部改题，不追加总审或全卷重解。基础题与有效估算正常保留，缺条件、错误解析或覆盖不足不能import。
4. 返修按第6节依赖范围与累计待审集合执行：仅解析变更只重审该题考官；题面变更双审，共享材料/图变化双审本篇。题级fragment留在本批review-rN下，按原Q号生成kit并落实r9；证据按原ID归并到fragment.review，不能覆盖原轮或假称assemble自动读取kit输出。最终整卷check与import不省。
5. `import --dir W`；成功报版本、题数、路径、实际总耗时和返修题数。失败沿原批次报告回执，不改源码、计划、题量或证据求通过。

单篇/专项按用户规模与工具实际能力执行，不擅自补成整套；当前命令描述的是4篇20题入口。实际速度与风格须看全新套独立验收，不以补审旧题证明稳定。

## 申论

不调 `shenlun_quiz.py` 的模型通道。先读 [dsh-shenlun.md](dsh-shenlun.md)，按其六步走：我写材料/设问/要点表 → `check_rubric` → 盲答子 Agent 写参考答案（不给要点表）→ 考官子 Agent 判 → 不过只按内容缺口回修 → `shenlun_quiz.py import`。批次目录 `data/manual-shenlun-batch-YYYYMMDD/`，批次号 `YYYYMMDD_dsh_申论_<序号>`。

给旧卷重写参考答案时，只替换 `reference_answer`，题、材料、要点表不动；旧答案存 `answers-before-rewrite.json`。

## 禁止与汇报

- 禁止改 `scripts/` 等任何代码、手改审核证据、换批次号重来、为过闸门虚标难度。
- 每个阶段结束报一行：阶段名、用时、退回题号及原因；最后报批次号、入库题数、总用时、返修轮数。
