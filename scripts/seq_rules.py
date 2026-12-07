"""数推（数字推理）形式闸门。

只拦可以机械判定的命题硬伤，**不限定考法**：广东会考的规律可以发散着考，
但形式（支撑度、首项是否参与规律、是否存在"单层自洽"）必须过关。

三条拦截：
1. 项数越界（广东 2020–2026 真题 3–11 项，中位 5、众数 5）。
2. 首项游离：后 n-1 项能套上简单规律，整体却套不上（首项只是鱼饵）。
3. 单层自洽且样本不足：只有"每项内部"的关系（如整数部分=小数两位之积），
   没有任何跨项规律，且给出的项数不到 5 项。

未识别的规律一律放行——认不出不等于有问题，不能像"项数必须≥6"那样误伤真题。
"""
from __future__ import annotations

import re
from fractions import Fraction

SEQ_MIN_TERMS = 3
SEQ_MAX_TERMS = 11
LOCAL_ONLY_MIN_TERMS = 5

_SPLIT = re.compile(r"[，,、]")
_FRAC = re.compile(r"\\frac\{(-?\d+)\}\{(-?\d+)\}")
_DEC = re.compile(r"-?\d+\.\d+")
_INT = re.compile(r"-?\d+")
_BLANK = re.compile(r"^[（(]\s*[）)]$")
_SKIP_MARKS = ("\\sqrt", "\\begin", "［图］", "[图]")


def parse_sequence(text):
    """把数列题干拆成项；认不出的返回 None（一律不拦）。"""
    stem = str(text or "").strip()
    if not stem or any(mark in stem for mark in _SKIP_MARKS):
        return None
    parts = [part.strip() for part in _SPLIT.split(stem) if part.strip()]
    if len(parts) < SEQ_MIN_TERMS:
        return None
    terms = []
    for part in parts:
        if _BLANK.match(part):
            terms.append({"kind": "blank"})
            continue
        clean = part.replace("$", "").replace(" ", "")
        if m := _FRAC.search(clean):
            num, den = int(m.group(1)), int(m.group(2))
            if den == 0:
                return None
            terms.append({"kind": "frac", "num": num, "den": den,
                          "v": Fraction(num, den), "raw": part})
        elif _DEC.fullmatch(clean):
            whole, frac = clean.split(".")
            if len(frac) != 2:
                return None
            digits = [int(ch) for ch in frac]
            terms.append({"kind": "dec", "int": int(whole), "d1": digits[0], "d2": digits[1],
                          "v": Fraction(int(clean.replace(".", "")), 100), "raw": part})
        elif _INT.fullmatch(clean):
            terms.append({"kind": "int", "v": Fraction(int(clean)), "raw": part})
        else:
            return None
    kinds = {t["kind"] for t in terms if t["kind"] != "blank"}
    if len(kinds) != 1:
        return None
    return terms


def _diffs(seq):
    return [b - a for a, b in zip(seq, seq[1:])]


def _rule(seq):
    """识别广东主路径上的简单规律，返回 (名称, 下一项) 或 None。"""
    n = len(seq)
    if n < 3 or any(v is None for v in seq):
        return None
    d = _diffs(seq)
    if len(set(d)) == 1:
        return ("一阶差", seq[-1] + d[-1])
    if n >= 4 and all(b - a == seq[0] for a, b in zip(seq[1:], seq[2:])):
        return ("首项作增量", seq[-1] + seq[0])
    if n >= 4:
        dd = _diffs(d)
        if len(set(dd)) == 1:
            return ("二阶差", seq[-1] + d[-1] + dd[-1])
    if n >= 5:
        dd = _diffs(d)
        ddd = _diffs(dd)
        if len(set(ddd)) == 1:
            return ("三阶差", seq[-1] + d[-1] + dd[-1] + ddd[-1])
    if all(a != 0 for a in seq[:-1]):
        ratios = {b / a for a, b in zip(seq, seq[1:])}
        if len(ratios) == 1:
            return ("等比", seq[-1] * ratios.pop())
    # 周期差至少要有两轮确认，否则 4 项就能"凑"出周期 2
    for period in (2, 3):
        if n >= 2 * period + 1 and all(d[i] == d[i - period] for i in range(period, len(d))):
            return (f"周期差{period}", seq[-1] + d[-period])
    if n >= 4:
        base = seq[1] - seq[0]
        if base != 0:
            p = (seq[2] - seq[1]) / base
            q = seq[1] - p * seq[0]
            if all(seq[i] == p * seq[i - 1] + q for i in range(2, n)):
                return ("线性递推", p * seq[-1] + q)
        offsets = {seq[i] - seq[i - 1] - seq[i - 2] for i in range(2, n)}
        if len(offsets) == 1:
            return ("和递推+常数", seq[-1] + seq[-2] + offsets.pop())
        sums = [seq[i - 1] + seq[i - 2] for i in range(2, n)]
        if all(s != 0 for s in sums):
            factors = {seq[i] / sums[i - 2] for i in range(2, n)}
            if len(factors) == 1:
                return ("和的倍数", (seq[-1] + seq[-2]) * factors.pop())
    return None


def _views(terms):
    """把同一组项拆成若干条"列"，任意一条列成立就算跨项规律成立。"""
    views = []
    given = [t for t in terms if t["kind"] != "blank"]
    first_blank = next((i for i, t in enumerate(terms) if t["kind"] == "blank"), len(terms))
    # 空位只在末尾时，前面的项仍是一段连续数列；空位夹在中间就无法按列对齐
    contiguous = all(t["kind"] == "blank" for t in terms[first_blank:])
    kinds = {t["kind"] for t in given}
    if contiguous and len(given) >= 3 and len(kinds) == 1:
        views.append(("整体", [t["v"] for t in given]))
        kind = kinds.pop()
        if kind == "dec":
            views.append(("整数部分", [Fraction(t["int"]) for t in given]))
            views.append(("小数部分", [Fraction(t["d1"] * 10 + t["d2"]) for t in given]))
            views.append(("十分位", [Fraction(t["d1"]) for t in given]))
            views.append(("百分位", [Fraction(t["d2"]) for t in given]))
        if kind == "frac":
            views.append(("分子", [Fraction(t["num"]) for t in given]))
            views.append(("分母", [Fraction(t["den"]) for t in given]))
            views.append(("分子减分母", [Fraction(t["num"] - t["den"]) for t in given]))
        if kind == "int" and all(abs(t["v"]) >= 10 for t in given):
            views.append(("数位和", [Fraction(sum(int(ch) for ch in str(abs(int(t["v"]))))) for t in given]))
    for label, offset in (("奇位", 0), ("偶位", 1)):
        picked = terms[offset::2]
        if len(picked) >= 3 and all(t["kind"] != "blank" for t in picked) and len({t["kind"] for t in picked}) == 1:
            views.append((label, [t["v"] for t in picked]))
    return views


def _rotation_rule(terms):
    """数位循环移位：相邻项互为同长数码串的轮换。"""
    if any(t["kind"] != "int" or t["v"] < 0 for t in terms):
        return None
    raws = [str(int(t["v"])) for t in terms]
    if len({len(r) for r in raws}) != 1 or len(raws[0]) < 3:
        return None
    for prev, cur in zip(raws, raws[1:]):
        if len(cur) != len(prev) or cur not in prev + prev:
            return None
    return ("数位循环", None)


def cross_rules(terms):
    found = []
    for name, seq in _views(terms):
        hit = _rule(seq)
        if hit:
            found.append(f"{name}:{hit[0]}")
    if _rotation_rule(terms):
        found.append("数位循环")
    return found


def local_invariant(terms):
    """每项内部自洽的关系（没有跨项递进，只能靠重复次数建立可信度）。"""
    if any(t["kind"] != "dec" for t in terms):
        return None
    hits = set()
    for t in terms:
        whole, d1, d2 = t["int"], t["d1"], t["d2"]
        pair = d1 * 10 + d2
        checks = {
            "整数=十分位×百分位": whole == d1 * d2,
            "整数=十分位+百分位": whole == d1 + d2,
            "整数=小数两位之差": whole == abs(d1 - d2),
            "整数=小数部分倍数": pair != 0 and whole % pair == 0 and whole // pair >= 2,
            "整数=小数部分数位和": whole == d1 + d2,
        }
        hits |= {name for name, ok in checks.items() if ok}
    # 同一个关系必须在所有项上同时成立
    survivors = {name for name in hits
                 if all({"整数=十分位×百分位": t["int"] == t["d1"] * t["d2"],
                         "整数=十分位+百分位": t["int"] == t["d1"] + t["d2"],
                         "整数=小数两位之差": t["int"] == abs(t["d1"] - t["d2"]),
                         "整数=小数部分倍数": (t["d1"] * 10 + t["d2"]) != 0 and
                                              t["int"] % (t["d1"] * 10 + t["d2"]) == 0 and
                                              t["int"] // (t["d1"] * 10 + t["d2"]) >= 2,
                         "整数=小数部分数位和": t["int"] == t["d1"] + t["d2"]}[name] for t in terms)}
    return sorted(survivors)[0] if survivors else None


def _detached(terms):
    """首项游离：后 n-1 项像样，整体不像样。"""
    vals = [t["v"] for t in terms if t["kind"] != "blank"]
    if len(vals) < 4:
        return None
    if _rule(vals) is not None:
        return None
    hit = _rule(vals[1:])
    return hit[0] if hit else None


def sequence_style_issues(question):
    """数量关系·数字推理 的形式闸门；非数推题返回空。"""
    tags = [str(tag) for tag in question.get("tags") or []]
    if str(question.get("sub_category") or "") != "数字推理" and not any(
            tag.startswith("数量关系-数字推理-") for tag in tags):
        return []
    stem = str(question.get("stem") or question.get("content") or "")
    terms = parse_sequence(stem)
    if not terms:
        return []
    given = [t for t in terms if t["kind"] != "blank"]
    first_blank = next((i for i, t in enumerate(terms) if t["kind"] == "blank"), len(terms))
    contiguous = all(t["kind"] == "blank" for t in terms[first_blank:])
    issues = []
    if not SEQ_MIN_TERMS <= len(given) <= SEQ_MAX_TERMS:
        issues.append(
            f"数推项数 {len(given)} 项，超出广东真题区间 {SEQ_MIN_TERMS}–{SEQ_MAX_TERMS} 项")
        return issues
    if contiguous and (name := _detached(given)):
        issues.append(
            f"首项游离：去掉首项后 {name} 成立、整体不成立，首项只是鱼饵；请让首项参与规律")
    cross = cross_rules(terms)
    if not cross:
        if (name := local_invariant(given)) and len(given) < LOCAL_ONLY_MIN_TERMS:
            issues.append(
                f"单层自洽且样本不足：只有「{name}」这一个项内关系，没有跨项规律，却只给了 {len(given)} 项；"
                f"这种题至少给 {LOCAL_ONLY_MIN_TERMS} 项，或补一条列间/组间规律")
    return issues


def audit_recent(days=3, db_path=None):
    """扫最近入库的数字推理题，返回 [(题目id, 题干, issues)]。

    出题闸门只在签发前拦一次；这个入口用于入库后复核（换了生成器、或闸门升级之前
    入库的旧题），命中即人工回炉，不要靠它自动删题。
    """
    import json
    import os
    import sqlite3
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    db = Path(db_path or os.environ.get("EXAM_DB") or root / "data" / "exam.db")
    since = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    conn = sqlite3.connect(db)
    rows = conn.execute(
        "SELECT id, content, tags, sub_category FROM questions "
        "WHERE created_at >= ? AND (sub_category = '数字推理' OR tags LIKE '%数量关系-数字推理-%') "
        "ORDER BY id", (since,)).fetchall()
    found = []
    for qid, content, tags, sub in rows:
        question = {"stem": content, "sub_category": sub or "数字推理", "tags": json.loads(tags or "[]")}
        issues = sequence_style_issues(question)
        if issues:
            found.append((qid, content, issues))
    return found


def main(argv=None):
    import argparse

    parser = argparse.ArgumentParser(description="数字推理形式复核")
    parser.add_argument("--days", type=int, default=3, help="回看最近几天入库的题")
    parser.add_argument("--db", default=None, help="默认 data/exam.db，可用 EXAM_DB 覆盖")
    args = parser.parse_args(argv)
    found = audit_recent(args.days, args.db)
    for qid, content, issues in found:
        print(f"[{qid}] {content}")
        for issue in issues:
            print(f"    - {issue}")
    print(f"共 {len(found)} 道命中")
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
