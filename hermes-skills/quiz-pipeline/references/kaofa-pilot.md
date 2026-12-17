# 考法选题与真题更新

从仓库根目录操作。日常由当前 Agent 执行，用户直接说想练什么。普通出题遵循 [Skill](../SKILL.md) 内的简短指引。此文用于教研维护和验收。全程不需要外部模型 API。

## 从练习请求到交付

例如“找一道双色双视图反推最少方块的真题”会定位到广东 2027 回忆卷第 50 题。若要求原创这类题，当前应报告仅有真题，不能改成从方块堆选视图。“出三道空间推理，常规难度”则可以把三种已支持题型交给图推程序。

常用查询用系统 Python 3.10+ 即可。扫描 PDF 另需 PyMuPDF。渲染及正式入口需 Pillow、NumPy、Shapely、CairoSVG、系统 Cairo、中文字体和原项目 Node 环境。本机开发时已将依赖装在隔离目录，未改系统 Python。在新机器上可使用项目已有虚拟环境安装缺少的包，不依赖本机临时目录。

```bash
if [ -f tmp/figure-check-venv/activate.sh ]; then source tmp/figure-check-venv/activate.sh; fi
P=hermes-skills/quiz-pipeline/scripts/kaofa_plan.py
python3 "$P" check --files
python3 "$P" list --scope 空间推理 --query 视图
python3 "$P" plan --scope 空间推理 --method ref:colored-min --count 1
python3 "$P" plan --scope 科学推理 --method ref:displacement --count 1
python3 "$P" plan --scope 逻辑判断 --method necessary-only-if --count 2 --blueprint
```

- `--scope` 选择模块、完整 tag 或父范围。平面推理、空间推理、图形推理、科学推理可直接点名。关键词只用于 `list`，选题用唯一名称或编号。多模块分别规划、逐项报来源。
- `--route auto` 允许混合建议，已覆盖考法优先走现有流程。`generate` 只选当前生成路径，`reference` 只找有原卷的题。未标定的真题不能保证用户指定的难度。数量、言语、逻辑保留变式 id，资料分析 `material` 要继续按资料卡匹配材料和题型。
- `reference` 输出真题目录下的相对路径、页码和题号。回忆卷可能带答案，不直接给考生展示整页。原题应走粉笔或已有外采真题入口，不把原卷重录为 AI 原创题。题量不足返回 `shortfall`、缺口及退出码 2，禁止跨范围凑数。无法导出蓝图或数据错误时退出码 1。
- 明确指定考法时优先满足其范围。用户点名考点而非某个变式，可加 `--pinned` 允许近期同族。两者都不能解除难度、来源或候选限制。仅在用户要求按学情选题时，复用本轮 compact 快照原文，`--snapshot -` 从标准输入读取。没有快照且允许查询时，只用 `python3 scripts/learner_snapshot.py --compact` 的原输出，不拼接其他学情。`--prior` 可多次指定前序选题 JSON 避重复，前序计划不计作答。
- 先看选题结果，确认用户意图与工具能力相符。只有同模块纯文字或纯程序图推可以输出 `--blueprint`。下面是只看计划的例子。正式出题才继续执行 [Skill](../SKILL.md) 对应模块的审核与入库步骤。

```bash
mkdir -p tmp
WORK=$(mktemp -d tmp/kaofa-XXXXXXXX)
python3 "$P" plan --scope 空间推理 --count 3 --route generate --difficulty mid --blueprint > "$WORK/slots.json" &&
python3 scripts/quiz_lite.py --module 判断推理 --blueprint "@$WORK/slots.json" --batch-id kaofa-preview --plan-only
```

## 从新卷提取考法

1. 确认是可用的真题来源，排除评估留出卷和已收录卷。PDF 在 `data/uploads/真题/` 下。来源代码为 `gd`、`national`、`province`、`institution`。年份按卷面。下例用于复现定位，示例卷已登记，不二次收录。
2. `draft` 计算文件摘要并定位题号。Agent 必须看实际题图和选项，核对漏识别、重复题号、跨页及图像缺失。如 2027 第 67 题题干在第 18 页，图和选项在第 19 页，填 `[18,19]`。没有图就保留待核，禁止用文本占位猜机制。
3. 用 `list` 对照已有解题动作。同一动作换外形只增加证据。每题一个主考法 `method`，辅助考法放 `also` 数组，不重复计票。`note` 写判断依据，不录答案、个人作答或整段原题。
4. 新动作先在证据包的 `methods` 中登记 `ref:` 编号、已有 tag、名称、解题动作。尚有多种解释时写 `"candidate":true`。候选不能用于常规选题或加权。确需新增知识点走[知识点维护](../../gd-gongkao-coach/references/knowledge-maintenance.md)，正式文字变式仍用原 CLI。不可手改 `kaofa-variants.json`。
5. 新卷的证据包先放在临时目录，`check --extra` 给出新增考法、增补证据和待核清单。核对通过后将该包以不重复的文件名放入 [kaofa-evidence](kaofa-evidence/)，重新运行 `check --files` 和目标 `list`。补已有试卷的题时更新原包的 items，保持旧编号。纠错保留 Git 记录。只登记教研资料，不变更画像和生成权限。

```bash
python3 "$P" draft --pdf '省考/2027年广东省公务员录用考试《行测》题（网友回忆版）.pdf' \
  --paper-id gd-2027 --source gd --year 2027 --questions 47 50 67
# 独立新卷完成看图、核对、填写后再校验
python3 "$P" check --files --extra "$WORK/new-paper.json"
```

证据包格式见[四套广东回忆卷试点](kaofa-evidence/gd-2024-2027.json)。`check --files` 复核文件摘要、页码范围和可识别题号的起始页。图片扫描卷无文本锚点时仍需人工看原图。脚本不会向外发送试卷。

## 排序与证据边界

- 先过滤用户范围、能力、候选、难度、近期同族和已用真题。本批优先分散考点与变式，参考前序计划，再按综合分排序。图推只接受 easy 和 mid。
- 综合分由原变式权重、按卷年衰减的真题证据、快照明示的学习信号相乘。现有权重 1–5 映射到 0.8–1.2。每考法同来源同年最多一票，累计加权最多翻倍。系数定义见 [kaofa_plan.py](../scripts/kaofa_plan.py) 与 [kaofa_sources.py](../scripts/kaofa_sources.py)。`--year` 为截止卷年，默认取已核实记录中最新的卷年。
- 快照只反映其明示的已知考点。未列出的不等于熟练，也不等于薄弱。不会从一个父级断言具体变式有错。已练同族和暂缓项目不自动当主攻。没有快照就不加个人权重。
- 目前四卷是抽样，分值仅表示试点选题优先级，不是实际出题概率。试点不覆盖完整政治、常识等专题，原模块约束与来源流程继续生效。

## 开发验收

```bash
python3 hermes-skills/quiz-pipeline/scripts/test_kaofa_plan.py
python3 hermes-skills/quiz-pipeline/scripts/kaofa_preview.py --output "$WORK/preview.png"
```

样张使用合成数据。可传 `--spec` JSON，字段见 [SAMPLE](../scripts/kaofa_preview.py)。`pieces` 为两构件和拼合结果，`views` 依次为主视图、左视图，各行从上向下，点号为空位，W 为白，G 为灰。`volumes` 依次是初始、空杯漂浮、载物漂浮、取杯后物块沉底的读数。脚本检查格心和液面采样位置，不能据此保证所有线条、文字或题目无歧义。双视图实验限每轴最多 3 格，量筒实验限等截面、水量不变、漂浮增载和金属块沉底。三个实验均不开放正式生成。
