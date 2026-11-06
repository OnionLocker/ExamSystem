"""本月补漏的临时选点系数；只读首次有效作答，既不记掌握也不生成题。"""
from __future__ import annotations

import datetime as dt
import json
import os
import sqlite3
from pathlib import Path

from scheduler_common import ROOT, TZ, local_today

MANIFEST = ROOT / 'hermes-skills/quiz-pipeline/references/coverage-priority.json'


def campaign(today=None):
    data = json.loads(MANIFEST.read_text(encoding='utf-8'))
    start, end = dt.date.fromisoformat(data['starts']), dt.date.fromisoformat(data['ends'])
    if start > end or data['taper_questions'] <= 0 or data['initial_multiplier'] < 1:
        raise ValueError('补漏权重配置无效')
    return data if start <= (today or local_today()) <= end else None


def multiplier(completed=0, today=None, *, config=None):
    config = campaign(today) if config is None else config
    if not config:
        return 1.0
    return 1 + (config['initial_multiplier'] - 1) * max(0, 1 - max(0, completed) / config['taper_questions'])


def first_counts(conn, tags, today, config):
    """整题去重在日期/空答过滤前完成；重做旧题和生成未作答不抵扣额度。"""
    counts = dict.fromkeys(tags, 0)
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {'practice_answers', 'questions'} <= tables:
        return counts
    seen = set()
    for qid, answer, seconds, when, raw in conn.execute('''
        SELECT a.question_id,a.user_answer,a.time_spent_sec,a.answered_at,q.tags
        FROM practice_answers a JOIN questions q ON q.id=a.question_id
        ORDER BY a.answered_at,a.id'''):
        if qid in seen:
            continue
        seen.add(qid)
        if not str(answer or '').strip() and (seconds or 0) < 5:
            continue
        try:
            moment = dt.datetime.fromisoformat(str(when).replace('Z', '+00:00'))
            day = (moment if moment.tzinfo else moment.replace(tzinfo=dt.timezone.utc)).astimezone(TZ).date()
            tag = (json.loads(raw or '[]') or [''])[0]
        except (TypeError, ValueError, IndexError):
            continue
        if tag in counts and config['starts'] <= day.isoformat() <= min(today.isoformat(), config['ends']):
            counts[tag] += 1
    return counts


def tag_boosts(tags, *, conn=None, db=None, today=None):
    today = today or local_today()
    config = campaign(today)
    selected = set(tags).intersection(config['tags']) if config else set()
    if not selected:
        return {}
    owned = False
    if conn is None:
        db = Path(db or os.environ.get('EXAM_DB') or ROOT / 'data/exam.db')
        if db.is_file():
            conn = sqlite3.connect(f'file:{db}?mode=ro', uri=True, timeout=10)
            owned = True
    try:
        counts = first_counts(conn, selected, today, config) if conn is not None else dict.fromkeys(selected, 0)
    finally:
        if owned:
            conn.close()
    return {tag: {'completed': counts[tag], 'multiplier': multiplier(counts[tag], today, config=config),
                  'campaign': config['id']} for tag in sorted(selected)}
