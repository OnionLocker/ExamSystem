"""只读合并现有考法、图推能力和真题观察。新增观察不能自行声明生成能力。"""
from __future__ import annotations

import ast
import hashlib
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REFS = Path(__file__).resolve().parents[1] / "references"
PAPERS = ROOT / "data" / "uploads" / "真题"
sys.path.insert(0, str(ROOT / "scripts"))

import kaofa_variants
from fenbi_taxonomy import LEGACY_TO_FENBI, fenbi_l3_tags
from figure_families import _MODULES

FIGURE = "判断推理-图形推理"
SCIENCE = "科学推理"
SOURCES = {"gd": 1.0, "national": .85, "province": .7, "institution": .5}


@dataclass
class Method:
    key: str
    tag: str
    name: str
    ask: str
    route: str
    weight: int = 3
    candidate: bool = False
    level: int | None = None
    evidence: list[dict] = field(default_factory=list)

    @property
    def module(self):
        if self.tag.startswith((SCIENCE + "-", "判断推理-科学推理-")):
            return SCIENCE
        return self.tag.split("-", 1)[0]


def base_methods():
    methods = {}
    for tag, entry in kaofa_variants.load_catalog().items():
        # 只暴露已有文字及资料入口。科学、图推即使误写入旧变式表也不能走文字路线。
        if not tag.startswith(("判断推理-逻辑判断-", "数量关系-", "言语理解与表达-", "资料分析-")):
            continue
        route = "material" if tag.startswith("资料分析-") else "text"
        for v in entry["variants"]:
            key = f"{tag}#{v['id']}"
            methods[key] = Method(key, tag, v["name"], v["ask"], route, v["weight"], level=v.get("level"))

    policy = json.loads((REFS / "gd-figure-two-tier.json").read_text(encoding="utf-8"))
    for name in _MODULES:
        if name not in policy["families"]:
            continue
        # 目录查询只读常量，机器没装 Cairo、NumPy 也能检索原卷。
        path = ROOT / "scripts" / "figure_families" / f"{name}.py"
        meta = {n.targets[0].id: ast.literal_eval(n.value)
                for n in ast.parse(path.read_text(encoding="utf-8")).body
                if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)
                and n.targets[0].id in ("TAG", "NAME", "TITLE", "DEFINITION")}
        if meta["NAME"] != name or not meta["TAG"].startswith(FIGURE + "-"):
            raise ValueError(f"程序族与图推准入表不一致：{name}")
        key = "figure:" + name
        limit = policy["families"][name].get("limit", "")
        methods[key] = Method(key, meta["TAG"], meta["TITLE"], meta["DEFINITION"] + limit, "figure")
    return methods


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def fields(row, required, optional=()):
    require(isinstance(row, dict), "证据记录须为对象")
    missing = set(required) - row.keys()
    extra = row.keys() - set(required) - set(optional)
    require(not missing and not extra, f"证据字段不匹配，缺少 {sorted(missing)}，多余 {sorted(extra)}")


def nonempty(s):
    return isinstance(s, str) and s.strip() == s and bool(s)


def pdf_path(folder, rel):
    require(nonempty(rel) and rel.lower().endswith(".pdf") and not Path(rel).is_absolute(), "须用真题目录下的相对 PDF 路径")
    path = (folder / rel).resolve()
    require(path.is_relative_to(folder.resolve()), "PDF 路径越界")
    return path


def digest(path):
    with path.open("rb") as stream:
        sha = hashlib.sha256()
        for chunk in iter(lambda: stream.read(256 * 1024), b""):
            sha.update(chunk)
        return sha.hexdigest()


def scan_pdf(path):
    """只定位题号。图像跨页、重复题号、空白文本层须看原卷，不猜考法。"""
    import pymupdf
    anchors = {}
    with pymupdf.open(path) as doc:
        for page in doc:
            numbers = re.findall(r"(?m)^[ \t]*(\d{1,3})[.、．](?!\d)", page.get_text())
            for q in set(map(int, numbers)):
                anchors.setdefault(q, []).append(page.number + 1)
        return len(doc), anchors


def draft_paper(pdf, paper_id, source, year, questions, *, folder=PAPERS):
    path = pdf_path(folder, pdf)
    require(nonempty(paper_id) and source in SOURCES and 1990 <= year <= 2100, "卷号、来源或年份无效")
    require(len(set(questions)) == len(questions) and min(questions) > 0, "请指定不重复的正整数题号")
    _, anchors = scan_pdf(path)
    items = [{"q": q, "pages": anchors.get(q, []), "method": "", "note": ""} for q in questions]
    return {"version": 1, "methods": [], "papers": [
        {"id": paper_id, "source": source, "year": year, "pdf": pdf, "sha256": digest(path), "items": items}
    ]}


def load_catalog(extra=None, *, folder=PAPERS, evidence_dir=REFS / "kaofa-evidence", verify=False):
    files = sorted(evidence_dir.glob("*.json"))
    if extra:
        files.append(Path(extra))
    packs = [json.loads(p.read_text(encoding="utf-8")) for p in files]
    methods = base_methods()
    known = {m.tag for m in methods.values()} | fenbi_l3_tags() | set(LEGACY_TO_FENBI)
    names = {(m.tag, m.name) for m in methods.values()}
    for pack in packs:
        fields(pack, ["version", "papers"], ["methods"])
        require(type(pack["version"]) is int and pack["version"] == 1, "不支持的真题证据版本")
        require(isinstance(pack.get("methods", []), list) and isinstance(pack["papers"], list), "methods 和 papers 须为数组")
        for row in pack.get("methods", []):
            fields(row, ["id", "tag", "name", "ask"], ["candidate"])
            key, tag, name = row["id"], row["tag"], row["name"]
            require(nonempty(key) and re.fullmatch(r"ref:[a-z0-9-]+", key), f"新增观察仅用 ref: 编号：{key}")
            require(nonempty(tag) and tag in known, f"找不到现有考点：{tag}")
            require(nonempty(name) and nonempty(row["ask"]), f"{key} 缺名称或解题机制")
            require(key not in methods and (tag, name) not in names, f"重复考法：{key} / {name}")
            require(type(row.get("candidate", False)) is bool, f"{key} candidate 必须是布尔值")
            methods[key] = Method(key, tag, name, row["ask"], "reference", candidate=row.get("candidate", False))
            names.add((tag, name))

    papers, hashes, questions = set(), set(), set()
    unavailable = []
    for pack in packs:
        for paper in pack["papers"]:
            fields(paper, ["id", "source", "year", "pdf", "sha256", "items"])
            pid, sha = paper["id"], paper["sha256"]
            require(nonempty(pid) and nonempty(sha) and re.fullmatch("[0-9a-f]{64}", sha), "卷号或摘要无效")
            require(pid not in papers and sha not in hashes, f"重复试卷：{pid}")
            papers.add(pid)
            hashes.add(sha)
            require(type(paper["year"]) is int and 1990 <= paper["year"] <= 2100, f"{pid} 年份无效")
            require(paper["source"] in SOURCES, f"{pid} 考试来源无效")
            require(isinstance(paper["items"], list) and paper["items"], f"{pid} 没有题目")
            path = pdf_path(folder, paper["pdf"])
            if path.is_file() and digest(path) != sha:
                raise ValueError(f"{pid} 原卷已改变，须重新核对页码和考法")
            available = path.is_file()
            if not available:
                unavailable.append(pid)
            if verify:
                require(available, f"找不到原卷：{pid}")
                page_count, anchors = scan_pdf(path)
            for item in paper["items"]:
                fields(item, ["q", "pages", "method", "note"], ["also"])
                q, pages, key = item["q"], item["pages"], item["method"]
                where = f"{pid} Q{q}"
                require(type(q) is int and q > 0 and (pid, q) not in questions, f"题号无效或重复：{where}")
                questions.add((pid, q))
                require(isinstance(pages, list) and pages and all(type(p) is int and p > 0 for p in pages)
                        and pages == sorted(set(pages)), f"{where} 页码无效")
                if verify:
                    require(pages[-1] <= page_count, f"{where} 页码超出原卷")
                    require(not anchors.get(q) or pages[0] in anchors[q], f"{where} 首张页码与 PDF 题号不一致")
                require(nonempty(item["note"]), f"{where} 缺少判定依据")
                require(isinstance(item.get("also", []), list), f"{where} 辅助考法须为数组")
                keys = [key, *item.get("also", [])]
                require(all(nonempty(k) and k in methods for k in keys) and len(set(keys)) == len(keys),
                        f"{where} 未知或重复的考法：{keys}")
                # 每题只给主考法一票。复合考法保留辅助关系供检索。
                methods[key].evidence.append({**item, "paper": pid, "year": paper["year"],
                                              "source": paper["source"], "available": available, "pdf": paper["pdf"]})
    for m in methods.values():
        require(m.route != "reference" or m.evidence, f"{m.key} 缺主考法真题依据")
    report = {"methods": dict(Counter(m.route for m in methods.values())), "papers": len(papers),
              "observations": len(questions), "pending": [m.key for m in methods.values() if m.candidate],
              "missing_pdfs": unavailable, "checked_pages": verify}
    return methods, report
