"""每日数量卷共用的真题考法与难度配比；只编排，不生成或写库。"""
from collections import Counter
from contextlib import closing
import datetime as dt
from itertools import combinations
import json
from pathlib import Path
import random
import sqlite3

REFERENCE = json.loads((Path(__file__).resolve().parents[1] /
    'hermes-skills/quiz-pipeline/references/gd-quantity-sprint-reference.json').read_text(encoding='utf-8'))

# 延伸考法：广东同类考过、但近三年参照池没收录的变式。每套 1 道，easy/mid。
EXTENSIONS = REFERENCE.get('extensions') or []
EXTENSION_INTERVAL_DAYS = 3


def parent(tag):
    return tag.split('-@', 1)[0]


def frequency_years(tag):
    return len({r['id'][:4] for r in REFERENCE['references']
                if (r['tag'] == tag if '-@' in tag else parent(r['tag']) == tag)})


def daily_core(sequence=False):
    return {parent(r['tag']) for r in REFERENCE['references']
            if ('-数字推理-' in r['tag']) == sequence and frequency_years(parent(r['tag'])) == 3}


def recent_history(db, day):
    """只读最近30天已入库的数量题，不读取作答或学员画像。"""
    if not isinstance(db, sqlite3.Connection):
        with closing(sqlite3.connect(Path(db).resolve().as_uri() + '?mode=ro', uri=True)) as conn:
            return recent_history(conn, day)
    columns = {r[1] for r in db.execute('PRAGMA table_info(questions)')}
    if not {'category', 'tags', 'created_at', 'batch_id'} <= columns:
        return []
    evidence = 'source_evidence' if 'source_evidence' in columns else 'NULL'
    rows = db.execute(f'''SELECT date(created_at, '+8 hours'), tags, {evidence}
        FROM questions WHERE category='数量关系' AND batch_id IS NOT NULL
        AND date(created_at, '+8 hours') BETWEEN ? AND ? ORDER BY id''',
        (str(day - dt.timedelta(days=30)), str(day)))
    result = []
    for date, tags, source in rows:
        tags = json.loads(tags or '[]')
        source = json.loads(source or '{}') or {}
        for tag in tags:
            if tag.startswith('数量关系-'):
                result.append({'day': date, 'tag': tag,
                               'reference_id': source.get('gd_quantity_reference_id')})
    return result


def tier_counts(day, kind):
    cycles = REFERENCE['tier_cycles'][kind]
    offset = (day - dt.date.fromisoformat(REFERENCE['start'])).days
    return dict(cycles[offset % len(cycles)])


def scale_tiers(counts, total):
    """把档位配比缩到 total 道，按最大余数取整，保持 easy/mid 比例。"""
    current = sum(counts.values())
    if not total or total >= current:
        return dict(counts)
    tiers = list(counts)
    raw = {tier: counts[tier] * total / current for tier in tiers}
    scaled = {tier: int(raw[tier]) for tier in tiers}
    for tier in sorted(tiers, key=lambda tier: -(raw[tier] - scaled[tier]))[:total - sum(scaled.values())]:
        scaled[tier] += 1
    return scaled


def extension_pool(kind):
    sequence = kind == 'sequence'
    return [row for row in EXTENSIONS if ('-数字推理-' in row['tag']) == sequence]


def extension_slots(day, kind, count=1, *, history=(), seed=None, shard=0, skip=0, planned_counts=None):
    """延伸考法槽：与真题槽分开，只从 extensions 里取。

    轮换按"跨套用量"走：同一考法用得越少越先出，同一天里 15 题卷（shard=0）与
    20 题复习卷（shard=1）错开一个位次，不靠日历间隔。
    """
    pool = extension_pool(kind)
    if not pool or count <= 0:
        return []
    if count + skip > len(pool):
        raise ValueError(f'延伸考法不足：{kind} 只有 {len(pool)} 个')
    tags = {row['tag'] for row in pool}
    planned_counts = planned_counts or {}
    uses, last_seen = {}, {}
    for item in history:
        if item['tag'] not in tags:
            continue
        uses[item['tag']] = uses.get(item['tag'], 0) + 1
        date = dt.date.fromisoformat(item['day'])
        if date <= day:
            last_seen[item['tag']] = max(last_seen.get(item['tag'], date), date)
    start = min(day, dt.date.fromisoformat(REFERENCE['start']))
    rng = random.Random(seed or f'{day}:{kind}:extension')
    ties = {row['tag']: rng.random() for row in pool}
    order = {row['tag']: (index + shard) % len(pool) for index, row in enumerate(pool)}

    def rank(row):
        tag = row['tag']
        gap = (day - last_seen.get(tag, start - dt.timedelta(days=EXTENSION_INTERVAL_DAYS))).days
        return (planned_counts.get(tag, 0), uses.get(tag, 0), -min(gap, 30), order[tag], ties[tag])

    picked = sorted(pool, key=rank)[skip:skip + count]
    return [{'tag': row['tag'], 'count': 1, 'difficulty': row['difficulty'], 'extension': True,
             'title': row['title'],
             'brief': (f"延伸考法（广东同类考过、近三年真题未考，不是超纲）：只考「{row['title']}」。"
                       f"{row['ask']} 参照：{row['example']}。"
                       f"难度按 {row['difficulty']} 卡住，解题动作不超出广东常用工具，不加条件、不改问法。")}
            for row in picked]


def reference_slots(day, kind, *, priorities=None, caps=None, allowed=None, seed=None, history=(),
                    count=None, tiers=None, planned_counts=None):
    """年年考的大类每日练，考频优先；按已入库记录避重、到期补练。"""
    sequence = kind == 'sequence'
    # 2026-11-10：hard 参照重新入池。此前只收 easy/mid，hard 通道等于被池子本身堵死；
    # 现在由 tier_counts 的 hard 需求决定是否真的选到，硬档仍只落在有 hard 原题的考法上。
    pool = [r for r in REFERENCE['references']
            if ('-数字推理-' in r['tag']) == sequence and (allowed is None or r['tag'] in allowed)]
    core = daily_core(sequence)
    limits = {parent(r['tag']): (caps or {}).get(parent(r['tag']), 2 if sequence else 3) for r in pool}
    if not core <= limits.keys():
        raise ValueError('真题重点缺少有效子考法：' + '、'.join(sorted(core - limits.keys())))
    if tiers is not None:
        remaining = {tier: int(n) for tier, n in tiers.items()}
    elif count:
        remaining = scale_tiers(tier_counts(day, kind), count)
    else:
        remaining = tier_counts(day, kind)
    counts = Counter()
    planned_counts = planned_counts or {}
    rng = random.Random(seed or f'{day}:{kind}')
    ties = {r['id']: rng.random() for r in pool}
    selected = []
    total = sum(remaining.values())
    # 20题卷可能用尽常考参照，不能为凑七成而重复同一参照或引入困难题。
    target = total * REFERENCE['rotation']['core_share_target']
    core_target = min(int(target) + int(target % 1 > 0 and day.toordinal() % 2), sum(min(remaining[t], sum(
        r['difficulty'] == t and parent(r['tag']) in core for r in pool)) for t in remaining))
    last_seen, last_reference = {}, {}
    # shortcut: 旧题没有母题id，只按考法避重；新入库题积累后可同时按母题轮换。
    for item in history:
        date = dt.date.fromisoformat(item['day'])
        if date > day:
            continue
        tag = item['tag']
        last_seen[tag] = max(last_seen.get(tag, date), date)
        if item.get('reference_id'):
            key = item['reference_id']
            last_reference[key] = max(last_reference.get(key, date), date)

    def rank(row):
        tag, p = row['tag'], parent(row['tag'])
        years = frequency_years(tag)
        intervals = REFERENCE['rotation']['leaf_intervals_days']
        key = 'grid_relations' if tag.endswith('-@grid-relations') else {1: '1_year', 2: '2_years', 3: '3_years'}[years]
        interval = intervals[key]
        start = min(day, dt.date.fromisoformat(REFERENCE['start']))
        gap = (day - last_seen.get(tag, start - dt.timedelta(days=interval))).days
        used = sum(r['tag'] == tag for r in selected)
        overdue = max(0, gap - interval + 1) if not used else 0
        need_core = sum(parent(r['tag']) in core for r in selected) < core_target
        core_match = int((p in core) == need_core)
        # 批内避重在核心配额内比较，避免后几套全靠低频考法填槽。
        order = ((core_match, -planned_counts.get(tag, 0), overdue) if planned_counts
                 else (overdue, core_match))
        # 薄弱/遗忘只在同考频、同覆盖紧迫度内倾斜，不能挤走到期常考点。
        priority = (priorities or {}).get(tag, (priorities or {}).get(p, 1))
        ref_gap = (day - last_reference.get(row['id'], start - dt.timedelta(days=30))).days
        return (*order, -used,
                int(gap >= 2), years, -counts[p], priority, gap, ref_gap, ties[row['id']])

    def enough(rows, demand, capacity, missing=()):
        # 同一考点的容量由各档共享，检查所有档位组合，避免基础题先占满后装不下中档。
        tiers = [t for t, n in demand.items() if n]
        choices = {p: {r['difficulty'] for r in rows if parent(r['tag']) == p
                       and demand[r['difficulty']] and capacity[p] > 0} for p in missing}
        if any(not values for values in choices.values()):
            return False
        for size in range(1, len(tiers) + 1):
            for group in combinations(tiers, size):
                available = Counter(parent(r['tag']) for r in rows if r['difficulty'] in group)
                if sum(min(n, capacity.get(tag, 0)) for tag, n in available.items()) < sum(demand[t] for t in group):
                    return False
                if sum(values <= set(group) for values in choices.values()) > sum(demand[t] for t in group):
                    return False
        return True

    if not enough(pool, remaining, limits):
        raise ValueError('当前真题考法与单点上限不足以组成规定题量和难度配比')

    def after(row):
        grid = sequence and row['tag'].endswith('-@grid-relations')
        return [r for r in pool if r['id'] != row['id'] and not (grid and r['tag'] == row['tag'])]

    while any(remaining.values()):
        missing = core - counts.keys()
        candidates = []
        for row in pool:
            tag, tier = parent(row['tag']), row['difficulty']
            if not remaining[tier] or counts[tag] >= limits[tag]:
                continue
            demand = {**remaining, tier: remaining[tier] - 1}
            capacity = {p: n - counts[p] - (p == tag) for p, n in limits.items()}
            rest = after(row)
            if enough(rest, demand, capacity, missing - {tag}):
                candidates.append(row)
        if not candidates:
            raise ValueError('真题重点与分档配额冲突，不能用范围外考法凑题')
        row = max(candidates, key=rank)
        selected.append(row)
        counts[parent(row['tag'])] += 1
        remaining[row['difficulty']] -= 1
        pool = after(row)
    rng.shuffle(selected)
    return [{'tag': r['tag'], 'count': 1, 'difficulty': r['difficulty'],
             'brief': f"只考：{r['brief']}。真题考法依据：广东{r['id']}（{r['title']}）。"
                      '先设计与参照相近的最短考场解法，再写新情境；不做同场景换数字，'
                      '不额外反求参数、增加分类或折返次数；基础题允许直接求解。'}
            for r in selected]
