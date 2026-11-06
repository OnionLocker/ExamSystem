# DSH 快速流程（收到“出一套××题”时先读本文，2026-11-06）

用户只说“出一套逻辑/言语/数量/资料题”等自然语言时，按本文执行，不另行规划。用户给了具体蓝图、题量或考点时，以用户为准替换第 1 步。

## 只读这些

1. 本文
2. [agent-mode.md](agent-mode.md)（通用流程）
3. 对应模块一份：逻辑 [dsh-logic.md](dsh-logic.md)｜言语 [dsh-yanyu.md](dsh-yanyu.md)｜数量 [dsh-quantity.md](dsh-quantity.md)｜政治常识 [dsh-policy.md](dsh-policy.md)
4. `SKILL.md` 只查「铁律」「批次命名与推进节奏」「1. 抽出参数」三节；言语另查「言语质量核查（2026-11-05）」「逻辑填空选项质量（2026-11-04）」，数量另查「数量两档训练与真题参照」。
5. 按需查 [dsh-authoring.md](dsh-authoring.md)：改题重审、各模块实测与时间账（第十至十三节）、数量的下次检查清单（13.4）。不通读。

不读源码、历史批次、其他模块文档。读写文件优先用文件工具直接操作远端绝对路径；仅当文件工具报路径错误（如把 `/home/...` 解析成 `C:\home\...`）时改用 shell（`cat`/重定向），不要反复试。

## 文字题（逻辑 / 言语 / 数量），默认 15 题

| 模块 | `--module` | 批次号示例 |
|---|---|---|
| 逻辑判断 | `判断推理` | `YYYYMMDD_dsh_逻辑判断_01` |
| 言语 | `言语理解与表达` | `YYYYMMDD_dsh_言语_01` |
| 数量 | `数量关系` | `YYYYMMDD_dsh_数量_01` |

工作目录 `W=/home/ubuntu/ExamSystem/data/manual-dsh/<批次号>/`。

1. 蓝图（与每日卷同一配比与考法轮换）：
   `cd /home/ubuntu/ExamSystem && mkdir -p W && python3 -c "import sys,datetime; sys.path.insert(0,'scripts'); import daily_paper_scheduler as d; print(d.blueprint_of('<模块>', datetime.date.today()))" > W/blueprint.json`
2. `python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<批次号>' --blueprint "$(cat W/blueprint.json)" --plan-only`
3. 按每题 `kaofa_variant_name` 与 `theme_plan` 写题到 `W/questions.json`（模块写法见对应模块文档；逻辑组合排列先定答案再加2—4条条件，用 `scripts/logic_model.py` 自查，不写穷举脚本；言语先取避让清单）。
4. 同一组参数加 `--balance-options W/questions.json`。之后再改任何选项须重跑第 5 步。
5. 同一组参数加 `--dsh-claims W/questions.json --dsh-kit W/kit`。`precheck_issues` 清空前不派审（含题干字数、撞题、答案字母集中、数量解析里的算式复算）；`precheck_warnings` 逐项核对解析字母。
6. 按 `kit.tasks` 把各 `*.prompt.md` 全文原样一次并行派出；用完成通知等待，不用 sleep。
7. 只有“盲解与标答不一致”一条问题时按 agent-mode.md 第 5 步派裁决官。
8. `python3 scripts/dsh_kit.py assemble W/kit`
9. 同一组参数加 `--dsh-check W/kit/review.json`；返修只改被点名题 → 重跑第 5 步 → 按 `changed_since_last` 全部题号重派三类角色（不给上一轮结论）→ 重新组装 → 再预检。
10. 同一组参数加 `--dsh-import W/kit/review.json`。

## 资料分析

两条路，按请求选：

**整套 20 题 / 单篇 5 题 / 专项 10 题** —— 不自己写题，只运行脚本。
先 `cd /home/ubuntu/ExamSystem && set -a && . ./.env && . /home/ubuntu/.hermes/.env && set +a && export PYTHONUNBUFFERED=1 EXAM_DB=/home/ubuntu/ExamSystem/data/exam.db`，再按请求三选一（后台运行，等回执）：

- 整套 20 题：`python3 scripts/ziliao_agent_paper.py --output-dir data/manual-ziliao-agent-paper --db data/exam.db --batch-id '<批次号>' --import`
- 单篇 5 题：`python3 scripts/ziliao_material_pipeline.py --batch-id '<批次号>' --import`
- 专项 10 题：`python3 scripts/ziliao_material_pipeline.py --tag '资料分析-<考点主标签>' --count 10 --batch-id '<批次号>' --import`

**四篇分篇（自己写题，按篇并行）** —— 用户要“一套资料自己出”时走这条，步骤见
[dsh-authoring.md](dsh-authoring.md) 第十一节；每篇用 `ziliao_dsh_paper.py plan --paper M0x` 取材料与槽位，
写出 `papers/M0x.json` 后 `ziliao_dsh_paper.py check --paper`，再 `kit --fragment --out` 派盲解/考官，
最后 `assemble --dir` 合并再过 `check` 与 `import`。批次目录在 `data/manual-ziliao-dsh/<批次号>/`。

失败把回执 `message` 原样报告，不换批次号重跑。

## 禁止与汇报

- 禁止改 `scripts/` 等任何代码、手改审核证据、换批次号重来、为过闸门虚标难度。
- 每个阶段结束报一行：阶段名、用时、退回题号及原因；最后报批次号、入库题数、总用时、返修轮数。
