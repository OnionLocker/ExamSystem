#!/usr/bin/env python3
"""EXA-18. Import Guangdong 2025/2027 and the 2024/2026 data-analysis sections.

Run with tmp/figure-check-venv/bin/python and --dry-run first. The four original
PDFs determine layout and content. The older JSONs supply taxonomy and answers.
No existing row or image is replaced. Dry runs render only in memory.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path
from urllib.parse import unquote

import pymupdf

from promote_zhenti_references import (
    ROOT, DEFAULT_DB, category_of, make_external_id, stem_key, sub_category_of, tags_of,
)

DATA = ROOT / "data"
PUBLIC = ROOT / "public"
CALIBRATION = DATA / "manual-ziliao-calibration-20261113"
KEYS = "ABCD"
IMPORTER = "exa18-backfill"
# A different revision may put a figure or a printed answer in a different place.
PAPERS = {
    2024: "1a4f76d3015d1c15badb9a6936b6577f9ed0bfcb41fe360a2ba1bc59fd942cd3",
    2025: "32936fac98656ae2091a446810d6fc36966a4cb4e2535c2fcd0be51f81d61436",
    2026: "099a493d2329e6cc8fb756ce2f9ff7f6db88c37452bd95717a7e7bc21731e34d",
    2027: "0b55b363af91300c8768d4d80d2d3c5f4b1e392ec284a808cfee621e52d649f4",
}

# Coordinates are (one-based PDF page, left, top, right, bottom) in points.
# Each question gets all charts of its material, including those on other pages.
CHARTS = {
    2024: [
        [],
        [(14, 42, 315, 376, 503), (15, 42, 89, 417, 400)],
        [(16, 42, 137, 420, 260), (16, 42, 262, 397, 453)],
        [(18, 42, 89, 395, 294), (18, 42, 296, 395, 508)],
    ],
    2025: [
        [(13, 42, 141, 377, 355)],
        [],
        [(15, 42, 89, 379, 288), (15, 42, 290, 434, 470)],
        [(16, 42, 105, 405, 344), (16, 42, 346, 405, 595)],
    ],
    2026: [[], [], [(17, 42, 89, 419, 402)], [(18, 42, 168, 431, 394)]],
    2027: [
        [],
        [(22, 89, 350, 297, 538), (22, 89, 539, 297, 714), (23, 89, 89, 297, 265)],
        [(24, 89, 195, 425, 410), (24, 89, 411, 425, 628)],
        [(26, 89, 89, 421, 262)],
    ],
}
STEMS = {
    (2025, 34): (6, 42, 273, 176, 302),
    (2025, 35): (6, 42, 432, 322, 517),
    (2025, 41): (7, 42, 191, 434, 312),
    (2025, 66): (11, 42, 681, 434, 731),
    (2025, 67): (12, 42, 121, 152, 253),
    (2025, 68): (12, 42, 357, 300, 446),
    (2025, 69): (12, 42, 519, 220, 635),
    (2027, 34): (9, 67, 606, 373, 693),
    (2027, 35): (9, 67, 748, 226, 777),
    (2027, 50): (13, 66, 563, 403, 749),
    (2027, 66): (18, 66, 495, 314, 641),
    (2027, 67): (19, 66, 89, 403, 216),
    (2027, 68): (19, 66, 431, 287, 591),
    (2027, 69): (20, 66, 89, 403, 272),
    (2027, 70): (20, 66, 408, 347, 559),
}
# Composite diagrams. Split at cell borders, preserving the original A-D order.
# Each entry gives the stem, option top/bottom and five horizontal boundaries.
DIAGRAMS = {
    (2025, 46): ((7, 139, 622, 225, 687), 708, 747, [43, 110, 181, 253, 321]),
    (2025, 47): ((8, 43, 125, 385, 188), 195, 257, [107, 160, 212, 264, 318]),
    (2025, 48): ((8, 43, 321, 388, 384), 390, 452, [110, 163, 215, 268, 322]),
    (2025, 49): ((8, 43, 514, 401, 594), 605, 684, [78, 149, 218, 288, 359]),
    (2025, 50): ((9, 104, 90, 263, 149), 172, 230, [43, 105, 175, 250, 321]),
    (2027, 46): ((12, 69, 89, 401, 152), 155, 216, [125, 181, 235, 289, 346]),
    (2027, 47): ((12, 91, 314, 268, 488), 495, 559, [67, 124, 179, 233, 290]),
    (2027, 48): ((13, 78, 96, 393, 169), 176, 246, [110, 173, 232, 293, 356]),
    (2027, 49): ((13, 69, 381, 153, 449), 395, 439, [155, 212, 273, 334, 395]),
}
OPTIONS = {
    (2024, 84): [(17, 52.5, y, 266, y2) for y, y2 in
                 [(89, 203), (205, 320), (322, 437), (439, 553)]],
    (2025, 34): [(6, 52.5, y, 72, y + 27) for y in (304, 331, 358.5, 386)],
    (2025, 77): [None, (14, 52, 309, 254, 337), None, None],
    (2026, 80): [(16, 52.5, y, 151, y2) for y, y2 in
                 [(261, 361), (363, 461), (463, 562), (564, 662)]],
    (2027, 35): [(10, 78.5, y, 93, y2) for y, y2 in
                 [(89, 117), (117, 144), (144, 171.5), (171.5, 199)]],
    (2027, 67): [(19, 78.5, y, 129, y2) for y, y2 in
                 [(218, 248), (248, 277.5), (277.5, 307), (307, 337)]],
    (2027, 69): [(20, 79, y, 353, y + 19) for y in (276, 296, 316, 336)],
    (2027, 89): [(26, 79, 583, 336, 691), (27, 78.5, 89, 345, 186),
                 (27, 78.5, 187, 341, 292), (27, 79, 293, 339, 395)],
}
for key, (stem, top, bottom, edges) in DIAGRAMS.items():
    STEMS[key] = stem
    # Adjacent cells share a printed border. Include it in both crops.
    pad = 1.5 if key not in {(2025, 46), (2025, 50), (2027, 49)} else 0
    OPTIONS[key] = [(stem[0], a - pad, top, b + pad, bottom) for a, b in zip(edges, edges[1:])]

# 2027 paragraph starts, indexed by PDF page and baseline.
MATERIAL_STARTS = {(20, 699): 0, (22, 316): 1, (25, 426): 3}

# Only these two materials have no body text. Preserve the captions in content too.
CAPTIONS = {
    (2025, 1): "2022-2023年G省社会消费品零售额（单位：亿元）",
    (2027, 3): "2020-2025年全国港口码头泊位和万吨级及以上码头泊位数量\n"
               "2025年全国港口万吨级及以上码头各用途泊位数量占比",
}

# Literal transcriptions of embedded glyphs and tables checked against the crops.
# The rendered originals are also attached for the fractions and numeric grids.
NUMERIC = {
    (2025, 34): ("1/6，1/7，5/36，7/51，（ ）", ["1/17", "3/22", "3/44", "9/57"]),
    (2025, 35): ("（ ）\n5　5　2.5\n24　12　8\n54　18　13.5\n?　?　?", None),
    (2027, 34): ("2　5　4　3\n2　0　2　?\n4　1　16　27", None),
    (2027, 35): ("7/12，15/28，10/21，2/5，3/10，（ ）", ["1/6", "1/7", "1/8", "1/9"]),
}
NOTES = {
    (2024, 86): "题干原作“年均增率”，疑有漏字。",
    (2025, 51): "题干原作“精准的完成”，疑有用字误差。",
    (2025, 55): "设问原作“必需补充”，疑有用字误差。",
    (2025, 57): "题干用“退费率”，C项用“退货率”，两处原文有别。",
    (2025, 61): "题干原作“供应量上要取决于”，疑有笔误。",
    (2025, 77): "C项“人均生活用电量”与材料“全国人均用电量”口径可能有别。",
    (2025, 89): "题干原作“平均运送距离量”，疑有赘字。",
    (2027, 33): "原卷数列为“44，36，26，520，（ ）”，疑有回忆笔误，保留原题和原答案。",
    (2027, 64): "题干原作“不知疲卷”，且“倾听者”两侧引号不配对。",
    (2027, 65): "B项原文止于“道路上的燃油车都符合”，疑为省略。",
}
MATERIAL_NOTES = {
    (2024, 4): "材料原作“引入社会资本投资建数字乡村”，疑有漏字。",
    (2025, 2): "材料原作“清洁能源发电约3.8万亿千瓦”，发电量单位疑误。",
    (2025, 3): "材料原作“截至2023年来”，疑有笔误。",
    (2025, 4): "材料原作“成效显著旅客运输。”，疑有断句问题。",
}

# The 2027 paper has no structured taxonomy. Labels follow the existing GD rows.
LABELS_2027 = [
    (1, "政治理论", "新思想 新思想 广东省情 新思想 马克思主义 新思想 党史党建 新思想 新思想 马克思主义",
     "理想信念 亚太合作 长征 国际法治 矛盾分析法 文化主体性 全面从严治党 质量变革 高质量发展 实践与真理"),
    (11, "常识判断", "人文常识 政治 经济常识 广东省情 法律常识",
     "古语理解 政务服务 未来产业 广东方言 红树林保护"),
    (16, "言语理解与表达", "逻辑填空 " * 5, "成语辨析 成语辨析 混合填空 混合填空 成语辨析"),
    (21, "言语理解与表达", "片段阅读 片段阅读 片段阅读 片段阅读 细节判断 语句表达 片段阅读 细节判断 细节判断 语句表达",
     "主旨概括 文意理解 意图判断 主旨概括 细节判断 语句填空 标题填入 细节判断 细节判断 语句排序"),
    (31, "数量关系", "数字推理 " * 5, "差数列 多项填空 数字推理 数表 分数数列"),
    (36, "数量关系", "数学运算 " * 10, "方程 工程 经济利润 比例 最小公倍数 行程 排列组合 周期 平面几何 比赛积分"),
    (46, "判断推理", "图形推理 " * 5, "图形规律 九宫格 图形规律 折叠与拼合 三视图"),
    (51, "判断推理", "逻辑判断 " * 15,
     "翻译推理 原因解释 翻译推理 原因解释 加强 原因解释 论证结构相似 前提假设 削弱 论证结构相似 真假推理 前提假设 削弱 前提假设 论证结构相似"),
    (66, "判断推理", "科学推理 " * 5, "力学 密度测量 化学 生物 地理"),
    (71, "资料分析", "简单计算与查找 简单计算与查找 比重 比重 综合分析",
     "文字细节定位 细节比对 现期比重计算 现期比重计算 基期量判断"),
    (76, "资料分析", "比重 比重 增长量 平均数 综合分析",
     "部分量计算 部分量计算 增长量计算 平均数比较 综合分析"),
    (81, "资料分析", "增长量 比重 简单计算与查找 简单计算与查找 综合分析",
     "增长量计算 两期比重差值计算 差值计算 查找与计数 综合分析"),
    (86, "资料分析", "增长量 比重 基期量 增长率 综合分析",
     "月均增长量 两期比重差值计算 基期日均量 环比增速与趋势图 综合分析"),
]


def classify(n, question):
    if question:
        category = category_of(question["module"])
        subtype = question["subtype"]
        sub = sub_category_of(question["module"], subtype)
        if category == "资料分析" and sub in ("细节判断", "简单计算", "简单加减"):
            sub = "简单计算与查找"
        return category, sub, tags_of(category, subtype, question["knowledge_points"])
    for start, category, subs, points in reversed(LABELS_2027):
        if start <= n:
            sub = subs.split()[n - start]
            point = points.split()[n - start]
            subtype = f"{category}-{sub}" if n <= 15 or n >= 71 else sub
            return category, sub, tags_of(category, subtype, [point])
    raise ValueError(n)


def lines(pdf):
    """Group baselines before sorting left to right. PDF storage order is unreliable."""
    for page in pdf:
        items = []
        for block in page.get_text("dict", flags=pymupdf.TEXTFLAGS_TEXT)["blocks"]:
            for line in block["lines"]:
                x, y = line["bbox"][:2]
                s = "".join(span["text"] for span in line["spans"])
                if 85 <= y < 781 and s.strip():
                    items.append((y, x, s))
        group = []
        for y, x, s in sorted(items):
            if group and y - group[0][0] > 3:
                for yy, xx, t in sorted(group, key=lambda item: item[1]):
                    yield page.number + 1, xx, yy, t
                group = []
            group.append((y, x, s))
        for yy, xx, t in sorted(group, key=lambda item: item[1]):
            yield page.number + 1, xx, yy, t


def printed_answers(layout):
    """Require one printed key strictly between successive question markers."""
    answers = {}
    pending = None
    for page, x, y, s in layout:
        if x < 67 and re.fullmatch(r"\d+\.", s.strip()):
            if pending or int(s.strip()[:-1]) != len(answers) + 1:
                raise ValueError(f"Unexpected question number on p{page} y={y}: {s}")
            pending = int(s.strip()[:-1])
        elif match := re.fullmatch(r"正确答案：([A-D]+)", re.sub(r"\s+", "", s)):
            if not pending:
                raise ValueError(f"Unpaired answer on p{page} y={y}")
            answers[pending] = match[1]
            pending = None
    if pending or len(answers) != 90:
        raise ValueError(f"Expected 90 printed answer pairs, got {len(answers)}")
    return answers


def split_paper(year, layout):
    questions, materials = {}, [[] for _ in range(4)]
    current = None
    material = None
    for page, x, y, raw in layout:
        s = raw.strip()
        if re.match(r"^[一二三四五六七]\.\s", s) or s.startswith(("正确答案：", "你的答案：")):
            current = None
            continue
        if x < 67 and re.fullmatch(r"\d+\.", s):
            n = int(s[:-1])
            current = questions[n] = []
            material = None
            continue
        if year != 2027 and x > 270 and re.fullmatch(r"（[一二三四]）", s):
            material = "一二三四".index(s[1])
            current = materials[material]
            continue
        # 2027 has no printed material numbers. The third material is all charts.
        if year == 2027 and (page, round(y)) in MATERIAL_STARTS:
            material = MATERIAL_STARTS[page, round(y)]
            current = materials[material]
        if current is None:
            continue
        if material is not None:
            if current and (raw[0].isspace() or (year == 2027 and x >= 89)):
                current.append("\n")
            current.append(s)
        else:
            # Preserve leading blanks in sentence completion (notably 2027 Q26).
            current.append(re.sub(r"\s{6,}", lambda m: "_" * len(m[0]), raw).strip())
    if list(questions) != list(range(1, 91)):
        raise ValueError(f"{year}: missing or unordered question numbers")
    text = ["".join(parts) for parts in materials]
    for i, paragraph in enumerate(text):
        caption = CAPTIONS.get((year, i + 1))
        if bool(paragraph) == bool(caption):
            raise ValueError(f"{year} material {i + 1}: unexpected text coverage")
        text[i] = paragraph or caption
    return questions, text


def read_question(key, parts):
    stem, options = [], {}
    target = stem
    for s in parts:
        if match := re.match(r"^([A-D])\.(.*)$", s):
            letter, s = match.groups()
            if letter in options:
                raise ValueError(f"{key}: repeated option {letter}")
            target = options[letter] = []
        if target is stem and stem and re.match(
            r"^(?:[①-⑨]|[甲乙丙]：|结果公布后|(?:依次)?填入画横线|以下句子填入|这段文字|上述文段|"
            r"根据(?:上述|以上|这段|文段)|由此可以|(?:下列|以下)选项|要使上述|如果以下|上述论证)", s
        ):
            stem.append("\n")
        target.append(s)
    text = "".join(stem).strip()
    choices = {k: "".join(v).strip() for k, v in options.items()}
    if key in NUMERIC:
        text, fractions = NUMERIC[key]
        if fractions:
            choices = dict(zip(KEYS, fractions))
    elif key == (2025, 77):
        choices["B"] = "2023年我国已有超过1/2的人口用上了天然气"
    elif key == (2025, 69):
        text = text.replace("如图所示，是", "如图所示，R₁是").replace("随着温度", "随着R₁温度")
        choices["A"] = "通过电阻R₂的电流变小"
    elif key == (2027, 67):
        text = text.replace("密度为，", "密度为ρ，").replace("分别为、、、", "分别为V₁、V₂、V₃、V₄")
        choices = dict(zip(KEYS, ["ρ(V₃−V₂)/(V₄−V₁)", "ρ(V₃−V₁)/(V₄−V₁)",
                                  "ρ(V₃−V₂)/(V₄−V₂)", "ρ(V₃−V₁)/(V₄−V₂)"]))
    elif key == (2027, 69):
        for k, power in zip(KEYS, ["⁻¹⁰", "⁻⁴", "⁻¹", "⁻⁴"]):
            choices[k] = choices[k].replace("浓度为的", f"浓度为10{power}mol·L⁻¹的")
    return text, choices


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def render(pdf, rect):
    page, *bounds = rect
    clip = pymupdf.Rect(bounds)
    if not pdf[page - 1].rect.contains(clip) or clip.is_empty:
        raise ValueError(f"Invalid crop {rect}")
    scale = 4 if clip.width < 130 else 3
    pix = pdf[page - 1].get_pixmap(clip=clip, matrix=pymupdf.Matrix(scale, scale))
    if pix.is_unicolor:
        raise ValueError(f"Blank crop {rect}")
    return pix.tobytes("png")


def make_row(year, title, n, parts, metadata, answer, materials, crop):
    key = (year, n)
    ident = make_external_id(title, n)
    text, choices = read_question(key, parts)
    category, sub, tags = classify(n, metadata)
    if not category or not sub or not text or re.search(r"题干缺失|正确答案：|你的答案：", text):
        raise ValueError("Incomplete text or taxonomy")
    if not re.fullmatch(r"[A-D]+", answer) or answer != "".join(sorted(set(answer))):
        raise ValueError("Invalid answer")
    kind = "multi" if len(answer) > 1 else "single"
    if n <= 4:
        if "判断题" not in text or choices or answer not in ("A", "B"):
            raise ValueError("Inconsistent judge question")
        kind = "judge"
        answer = {"A": "T", "B": "F"}[answer]
    elif "".join(choices) != KEYS or ("多选题" in text) != (kind == "multi"):
        raise ValueError(f"Incomplete options or inconsistent type: {list(choices)}")

    files = {}

    def attach(name, box):
        path = f"/q-images/references/{ident}/{name}.png"
        files[path] = crop(box)
        return path

    images = []
    if n >= 71:
        m = (n - 71) // 5
        images = [attach(f"material-{i}", box) for i, box in enumerate(CHARTS[year][m], 1)]
        if not materials[m] and not images:
            raise ValueError("Missing material")
        heading = f"【材料{'一二三四'[m]}】"
        text = (heading + "\n" + materials[m]).rstrip() + "\n\n" + text
        if (year, m + 1) in MATERIAL_NOTES:
            tags.append("recall_note:" + MATERIAL_NOTES[year, m + 1])
    elif key in STEMS:
        images.append(attach("stem", STEMS[key]))
    if key in NOTES:
        tags.append("recall_note:" + NOTES[key])

    options = []
    for i, (letter, value) in enumerate(choices.items()):
        box = OPTIONS[key][i] if key in OPTIONS else None
        paths = [attach(f"option-{letter}", box)] if box else []
        if not value and not paths:
            raise ValueError(f"Missing option {letter}")
        options.append({"key": letter, "text": value, "images": paths})
    if (metadata.get("has_figure") or re.search("如图|下图|下表(?!述)|图示|所给图形", text)) and not files:
        raise ValueError("Missing figure")
    return {
        "external_id": ident, "category": category, "sub_category": sub,
        "question_type": kind, "content": text, "stem_images": encode(images),
        "options": encode(options), "correct_answer": answer, "explanation": "",
        "explanation_images": "[]", "difficulty": 3, "tags": encode(tags),
        "source": f"{title}第{n}题", "year": year, "region": "广东",
        "source_url": None, "imported_by": IMPORTER,
    }, files


def candidates(skipped):
    for year, sha in PAPERS.items():
        title = f"{year}年广东省公务员录用考试《行测》题（网友回忆版）"
        path = DATA / "uploads" / "真题" / "省考" / f"{title}.pdf"
        if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
            raise ValueError(f"{year}: unrecognized PDF, refusing to use saved crop coordinates")
        metadata, calibrated = {}, {}
        if year != 2027:
            doc = json.loads((DATA / "zhenti" / f"{title}.json").read_text(encoding="utf-8"))
            metadata = {q["number"]: q for q in doc["questions"] if q["number"] is not None}
            check = json.loads((CALIBRATION / f"{year}.json").read_text(encoding="utf-8"))
            calibrated = {q["id"]: q["answer"][0] for q in check["questions"]}
            if doc["title"] != title or check["source"]["sha256"] != sha:
                raise ValueError(f"{year}: metadata source mismatch")
            with pymupdf.open(ROOT / doc["answer_source"]) as keys:
                answers = printed_answers(lines(keys))
        with pymupdf.open(path) as pdf:
            layout = list(lines(pdf))
            if year == 2027:
                answers = printed_answers(layout)
            questions, materials = split_paper(year, layout)
            cached = {}

            def crop(box):
                if box not in cached:
                    cached[box] = render(pdf, box)
                return cached[box]

            for n in range(1 if year in (2025, 2027) else 71, 91):
                label = f"{year}-Q{n}"
                question = metadata.get(n, {})
                answer = answers[n]
                if year != 2027 and (question.get("correct_answer") != answer or
                                     (n >= 71 and calibrated.get(label) != answer)):
                    skipped[label] = "Missing or conflicting JSON/PDF answer"
                    continue
                try:
                    yield make_row(year, title, n, questions[n], question, answer, materials, crop)
                except ValueError as exc:
                    skipped[label] = str(exc)


def signatures(row, public, images):
    # A shared prompt like “下列选项中最符合所给图形规律的是” does not
    # identify the figures. Keep identifying text, including material where given.
    content = re.sub(r"\s+|_+", "", stem_key(row["content"]))
    if row["sub_category"] == "图形推理":
        hashes = []
        for path in json.loads(row["stem_images"] or "[]"):
            if path in images:
                data = images[path]
            else:
                local = (public / unquote(path).lstrip("/")).resolve()
                if not local.is_relative_to(public / "q-images") or not local.is_file():
                    continue
                data = local.read_bytes()
            hashes.append(hashlib.sha256(data).digest())
        return {(content, tuple(hashes))}
    keys = {content} if content else set()
    if row["category"] == "资料分析" and "\n\n" in row["content"]:
        prompt = re.sub(r"\s+", "", row["content"].rsplit("\n\n", 1)[-1])
        if len(prompt) >= 25:
            keys.add(prompt)
    return keys


def plan(conn, rows, skipped, public=PUBLIC):
    ids, sources, stems = set(), set(), set()

    def remember(row, keys):
        ids.add(row["external_id"])
        sources.add(row["source"])
        stems.update(keys)

    for row in conn.execute("SELECT external_id, source, content, category, sub_category, stem_images FROM reference_questions"):
        remember(row, signatures(row, public, {}))
    keep, files = [], {}
    for row, images in rows:
        label = f"{row['year']}-Q{row['external_id'].rsplit('-Q', 1)[1]}"
        if row["external_id"] in ids:
            skipped[label] = "Existing external_id"
        elif row["source"] in sources:
            skipped[label] = "Existing source (same paper and number)"
        elif (keys := signatures(row, public, images)) & stems:
            skipped[label] = "Existing stem signature"
        else:
            keep.append(row)
            files.update(images)
            remember(row, keys)
    return keep, files


INSERT = """
INSERT INTO reference_questions (
    external_id, category, sub_category, question_type, content, stem_images, options,
    correct_answer, explanation, explanation_images, difficulty, tags, source, year,
    region, source_url, imported_by
) VALUES (
    :external_id, :category, :sub_category, :question_type, :content, :stem_images, :options,
    :correct_answer, :explanation, :explanation_images, :difficulty, :tags, :source, :year,
    :region, :source_url, :imported_by
)
"""


def authorize(action, table, column, db, trigger):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION,
                  sqlite3.SQLITE_TRANSACTION):
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_INSERT and table == "reference_questions" and db == "main" and not trigger:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def counts(conn):
    return Counter({tuple(r[:4]): r[4] for r in conn.execute("""
        SELECT year, region, category, sub_category, count(*) FROM reference_questions
        GROUP BY year, region, category, sub_category ORDER BY 1, 2, 3, 4
    """)})


def run(db_path, public, dry_run):
    skipped = {}
    rows = list(candidates(skipped))
    mode = "ro" if dry_run else "rw"
    with closing(sqlite3.connect(f"{db_path.as_uri()}?mode={mode}", uri=True, timeout=30)) as conn:
        conn.row_factory = sqlite3.Row
        conn.set_authorizer(authorize)
        with conn:
            conn.execute("BEGIN" if dry_run else "BEGIN IMMEDIATE")
            before = counts(conn)
            q_count = conn.execute("SELECT count(*) FROM questions").fetchone()[0]
            if q_count != 9022:
                raise ValueError(f"Unexpected questions count: {q_count}")
            keep, files = plan(conn, rows, skipped, public)
            delta = Counter((r["year"], r["region"], r["category"], r["sub_category"]) for r in keep)
            for url, png in files.items():
                path = public / url.lstrip("/")
                if not dry_run and not path.exists():
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("xb") as f:
                        f.write(png)
                if (not dry_run or path.exists()) and path.read_bytes() != png:
                    raise ValueError(f"Image mismatch: {path}")
            if not dry_run and keep:
                conn.executemany(INSERT, keep)
                if conn.total_changes != len(keep):
                    raise ValueError("Unexpected number of changes")
            after = counts(conn)
            if after != (before if dry_run else before + delta):
                raise ValueError("Unexpected reference totals")
            if conn.execute("SELECT count(*) FROM questions").fetchone()[0] != q_count:
                raise ValueError("Questions count changed")

    print(f"Mode={'dry-run' if dry_run else 'apply'} candidates={len(keep) + len(skipped)} "
          f"planned={len(keep)} inserted={0 if dry_run else len(keep)} skipped={len(skipped)} "
          f"images={len(files)} questions={q_count} reference_questions={sum(before.values())}->{sum(after.values())}")
    print("year\tcategory\tsub_category\tplanned\tinserted")
    for (year, _, cat, sub), num in sorted(delta.items()):
        print(year, cat, sub, num, 0 if dry_run else num, sep="\t")
    for label, reason in skipped.items():
        print("SKIP", label, reason, sep="\t")
    for row in keep:
        for tag in json.loads(row["tags"]):
            if tag.startswith("recall_note:"):
                print("NOTE", row["source"], tag, sep="\t")
    if not dry_run and keep:
        print("year\tregion\tcategory\tsub_category\tbefore\tafter\tdelta")
        for k in sorted(before.keys() | after.keys(), key=lambda t: tuple(str(x or "") for x in t)):
            print(*k, before[k], after[k], after[k] - before[k], sep="\t")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    run(DEFAULT_DB, PUBLIC, parser.parse_args().dry_run)
