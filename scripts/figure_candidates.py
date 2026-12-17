"""开放命题的送审与候选题册编制。仅在新目录生成文件，不改审定题册、题库或学情。"""

import argparse
import json
import random
import re
from pathlib import Path
from xml.etree import ElementTree as ET

from figure_families import families
from figure_families.core import LETTERS, raster_ok, rasterize
from figure_families.reviewed import examine, fingerprint, load_catalog, readback, sha
from figure_inventory import compare

REQUIRED = [
    "id",
    "scope",
    "family",
    "principle",
    "stem",
    "analysis",
    "step",
    "method",
    "carrier",
    "layout",
    "reader",
]
SHAPES = {"svg", "g", "text", "rect", "circle", "line", "polyline", "polygon"}
ATTRS = {
    "width",
    "height",
    "viewBox",
    "fill",
    "stroke",
    "stroke-width",
    "stroke-dasharray",
    "stroke-linejoin",
    "stroke-linecap",
    "r",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "transform",
    "points",
    "font-family",
    "font-size",
    "font-weight",
    "text-anchor",
    "data-cell",
    "data-id",
    "data-mark",
    "data-part",
    "data-step",
    "data-view",
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def load(file):
    return json.loads(file.read_text(encoding="utf-8"))


def write(file, data):
    with file.open("x", encoding="utf-8") as dest:
        json.dump(data, dest, ensure_ascii=False, indent=2)
        dest.write("\n")


def artwork(svg):
    """投稿只允许 core.Svg 使用的静态图元和纯色，禁止引用外部资源。"""
    check(
        isinstance(svg, str)
        and 0 < len(svg) < 1_000_000
        and "<!" not in svg
        and "<?" not in svg,
        "不是静态 SVG",
    )
    root = ET.fromstring(svg)
    check(
        root.tag == "{http://www.w3.org/2000/svg}svg"
        and 0 < float(root.get("width", "0")) <= 1600
        and 0 < float(root.get("height", "0")) <= 1600,
        "画布尺寸无效",
    )
    for node in root.iter():
        tag = node.tag.removeprefix("{http://www.w3.org/2000/svg}")
        check(tag in SHAPES and (node is root or tag != "svg"), "未支持该图元")
        for k, v in node.attrib.items():
            check(k in ATTRS, "未支持的属性 " + k)
            if k == "transform":
                number = r"-?\d+(?:\.\d+)?"
                check(
                    tag == "g"
                    and re.fullmatch(rf"translate\(\s*{number}[ ,]+{number}\s*\)", v),
                    "读图器只支持在分组上平移一次",
                )
            if k in ("fill", "stroke"):
                check(
                    re.fullmatch(
                        r"#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?|none|white|black", v
                    ),
                    "只允许纯色",
                )
    png = rasterize(svg)
    check(raster_ok(png), "图面为空、越界或分辨率不足")
    return png


def prepare(rows, bank):
    check(__debug__, "编制审定题需开启断言")
    matches = compare(bank.values(), rows)
    images = {}
    seen = {q["png"] for q in bank.values()}
    registry = families()
    for r in rows:
        check(
            all(isinstance(r.get(k), str) and r[k].strip() for k in REQUIRED),
            "投稿字段缺失",
        )
        key = r["id"]
        check(re.fullmatch("[a-z0-9][a-z0-9_-]{0,63}", key), "题号无效")
        check(
            not {"reviews", "approval"}.intersection(r)
            and r["family"] in registry
            and r.get("difficulty") in (2, 3),
            "稿件含自审记录或题型、难度不支持",
        )
        scope = "space" if "-空间类-" in registry[r["family"]].TAG else "plane"
        check(
            scope == r["scope"] and r.get("answer") in list(LETTERS),
            key + " 范围或答案无效",
        )
        png = artwork(r["question"])
        art = artwork(r["solution"])
        checksum = sha(png)
        check(
            png != art and checksum not in seen and r.get("png", checksum) == checksum,
            key + " 题图重复、图解相同或摘要不符",
        )
        seen.add(checksum)
        r["png"] = checksum
        verdict = readback(r, r["question"])
        check(
            verdict.get("matches") == [r["answer"]] and verdict.get("evidence"),
            key + " 图上复算未唯一通过",
        )
        images[key] = png
    return images, matches


def freeze(source, dest):
    rows = load(source)
    images, matches = prepare(rows, load_catalog())
    dest.mkdir(parents=True, exist_ok=False)
    write(dest / "private.json", rows)
    write(dest / "overlap.json", matches)
    orders = {}
    for name in ("one", "two"):
        folder = dest / name
        folder.mkdir()
        order = sorted(images)
        random.Random(fingerprint(rows) + name).shuffle(order)
        orders[name] = {f"{i:03}": key for i, key in enumerate(order, 1)}
        for code, key in orders[name].items():
            (folder / (code + ".png")).write_bytes(images[key])
    write(dest / "orders.json", orders)
    (dest / "frozen.sha256").write_text(fingerprint([rows, orders]) + "\n")
    return len(rows)


def assemble(folder, dest):
    """两位独立读者逐图写理由。审查者明列准入题号，任何分歧禁止该题自动放行。"""
    bank = load_catalog()
    draft = load(folder / "private.json")
    maps = load(folder / "orders.json")
    check(
        fingerprint([draft, maps]) == (folder / "frozen.sha256").read_text().strip(),
        "盲解后稿件或顺序已改变",
    )
    images, _ = prepare(draft, bank)
    rows = {r["id"]: r for r in draft}
    accept = load(folder / "approved.json")
    check(
        isinstance(accept, dict)
        and accept
        and set(accept) <= set(rows)
        and all(isinstance(v, str) and v.strip() for v in accept.values()),
        "请逐题写明审查决定和理由",
    )
    voters = set()
    for name in ("one", "two"):
        audit = load(folder / (name + ".json"))
        reader = audit["reader"].strip()
        check(reader and reader not in voters, "必须分别独立盲解")
        voters.add(reader)
        reports = {r["id"]: r for r in audit["votes"]}
        check(
            set(reports) == set(maps[name]) and len(reports) == len(audit["votes"]),
            "盲解缺题或重复",
        )
        for code, key in maps[name].items():
            check(
                (folder / name / (code + ".png")).read_bytes() == images[key],
                "盲解图片已变化",
            )
            if key not in accept:
                continue
            v = reports[code]
            check(
                v["confidence"] in ("高", "中") and not v["issue"].strip(),
                key + " 尚有疑义，请另作修订与盲解",
            )
            rows[key].setdefault("reviews", []).append(
                {
                    "reader": reader,
                    "choice": v["choice"],
                    "reason": v["reason"],
                    "confidence": v["confidence"],
                    "issue": v["issue"],
                    "png": sha(images[key]),
                }
            )
    for key in accept:
        row = rows[key]
        row["approval"] = {
            "reason": accept[key],
            "draft_sha256": fingerprint(
                {k: v for k, v in row.items() if k != "reviews"}
            ),
        }
        examine(row, row["question"], images[key])
        bank[key] = row
    dest.mkdir(parents=True, exist_ok=False)
    file = dest / "catalog.json"
    write(file, list(bank.values()))
    (dest / "catalog.sha256").write_text(sha(file.read_bytes()) + "\n")
    return len(accept)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["freeze", "assemble"])
    parser.add_argument("source", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    count = (freeze if args.action == "freeze" else assemble)(args.source, args.dest)
    print(
        json.dumps(
            {
                "status": args.action,
                "count": count,
                "published": False,
                "destination": str(args.dest),
            },
            ensure_ascii=False,
        )
    )
