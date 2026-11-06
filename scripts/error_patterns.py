#!/usr/bin/env python3
"""防错特训：错法标签 / 统计 / 组卷。

配套教研规范：hermes-skills/gd-gongkao-coach/references/error-patterns.md

命令：
  --tag <模块> <错法ID> <question_id> <session_id> "<一句话错因>" [--correct 0|1]
      复盘时给单题打错法标签（与 kaodian_profile --assess 并列，互不影响）。
  --stats [--days N]
      输出最近 N 天各错法的出现次数 / 涉及场次 / 命中（is_correct=0）次数 / 最近出现时间。
  --list
      输出合法错法清单（防新造标签）。
  --build-pack --pattern <错法ID> [--module <模块>] [--count N] [--title 自定义标题]
      按错法从题库筛题组「防错特训」卷（复用 redo_packs 结构，可在 AI 练题直接开练）。
  --packs
      列出已有防错特训卷（供面板展示）。

零影响约定：
  - 只建新表 error_pattern_events，不 ALTER 任何现有表；
  - 组卷只写 redo_packs / redo_pack_items（source_session_id 留空），不触碰现有复盘与出题逻辑。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("EXAM_DB") or ROOT / "data" / "exam.db")

# ---------------------------------------------------------------------------
# 错法清单（与 error-patterns.md 保持一致）
# ---------------------------------------------------------------------------
ERROR_PATTERNS: dict[str, dict] = {
    # 资料分析
    "zl_subject":   {"module": "资料分析", "name": "取数看错主体",
                     "keywords": ["看错主体", "误取为", "取错主体", "误用相邻主体",
                                  "分子取相邻", "误算为", "误将.{0,12}取成"]},
    "zl_miss_div":  {"module": "资料分析", "name": "漏除/忘除分母",
                     "keywords": ["漏除", "漏除以", "忘除", "未除", "漏乘以", "漏乘"]},
    "zl_rate_swap": {"module": "资料分析", "name": "公式/增速张冠李戴",
                     "keywords": ["对调", "调换", "弄反", "颠倒", "分子分母颠倒", "用错公式"]},
    "zl_dir_flip":  {"module": "资料分析", "name": "方向反",
                     "keywords": ["方向反", "方向搞反", "判反", "误判为上升", "误判为下降"]},
    "zl_assume":    {"module": "资料分析", "name": "假设不按题干重算",
                     "keywords": ["未按.{0,10}假设", "未按题目假设", "直接读取.{0,8}实际"]},
    "zl_point":     {"module": "资料分析", "name": "百分点误判",
                     "keywords": ["百分点", "高X%", "高百分之"]},
    "zl_unit":      {"module": "资料分析", "name": "单位/量级", "keywords": []},
    "zl_verify":    {"module": "资料分析", "name": "综合题验证不全",
                     "keywords": ["漏验", "未验", "误判.{0,8}成立", "验证不全"]},
    # 数量关系
    "qs_pm1":       {"module": "数量关系", "name": "±1 端点",
                     "keywords": ["差1", "端点", "漏1", "多1", "边界"]},
    "qs_var_shift": {"module": "数量关系", "name": "设元移位",
                     "keywords": ["设元", "设的", "所求"]},
    "qs_edge":      {"module": "数量关系", "name": "端点漏判",
                     "keywords": ["漏判", "不可行", "更优值", "最优"]},
    "qs_step":      {"module": "数量关系", "name": "步骤脱节",
                     "keywords": ["断链", "跳步", "漏步", "步骤"]},
    "qs_range":     {"module": "数量关系", "name": "范围求解畏难",
                     "keywords": ["至少", "不少于", "不等式", "范围"]},
    "qs_askback":   {"module": "数量关系", "name": "漏回看问句",
                     "keywords": ["回看", "问句", "算完直接选"]},
    # 言语理解与表达
    "yy_jump":      {"module": "言语理解与表达", "name": "长文跳读",
                     "keywords": ["跳读", "漏读", "定位失败"]},
    "yy_pivot":     {"module": "言语理解与表达", "name": "转折/对策漏抓",
                     "keywords": ["转折", "对策", "因果", "漏抓"]},
    "yy_fabricate": {"module": "言语理解与表达", "name": "无中生有",
                     "keywords": ["无中生有", "强加"]},
    # 判断推理
    "pd_overreach": {"module": "判断推理", "name": "过度推断",
                     "keywords": ["过度推断", "绝对化", "范围扩大"]},
    "pd_steal":     {"module": "判断推理", "name": "概念偷换",
                     "keywords": ["偷换", "换概念"]},
    "pd_weak":      {"module": "判断推理", "name": "违反从弱原则",
                     "keywords": ["从弱", "必然", "过于绝对"]},
    # 兜底
    "other":        {"module": "", "name": "其他", "keywords": []},
}


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB), timeout=15)
    conn.row_factory = sqlite3.Row
    ensure_schema(conn)
    return conn


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS error_pattern_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      module      TEXT NOT NULL,
      error_pattern TEXT NOT NULL,
      question_id INTEGER,
      session_id  INTEGER,
      kaodian     TEXT,
      is_correct  INTEGER NOT NULL DEFAULT 0,
      detail      TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_epe_pattern ON error_pattern_events(error_pattern, created_at);
    CREATE INDEX IF NOT EXISTS idx_epe_module   ON error_pattern_events(module, created_at);
    """)


# ---------------------------------------------------------------------------
# 打标签
# ---------------------------------------------------------------------------
def cmd_tag(argv: list[str]) -> int:
    if len(argv) < 4:
        print("usage: --tag <模块> <错法ID> <question_id> <session_id> \"<错因>\" [--correct 0|1]",
              file=sys.stderr)
        return 2
    module, pattern = argv[0], argv[1]
    try:
        question_id = int(argv[2])
        session_id = int(argv[3])
    except ValueError:
        print("question_id / session_id 必须是整数", file=sys.stderr)
        return 2
    detail = argv[4] if len(argv) > 4 else ""
    correct = 1 if "--correct" in argv and argv[argv.index("--correct") + 1] == "1" else 0
    if pattern not in ERROR_PATTERNS:
        print(f"未知错法标签：{pattern}；用 --list 查看合法清单", file=sys.stderr)
        return 2
    if ERROR_PATTERNS[pattern]["module"] and ERROR_PATTERNS[pattern]["module"] != module:
        print(f"错法 {pattern} 属于模块 {ERROR_PATTERNS[pattern]['module']}，与传入模块 {module} 不一致",
              file=sys.stderr)
        return 2
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO error_pattern_events (module, error_pattern, question_id, session_id, is_correct, detail)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (module, pattern, question_id, session_id, correct, detail[:500]),
        )
        conn.commit()
    finally:
        conn.close()
    print(json.dumps({"ok": True, "module": module, "error_pattern": pattern,
                      "question_id": question_id, "session_id": session_id}, ensure_ascii=False))
    return 0


# ---------------------------------------------------------------------------
# 统计
# ---------------------------------------------------------------------------
def cmd_stats(argv: list[str]) -> int:
    days = 30
    if "--days" in argv:
        try:
            days = int(argv[argv.index("--days") + 1])
        except (ValueError, IndexError):
            days = 30
    conn = connect()
    try:
        rows = conn.execute(
            """
            SELECT error_pattern, module,
                   COUNT(*) AS cnt,
                   COUNT(DISTINCT session_id) AS sessions,
                   COALESCE(SUM(is_correct = 0), 0) AS hit_cnt,
                   MAX(created_at) AS last_at
              FROM error_pattern_events
             WHERE created_at >= datetime('now', ?)
             GROUP BY error_pattern, module
             ORDER BY cnt DESC
            """,
            (f"-{days} days",),
        ).fetchall()
        trend_rows = conn.execute(
            """
            SELECT error_pattern, substr(created_at, 1, 10) AS day, COUNT(*) AS cnt
              FROM error_pattern_events
             WHERE created_at >= datetime('now', '-7 days')
             GROUP BY error_pattern, day
            """,
        ).fetchall()
    finally:
        conn.close()
    trend: dict[str, dict[str, int]] = {}
    for r in trend_rows:
        trend.setdefault(r["error_pattern"], {})[r["day"]] = r["cnt"]
    out = []
    for r in rows:
        meta = ERROR_PATTERNS.get(r["error_pattern"], {})
        out.append({
            "error_pattern": r["error_pattern"],
            "name": meta.get("name", r["error_pattern"]),
            "module": r["module"],
            "count": r["cnt"],
            "sessions": r["sessions"],
            "hit_count": r["hit_cnt"],
            "last_at": r["last_at"],
            "trend_7d": trend.get(r["error_pattern"], {}),
        })
    print(json.dumps({"days": days, "patterns": out}, ensure_ascii=False))
    return 0


def cmd_list() -> int:
    out = [
        {"id": pid, "name": meta["name"], "module": meta["module"]}
        for pid, meta in ERROR_PATTERNS.items()
    ]
    print(json.dumps(out, ensure_ascii=False))
    return 0


# ---------------------------------------------------------------------------
# 组特训卷（复用 redo_packs 结构，可在 AI 练题直接开练）
# ---------------------------------------------------------------------------
def _explanation_matches(pattern: str, explanation: str) -> bool:
    meta = ERROR_PATTERNS.get(pattern) or {}
    if not meta.get("keywords"):
        return False
    return any(re.search(kw, explanation) for kw in meta["keywords"])


def _materials_with_hits(conn, pattern: str, limit: int = 4):
    """资料分析：按材料整组取，优先材料内命中数多的。返回 (material_id, 命中数)。

    门槛：材料内命中 ≥2 才算合格材料（特训卷要保纯度，至少一半题背着目标陷阱）。
    """
    rows = conn.execute(
        """
        SELECT q.material_id, COUNT(*) AS hit
          FROM questions q
         WHERE q.category = '资料分析' AND q.material_id IS NOT NULL
           AND q.explanation IS NOT NULL
         GROUP BY q.material_id
        """
    ).fetchall()
    scored = []
    for r in rows:
        expls = conn.execute(
            "SELECT id, explanation FROM questions WHERE material_id = ? AND explanation IS NOT NULL",
            (r["material_id"],),
        ).fetchall()
        hits = sum(1 for e in expls if _explanation_matches(pattern, e["explanation"]))
        scored.append((r["material_id"], hits))
    scored.sort(key=lambda x: (-x[1], x[0]))
    return [m for m, h in scored[:limit] if h >= 2]


def _pick_questions(conn, pattern: str, module: str, count: int) -> list[dict]:
    meta = ERROR_PATTERNS.get(pattern) or {}
    if meta.get("module"):
        module = meta["module"]

    if module == "资料分析":
        chosen: list[dict] = []
        materials = _materials_with_hits(conn, pattern)
        per = max(1, count // max(1, len(materials)))
        for mid in materials:
            qs = conn.execute(
                "SELECT id, difficulty, explanation, tags FROM questions"
                " WHERE material_id = ? ORDER BY id", (mid,),
            ).fetchall()
            hit_first = sorted(qs, key=lambda q: (0 if _explanation_matches(pattern, q["explanation"] or "") else 1, q["id"]))
            for q in hit_first:
                if len(chosen) >= count:
                    break
                chosen.append({"id": q["id"], "difficulty": q["difficulty"],
                               "explanation": q["explanation"], "tags": q["tags"]})
            if len(chosen) >= count:
                break
        if len(chosen) < 8:
            # 材料不足时退回单题模式，补足数量
            for q in _pick_singles(conn, pattern, module, count - len(chosen)):
                if len(chosen) >= count:
                    break
                chosen.append(q)
        return chosen[:count]

    return _pick_singles(conn, pattern, module, count)


def _pick_singles(conn, pattern: str, module: str, count: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT q.id, q.explanation, q.difficulty, q.tags
          FROM questions q
         WHERE q.category = ? AND q.explanation IS NOT NULL
        """,
        (module,),
    ).fetchall()
    matched = [q for q in rows if _explanation_matches(pattern, q["explanation"])]
    if not matched:
        return []
    answered = set(r["question_id"] for r in conn.execute(
        "SELECT DISTINCT question_id FROM practice_answers WHERE question_id IS NOT NULL"
    ).fetchall())
    matched.sort(key=lambda q: (q["id"] in answered, q["id"]))
    return [
        {"id": q["id"], "difficulty": q["difficulty"], "explanation": q["explanation"], "tags": q["tags"]}
        for q in matched[:count]
    ]


def _recent_similar_pack(conn, pattern: str) -> int | None:
    row = conn.execute(
        "SELECT id FROM redo_packs WHERE title LIKE '防错特训-%' AND reason_summary LIKE ?"
        " AND created_at >= datetime('now', '-2 days') ORDER BY id DESC LIMIT 1",
        (f"%{pattern}%",),
    ).fetchone()
    return row["id"] if row else None


def cmd_build_pack(argv: list[str]) -> int:
    def opt(name: str, default=None):
        if name not in argv:
            return default
        idx = argv.index(name)
        return argv[idx + 1] if idx + 1 < len(argv) else default

    pattern = opt("--pattern", "")
    module = opt("--module", "")
    try:
        count = int(opt("--count", "20"))
    except ValueError:
        count = 20
    title = opt("--title", "")
    if pattern not in ERROR_PATTERNS or pattern == "other":
        print(f"未知或不可组卷的错法：{pattern}", file=sys.stderr)
        return 2
    meta = ERROR_PATTERNS[pattern]
    if meta.get("module") != "资料分析":
        print(f"错法「{meta['name']}」暂不支持关键词组卷（{meta['module']}的解析是解题过程，"
              f"不是逐选项错法描述，关键词匹配不可靠）。该模块特训走错题重做包 + 考法变式轮转。",
              file=sys.stderr)
        return 1
    module = meta.get("module") or module

    conn = connect()
    try:
        existing = _recent_similar_pack(conn, pattern)
        if existing is not None:
            pack = conn.execute("SELECT id, title FROM redo_packs WHERE id = ?", (existing,)).fetchone()
            print(json.dumps({"pack_id": pack["id"], "title": pack["title"], "count": None,
                              "existing": True, "error_pattern": pattern, "module": module},
                             ensure_ascii=False))
            return 0

        questions = _pick_questions(conn, pattern, module, count)
        if not questions:
            print(f"题库里没有命中错法「{meta['name']}」的题，暂无法组卷", file=sys.stderr)
            return 1
        final_count = min(count, len(questions))
        if final_count < 8:
            print(f"命中的题太少（{final_count} 道），至少需要 8 道才够组卷", file=sys.stderr)
            return 1

        pack_title = title or f"防错特训-{meta['name']}-{dt.date.today():%Y%m%d}"
        create = conn.execute(
            "INSERT INTO redo_packs (title, source_session_id, reason_summary) VALUES (?, NULL, ?)",
            (pack_title[:120], f"{pattern}｜{meta['name']}｜命中 {final_count} 题"),
        )
        pack_id = create.lastrowid
        conn.executemany(
            "INSERT INTO redo_pack_items (pack_id, question_id, reason, priority, knowledge_tags, suggested_order)"
            " VALUES (?, ?, ?, 'normal', ?, ?)",
            [
                (pack_id, q["id"], f"防错特训-{meta['name']}", q["tags"] or "[]", i + 1)
                for i, q in enumerate(questions[:final_count])
            ],
        )
        conn.commit()
        print(json.dumps({"pack_id": pack_id, "title": pack_title, "count": final_count,
                          "existing": False, "error_pattern": pattern, "module": module,
                          "question_ids": [q["id"] for q in questions[:final_count]]},
                         ensure_ascii=False))
        return 0
    finally:
        conn.close()


def cmd_packs() -> int:
    conn = connect()
    try:
        rows = conn.execute(
            """
            SELECT p.id, p.title, p.source_session_id, p.reason_summary, p.created_at,
                   COUNT(i.id) AS item_count,
                   (SELECT MAX(s.ended_at) FROM practice_sessions s WHERE s.redo_pack_id = p.id) AS last_completed_at,
                   (SELECT s.id FROM practice_sessions s WHERE s.redo_pack_id = p.id AND s.ended_at IS NOT NULL
                     ORDER BY s.ended_at DESC LIMIT 1) AS last_session_id
              FROM redo_packs p LEFT JOIN redo_pack_items i ON i.pack_id = p.id
             WHERE p.title LIKE '防错特训-%'
             GROUP BY p.id ORDER BY p.created_at DESC
            """
        ).fetchall()
    finally:
        conn.close()
    print(json.dumps([dict(r) for r in rows], ensure_ascii=False, default=str))
    return 0


def main() -> int:
    argv = sys.argv[1:]
    if not argv:
        print(__doc__, file=sys.stderr)
        return 2
    cmd = argv[0]
    rest = argv[1:]
    try:
        if cmd == "--tag":
            return cmd_tag(rest)
        if cmd == "--stats":
            return cmd_stats(rest)
        if cmd == "--list":
            return cmd_list()
        if cmd == "--build-pack":
            return cmd_build_pack(rest)
        if cmd == "--packs":
            return cmd_packs()
        print(f"未知命令：{cmd}", file=sys.stderr)
        return 2
    except sqlite3.Error as exc:
        print(f"数据库错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
