#!/usr/bin/env python3
"""广东真题考法对账：按设问方式统计真题每套出现次数，与近期 AI 日练对比，列出真题常考而系统少出的考法。

用法：python3 scripts/ask_coverage_audit.py [--days 30] [--source daily|all] [--json]
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data" / "exam.db"
ZHENTI = ROOT / "data" / "zhenti"
QUOTES = ROOT / "hermes-skills" / "quiz-pipeline" / "references" / "verified-literary-quotes.json"
RECENT_YEARS = ("2024", "2025", "2026")
OLD_WEIGHT = 0.5      # 近三年未考的旧考法按半数计目标频率
MIN_TARGET = 0.1      # 目标频率低于每10套1题不判缺口
GAP_RATIO = 0.4       # AI每套频率不到目标四成即为缺口
OVER_RATIO = 2.5      # AI每套频率超过目标2.5倍且多出1题以上标为偏多

FAMILIES = (
    ("判断推理", "原因解释", r"原因解释"),
    ("判断推理", "加强", r"加强|前提假设"),
    ("判断推理", "削弱", r"削弱"),
    ("判断推理", "论证缺陷", r"论证缺陷"),
    ("判断推理", "论证结构", r"论证结构"),
    ("判断推理", "翻译推理", r"翻译推理"),
    ("判断推理", "分析推理", r"分析推理|组合排列"),
    ("判断推理", "真假推理", r"真假"),
    ("言语理解与表达", "逻辑填空", r"逻辑填空"),
    ("言语理解与表达", "语句填空", r"语句填空"),
    ("言语理解与表达", "细节判断", r"细节判断"),
    ("言语理解与表达", "标题", r"标题"),
    ("言语理解与表达", "语句排序", r"语句排序"),
    ("言语理解与表达", "词句理解", r"词句理解"),
    ("言语理解与表达", "接语选择", r"接语"),
    ("言语理解与表达", "中心理解", r"中心理解|主旨|意图"),
)
CONNECTIVES = re.compile(r"虽然|但是|不仅|而且|因为|所以|只有|只要|既|也|更|即使|尽管|而是|否则|因此|或者")
EXCEPT = r"除.{0,6}外|除了"


def _quote_texts() -> set[str]:
    data = json.loads(QUOTES.read_text(encoding="utf-8"))
    return {_bare(row["text"]) for row in data.get("quotes") or []}


def _bare(text: str) -> str:
    return re.sub(r"[\s，。、；：！？“”‘’,.;:!?]", "", str(text))


def _connective_fill(q: dict) -> bool:
    """选项几乎只由关联词组成（如“虽然 但是”），排除“更新”“也许”等含关联字的实词。"""
    return sum(bool(CONNECTIVES.search(o)) and not re.sub(r"不|就|又|还|才|而|则", "", CONNECTIVES.sub("", _bare(o)))
               for o in q["options"]) >= 3


def _quote_fill(q: dict) -> bool:
    if q["real"]:
        return bool(re.search(r"名言|诗|古训|俗语|古语|引用", q["kp"]))
    quotes = _quote_texts()
    return any(_bare(o) in quotes for o in q["options"])


# (模块, 题型, 考法, 判定)；判定只在该题型内调用，None 题型表示全模块。
FORMS = (
    ("判断推理", "原因解释", "最能解释（正选）", lambda q: not re.search(r"不能解释|无法解释|" + EXCEPT, q["tail"])),
    ("判断推理", "原因解释", "最不能解释（选非）", lambda q: bool(re.search(r"不能解释|无法解释|" + EXCEPT, q["tail"]))),
    ("判断推理", "加强", "补充前提/暗含假设", lambda q: bool(re.search(r"前提|假设", q["tail"]))),
    ("判断推理", "加强", "最能支持（正选）",
     lambda q: not re.search(r"前提|假设|不能(支持|加强)|" + EXCEPT, q["tail"])),
    ("判断推理", "加强", "最不能支持（选非）", lambda q: bool(re.search(r"不能(支持|加强)|" + EXCEPT, q["tail"]))),
    ("判断推理", "削弱", "最能削弱/质疑/反驳", lambda q: not re.search(r"缺陷|不能(削弱|质疑)|" + EXCEPT, q["tail"])),
    ("判断推理", "削弱", "削弱选非", lambda q: bool(re.search(r"不能(削弱|质疑|反驳)|" + EXCEPT, q["tail"]))),
    ("判断推理", None, "指出论证缺陷", lambda q: q["family"] == "论证缺陷" or bool(re.search(r"缺陷|逻辑错误在于", q["tail"]))),
    ("判断推理", "论证结构", "推理结构相似", lambda q: not re.search(r"错误|谬误|不一致|不相似", q["tail"])),
    ("判断推理", "论证结构", "所犯逻辑错误相似", lambda q: bool(re.search(r"错误|谬误", q["tail"]))),
    ("判断推理", "论证结构", "结构不一致（选非）", lambda q: bool(re.search(r"不一致|不相似", q["tail"]))),
    ("判断推理", None, "补充条件推出结论",
     lambda q: q["family"] in ("翻译推理", "分析推理") and bool(re.search(r"(补充|增加).{0,20}(得出|推出|保证)", q["tail"]))),
    ("判断推理", "分析推理", "一排位置/座位",
     lambda q: bool(re.search(r"左手|右手|左边|右边|隔着|从左到右|从右到左|一排|座位|展位|窗口", q["stem"]))),
    ("判断推理", "分析推理", "名次/先后排序", lambda q: bool(re.search(r"名次|排名|第[一二三四五六]名|出场|先后", q["stem"]))),
    ("判断推理", "分析推理", "和差不等式", lambda q: bool(re.search(r"之和|得分之", q["stem"]))),
    ("判断推理", "分析推理", "人选组合筛选", lambda q: bool(re.search(r"人选|满足条件的是|符合要求的是", q["tail"]))),
    ("判断推理", "分析推理", "分析推理选非", lambda q: bool(re.search(r"错误|不可能|不正确", q["tail"]))),
    ("判断推理", "真假推理", "真假话", lambda q: True),
    ("言语理解与表达", "逻辑填空", "关联词填空", _connective_fill),
    ("言语理解与表达", "语句填空", "名言古语填入", _quote_fill),
    ("言语理解与表达", "细节判断", "细节正选", lambda q: not re.search(r"不准确|不能得出|无法得出|不符合|错误|不正确", q["tail"])),
    ("言语理解与表达", "细节判断", "细节选非（不能得出/不准确）",
     lambda q: bool(re.search(r"不准确|不能得出|无法得出|不符合|错误|不正确", q["tail"]))),
    ("言语理解与表达", None, "作者最有可能认同", lambda q: "认同" in q["tail"]),
    ("言语理解与表达", None, "精神表述提炼", lambda q: bool(re.search(r"精神", q["tail"]))),
    ("言语理解与表达", "标题", "标题选择", lambda q: True),
    ("言语理解与表达", "语句排序", "语句排序", lambda q: True),
    ("言语理解与表达", "词句理解", "词句理解", lambda q: True),
    ("言语理解与表达", "接语选择", "接语选择", lambda q: True),
)


def family_of(module: str, text: str) -> str | None:
    for mod, name, pattern in FAMILIES:
        if mod == module and re.search(pattern, text):
            return name
    return None


def tail_of(stem: str) -> str:
    text = re.sub(r"\s+", "", str(stem)).rstrip("（）()：:。")
    parts = [p for p in re.split(r"[。？?！]", text) if p]
    return parts[-1][-60:] if parts else ""


def _options(raw) -> list[str]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []
    if isinstance(raw, dict):
        return [str(v) for v in raw.values()]
    return [str(o.get("text") if isinstance(o, dict) else o) for o in raw or []]


def record(module, family_text, stem, options, kp="", real=False) -> dict | None:
    family = family_of(module, family_text)
    if not family:
        return None
    return {"module": module, "family": family, "stem": re.sub(r"\s+", "", str(stem)), "tail": tail_of(stem),
            "options": _options(options), "kp": kp, "real": real}


def real_records(root: Path = ZHENTI) -> tuple[list[dict], dict[str, int]]:
    rows, papers = [], {}
    for path in sorted(glob.glob(str(root / "*广东*"))):
        year = re.search(r"(20\d\d)", Path(path).name).group(1)
        papers[path] = year
        for q in json.loads(Path(path).read_text(encoding="utf-8"))["questions"]:
            if not str(q.get("stem") or "").strip() or "征集" in str(q.get("stem")):
                continue
            module = q.get("module")
            if module == "判断推理" and not str(q.get("subtype")).startswith("逻辑"):
                continue
            if module not in ("判断推理", "言语理解与表达"):
                continue
            kp = ",".join(q.get("knowledge_points") or [])
            row = record(module, f"{q.get('subtype')} {kp}", q["stem"], q.get("options"), kp, real=True)
            if row:
                row["paper"], row["year"] = path, year
                rows.append(row)
    return rows, papers


def ai_records(db: Path = DB, days: int = 30, source: str = "daily", today: dt.date | None = None) -> list[dict]:
    since = ((today or dt.date.today()) - dt.timedelta(days=days)).isoformat()
    where = "batch_id LIKE 'daily-%'" if source == "daily" else "batch_id IS NOT NULL AND source NOT LIKE '%真题%'"
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            f"SELECT category, tags, content, options, batch_id FROM questions WHERE {where} "
            "AND category IN ('判断推理','言语理解与表达') AND date(created_at) >= ?", (since,)).fetchall()
    finally:
        conn.close()
    out = []
    for module, tags, stem, options, batch in rows:
        if module == "判断推理" and "逻辑判断" not in str(tags):
            continue
        row = record(module, str(tags), stem, options)
        if row:
            row["paper"] = batch
            out.append(row)
    return out


def audit(real: list[dict], ai: list[dict]) -> list[dict]:
    real_papers = {m: len({r["paper"] for r in real if r["module"] == m}) for m in ("判断推理", "言语理解与表达")}
    recent_papers = {m: len({r["paper"] for r in real if r["module"] == m and r["year"] in RECENT_YEARS})
                     for m in real_papers}
    ai_papers = {m: len({r["paper"] for r in ai if r["module"] == m}) for m in real_papers}
    result = []
    for module, family, name, match in FORMS:
        def hits(rows):
            return [r for r in rows if r["module"] == module and (family is None or r["family"] == family) and match(r)]
        got_real, got_ai = hits(real), hits(ai)
        real_rate = len(got_real) / max(real_papers[module], 1)
        recent = [r for r in got_real if r["year"] in RECENT_YEARS]
        recent_rate = len(recent) / max(recent_papers[module], 1)
        target = max(recent_rate, OLD_WEIGHT * real_rate) if recent else OLD_WEIGHT * real_rate
        ai_rate = len(got_ai) / ai_papers[module] if ai_papers[module] else None
        status = "ok"
        if ai_rate is None:
            status = "no-data"
        elif target >= MIN_TARGET and ai_rate < GAP_RATIO * target:
            status = "gap" if recent else "old-only"
        elif ai_rate > OVER_RATIO * target and ai_rate - target >= 1:
            status = "over"
        result.append({
            "module": module, "family": family or "全模块", "form": name,
            "real_count": len(got_real), "real_papers_with": len({r["paper"] for r in got_real}),
            "real_per_paper": round(real_rate, 2), "recent_per_paper": round(recent_rate, 2),
            "target_per_paper": round(target, 2),
            "ai_count": len(got_ai), "ai_per_paper": None if ai_rate is None else round(ai_rate, 2),
            "status": status, "gap": status == "gap",
        })
    return result


def render(rows: list[dict], meta: dict) -> str:
    lines = [f"广东真题 {meta['real_papers']} 套 vs AI {meta['source']} 近 {meta['days']} 天"
             f"（判断推理 {meta['ai_papers']['判断推理']} 套、言语 {meta['ai_papers']['言语理解与表达']} 套），每套出现次数：", ""]
    marks = {"gap": "  ← 缺口", "old-only": "  ← 旧考法（近三年未考）系统未出", "over": "  ← 偏多"}
    for row in rows:
        ai = "—" if row["ai_per_paper"] is None else f"{row['ai_per_paper']:.2f}"
        lines.append(f"{row['module'][:4]} {row['family']}·{row['form']}：真题 {row['real_per_paper']:.2f}"
                     f"（近三年 {row['recent_per_paper']:.2f}，{row['real_papers_with']}套出现） 目标 "
                     f"{row['target_per_paper']:.2f} AI {ai}{marks.get(row['status'], '')}")
    lines.append("")
    for status, label in (("gap", "缺口"), ("old-only", "旧考法未出"), ("over", "偏多")):
        hit = [f"{r['family']}·{r['form']}" for r in rows if r["status"] == status]
        lines.append(f"{label} {len(hit)} 项" + ("：" + "、".join(hit) if hit else ""))
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--source", choices=("daily", "all"), default="daily")
    parser.add_argument("--db", default=str(DB))
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    real, papers = real_records()
    ai = ai_records(Path(args.db), args.days, args.source)
    rows = audit(real, ai)
    meta = {"real_papers": len(papers), "source": args.source, "days": args.days,
            "ai_papers": {m: len({r["paper"] for r in ai if r["module"] == m}) for m in ("判断推理", "言语理解与表达")}}
    if args.json:
        print(json.dumps({"meta": meta, "forms": rows}, ensure_ascii=False, indent=1))
    else:
        print(render(rows, meta))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
