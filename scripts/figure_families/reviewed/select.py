"""审定题选题。不读学情库。输入为已签发批次的出题记录和可选 compact。"""

import json
import random
import sys
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

from . import fingerprint, load_catalog

SCOPES = {"plane": "平面图推", "space": "空间推理", "all": "图形推理"}
BROAD_ONLY = {"p07": "数面也能得到同一选项，不能单凭本题判断是否掌握一笔画"}


def prior_items(out, extra):
    """历史只看本地出题文件，不读用户作答。未实际入库的预检不会自动进入历史。"""
    paths = sorted(
        out.glob("*/*/.figure-imported"), key=lambda p: p.stat().st_mtime, reverse=True
    )
    dirs = list(dict.fromkeys([*extra, *(p.parent for p in paths[:20])]))
    for folder in dirs:
        batch = json.loads((folder / "questions.json").read_text(encoding="utf-8"))
        for q in batch:
            ref = (q.get("figure") or {}).get("reviewed_id")
            if ref:
                yield ref


def factors(args, registry, items):
    """沿用教研库的时间衰减与快照口径。只有明确核准的同一解法享受真题加权。"""
    from scheduler_common import local_today

    file = args.figure_snapshot
    if not file and getattr(args, "focus", None):
        raise ValueError("弱点专项需要 --figure-snapshot 快照")
    old_path = sys.path.copy()
    try:
        sys.path.insert(
            0,
            str(
                Path(__file__).resolve().parents[3]
                / "hermes-skills/quiz-pipeline/scripts"
            ),
        )
        from kaofa_plan import learning_signal, read_snapshot, source_score
        from kaofa_sources import load_catalog as load_methods
    finally:
        sys.path[:] = old_path
    compact = None
    if file:
        raw = (
            sys.stdin.read() if file == "-" else Path(file).read_text(encoding="utf-8")
        )
        compact = read_snapshot(raw)
    weights = {
        name: learning_signal(SimpleNamespace(tag=fam.TAG), compact)[0]
        for name, fam in registry.items()
    }
    evidence = {}
    links = {r["evidence_id"]: r["family"] for r in items if r.get("evidence_id")}
    if links:
        methods, _ = load_methods()
        year = local_today().year
        for key, family in links.items():
            method = methods.get(key)
            if not method or method.tag != registry[family].TAG:
                raise ValueError("图推考法证据未登记或范围不符：" + key)
            evidence[key] = source_score(method, year)
    return weights, evidence


def choose(pool, n, seed, prior, weights, pin=False, evidence=None):
    """优先没用过的题，再兼顾近期解法、图形载体、原题和选项分布。"""
    if not 1 <= n <= 15:
        raise ValueError("带图题专项题量须为 1–15")
    if n > len(pool):
        raise ValueError(
            f"审定题范围内只有 {len(pool)} 题，缺 {n - len(pool)} 题，未扩大范围"
        )
    rng = random.Random(seed)
    from normalize_ai_batch import ANSWER_SPREAD_LIMIT

    used = {r["id"] for r in prior}
    age = {r["id"]: i for i, r in reversed(list(enumerate(prior)))}
    recent = Counter(r["method"] for r in prior[:30])
    rows = pool.copy()
    rng.shuffle(rows)
    jitter = {r["id"]: rng.random() for r in rows}
    picked = []
    letter = Counter()
    usage = {k: Counter() for k in ("method", "family", "layout", "carrier", "sources")}

    def score(r):
        def penalty(key):
            return usage[key][r[key]]

        similar = sum(usage["sources"][x] for x in r["sources"])
        weak = weights.get(r["family"], 1)
        support = (evidence or {}).get(r.get("evidence_id"), 1)
        return (
            r["id"] in used,
            r["id"] in used and age[r["id"]] < min(n, len(pool) - n),
            penalty("method") if not pin else 0,
            (not pin and recent[r["method"]] > 0),
            jitter[r["id"]]
            - weak * 5
            - (support - 1) * 2
            + penalty("family") * 1.7
            + penalty("carrier")
            + 0.6 * similar
            + 0.25 * penalty("layout")
            + letter[r["answer"]] * 1.9
            + (2 if picked and picked[-1]["family"] == r["family"] else 0),
        )

    while len(picked) < n:
        available = [r for r in rows if r["id"] not in used] or rows
        options = [
            r
            for r in available
            if letter[r["answer"]]
            < min(letter[c] for c in "ABCD") + ANSWER_SPREAD_LIMIT - 1
        ]
        # 即使限制到一个极窄的考法也绝不凭空删掉不合意的答案。
        if not options:
            options = available
        r = min(options, key=score)
        rows.remove(r)
        picked.append(r)
        letter[r["answer"]] += 1
        for key, counts in usage.items():
            if key == "sources":
                counts.update(r[key])
            else:
                counts[r[key]] += 1
    if max(letter.values()) - min(letter.values()) >= ANSWER_SPREAD_LIMIT:
        raise ValueError("所选审定稿的答案过度集中，请缩小题量或换一组考法")
    return picked


def plan(args):
    from .. import families

    if args.module not in ("", "判断推理") or any(
        getattr(args, k, None)
        for k in (
            "blueprint",
            "resume",
            "theme",
            "theme_rules",
            "sources",
            "as_of",
            "question_type",
            "balance_verbal",
        )
    ):
        raise ValueError(
            "审定题只支持判断推理，可按标签、题量、难度、精确考法及快照选题"
        )
    if args.difficulty == "hard":
        raise ValueError("图形推理 hard 已停用")
    reg = families()
    index = load_catalog()
    prior = [
        index[k] for k in prior_items(args.output_dir, args.figure_prior) if k in index
    ]
    used = {r["id"] for r in prior}
    weights, evidence = factors(args, reg, index.values())
    variant = getattr(args, "variant", None)
    pool = []
    for row in index.values():
        tag = reg[row["family"]].TAG
        if args.figure_set != "all" and row["scope"] != args.figure_set:
            continue
        if args.tag and not (tag == args.tag or tag.startswith(args.tag + "-")):
            continue
        if row["id"] in BROAD_ONLY and (
            (args.tag and args.tag not in ("判断推理", "判断推理-图形推理"))
            or (variant and variant != row["id"])
            or args.figure_snapshot
            or getattr(args, "focus", None)
        ):
            continue
        if variant and variant not in (
            row["id"],
            row["method"],
            row["step"],
            row.get("evidence_id"),
        ):
            continue
        if (
            args.difficulty in ("easy", "mid")
            and row["difficulty"] != {"easy": 2, "mid": 3}[args.difficulty]
        ):
            continue
        if getattr(args, "focus", None) and weights[row["family"]] <= 1:
            continue
        if not variant and weights[row["family"]] == 0:
            continue
        pool.append(row)
    if not pool:
        raise ValueError(
            "没有满足全部条件的审定图推题，未退回大类。请核对 --figure-set、--tag、--variant 或快照"
        )
    n = args.count if args.count is not None else 5
    rows = choose(pool, n, args.batch_id, prior, weights, bool(variant), evidence)
    return "判断推理", [
        {
            "tag": reg[r["family"]].TAG,
            "family": r["family"],
            "count": 1,
            "difficulty": {2: "easy", 3: "mid"}[r["difficulty"]],
            "scope_title": SCOPES[args.figure_set] + "·精选",
            "reviewed_id": r["id"],
            **({"practice_note": BROAD_ONLY[r["id"]]} if r["id"] in BROAD_ONLY else {}),
            "method": r["method"],
            "digest": fingerprint(r),
            "seen": r["id"] in used,
            "evidence_id": r.get("evidence_id"),
            "evidence_factor": evidence.get(r.get("evidence_id"), 1),
            "learning_factor": weights[r["family"]] or 1,
        }
        for r in rows
    ]
