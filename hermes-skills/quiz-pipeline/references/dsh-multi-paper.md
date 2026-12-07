# 多套并行出题（DSH，2026-11-08）

**新逻辑批次（r9）**：接单会话直接任协调者/套长，单套、多套均按[dsh-logic.md](dsh-logic.md)第0节。15题默认3作者各5题，多套放同一容量队列：先满足当前套作者成组，有余量再推进下一套；作者完成后空位可转审核，公平轮转，不为每套递归增设代理。作者不得兼任本套审核；混合请求的所有任务共用平台容量。逻辑分片合并、全卷balance和完整claims/kit依第0节；完整kit按第2节round prepare冻结并产生实际待审任务，collect归并原证据，证据复用与中立裁决按第3节；下文旧套长层级、固定三张审核卡和无条件全并发不适用于新逻辑，资料执行下述r9分支；混合请求同时遵守共用容量队列。

其他模块一次要出 **N 套（N≥2）** 时读本文：父 agent 做顶层设计，把每套的写题与审核分发出去并行跑，最后自己汇合、串行入库。

单套资料或含资料/逻辑的混合请求只读上方入口和共用容量队列，不通读历史实测。其他单套按 [dsh-quickstart.md](dsh-quickstart.md) 走。

<a id="capacity-queue"></a>
## 共用容量队列：新资料、新逻辑及含它们的混合请求

接单会话直接协调资料和逻辑，不为每套再增只转派的套长。**同一协调者管理的所有模块任务共用容量预算**：记录平台上限，扣除协调者/上层及队列之外已运行任务，得到工作容量C；本队列运行任务数不得超过C，作者、审核、返修均计数。用实际运行占用，不把历史已结束Agent总数当并发数。不猜固定“4路/26路”，也不打断其他任务抢名额。

- 每篇/组前置条件满足才进入就绪队列。有空位就派发；完成通知到达立即收结果、释放执行名额并补位，不sleep轮询。容量不足时排队，不减审核角色；已运行任务不中断。C暂为0且有可等待的运行任务就等通知；平台无法再运行任何所需子任务时才报告容量阻断。
- 优先安排已成稿审核、有限返修和复核，避免成稿长时间堆积。同优先级按批次轮转、批次内按就绪先后；**有作者持续等待时，连续补位两项审核/返修后，下一空位给最早等待作者**（包括关键篇续写），防止收尾任务饿死未完成篇。无作者等待则继续用满空位。
- 资料按篇送审；逻辑仍须完整卷合并/balance/claims后派审，不能为了并行伪造局部plan。其他模块保留其写题与必需审核分工；混合请求中，实质写题的套长仍可保留，但把就绪审核任务交统一协调者派发，不能自行递归扩容。审核输出仍交负责套长机械归并，不能代签。本文旧“所有组同时派出”只在容量足够时适用。
- 各角色独占输出、审核用干净上下文；无需占着作者执行名额等审核。共享文件按批次由负责人串行收口，同一协调者的各批import串行。其他独立会话不能凭本文自动共享队列或锁；可见占用计入预算，不宣称已有跨会话调度服务。
- BRIEF记录任务就绪/派出/返回、篇或组、角色与容量；同模块同时段的并行耗时不相加。下文旧耗时只作历史，不是提速保证。该规则由协调者执行，现有脚本没有新增workers参数或全局队列服务。

## 0. 其他文字模块默认工作方式：一套一个套长（2026-11-10 起）

以下是一套一个实质写题套长的**其他模块独立请求**，不约束资料/逻辑的直接协调。混合请求中，套长提交就绪审核任务、释放等待名额，协调者依共用队列派发；审核结果回原套长归并，入库由协调者串行安排该套长执行。

- **主会话（规划者）**：定批次号、蓝图、跨套题材去重与变式切分；把「出一套并入库」整体派给一个子 agent；收「已入库」回执；汇报。**不读审核输出、不给作者改题指令、不跑 claims/check/import、不改 plan.json 或 theme_meta。**
- **套长（子 agent，一套一个）**：对自己那一套负全责——写题 → 自己派盲解/考官/独立核查（可再分子 agent，递归深度 3 足够）→ 自己组装 review.json → `--dsh-check` 改到通过 → 自己 `--dsh-import` → 回一行「已入库 N 题，批次 X」。中间产物、审核结论、返修过程都留在套长自己的上下文里，不回传主会话。
- **上下文收益**：主会话只留「批次号 + 状态」；一套的上下文不会污染主会话，主会话也不会因为读了几十张审核卡而判断力下降。
- **返工局部化**：某套不过只重跑那套，其他套不受影响。

**并行与入库抢锁**：入库要抢 `generation.lock` 与 SQLite 写锁，套长自己入库时会偶发「另一个言语或逻辑批次正在生成」。套长按退避重试（10s、20s、40s…），连续 5 次仍失败才回报主会话兜底串行补入；**不要因为抢锁失败就换 batch_id 或整批重来**。

**计划必须先冻结**：主会话在派单时把 `--plan-only` 的输出写成 `W/plan.json` 一并交给套长；套长的 claims/check/import 全部带 `--plan-file W/plan.json`（见 2.3）。

**资料分析专用分支（r10）**：接单会话按 [dsh-ziliao.md](dsh-ziliao.md) 第0节直接协调，沿上述容量队列派四篇作者与独立双审。每套派单前先跑 `ziliao_batch_scaffold.py`（BRIEF＋4 份作者卡＋state.json），并用 `--scan-dups` 预检题材撞车：撞车优先换编号重抽 plan（本地零成本），不要留给作者换口径。用 `ziliao_dsh_paper.py plan` 冻结四篇；每篇联合设计材料与五题、五行自检后直接成稿，不设固定草案等待；哪篇完成就check/kit并送审。现有kit仍输出r6静态前缀，派发前按核心流程第4节用 `ziliao_cards.py` 一次替换成 r10 短卡并保留动态路径/模板；不得仅改版本号。局部返修与证据复用依第6节，最终assemble/check/import不省。通用文字题的plan-file/claims/dsh-import参数不传给资料脚本；下文旧套长层级不适用于资料。

**其他模块独立请求的套长通常只在两种情况回主会话**：① 入库成功（一行回执）；② 命中流水线缺陷（变式/题材漂移、闸门口径异常、脚本报错），原样报 `message` 并停下，不自行改代码、不手改证据。混合请求另外回传就绪审核任务与所需续做状态，不能套用“只回成功”而阻断容量协调。

---

## 1. 为什么能并行、并行的是什么

单套流程本身早就是并行的：15 题 = 3 个作者 + 1 盲解 + 2 考官同时跑（`dsh-authoring.md` 13.5，实测 10 分钟入库）。**串行的是套与套之间**——一个 agent 走完一套的全部阶段才轮到下一套。本文把串行的那一维拆开。

历史实测参照（旧批次与旧规则，仅作背景；不作为当前流程的耗时承诺，须另记实际墙钟时间）：

| | 1 套 15 题 | 4 篇资料（20 题） |
|---|---|---|
| 串行 | ~10 分钟 | ~20 分钟 |
| 并行 | — | **~15 分钟**（4 作者 + 8 审核） |

来源 `dsh-authoring.md` 第十二、十三节。套数越多，摊薄越明显；但**到不了 1.0 套**，见第 7 节。

分工与层级（按第 0 节的套长模式）：

- **主会话**：批次号、蓝图、跨套去重、变式切分、派单、收「已入库」、汇报。
- **套长（depth 1，一套一个）**：写题、派审、组装、`--dsh-check`、`--dsh-import`，全程自己收口。
- **套长内部**：作者（可 3 段并行）、盲解/考官/核查（按 ≤5 题分组）都是套长自己派的 depth 2 子 agent，材料与结论只在套长内流转。

下面第 3、5、6 节写的是**套长内部**怎么派作者、怎么派审核、怎么汇合，供套长参照；主会话不需要执行这些步骤。

## 2. 第 0 步：设计（父层一次做完，不许边跑边定）

这一步花 1—2 分钟，但能挡掉后面整轮的返工，不要省。

### 2.1 定批次号与蓝图

每套一个独立 `batch_id` 和独立工作目录 `W=<output-dir>/<batch_id>/`：

```
20261108_dsh_数量_p01 / _p02 / _p03      # p=parallel，序号两位
```

`blueprint` **必须落成各套的 `W/blueprint.json`**：后面 balance、claims、check、import 沿用同一份冻结蓝图或由它生成的 `plan.json`。未点名考法的数量综合卷由规划者一次生成这批蓝图，按套序写到各自目录。每定完一套就计入本批用量，之后再并行派单。示例中的批次号按真实日期替换，起始套序按该模块的连续编号填写。

```bash
PYTHONPATH=scripts python3 - <<'PY'
import json
from pathlib import Path
from daily_paper_scheduler import local_today, quantity_batch_blueprints

day = local_today()
batch_ids = [f'{day:%Y%m%d}_dsh_数量_p{i:02}' for i in range(1, 4)]
blueprints = quantity_batch_blueprints(day, len(batch_ids), start_rotation_index=0)
for batch_id, blueprint in zip(batch_ids, blueprints):
    directory = Path('data/manual-dsh') / batch_id
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / 'blueprint.json').open('x', encoding='utf-8') as output:
        json.dump(blueprint, output, ensure_ascii=False)
PY
```

**题号不是槽位序号。** `--plan-only` 的 `slots[]` 可能带 `count>1`（一个槽位出多题），实际题号按 `expand_slots` 展开后算；`theme_plan[]` 的 `index` 是**题号**不是数组下标，数字推理不分配场景（没有对应行，`theme_meta` 写 `seed_id:"custom"`）。切段前先按 `count` 展开核对总题数等于 `count`。

### 2.2 把 N 套的 plan-only 全跑完，再比题材

同批言语、文字逻辑综合卷用 `blueprint_of(module, day, rotation_index=round_index, batch_rotation=True)` 生成各自的 `blueprint.json`。套序按模块连续编号。依次冻结计划，每套把本批前面定稿的 `plan.json` 都作为 `--prior-plan` 传入，用来优先选择本批较少使用的变式。首套直接规划。已冻结计划在续跑时直接复用，作者和审核仍按各模块规则并行。

```bash
prior=()
for id in p01 p02 p03; do
  batch_id="<YYYYMMDD_dsh_<考点>_${id}>"
  W="data/manual-dsh/$batch_id"
  if [[ ! -s "$W/plan.json" ]]; then
    python3 scripts/quiz_lite.py --module '<言语理解与表达或判断推理>' --batch-id "$batch_id" \
      --blueprint "@$W/blueprint.json" --plan-only "${prior[@]}" > "$W/plan.json.tmp" || exit 1
    mv "$W/plan.json.tmp" "$W/plan.json"
  fi
  prior+=(--prior-plan "$W/plan.json")
done
```

数量综合卷用上节已轮换的蓝图逐套跑 `--plan-only`，不传 `--prior-plan`。资料分析用 [专用入口](dsh-ziliao.md#3-命令与产物)。蓝图考法轮换后仍做下一节的题材核对和前两套解题动作核对。

### 2.3 跨套题材去重（言语、判断推理必做）

`theme_diversity.py` 只对言语和判断推理做历史场景排他（`UNIQUE_DOMAIN_MODULES`），判据是 `(domain, scene)` 或 `(domain, seed_id)`。而 `plan-only` **不占用场景**（`generation.lock` 只在真正生成和 `--dsh-import` 时取），所以 N 套在同一时刻规划，拿到的是同一份历史，**彼此看不见**。

后果不是"可能"，是 15 题规模下**约 20% 的套对会撞**（实测 12 套 15 题、66 对组合、13 对撞车、平均重合 0.21 条）。撞了以后：先入库那套把自己的场景记进历史，后一套在 `--dsh-import` 时每题报

```
历史已用主题+场景，不得改写旧场景或改标 custom 后复用
```

——题写完了、审也过了，在最后一步整题退回。**所以设计阶段就要比，不能等入库报错。**

```bash
python3 - <<'PY'
import json, itertools, glob
files = sorted(glob.glob('data/manual-dsh/*/plan.json'))
sets = {f.split('/')[-2]: {(e['domain'], e['scene'], e['seed_id']) for e in json.load(open(f))['theme_plan']} for f in files}
bad = 0
for (a, sa), (b, sb) in itertools.combinations(sets.items(), 2):
    hit = sa & sb
    if hit:
        bad += 1
        print(f'撞车 {a} × {b}:{sorted(hit)[:3]}')
print('OK' if not bad else f'{bad} 对撞车，需重抽')
PY
```

撞车只修后出现的那套，**换批次序号重规划**即可：`build_plan` 的随机种子就是 `batch_id`（`seed=str(args.batch_id)`），换号即换抽样，零成本、不烧模型。实测同一 batch_id 重复规划结果完全一致，换号后 5 题抽样 0 重合。

**同时必须冻结计划（2026-11-10 起）**：`--plan-only` 的输出存成 `W/plan.json`，之后 `--dsh-claims / --dsh-check / --dsh-import` 一律带 `--plan-file W/plan.json`。原因：`build_plan` 的候选池会剔除已用场景，每入库一套，后面各套的题材会整批重算，变式也会随账本重排；不冻结就会出现“题按旧计划写、闸门按新计划判”的整批退回（详见 `dsh-generality-gaps.md` B-7、B-8）。

去重要按 `(domain, scene)` 与 `(domain, seed_id)` 双键比对——闸门对两者都判重，只比场景会漏。撞车时优先换同领域未用 `seed_id`（同步改 `plan.json` 与题目 `theme_meta.seed_id`），不动题干。

数量关系不做场景排他（不在 `UNIQUE_DOMAIN_MODULES`），不会在入库被题材退回，但仍要按 2.4 避免题重。

### 2.4 变式与考点切分（同考点多套必做）

跨批次查重只拦**已入库历史**，同批才按相似度拦。N 套并行写，彼此看不见，同一考点的经典题很容易写两遍。三种处理，按情况选：

- **考点错开**：套 A 工程+几何、套 B 行程+概率。最省事，综合卷常用。
- **变式切开**：同考点多套时在 blueprint 里钉 `kaofa_variant`（用 `scripts/kaofa_variants.py list '<知识点>'` 查名字），套 A 拿前几个、套 B 拿其余。同构变式卷走这条。
- **末级点错开**：父级知识点下用不同的末级子点，让两套落在不同 `@节点ID` 上。

切完把分配写进各套的 `BRIEF.md`，作者照抄，不要让他们自己挑。

## 3. 第 1 步（套长内部）：派作者（15 题拆 3 段）

15 题拆 3 段（5 题/人），每段是**连续的槽位区间**——合并时靠区间还原顺序，不能打乱。

派单前给每套、每个作者写一份 `W/brief-w<k>.md`，内容固定：

1. 批次号、工作目录、你负责的**题号区间**（如"第 6—10 题，对应槽位 6—10"）；
2. 这段槽位的 `--plan-only` 原文（`tag` / `brief` / `kaofa_variant_name` / `definition` / `gd_references` / `theme_plan` 按 index 对上）；
3. 输出路径 `W/parts/part-<起始题号>.json`，格式 `{"start": 6, "questions": [ ... ]}`；
4. 要读的规则文档：`dsh-quantity.md`／`dsh-logic.md`／`dsh-yanyu.md` + `SKILL.md` 点名的节（和单套完全一样）；新逻辑不走本节旧套长派单：按dsh-logic的`gd-logic-quality-20261113-r9`第0节协调，第1节只交本组作者所需输入，第2节round prepare后按返回集合独立派审，collect归并原证据，第3节局部返修验收；数量执行dsh-quantity的`gd-quantity-quality-20261113-r4`：第1节设计、第2节直接派发共用源生成的角色卡、第3节核对矛盾及证据；不因并行略过。
5. 硬约束：**不要在零件里打乱选项字母**（合并后由父层统一 `--balance-options`）；题号顺序不许改；不写其他段。

**写点隔离是铁律**：每个作者只写自己的 `part-*.json`，谁都不碰 `W/questions.json`。`dsh-authoring.md` 12.1 记着第一版没有隔离、四个作者同时改 `content.json` 互相覆盖、两篇被迫改用镜像目录才跑通。

## 4. 第 2 步（套长内部）：合并 + 本地脚本（串行但极快）

每套一条命令链，全部是本地脚本，不吃模型、单套 1 分钟以内：

```bash
cd /home/ubuntu/ExamSystem
# ① 合并（按 start 排序，题号必须等于 expanded_slots 顺序）
python3 - "$W" <<'PY'
import json, glob, sys
w = sys.argv[1]
parts = sorted(glob.glob(f'{w}/parts/part-*.json'), key=lambda p: json.load(open(p))['start'])
qs = [q for p in parts for q in json.load(open(p))['questions']]
json.dump({"questions": qs}, open(f'{w}/questions.json', 'w'), ensure_ascii=False, indent=1)
print('merged', len(qs), [json.load(open(p))['start'] for p in parts])
PY
# ② 打散答案字母（一套一次，不要按零件打）。注意：它只把结果打到 stdout，不改文件
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<批次号>' --blueprint "$(cat $W/blueprint.json)" \
  --balance-options $W/questions.json > $W/balanced.json
# ③ 取 claims + 生成审核包（必须用 ② 的输出，不是合并出来的原文件）
python3 scripts/quiz_lite.py --module '<模块>' --batch-id '<批次号>' --blueprint "$(cat $W/blueprint.json)" \
  --dsh-claims $W/balanced.json --dsh-kit $W/kit > $W/claims.json
```

② 是**打印到 stdout 不改文件**的，忘了重定向就会拿打乱前的题去派审，解析里的选项字母会和实际选项对不上。③ 之后再看 `precheck`：`precheck.ok=false` 时按 `fix_first` 先改这几题再重跑 ③，**清空后再派审**；`formal.verdict=REJECT` 的题按 `issues` 改题重跑，不要带病派审。

**数量/资料的数值选项（2026-11-08 已修）**：②不再动纯数值选项。它们必须升序或降序，换位会破坏顺序、也无法再摊平——正确项的字母位置由它落在第几档决定。实测改前 30 题里 17 题被打乱成非单调。因此**答案分布必须在写题时就分配好**（15 题任一字母 ≤40%），派审后靠 ② 补救这条路已经封死。

N 套的 ①②③ 是一条 for 循环，串行跑也就几十秒，不必并行；并行反而容易把写点搞混。

## 5. 第 3 步（套长内部）：派审核（一套的 kit.tasks 一次全派出）

`kit.tasks` 每套 3 张卡（15 题：盲解 1 组 ≤15、考官 2 组 ≤8）。N 套就是 3N 个任务，**一次全部派出，不分波次、不按套分批等**——墙钟取决于最慢那张卡，分批只会把它乘上波次数。

每个任务把对应 `*.prompt.md` **原样**发出，不要另写模板、不要拼材料：卡里已经写死"只读本任务文件、不读规则文档、不跑脚本"。贴全文最稳；要控制父层上下文时，给绝对路径并加一句"该文件就是完整任务，先完整读它再照它执行"同样有效（15 题一套 3 张卡约 24KB，两套 6 张卡 45KB，其中 4 份考官卡几乎完全重复，贴全文等于把同样的提示词在父层存四遍）。

审核独立性：**A 套的审核员不给 B 套的材料**，也不给上一轮结论（`dsh-authoring.md` 12.3）。父层只做搬运，不转述判定。

## 6. 第 4 步（套长内部）：汇合 + 入库

```bash
python3 scripts/dsh_kit.py assemble $W/kit          # 每套各自
python3 scripts/quiz_lite.py ... --dsh-check $W/kit/review.json
```

`--dsh-check` 每套独立、互不影响，可以并发跑。它只写临时目录、不入库、不占 batch_id。

**入库由套长自己跑**：

```bash
python3 scripts/quiz_lite.py ... --dsh-import $W/kit/review.json
```

入库会 `register_slots` + `import_batch` 写 SQLite，言语/判断推理还要抢 `data/manual-theme-diversity/generation.lock`，所以多套同时入库会偶发失败——这是正常的并发争用，不是题目或流水线坏了。套长按退避重试：

1. 失败信息含「另一个言语或逻辑批次正在生成」或 SQLite 写锁 → `sleep 10` 后重试，依次 10/20/40 秒，最多 5 次；
2. 重试期间不要改 `batch_id`、不要重跑 `--plan-only`、不要重写题；
3. 连续 5 次仍失败 → 回主会话报原样 `message`，由主会话排队补入。

入库本身很快（过闸 0.5 秒、入库 3 秒），**通过一套就入一套**，不要等齐——某套返修不阻塞其余各套进库。

回执只报一行：`{"batch_id":"...","imported":15,"rounds":N}`，不要贴题干、审核结论或返修过程。

## 7. 时间账与天花板

4 套 × 15 题（数量）估算：

| 阶段 | 1 套 | 4 套串行 | 4 套并行 |
|---|---|---|---|
| 设计（批次号/蓝图/去重/切分） | 1 min | 4 min | 1—2 min |
| 写题（每套 3 作者） | 5 min | 20 min | 5—6 min |
| 合并 + balance + claims + kit | 1 min | 4 min | 1 min |
| 审核（盲解 + 2 考官） | 2—4 min | 8—16 min | 2—4 min |
| 返修 | 0—2 min | 0—8 min | 0—2 min（各套独立） |
| 合并 + 过闸 + 入库 | 10 s | 40 s | 40 s |
| **合计** | **~10 min** | **~37 min** | **~12—15 min** |

到不了 1.0 套，因为：设计、汇合、入库是串行常量；最慢那套决定尾巴（用"过一套入一套"缓解）；并发上去后单次模型延迟会变长；**成本仍是 N 倍**，省的是墙钟不是 token。

真实瓶颈不是 100 个子 agent 上限，而是模型侧并发和父层的调度带宽。**4—6 套是舒服区**，再多建议拆成两批。

## 8. 失败处理

- 某套某题被退：只改那套那几题 → 重跑该套 ②③ → 按 `changed_since_last` 重派该套三类角色 → 重新 assemble → 再 `--dsh-check`。**其他套完全不动。**
- 某套整批过不去：沿用同一 `batch_id` 和 blueprint 修，不换号、不整批重来（换号会重新抽题材，前功尽弃）。
- 撞车在入库才暴露（说明第 2.3 步漏了）：只重抽后出现那套，不要动已入库的套。
- 作者写偏（考点错挂、brief 被覆盖）：定位到 brief 本身是否错，别只骂作者。`dsh-authoring.md` 13.1 记着 brief 被参照题文案覆盖、10 题写成同一动作的整轮返工。

## 9. 汇报

每套一行：批次号、入库题数、实际难度分布、返修轮数、墙钟。全部结束后给一行总计：

```
4 套并行：01~03 首轮入库，04 返修 1 轮；合计 30 分钟（串行预估 40），入库 60/60 题。
```

## 10. 实测记录

### 10.1 题材撞车（2026-11-08，plan-only，不烧模型）

- 同一 `batch_id` 重复 `--plan-only`：`theme_plan` 完全一致（确定性成立，可安全重跑核对）。
- 换 `batch_id`：5 题抽样 0 重合；**12 套 × 15 题、66 对组合、13 对撞车（19.7%），平均重合 0.21 条、最大 2 条**。
- 撞车后果已复现：把 B 套的 `(domain, scene)` 放进 `used_scenes` 后，A 套该题 `theme_issues` 返回「历史已用主题+场景，不得改写旧场景或改标 custom 后复用」。

结论：**15 题规模下跨套题材去重不能靠运气，必须按 2.3 预检。**

### 10.2 两套数量并行（2026-11-08，真实入库）

结构：2 套 × 15 题 = 30 题。每套 3 个作者（5 题/人）、1 个盲解、2 个考官。6 个作者一轮派出，6 张审核卡一轮派出。

| 时间 | 事件 |
|---|---|
| 13:12 | 派 6 个作者 |
| 13:16 | 6 段全部交齐（4 分钟，两套各 15 题） |
| 13:16—13:17 | 合并 + balance + claims/kit（两套，1 分钟） |
| 13:17 | 派 6 张审核卡（盲解 ×2、考官 ×4） |
| 13:20 | A 套预检 15/15 通过 |
| 13:20:37 | **A 套入库**（3.4 秒），B 仍在返修 |
| 13:21—13:24 | B 套 3 题返修 + 只重派 3 个角色 |
| 13:24:06 | **B 套入库** |

合计 **12 分钟**，同口径串行预估 20 分钟（13.5 的 10 分钟/套）。结果 30/30 入库；A 首轮全过，B 首轮 6 PASS / 3 REJECT。

三条结论：

1. **返工局部化成立。** A 套在 B 套返修期间就入库了，没有等 B。串行时 B 的 3 题返修会把整个流程堵在后面。
2. **改造只在"套"这一层。** 单套内的题号顺序、变式分配、三类审核角色、闸门校验一条没改；变的只是派发与汇合的编排。
3. **`changed_since_last` 可信。** 返修第 6/8/15 题后重取 claims，返回正好 `[6, 8, 15]`；按它重派对应组，没有漏题也没有多审。

同批踩到三处流程缺口，均已修复（详见 [dsh-generality-gaps.md](dsh-generality-gaps.md)）：每日蓝图含无参照考法导致 `--plan-only` 直接失败（现改为 `reference_scope: none` 照常出题）；每日蓝图把 `排列组合问题-@position-restriction` 排成 easy 而双审一致评 mid（参照 2026-42 已由 easy 改 mid，闸门没放宽）；`--balance-options` 破坏数值选项单调（现跳过纯数值选项）。

修完另跑了一个 5 题冒烟批次 `20261108_dsh_数量_smoke_01`（含一个无参照的 `分段计算-@tiered-reverse` 延伸槽）：`--plan-only` 一次通过 → 1 作者 → balance 无改动 → claims 预检绿 → 盲解 + 考官各 1 组、5/5 PASS（考官 `quantity_check.reference_id` 留空）→ 入库 5 题。这条链路以前是走不通的。
