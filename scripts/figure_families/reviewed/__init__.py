"""已审核的开放图推。编译期登记题图和读图器，不运行题包提供的代码。"""

import hashlib
import json
from pathlib import Path

from ..core import LETTERS, raster_ok, rasterize

ROOT = Path(__file__).resolve().parent
VERSION = "reviewed-1"
PARTS = ("question", "solution")


def sha(value):
    return hashlib.sha256(
        value.encode() if isinstance(value, str) else value
    ).hexdigest()


def fingerprint(row):
    return sha(
        json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    )


def load_catalog():
    body = (ROOT / "catalog.json").read_bytes()
    if sha(body) != (ROOT / "catalog.sha256").read_text().strip():
        raise ValueError("审定题册摘要不符，请复核版本")
    items = json.loads(body)
    index = {row["id"]: row for row in items}
    if (
        not index
        or len(index) != len(items)
        or len({r["png"] for r in items}) != len(items)
    ):
        raise ValueError("审定题册为空或有重复的编号、题图")
    return index


def readback(item, svg):
    # 仅允许仓库中显式登记的读图器。任何包和批次均不能指定代码路径。
    if item["reader"] == "plane2":
        from .plane2 import judge

        return judge(item["id"], svg)
    if item["reader"] == "p":
        from .set_p import readback as judge
    elif item["reader"] == "q":
        from .set_q import readback as judge
    elif item["reader"] == "s":
        from .set_s import readback as judge
    elif item["reader"] == "t":
        from .set_t import readback as judge
    elif item["reader"] == "u":
        from .set_u import readback as judge
    else:
        raise ValueError("没有注册该图形的复算器")
    return judge(svg)


def examine(item, svg, png):
    if not __debug__:
        raise ValueError("审定图推需要开启 Python 断言")
    if sha(png) != item["png"] or not raster_ok(png):
        raise ValueError("题图与盲解图不一致或画幅异常，请核对 Cairo 和中文字体")
    answer = item["answer"]
    if answer not in list(LETTERS):
        raise ValueError("缺少有效选项")
    reviews = item["reviews"]
    if len({r["reader"] for r in reviews}) < 2 or any(
        r["choice"] != answer or r["png"] != item["png"] or not r["reason"].strip()
        for r in reviews
    ):
        raise ValueError("两份独立盲解须对应本版题图和答案")
    verdict = readback(item, svg)
    if verdict["matches"] != [answer] or not verdict.get("evidence"):
        raise ValueError("成图复算未唯一命中设计答案")
    return verdict


def question(row, family, qid, source):
    from ..audit import part_paths

    return {
        "external_id": qid,
        "category": family.CATEGORY,
        "sub_category": family.SUB_CATEGORY,
        "tags": [family.TAG],
        "question_type": "single",
        "stem": row["stem"],
        "stem_images": [part_paths(qid, "question")[1]],
        "options": [{"key": k, "text": k} for k in LETTERS],
        "answer": row["answer"],
        "explanation": row["analysis"],
        "explanation_images": [part_paths(qid, "solution")[1]],
        "difficulty": row["difficulty"],
        "source": source,
        "figure": {
            "family": row["family"],
            "version": VERSION,
            "reviewed_id": row["id"],
            "digest": fingerprint(row),
            "parts": list(PARTS),
        },
    }


def audit(batch_dir, q, family, catalog):
    """对最终落盘的题图重新判题，同时锁定题面、选项、图解、结论和证据。"""
    from ..audit import part_paths

    qid = q["external_id"]
    row = catalog.get(q["figure"].get("reviewed_id"))
    if (
        not row
        or row["family"] != family.NAME
        or q != question(row, family, qid, q.get("source"))
    ):
        return [f"{qid}：题目和审定稿不一致"]
    for part in PARTS:
        vs, ps = part_paths(qid, part)
        svg = (batch_dir / vs).read_text(encoding="utf-8")
        png = (batch_dir / ps).read_bytes()
        if svg != row[part] or rasterize(svg) != png or not raster_ok(png):
            return [f"{qid}：{part} 图不符"]
        if part == "question":
            examine(row, svg, png)
    return []


def build(slots, batch_id, batch_dir, source, progress):
    from .. import families
    from ..audit import part_paths

    registry, catalog = families(), load_catalog()
    for name in ("images", "figures"):
        (batch_dir / name).mkdir(parents=True, exist_ok=True)
    questions, results = [], []
    for i, slot in enumerate(slots, 1):
        row = catalog[slot["reviewed_id"]]
        if fingerprint(row) != slot["digest"]:
            raise ValueError("出题计划生成后审定稿发生变化")
        qid = f"{batch_id}-{i:02d}"
        q = question(row, registry[slot["family"]], qid, source)
        for part in PARTS:
            vs, ps = part_paths(qid, part)
            png = rasterize(row[part])
            if part == "question":
                verdict = examine(row, row[part], png)
            (batch_dir / vs).write_text(row[part], encoding="utf-8")
            (batch_dir / ps).write_bytes(png)
        questions.append(q)
        results.append(
            {
                "question_id": qid,
                "family": row["family"],
                "family_version": VERSION,
                "reviewed_id": row["id"],
                "correct": verdict["matches"],
                "issues": [],
                "proof": verdict["evidence"],
                "reviews": row["reviews"],
                "rejected_drafts": [],
            }
        )
        progress(
            stage="读图复算",
            detail=f"第 {i}/{len(slots)} 题",
            passed=i,
            progress=5 + int(80 * i / len(slots)),
        )
    return questions, results
