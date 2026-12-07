#!/usr/bin/env python3
"""资料分析批次脚手架：一条命令把"接单后要做的事"变成已备好的文件。

2026-11-13 十二套并行实测：每位套长都要重读规范、重写同样的替换/归并/快照/哈希/图检脚本，
单套起步约 6 分钟；`region` 枚举、五段标签、图面尺寸三类问题在各套重复出现。
本脚本只生成**文件**，不写题、不审核、不改 `scripts/**`：

  BRIEF.md                 任务书（含本篇蓝图、跨套差异化、强制步骤与回报格式）
  prompts/M0x-author.md    r10 作者卡逐字副本 + 本篇冻结计划 + 卷面约束 + 意图占位
  state.json               断点契约（阶段/待办/时刻），接任者据此接手
  scaffold.json            生成记录（版本、模板哈希、plan 哈希）

配套：
  ziliao_cards.py          kit 后替换短卡
  ziliao_review_guard.py   role/merge/content 机械闸门 + display 尺寸预算

用法：
  python3 hermes-skills/quiz-pipeline/scripts/ziliao_batch_scaffold.py \
      --batch-id 20261114_dsh_ziliao_gd_01 --set-no 1 --total 12
  ... --scan-dups --prefix 20261114_dsh_ziliao_gd_    # 只扫描跨套题材撞车，不写文件
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DOC = ROOT / "hermes-skills" / "quiz-pipeline" / "references" / "dsh-ziliao.md"
DEFAULT_OUT = ROOT / "data" / "manual-ziliao-dsh"
PLAN_FILES = [f"M0{i}-plan.json" for i in range(1, 5)]

BRIEF = """# 协调者任务（套长）：广东资料分析 20 题 · 批次 {batch}

你是第 {set_no}/{total} 套的协调者（承担套长职责），对整套 20 题负全责：分四篇、派独立审核、归并证据、整套验收、入库。
工作目录 `W={w}`，仓库根 `{root}`。主会话只做规划派单；遇到问题自己修，只在最终一行回报。
阻断时原样报 `message` 并停下：不换批次号、不手改证据、不改代码。

## 目标与版本

- 4 篇 × 5 题 = 20 题，mid，审核后入库；批次号 `{batch}` 已冻结。
- 执行 `{version}`（`hermes-skills/quiz-pipeline/references/dsh-ziliao.md`）。
- `W/M01-plan.json` … `M04-plan.json` 已冻结：**不改 plan、不改批次号、不改 `scripts/**`**。
- 本套脚手架已生成（`state.json`、`prompts/M0x-author.md`）：先填四篇训练意图，再派作者。

## 本套冻结蓝图

{plan_rows}

写完整卷前核对槽位与渲染容量（文字篇正文服从卷面字数；表/图篇的期数、行数、读数题数、
饼图/折线生成条件）。有冲突先在本套内报具体缺口，不改 plan。

## 四篇训练意图（派作者前写进本 BRIEF，一行/篇）

- **M01**：…
- **M02**：…
- **M03**：…
- **M04**：…

不设固定“两篇×两题”核心名单；20 题都在验收内，直接题正常保留。看整套是否既有原文/基本数量关系，
也有真正的口径选择、指标配对、关系转换或多对象比较；若比较/转换都被已给结论替代，只剩定位、单式代入，
再在现有槽位调整设计。

## 跨套差异化（并行时必做）

{identity}

- 派作者前读最近 2 套终版材料与题面（容量允许再看第 3 套），只摘适用题对给作者。
- **题材是否重复，以各批 `M0x-plan.json` 的 `theme_key` 字段为准逐篇核对**，不要凭印象转述。
- 只写本套 `W`，不碰其他批次目录、不 import 别人的卷。

## 强制顺序（本批新增，缺一步不算完成）

```bash
cd {root}
# 0) 脚手架已由编排层生成；本步骤只补四篇意图
# 1) 作者成稿后逐篇机械检查
python3 scripts/ziliao_dsh_paper.py check --dir W --paper M01
# 2) 生成 kit，并立即替换 r10 短卡（不要手写替换逻辑）
python3 scripts/ziliao_dsh_paper.py kit --fragment W/papers/M01.json --out W/review-r1/kit_M01
python3 hermes-skills/quiz-pipeline/scripts/ziliao_cards.py --kit W/review-r1/kit_M01
# 3) 派双审前：让审核员拿到图面目标尺寸，不要手算
python3 hermes-skills/quiz-pipeline/scripts/ziliao_review_guard.py display --dir W
# 4) 角色返回后先过闸，再合并（失败即退回该角色本轮，不要手工改输出）
python3 hermes-skills/quiz-pipeline/scripts/ziliao_review_guard.py role --role examiner \\
    --file W/review-r1/kit_M01/examiner.out.json --fragment W/papers/M01.json
python3 hermes-skills/quiz-pipeline/scripts/ziliao_review_guard.py merge \\
    --fragment W/papers/M01.json --blind W/review-r1/kit_M01/blind.out.json \\
    --examiner W/review-r1/kit_M01/examiner.out.json
# 5) 四篇就绪后
python3 scripts/ziliao_dsh_paper.py assemble --dir W
python3 hermes-skills/quiz-pipeline/scripts/ziliao_review_guard.py content --dir W
python3 scripts/ziliao_dsh_paper.py check --dir W --require-review
python3 scripts/ziliao_dsh_paper.py import --dir W
```

- **`region` 硬约束**：`materials[*].region` 只能取 `广东-省直 / 广东-县级 / 广东-乡镇 / 广东-选调 / 广东-模拟`；
  plan 里的 `广东省`、`佛山市` 等城市名会让 import 报「region 不在枚举」。作者写 `content.json` 时一律写 `广东-模拟`。
  报「region 不在枚举」不是 SQLite 写锁，不要 sleep 重试。
- 每阶段结束更新 `W/state.json`（`stage` / `pending` / `log`），接任者据此接手。
- 入库偶发 SQLite 写锁：sleep 10/20/40 秒退避，最多 5 次；连续失败原样报 `message`。

## 作者与审核（{version}）

- 4 位作者各一篇，按容量启动；每人独占 `papers/M0x.json` 与 `M0x-design.md`，先联合设计材料与五题、
  完成五行自检后直接成稿。作者卡已生成在 `prompts/M0x-author.md`（r10 卡片逐字副本），派发时整份给出。
- 一篇成稿并 `check --paper` 通过即可双审，不等四篇齐备；盲解与考官独立、可同时跑；只改解析仅派考官复核。
- 审核员只收 kit 的实际角色卡与其输入、PNG：`blind.prompt.md` / `examiner.prompt.md` 已替换为 r10 短卡。
- 作者不得兼任本套审核；审核用干净上下文，不继承作者稿、旧结论或其他角色输出。
- 本套内部同时运行 ≤4 个子 agent，按容量滚动补位。

## 保留首稿与审核记录

1. 作者交稿后、任何审核之前，先把首稿原样快照到 `W/first-draft/papers/M0x.json` 与 `W/first-draft/design/M0x.md`
   （含时间戳/哈希），首稿不覆盖、不改写。
2. 每轮 `review-rN/` 保留实际 prompt、input、template、原角色输出、PNG 哈希；局部返修 subset 也保留。
3. BRIEF 记每轮“就绪/派出/返回”时刻、题号、角色、变更字段、复用依据；归并注明来源轮次。
4. 不删除首稿、失败轮次或旧输出；不用旧输出覆盖新结果。

## 验收与汇报

- 写 `W/style-review.md`（{version} 第 5 节四项）：四篇覆盖｜问题关闭表｜套内复用与近套变化（含“与近套哪篇同形、
  换了什么”）｜终版图检（PNG 路径/哈希、原尺寸、显示尺寸，尺寸直接引用 `ziliao_review_guard.py display`）。
- 成功一行：`已入库 20 题，批次 {batch}，流程 {version}，总耗时 Z 分钟，返修 X 题/Y 轮，style-review <路径>`
- 阻断一行：`资料分析阻断：<具体冲突/图面>，未入库；证据 W/...`，并原样附脚本 `message`。
- 不打印题干、选项、答案；不手填 PASS、不用 `--no-review`、不手跑闸门。

## 数据

- 本批 `theme_key` 与前序冻结批次的重复情况（生成脚手架时的快照）：
{dups}
"""


def sha_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_cards(doc: Path) -> tuple[str, str]:
    text = doc.read_text(encoding="utf-8")
    version_match = re.search(r"流程标识 \*\*`(gd-ziliao-core-[\w-]+)`\*\*", text)
    if not version_match:
        raise SystemExit(f"无法从 {doc} 解析流程标识")
    pattern = re.compile(r"<!--\s*ziliao-author-start\s*-->\s*(.*?)\s*<!--\s*ziliao-author-end\s*-->", re.S)
    card_match = pattern.search(text)
    if not card_match:
        raise SystemExit(f"{doc} 缺少 author 标记块")
    return version_match.group(1), card_match.group(1).strip() + "\n"


def load_plans(batch_dir: Path) -> list[dict]:
    plans = []
    for name in PLAN_FILES:
        path = batch_dir / name
        if not path.is_file():
            raise SystemExit(f"缺少冻结计划 {path}；先跑 ziliao_dsh_paper.py plan")
        plans.append(json.loads(path.read_text(encoding="utf-8")))
    return plans


def plan_rows(plans: list[dict]) -> str:
    lines = []
    for index, plan in enumerate(plans, start=1):
        slots = "、".join(
            f"Q{n + 1} {s.get('kind_label') or s.get('family')}｜{s.get('kaofa_variant_name') or '—'}"
            for n, s in enumerate(plan["slots"])
        )
        lines.append(
            f"- **M0{index}** `{plan['format']}`（figure {plan['figure_kind']}）· 题材「{plan['theme']}」\n"
            f"  五题：{slots}"
        )
    return "\n".join(lines)


def identity(set_no: int, total: int, plans: list[dict]) -> str:
    fm = "、".join(p["material_type"] for p in plans)
    th = "、".join(p["theme_key"] for p in plans)
    return (
        f"- 本套（第 {set_no}/{total} 套）冻结形态：`{fm}`；四篇题材：{th}。\n"
        "- 同形或同题材的近套必须换核心判断：文本篇不要都写成“定位+比重+增长量”，表篇不要都写成"
        "“累计反推+基期+均值外推”，折线篇不要都写成“计数+年均+间隔增长”；同题材只换地名数字不算换结构。\n"
        "- 在 `style-review.md` 第 3 节逐篇写明“与近套哪篇同形、本套换了取数口径/期间配对/错误路径中的哪一项”。"
    )


def scan_dups(out: Path, prefix: str) -> list[str]:
    seen: dict[str, list[str]] = {}
    for plan_path in sorted(out.glob(f"{prefix}*/M0*-plan.json")):
        try:
            plan = json.loads(plan_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        key = plan.get("theme_key")
        if not key:
            continue
        seen.setdefault(key, []).append(f"{plan_path.parent.name}/{plan['id']}")
    return [f"{key}：{'、'.join(batches)}" for key, batches in seen.items() if len(batches) > 1]


def author_prompt(version: str, card: str, plans: list[dict], index: int) -> str:
    plan = plans[index - 1]
    paper = f"M0{index}"
    return f"""# {paper} 作者任务 · 批次 {plan.get('_batch', '')}

流程版本 `{version}`。你**独自负责 {paper} 这一篇**：材料 + 五道题一次成稿，不写其他篇、不改 plan、
不改 `scripts/**`、不碰其他批次目录。

## 作者执行卡（{version} 第 2 节，逐字副本，不得缩略）

{card}
## 本篇冻结计划（不得改动题型/主标签/考法/材料形态/选项格式/题位/answer_key）

```json
{json.dumps({k: v for k, v in plan.items() if not k.startswith('_')}, ensure_ascii=False, indent=2)}
```

## 本篇训练意图（由套长派发前填写）

<!-- 套长在此写一行：本篇五个槽位打算让考生做什么、与哪一真题关系相近、与另三篇有什么不同 -->

## 卷面与渲染约束

- 先读 `hermes-skills/quiz-pipeline/references/ziliao-paper-styles.md` 的「共用」「gd」两节，
  按本篇 `material_type` 落实正文长度、表格行数与列数、折线期数、饼图块数等要求。
- `materials[*].region` 一律写 `广东-模拟`（入库枚举只认 广东-省直/县级/乡镇/选调/模拟）。
- 每篇 `papers/{paper}-design.md` 只留五行：题号/冻结考法｜单独作答必要数据→短解/足够精度｜
  顺序作答可复用的前Q号＋具体量→本题剩余判断。行末写五题实际任务侧重与明显重复处置。
- 出稿后自查：`python3 scripts/ziliao_dsh_paper.py check --dir W --paper {paper}` 必须 passed 再交。

## 交付

- 写 `W/papers/{paper}.json`（material / questions / calculations 三块，字段见脚本 docstring）。
- 回报一行：`{paper} 已成稿并通过 check，五题考法如计划`；有槽位冲突或数据条件不足时，
  报告具体缺口给套长，不自行改 plan。
"""


def main() -> int:
    ap = argparse.ArgumentParser(description="资料分析批次脚手架")
    ap.add_argument("--batch-id")
    ap.add_argument("--set-no", type=int, default=1)
    ap.add_argument("--total", type=int, default=1)
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--doc", default=str(DOC))
    ap.add_argument("--scan-dups", action="store_true", help="只扫描跨套题材撞车")
    ap.add_argument("--prefix", default="")
    args = ap.parse_args()

    out = Path(args.out).resolve()
    if args.scan_dups:
        if not args.prefix:
            raise SystemExit("--scan-dups 需要 --prefix")
        dups = scan_dups(out, args.prefix)
        print(json.dumps({"duplicates": dups, "count": len(dups)}, ensure_ascii=False, indent=2))
        return 0

    if not args.batch_id:
        raise SystemExit("需要 --batch-id")
    if not args.prefix:
        args.prefix = re.sub(r"\d+$", "", args.batch_id)
    batch_dir = out / args.batch_id
    if not batch_dir.is_dir():
        raise SystemExit(f"批次目录不存在：{batch_dir}；先跑 ziliao_dsh_paper.py plan")
    version, card = read_cards(Path(args.doc))
    plans = load_plans(batch_dir)
    for plan in plans:
        plan["_batch"] = args.batch_id

    dups = scan_dups(out, args.prefix)
    own = {p["theme_key"] for p in plans}
    hit = [line for line in dups if line.split("：")[0] in own]
    dup_text = "\n".join(f"  - {line}" for line in hit) if hit else "  - 无重复"

    brief = BRIEF.format(
        batch=args.batch_id, set_no=args.set_no, total=args.total, w=batch_dir,
        root=ROOT, version=version, plan_rows=plan_rows(plans),
        identity=identity(args.set_no, args.total, plans), dups=dup_text,
    )
    (batch_dir / "BRIEF.md").write_text(brief, encoding="utf-8")

    prompts = batch_dir / "prompts"
    prompts.mkdir(exist_ok=True)
    for index in range(1, 5):
        (prompts / f"M0{index}-author.md").write_text(
            author_prompt(version, card, plans, index), encoding="utf-8")

    now = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    state = {
        "batch_id": args.batch_id,
        "version": version,
        "stage": "scaffolded",
        "pending": [],
        "updated_at": now,
        "log": [{"at": now, "event": "脚手架生成：BRIEF、4 份作者卡、state.json"}],
    }
    (batch_dir / "state.json").write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    record = {
        "batch_id": args.batch_id,
        "version": version,
        "generated_at": now,
        "doc": str(args.doc),
        "doc_sha256": sha_text(Path(args.doc).read_text(encoding="utf-8")),
        "author_card_sha256": sha_text(card),
        "plan_sha256": {name: sha_text((batch_dir / name).read_text(encoding="utf-8")) for name in PLAN_FILES},
        "theme_duplicates": hit,
    }
    (batch_dir / "scaffold.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(json.dumps({"batch_dir": str(batch_dir), "version": version,
                      "files": ["BRIEF.md"] + [f"prompts/M0{i}-author.md" for i in range(1, 5)]
                               + ["state.json", "scaffold.json"],
                      "theme_duplicates": hit}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
