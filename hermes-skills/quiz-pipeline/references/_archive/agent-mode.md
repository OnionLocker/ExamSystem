# DSH 写题步骤（`--dsh-import`）

> 用户只用自然语言要求出题时，先按 [dsh-quickstart.md](dsh-quickstart.md) 执行。
>
> **按模块阅读（2026-11-05 拆分）**：本文只写各模块共用的流程、证据格式与子 agent 通用模板。出题前**只需**读本文 + 对应模块的一份：
> 言语 → [dsh-yanyu.md](dsh-yanyu.md)；文字逻辑判断 → [dsh-logic.md](dsh-logic.md)；数量 → [dsh-quantity.md](dsh-quantity.md)；政治/常识 → [dsh-policy.md](dsh-policy.md)。
> `SKILL.md` 不必通读：DSH 只需查「铁律」「批次命名与推进节奏」「1. 抽出参数」三节，以及模块文件里点名的小节；其余是 Hermes 调用方式和资料、图推、申论等其他入口。


> **新逻辑批次（r9）**：接单会话直接任协调者/套长，轻规划后派作者分组写题，再派独立审核；单套不加转派层，多套共用容量队列。作者分工、实际可用并发及角色隔离以[dsh-logic.md](dsh-logic.md)第0节为准，覆盖本文旧套长层级和全量同时派发的要求。资料改按dsh-ziliao第0节单层协调；混合请求遵守dsh-multi-paper共用容量队列，其他模块保留实质写题分工。

> **其他模块独立请求的执行主体（2026-11-10 起）**：本文流程由「套长」子 agent 执行——它自己写题、自己派审核、自己 `--dsh-import` 并回一行「已入库」。主会话只负责规划与派单，不参与具体某套的写题、审核、改题或入库（见 [dsh-multi-paper.md](dsh-multi-paper.md) 第 0 节）。

DSH 上的文字题一律按本文出题：DSH 自己写题、派子 agent 审核，脚本只负责选点与变式分配、形式化判定、预检、闸门和入库；不调用服务器上的出题模型。Hermes 不用本文，走 SKILL.md 第 2 步的脚本入口。适用于文字题：数量 / 言语 / 文字逻辑判断 / 政治 / 常识。图推（程序出图）、资料、申论不走这条，用各自专用入口。**DSH资料整套自写按 [dsh-ziliao.md](dsh-ziliao.md)**，执行`gd-ziliao-core-20261113-r10`：接单先跑 `ziliao_batch_scaffold.py`；接单会话直接协调，沿共用容量队列按篇写审；用专用脚本的plan/check/kit/assemble/import，kit后按核心流程第4节完整替换静态角色前缀为r9、保留动态后缀。按终稿最短解、首期边界和完整解析验收，依赖范围局部重审；不调用服务器写题。

资料分析的材料形态、篇幅、必要读图、题干及选项按 [广东卷面规则](ziliao-paper-styles.md#gd--广东卷默认日常)（2026-11-03 更新）执行；默认 `mid` 不排除原卷式定位与文字理解题。项目 `.dsh/skills/quiz-pipeline` 链接到本技能目录，Hermes、DSH 与每日任务共用入口，不另维护一份旧模板。每日资料配比及停发规则见 [每日出题总览](daily-paper-scheduler.md)。

灵活出题（点名知识点、可选考法变式、指定题量）走 `scripts/quiz_gm.py`，Hermes 与 DSH 同一命令，只是 `--actor` 不同。模块只限数量关系、言语理解、逻辑判断、资料分析。

```bash
python3 scripts/quiz_gm.py --module '逻辑判断' --point '削弱题型' --variant '某变式名' --count 5 --actor dsh --plan-only
```

文字题先 `--plan-only`（`--actor dsh` 即使不加也只出槽位），按返回的每个 `kaofa_variant_name` 写题，再走本文的审核和入库。DSH资料不走本文的通用写审链；整套及指定规模的边界见专用规范，不把旧 `quiz_gm --import` 服务器路径当作DSH自写入口。

参数抽取、目录查询、命名、难度口径与 Hermes 完全相同（见 SKILL.md「一套流程，平台只决定谁写题」），本文只写 DSH 写题与派审的步骤。命令示例统一写成 shell 命令，按本平台的后台方式执行（见 SKILL.md「平台差异」）。



## 流程

1. 抽取参数（同 SKILL.md 第 1 步）。言语先查最近 14 天的避让清单（见下文「话题/句式避让」）。用户明确点名主题（医疗专项、只练养老等）时加 `--theme '<主题>'`；未点名不要加。
2. **跑 `--plan-only` 取每题考法变式和整批题材蓝图，这是出题对齐的硬前提**：

   ```bash
   python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py --module '<模块>' --batch-id '<batch_id>' --blueprint '{"slots":[...]}' --plan-only
   ```

   返回的 `slots[]` 里每题有 `kaofa_variant_name`、`brief`（"本题考法变式：xxx…必须按此变式命题"）和讲解卡 `definition`；返回的 `theme_plan[]` 是整批题材蓝图（每题一条 domain/scene/actors/core_issue/structures/seed_id），`theme_quota` 是本题量的配额。逐题按分配的变式命题，不出清单外的考法；同时按 `theme_plan` 写具体场景和核心问题，不从其他题抄同一场景。言语逻辑填空的选项写法见 `dsh-yanyu.md`。
3. 按变式生成题目 JSON（stem / options / answer / analysis / question_type / theme_meta）。新逻辑由作者按dsh-logic第0—1节分组写独立分片，协调者不预写完整题和答案；全部题合并后统一balance、完整取claims/kit，不按分片改plan。≥15 题注意答案字母均衡（任一字母 ≤40%）。
   `theme_meta` 字段：`domain`、`scene`、`actors`、`core_issue`、`argument_structure`、`seed_id`。按 `theme_plan` 写；判断推理必须写论证/推理结构（因果、类比、必要条件等）。库外新场景写 `seed_id: "custom"`，不要因为种子库没有就拒写。题材元数据不替代 `tags`。
   **所有文字单选题在派审前先打乱正确项字母**（数量、资料的纯数值选项**不动**：它们必须保持升序或降序，答案分布靠写题时挑数值档位解决，程序会跳过这类选项；判断正误题固定A/B含义不打乱）：

   ```bash
   python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py --batch-id '<batch_id>' --module '<模块>' --balance-options <题目文件>
   ```

   用打印出来的题目继续派审。选项、答案、解析中的选项称呼和 `formal.options` 同步换位；逻辑变量A/B、A项目等实体名保留。文件里已经有 `review` 时不能再打乱，带图题需走专用流程。Hermes 走脚本出题时，这一步在审核前自动完成，已通过题不再换位。
   **逻辑演绎题（翻译推理、真假推理、组合排列-单题）每题另写 `formal`**，程序穷举判定答案唯一（格式见下文「演绎题 formal」）；新逻辑始终保留盲解与考官，formal语义由考官核查。确实无法有限穷举的写 `formal_skip` 说明原因，新逻辑仍走两类审核，考官保留逐句断言与题面完整/唯一性检查。
4. **取待核查原句清单**：把题目（题目数组或 `{"questions":[...]}`）写成文件，用同一组 `--module / --blueprint / --batch-id` 跑：

   ```bash
   python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py <同一组参数> --dsh-claims <题目文件>
   ```

   返回每题 `claims`（带 `claim_index`，与闸门同一切分）、`theme_plan`（本题蓝图）和 `theme_issues`（本题元数据问题）以及 `fields`（本模块要哪些核查字段）。**不要自己切句**；改了解析就重新取。若 `theme_issues` 非空，先按它改 `theme_meta` 再派审。 新批次含逻辑填空时，`fields.option_group_check` 还会列明选项成组审核要求；该审核由考官独立填写，与 `claims` 是否为空无关。
   **同时加 `--dsh-kit /home/ubuntu/ExamSystem/data/manual-dsh/<batch_id>/kit` 生成审核包（2026-11-06）**：按角色分组写出每个子 agent 的材料（`*_gN.json`，只含该角色所需）、输出模板（`*.template.json`）与任务说明（`*.prompt.md`，已含服务器审核同一口径与“只读本任务文件、不读其他文件、不跑脚本”）。新逻辑每轮`--dsh-kit`直接写`W/review-rN/kit`，同批claims串行执行，不覆盖旧轮目录。返回的 `kit.tasks` 列出各任务；`changed_since_last` 列出自上次取 claims 以来改动过的题号；`precheck_warnings` 提示疑似选项字母错位（启发式，须人工核对，不拦截）。
   每题另返回 `precheck_issues`（与服务器出题同一套送审前程序检查：字数上限、必填字段、设问与题型、语句排序形式、形式化、撞题等），顶层 `precheck.ok=false` 时 `fix_first` 列出题号。**先只按 `precheck_issues` 改这几题并重跑本步，清空后再派审**，不要审完才在 `--dsh-check` 被同样的问题退回。
   带 `formal` 的题另返回 `items[].formal`：`verdict=REJECT` 时按 `issues`（如“A、D 都满足设问，答案不唯一”）先改题再重跑本步，**不要带着判定失败的题去派审**；`verdict=PASS`的演绎题按模板填写`necessity_checks`、`formal_ok`、`formal_reason`；`same_structure`仍须usage_checks/question_check及formal语义核查，以本题fields和模板为准。
5. 派子 agent 审核（与 Hermes 脚本内审核同一口径）。新逻辑首轮按kit.tasks原有分组保留全部必需角色，局部返修按dsh-logic第3节审核副本派发；容量够则全并行，不足按dsh-logic第0节队列完成补位；作者不审核本套，不复用污染上下文。其他模块盲解官按 ≤8 题一组（15 题即两组）；考官与独立核查官工作量大，按 ≤5 题一组（15 题即三组），多开并行，避免最慢一组拖住整批。言语按kit派独立核查官；新逻辑使用two-role-v1，盲解独立作答、考官填写usage_checks/question_check，formal演绎保留语义与necessity核查，不固定派第三人。其他模块保留原组划分；混合请求经共用容量队列，容量足够才同时派出。
   - **按实际审核包派审**：新逻辑运行[dsh-logic第2节](dsh-logic.md)的`logic_review_round.py prepare`，按返回的full/pending/none决定任务，原样发送指定kit中prompt全文；工具完成短卡替换、冻结和局部裁切，禁止手工再切。其他模块沿其现行kit.tasks，数量直接使用共用源生成卡。盲解不附答案、设计或目标难度；全部任务共用容量队列，完成补位。
   - **等待用完成通知，不用 sleep 轮询**：子 agent 有完成通知就不要 `sleep 60/90/120`（实测9次共756秒，且结果落盘后平均晚70—96秒才发现）。
   - **材料一次给全，子 agent 不另读文件（2026-11-06）**：把本组题目与 `--dsh-claims` 返回的对应 `items[]`（claims、gd_anchor、formal 判定结果、fields）及讲解卡 `definition` 直接写进子 agent 任务（或放进一个本组专用文件并只给这一个路径），连同下文对应角色模板。明确告诉子 agent：不读规则文档、真题文件或其他批次，不运行脚本（formal 已由程序判定，输出格式由 `--dsh-check` 校验），读完即一次性输出 JSON；若必须读文件，优先用文件工具（见下文“子 agent 读写文件”）。实测考官自行多轮翻读时单个耗用可达百万 token、数分钟。
   - **逐句判定只做一次**：新逻辑由考官读取`usage_claims`真实填写`usage_checks`与`question_check`；言语仍由独立核查官给`usage_checks`；考官不再写 `necessity_checks`，导入时沿用 `usage_checks` 并记 `necessity_checks_source`。formal 判定 PASS 的演绎题，仍由考官给 `necessity_checks`。
   - **返修按实际待审范围派发**：新逻辑按dsh-logic第3节生成新完整kit，向round prepare提供原plan、当前head轮及issues/actions，自动确定角色待审范围与可复用原证据；只改解析/formal且旧盲解仍有效时复用盲解，题干/选项变更双审。执行一次修复＋一次重设计上限，禁止清零重开。其他模块仍按自身changed_since_last及材料依赖范围独立重审。
   - **改选项后必须重跑 `--dsh-claims`**：打乱字母后再手工改写、重排选项，最容易让解析里的“X项”与选项错位（实测第13题即由此产生）。看 `precheck_warnings` 并逐项核对解析，再派审。
   - **重审保持独立（2026-11-06）**：返修重审的子 agent 只拿改后的题目与本轮 `--dsh-claims` 结果，不给、也不让其读取上一轮的审核输出（如 `check_out_*`、`exam_*` 旧文件）或旧结论；需要交代改动时，由派审方用一两句话说明“改了哪句/哪个选项”，不转述上一轮判定。先看到旧结论会顺着照抄或被带偏，重审就失去独立复核意义。
   - **逻辑的答案分歧**：按[dsh-logic第3节](dsh-logic.md)执行一次中立裁决，留存实际prompt/input/output；不复用下条含13%先验的裁决口径。
   - **其他模块盲解与标答不一致时先裁决（2026-11-05）**：若某题只有“盲解官独立解出X，题面键定Y”这一条问题（考官其余各项及程序检查均通过），派一个裁决官子 agent：给题干、选项、标答、解析和盲解官的完整推理，按 `quiz_lite.ADJUDICATOR` 口径输出 `{"verdict":"key|blind|both|neither","refute_blind":"盲解错在哪一步，引原文","key_reason":"标答唯一成立的依据"}`，写入 `review.adjudication["题号"]`。只有 `verdict=key` 且两项理由具体（各≥10字）才放行；判 blind/both/neither 照常退回改题。真题校准显示盲解官约有13%会落入真题陷阱，裁决是为了不把有区分度的好题误杀，不得用于掩盖错答案。
   - 盲解官：只给题干选项（不给答案）→ answer / steps / also_valid / unsolvable / actual_difficulty / difficulty_reason
   - 考官：给题干、选项、答案、解析、讲解卡、该题 `kaofa_variant_name`、该题 claims → verdict / actual_difficulty / analysis_check / necessity_checks / 五维标志 / variant_match / issues
   - 独立核查官（言语及旧冻结三审逻辑）：不给答案，给题干选项和该题claims→usage_checks；旧三审逻辑另给question_check。新逻辑两字段由考官真实填写
6. 组装 review.json：新逻辑执行[dsh-logic第2节](dsh-logic.md)的`logic_review_round.py collect <完整kit目录>`核对并归并原证据，生成review.json；collected不代表可以入库。其他模块有审核包时运行`python3 /home/ubuntu/ExamSystem/scripts/dsh_kit.py assemble <kit目录>`。不代填缺失的判断。
7. **预检**：同一组参数加 `--dsh-check review.json`。它在临时目录跑完导入校验 + 题材成对语义审计 + 签收 + 闸门复核，一次列出所有题的问题；不写批次目录、不入库、不占 batch_id。只修被点名的题或补漏判的句子，再预检，直到 `status=checked`。题材语义审计按题目内容指纹落盘（`data/.theme-semantic-cache/<batch_id>.json`），改题后只重审改动题及其相关题对；正式导入时内容未变即沿用，不再重跑模型。
8. 数量/逻辑先完成冲刺规范的最终质量验收；逻辑按[dsh-logic.md](dsh-logic.md)第3节核对原角色的实质证据并执行有限返修，程序PASS不代替必要性、语义/分母、短解与前2套关系避重验收；数量按[dsh-quantity.md](dsh-quantity.md)第3节核对错项实际落点、两位算式矛盾、锚题关键动作及正式题对，缺口交原负责角色或回设计。再用同一组参数加 `--dsh-import review.json`，后台执行 → 题材审计 → 闸门 → 入库。成功回执 `status=success`、`imported=N`；失败把 `message` 原样告诉用户。题材冲突只会点名后出现的题（报“只重出后出现题”），不要整批重写。
9. 万一正式导入仍失败：失败证据自动移到 `_dsh-failed/` 留档，**沿用同一 batch_id 和 blueprint** 修好重导，不换号、不整批重来。

## 失败定位与保留进度（2026-11-03 同步）

- **先区分调用失败与审核退题**：`TimeoutError` 说明调用超时，不能据此宣称上下文超限；`finish_reason=length` 才表示输出截断，输入超限须有服务端对应报错。超时或截断按 AGENTS.md 告知未完成并等待用户要求继续；用户已明确授权的本批同类故障续跑可直接执行，授权不扩大到后续新批次。
- **DSH 沿原流程修复**：保留原批次号、蓝图和通过题，只修被点名的题或字段；解析变化后重新取 claims，题目变化后重新审核，直至 `--dsh-check` 通过再 `--dsh-import`。不要把服务器生成器的 `--resume` 当作 DSH 审核文件的恢复入口。
- **服务器流程另有恢复入口**：数量、言语、文字逻辑判断、政治、常识已支持 `quiz_lite.py --batch-id '<原批次号>' --resume '<原批次目录>'`。它复用原计划与审核记录，已通过题的选项和 formal 保持对应；待审稿先审核，只补未通过题。此入口不改变 DSH 自写、派审的分工。
- **先查退题原因，避免盲目重写**：无解、多解、条件矛盾、formal 与题面不符必须修复；单纯题材元数据不符先校正元数据并重新预检，不能篡改审核记录。新建数量批次按dsh-quantity当前口径：easy槽考官easy、盲解easy/mid；mid槽考官easy/mid、盲解可如实评easy/mid/hard；hard允许实际mid/hard。基础短解不因中档标签而强行加难，整卷评级数量如实报告，不为补标签返工；已冻结的`gd-quantity-reference-v1`批次沿历史策略。不得临时虚标难度或绕过闸门。
- **多套服务器任务避免同时打满**：当前 `quiz_lite.py` 的模型并发上限是每个进程 2 路，多进程之间没有共享该信号量；多套优先逐套完成。并发压力可能增加超时，但没有对应服务日志时不把它断言为故障根因。**本条只约束服务器写题链路**：DSH 自己写题 + 子 agent 审核时不吃这个信号量，多套按 [dsh-multi-paper.md](dsh-multi-paper.md) 并行，不要照本条逐套串行。
- **本次实证范围**：11 月 3 日四套逻辑题实际走服务器流程，最终 40 题入库，原先通过的 32 题保留；组合排列经历 8 轮，保存的 126 次模型响应均无 `finish_reason=length`。恢复功能通过 135 项相关测试；这不是一次 DSH 自写链的端到端验收。记录见 `data/manual-logic-request-20261103/completion.json`，维护详情见 [缺口记录](dsh-generality-gaps.md)。

## 题材蓝图与元数据（数量/言语/文字判断）

`--plan-only` 返回的 `theme_plan[]` 是整批题材蓝图，不是本组提示。出题时逐题带：

共享题材规则以 [SKILL.md 的题材多样性一节](../SKILL.md#2a-plus-plus-题材多样性与重复拦截数量言语文字判断脚本内置) 为准：通用池为 120 个领域、1800 个场景；文字逻辑另用 `logic-research.json` 的 600 条训练情境。科研摘要仅作可选背景，可自拟实验、调查、条件与数据，题面前提必须自足，不能冒充真实论文。自北京时间 2026-11-04 起，言语与文字逻辑共用历史已用主题＋场景排除；固定种子改写或写成 `custom` 均不能绕过核验，候选耗尽须报错，`--plan-only` 不消耗场景。旧批次恢复沿原计划，不重新分配题材。

```json
"theme_meta": {
  "domain": "养老服务",
  "scene": "社区老年助餐点因运营补贴退坡把两荤一素改成只有素菜",
  "actors": ["社区居委会", "助餐企业", "老年人"],
  "core_issue": "补贴依赖导致助餐服务不可持续",
  "argument_structure": "因果",
  "seed_id": "elderly-meal-subsidy"
}
```

- `scene` 必须具体到事件/工作场景，不能只写“医疗”“养老”；`core_issue` 必须是该场景的具体矛盾/论点。判断推理的 `argument_structure` 必填。
- 同一批里不同题不能换几个名词就复用同一具体场景和核心矛盾；同属一个大领域不是重复。
- 用户点名主题时同一组参数加 `--theme '<主题>'`，领域上限放宽，但场景/核心问题仍须不同。
- 库外场景写 `seed_id: "custom"`；系统会正常接纳并记入 `data/manual-theme-diversity/custom-scenes.jsonl`，不要求先登记种子。
- 冲突退回时只改被点名的后出现题；不要改已通过题，也不要为了避开题材而更换考点/考法/难度。

## review.json 格式


```json
{
  "module": "数量关系",
  "auditor": "dsh-subagent",
  "questions": [
    {"stem": "...", "options": [{"key": "A", "text": "..."}], "answer": "C", "analysis": "...", "question_type": "single",
     "theme_meta": {"domain": "交通出行", "scene": "早高峰地铁站限流，乘客排队到站外", "actors": ["地铁运营方", "通勤乘客"], "core_issue": "运力不足与客流组织", "argument_structure": "", "seed_id": "transport-metro-flow-control"}}
  ],
  "review": {
    "blind": {"1": {"answer": "C", "steps": "...", "also_valid": [], "unsolvable": false, "actual_difficulty": "easy", "difficulty_reason": "..."}},
    "examiner": {"1": {"verdict": "PASS", "actual_difficulty": "easy", "difficulty_reason": "...", "analysis_check": "...", "necessity_checks": [{"claim_index": 0, "valid": true, "reason": "依据"}], "difficulty_ok": true, "kaodian_ok": true, "style_ok": true, "analysis_ok": true, "brief_ok": true, "variant_match": {"ok": true, "reason": "按'指标偷换属性'命题：论据是销量指标、结论是品质属性，识别指标不代表目标属性", "quote": "销量连续三年位居第一"}, "issues": []}}
  }
}
```

- `auditor` 固定写 `dsh-subagent`（闸门据 `dsh-` 前缀识别 DSH 审核）；写成其他前缀会被闸门拒绝。

- **逐句断言字段**（`necessity_checks` / `usage_checks`）：每条写 `claim_index`（取自 `--dsh-claims`，从 0 起）**或**直接抄原句 `claim`，加 `valid`（布尔）和 `reason`（依据）。必须覆盖该题 claims 的每一句；清单为空给 `[]`。缺句、对不上原句、缺依据或 `valid=false` 都会被逐条点名退回，脚本不代填通过。
- 各模块要哪些字段以 `--dsh-claims` 返回的 `fields` 为准：数量须考官 `necessity_checks`（多数题清单为空），已冻结的 `gd-quantity-reference-v1` 批次另须 `quantity_check`；言语另要独立核查官 `usage_checks`；判断推理的清单是**解析的每一句**，另要 `usage_checks` 和 `question_check`（`reason` 以 `PASS` 开头）。言语/判断/政治常识 auto 难度按盲解官+考官两位**较低评级**记录。
- 槽位分配了 `kaofa_variant_name` 时，考官项**必须**有 `variant_match`：`ok` 为 true，`reason` 写明"按『<变式名>』命题：<本题如何落到该变式的解题动作>"，不能写"无细分考法"；`quote` 从**当前**题干或选项原样摘出体现该变式的一段（≥6 字），程序会核对这段话确实在题面里。改稿后必须重新核对，不能沿用旧理由。
- 政治理论、常识判断不做跨批次历史查重，允许围绕押题知识点高频考察。数量、言语、文字判断仅在同一父考点的历史题中拦截整题原样重复（题干和选项文本均相同，忽略空白、选项顺序和字母编号，不设 60 天窗口），不因文字相似或同考点复习退回。同批次仍按原有相似度规则查重；原题重做走重做流程。

## 出题要求

- 答案字母与选项一致；判断题 A=正确 / B=错误；多选答案按升序拼接。
- analysis 至少 30 字，可复算。新逻辑的解析每一句由考官逐句核查，独立盲解验证题目本身，写得简洁、每句都站得住；数量/言语尽量少用「只能/必须/必然」和用法限制断言，出现就会进入核查清单。
- 题干 ≥15 字，像广东省考真题，锁定考法不发散。

## 子 agent 提示词模板

新逻辑只用dsh-logic第2节与prepare生成的两类卡，不复制下列通用/历史三审模板。

**盲解官**（不给答案）：

```
你是广东省考行测独立做题人（盲解官）。读取 <题目文件>（只有题干选项，无答案）。
自己算每道题，输出 JSON：{"blind": {"1": {"answer": "A", "steps": "完整步骤", "also_valid": [], "unsolvable": false, "reason": "", "actual_difficulty": "easy/mid/hard", "difficulty_reason": "..."}}}
- steps 写出每一步算式和数值，禁止跳步；逐个选项检查还有没有第二个也成立（also_valid）
- 条件不足/矛盾/无正确选项 → unsolvable=true 并给 reason
```

**考官**（给答案、解析、讲解卡、claims）：

```
你是广东省考行测命题审核官。读取 <题目文件>（含题干选项答案解析）。下面附带各题考点讲解卡 definition，作为考法口径依据；另附各题待核查原句清单 <claims，来自 --dsh-claims>。
逐题核对五维：difficulty_ok（难度对档）/kaodian_ok（锁定考法，对照讲解卡）/style_ok（像真题）/analysis_ok（解析可复算）/brief_ok（无额外要求）。
言语、文字判断新批次（`--dsh-claims` 的 `fields.difficulty_ok` 有说明时）按 `gd-exam-standard-v2`：把该题 `items[].gd_anchor`（同题型粤真题）一并交给考官；actual_difficulty 照实评，easy 不单独退回；difficulty_ok 只在本题明显比真题更直接时为 false（文字判断声明hard的槽位允许实际mid/hard且不得低于锚题，评easy不通过；常规mid槽考官评hard仍算偏离）。盲解官评 easy 也不退回，答错、also_valid 非空、unsolvable 仍退回。
输出 JSON：{"examiner": {"1": {"verdict": "PASS", "actual_difficulty": "easy/mid/hard", "difficulty_reason": "...", "analysis_check": "重算过的推导", "necessity_checks": [{"claim_index": 0, "valid": true, "reason": "依据"}], "variant_match": {"ok": true, "reason": "依据", "quote": "题面原文片段"}, "difficulty_ok": true, "kaodian_ok": true, "style_ok": true, "analysis_ok": true, "brief_ok": true, "issues": []}}}
（新逻辑考官真实填usage_checks/question_check，necessity_checks留空后由导入引用；言语仍由独立核查官给usage_checks；formal演绎由考官填necessity_checks。）
- necessity_checks：对该题 claims 清单每一句给一条 {claim_index, valid, reason}；成立 valid=true 并写依据，存在反例或推理漏洞 valid=false 并写反例。清单为空给 []。不得跳句。
- variant_match：题目文件注明“本题考法变式：xxx”时，核对本题实际设问结构与解题动作是否属于该变式（对照讲解卡与变式要求），返回 {"ok": true, "reason": "按'xxx'命题：<本题如何落到该变式>", "quote": "从当前题干或选项原样摘出体现该变式的一段，≥6字"}；退回该考点最常见默认考法、或只换场景不换解题动作 → ok=false 并写明差在哪。题目文件确实没注明任何变式时，才给 {"ok": true, "reason": "无细分考法"}。
- 任一 false → REJECT 并在 issues 写明；全部 true 才 PASS

```


**独立核查官**（言语及旧冻结三审逻辑，不给答案；新逻辑不使用此模板）：

```
你是现代汉语用法/逻辑条件独立核查官，不做选择题、不知道标答。读取 <题目文件>（题干和选项），另附各题待核查原句清单 <claims，来自 --dsh-claims>。
对清单里每一句逐条判定：成立且有依据 → valid=true；存在自然反例或逻辑漏洞 → valid=false，reason 给具体反例。不得跳句，不得自己另挑句子。
输出 JSON：{"usage": {"1": {"usage_checks": [{"claim_index": 0, "valid": true, "reason": "..."}], "question_check": {"valid": true, "reason": "PASS ..."}}, ...}}
- usage_checks：言语、判断推理都要，覆盖该题 claims 全部句子；清单为空给 []
- question_check：仅判断推理；核对题面条件完整、答案唯一，reason 以 PASS 开头（不通过写 REJECT 及原因，valid=false）
- 输出并入 review.json 同题 examiner 项的对应字段
```

## 入库命令示例

```bash
python3 /home/ubuntu/ExamSystem/scripts/quiz_lite.py --module '数量关系' --batch-id 'YYYYMMDD_dsh_排列组合_01' \
  --blueprint '{"slots":[{"tag":"数量关系-数学运算-排列组合问题","count":3}]}' --dsh-check /home/ubuntu/ExamSystem/data/manual-dsh/review.json
# status=checked 后，把 --dsh-check 换成 --dsh-import，后台执行
```

- **blueprint 必须与第 2 步 `--plan-only` 一致**（变式分配由 module + blueprint 决定，与 batch_id 无关）。
- **闸门校验**：盲解官答案等于题面键定答案、also_valid 为空、考官五维全 true、逐句断言覆盖全部原句且成立、批内不撞题、难度槽位一致、选项排序；有变式时 `variant_match` 须 ok=true 且 reason 非空。`--dsh-check` 与正式导入跑同一套校验。审核证据不达标会被拒，不是故障。
- **被拒处理**：只修被点名的题（题干/解析/审核证据）或补漏判的句子，沿用同一 batch_id 和 blueprint 重跑 `--dsh-check`；已通过的题不用重写。改了某题解析要重新 `--dsh-claims` 并重审该题断言。
- **子 agent 读写文件**：优先用文件工具直接读写远端绝对路径（2026-11-06 已验证可用）；shell（`cat`/重定向）仅作后备。2026-11-06 曾因 SSH 远程工作区配置使文件工具把 `/home/...` 解析成 `C:\home\...`（已由用户修复）；若再出现路径报错，立即改用 shell，不要反复试。题目文件和 review.json 放在 `/home/ubuntu/ExamSystem/data/manual-dsh/` 下；首选把本组材料直接写进子 agent 任务。
- 命中流程缺口（不改代码就过不去）时，按 `dsh-generality-gaps.md` 第 4 节兜底并登记 backlog，不改代码。


### 2026年11月广东补漏的临时优先级

`references/coverage-priority.json` 是本次目标登记；`coverage_priority.py` 由现有选点流程自动读取。活动仅2026-11-02至11-30（北京时间），系数 `1+2*max(0,1-首次有效新题数/24)`，各点独立衰减，12月1日起恢复常规。选点时不要再人工乘一次，也不要强制补足24题或抬高难度、题量、冷却上限。图推本次只补知识点，科学推理仍外采；不恢复已暂停日练。资料综合判断仍固定原配额；文字读取和图表匹配按专用题型轮转。细节与限制见 `data/manual-coverage-completion-20261102/补漏记录.md`。
