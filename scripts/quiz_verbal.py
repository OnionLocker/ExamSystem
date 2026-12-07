"""言语专用命题与语境复核；目录、补题、证据和入库仍由 quiz_lite 负责。

规则按题族切片：逻辑填空、语句表达、片段阅读。每次命题和审核只带本组需要的规则。
选项之间没有大小或增减关系，审核前把正确项字母摊开，避免整卷堆在同一个选项。
"""
import functools
import hashlib
import json
import random
import re
import statistics
from collections import Counter
from pathlib import Path

import theme_diversity as themes


FAMILY_ORDER = ("fill", "sentence", "reading")
FILL_OPTION_POLICY = 'contextual-distractor-v1'
VERBAL_QUALITY_POLICY = 'parallel-fill-verified-order-v1'
# 广东真题排序只有 4 句和 6 句两种体量：4 句见 2024 县级 Q25（179 字、单句约 45 字），
# 6 句见 2022/2024/2026 各卷（247—335 字）。总字数低于下限，多半是短句拼凑，
# 选项只剩首尾两个排除点，难度会塌，所以按句数给下限；5 句真题未出现，按 200 字过渡。
ORDER_SENTENCE_MIN = 4
ORDER_SENTENCE_MAX = 6
ORDER_STEM_CHARS = {4: 175, 5: 200, 6: 220}
GROUP_SIZE = {"fill": 3, "sentence": 2, "reading": 2}
CORPUS_PER_GROUP = 2
GD_FAMILY_ALIASES = {'语句填空题': '语句填空', '语句排序题': '语句排序'}


def literary_quotes():
    path = Path(__file__).resolve().parents[1] / 'hermes-skills/quiz-pipeline/references/verified-literary-quotes.json'
    return json.loads(path.read_text(encoding='utf-8'))['quotes']


def literary_option_issues(question, tag=''):
    tag = tag or ' '.join(question.get('tags') or [])
    text = str(question.get('stem') or '') + str(question.get('kaodian_signal') or '')
    normalize = lambda value: re.sub(r'[^\u4e00-\u9fffA-Za-z0-9]', '', str(value))
    allowed = {normalize(item['text']) for item in literary_quotes()}
    literary = '-@poetry-' in tag or ('语句填空' in tag and (
        re.search('诗句|古语|名言|引语', text)
        or any(normalize(option.get('text', '')) in allowed for option in question.get('options') or [])))
    if not literary:
        return []
    issues = []
    for option in question.get('options') or []:
        if normalize(option.get('text', '')) not in allowed:
            issues.append(f"诗句古语选项{option.get('key', '')}未命中已核验引文，不得将自拟句冒充原句")
    for quote in re.findall(r'(?:古人云|古人说|常言|古语有云|古人有云)[：:,，\s]*[“「]([^”」]+)[”」]', text):
        if normalize(quote) not in allowed:
            issues.append('题干引用的古语未命中已核验原句，须先核实来源')
    return issues


def family_of(tag: str) -> str:
    text = str(tag or "")
    if "逻辑填空" in text:
        return "fill"
    if "语句表达" in text:
        return "sentence"
    return "reading"


def fill_option_issues(question, check, tier):
    """核对选项组审核证据；词义和真实竞争度仍由独立考官判断。"""
    if question.get('category') != '言语理解与表达' or not any(
            family_of(tag) == 'fill' for tag in question.get('tags') or []):
        return []
    if not isinstance(check, dict):
        return ['逻辑填空缺少选项成组审核 option_group_check']
    issues = []
    if check.get('form_ok') is not True:
        issues.append('逻辑填空选项形式突出或不成组，须重组选项')
    for key in ('form_reason', 'contrast_reason'):
        if not isinstance(check.get(key), str) or not check[key].strip():
            issues.append(f'逻辑填空选项成组审核缺少具体依据：{key}')
    competitive = check.get('competitive')
    if type(competitive) is not bool:
        issues.append('逻辑填空缺少有效干扰项竞争度判定 competitive')
    elif tier != 'easy' and not competitive:
        issues.append('逻辑填空缺少真实竞争干扰项，不能充当中等或困难题')
    closest = check.get('closest_distractor')
    wrong_keys = {o.get('key') for o in question.get('options') or []} - {question.get('answer')}
    if (tier != 'easy' or competitive is True or closest not in (None, '')) and (
            not isinstance(closest, str) or closest not in wrong_keys):
        issues.append('逻辑填空最近干扰项须指向本题的一个错误选项')
    quote = check.get('context_quote')
    if not isinstance(quote, str) or len(quote.strip()) < 6 or quote not in str(question.get('stem') or ''):
        issues.append('逻辑填空辨析依据须引用本题题干原文 context_quote（至少6字）')
    return issues


def order_form_issues(question, labels, answer_sequence):
    """真题排序只有 4 句和 6 句两种体量，且从不按编号顺序作答；每个编号都是完整句。

    句数或总字数不达真题体量的，选项往往只剩首尾两个排除点，难度会塌；
    开头连续顺序达 4 位（4 句题即全顺序）视为可盲猜。
    """
    issues = []
    natural = ''.join(sorted(labels))
    count = len(natural)
    if count and not ORDER_SENTENCE_MIN <= count <= ORDER_SENTENCE_MAX:
        issues.append(f'语句排序只有{count}个编号，真题只有4句和6句两种体量')
    elif count:
        floor = ORDER_STEM_CHARS.get(count) or 220
        chars = len(re.sub(r'\s+', '', str(question.get('stem') or '')))
        if chars < floor:
            issues.append(f'语句排序{count}句共{chars}字，低于真题体量下限{floor}字；'
                          f'须按完整长句写足，不得用短句拼成一眼可排的题')
    run = 0
    for got, want in zip(answer_sequence, natural):
        if got != want:
            break
        run += 1
    if run >= min(4, len(natural)):
        issues.append('语句排序正确项开头按编号自然顺序排列，可不读题盲猜；须打乱句子编号后重出')
    parts = re.split(r'([①-⑩])', str(question.get('stem') or ''))
    for label, body in zip(parts[1::2], parts[2::2]):
        sentence = body.split('\n')[0].strip()
        if sentence.endswith(('，', ',', '、')):
            issues.append(f'语句排序{label}不是完整句（以逗号结尾），不得把一句拆成两个编号')
    return issues


def verbal_quality_issues(question, examiner):
    """新批次按实际选项复算形式和排序证据，不用模型的 PASS 代替检查。"""
    tags = ' '.join(question.get('tags') or [])
    options = sorted(question.get('options') or [], key=lambda option: str(option.get('key') or ''))
    if '逻辑填空' in tags:
        words = [str(option.get('text') or '').split() for option in options]
        blanks = len(re.findall(r'_{2,}|＿{2,}', str(question.get('stem') or '')))
        if len(words) != 4 or not words[0] or any(len(row) != len(words[0]) for row in words) or (
                blanks and len(words[0]) != blanks):
            return ['逻辑填空四项须逐空对应，多空选项用空格分隔']
        issues = []
        groups = list(zip(*words))
        for index, group in enumerate(groups, 1):
            lengths = [len(re.sub(r'[\W_]', '', word)) for word in group]
            if not all(lengths) or len(set(lengths)) != 1:
                issues.append(f'逻辑填空第{index}空四项字数不一致：{lengths}')
        group_check = examiner.get('option_group_check')
        checks = group_check.get('blank_checks') if isinstance(group_check, dict) else None
        if not isinstance(checks, list) or len(checks) != len(groups):
            return issues + ['逻辑填空缺少逐空词性和表达类型核查 blank_checks']
        for group, check in zip(groups, checks):
            if not isinstance(check, dict) or check.get('words') != list(group):
                issues.append('逻辑填空逐空审核词语与实际A至D选项不一致')
                continue
            for field in ('kinds', 'parts_of_speech'):
                values = check.get(field)
                if (not isinstance(values, list) or len(values) != 4
                        or any(not isinstance(value, str) or not value.strip() for value in values)):
                    issues.append(f'逻辑填空逐空核查缺少有效{field}')
                # 粤2026真题填空（如“固步自封/骄傲自满/妄自菲薄/甘居人后”）同空词性未必一致，只要求表达类型一致。
                elif field == 'kinds' and len(set(value.strip() for value in values)) != 1:
                    issues.append('逻辑填空同一空的表达类型须一致：kinds')
            kinds = check.get('kinds')
            if isinstance(kinds, list) and any(not isinstance(value, str) or value not in {
                    '实词', '成语', '熟语', '关联词'} for value in kinds):
                issues.append('逻辑填空表达类型须明确为实词、成语、熟语或关联词')
        return issues
    if '语句排序' not in tags:
        return []
    labels = ''.join(dict.fromkeys(re.findall(r'[①-⑩]', str(question.get('stem') or ''))))
    sequences = {option.get('key'): ''.join(re.findall(r'[①-⑩]', str(option.get('text') or '')))
                 for option in options}
    if (len(labels) < 2 or set(sequences) != set('ABCD') or len(options) != 4
            or any(sorted(sequence) != sorted(labels) for sequence in sequences.values())):
        return ['语句排序四项须各包含全部句子编号且不得重复或遗漏']
    answer = question.get('answer')
    if not isinstance(answer, str) or answer not in sequences:
        return ['语句排序答案不在实际选项中']
    form = order_form_issues(question, labels, sequences[answer])
    if form:
        return form
    checks = examiner.get('order_checks')
    if not isinstance(checks, list) or not checks:
        return ['语句排序缺少可复算的排除依据 order_checks']
    issues, covered = [], set()
    for check in checks:
        if not isinstance(check, dict):
            issues.append('语句排序排除依据格式无效')
            continue
        relation, pair = check.get('relation'), check.get('sentences')
        excluded, quote = check.get('excluded_options'), check.get('analysis_quote')
        size = 1 if relation in ('first', 'last') else 2
        if (not isinstance(relation, str) or relation not in {'first', 'last', 'before', 'adjacent'} or not isinstance(pair, str)
                or len(pair) != size or len(set(pair)) != size or any(label not in labels for label in pair)
                or not isinstance(excluded, list) or not excluded
                or any(not isinstance(key, str) or key not in sequences or key == answer for key in excluded)
                or not isinstance(quote, str) or not quote.strip() or quote not in str(question.get('analysis') or '')
                or not isinstance(check.get('reason'), str) or not check['reason'].strip()):
            issues.append('语句排序关系、排除选项或解析原句无效')
            continue
        def holds(sequence):
            if relation == 'first':
                return sequence[0] == pair
            if relation == 'last':
                return sequence[-1] == pair
            if relation == 'before':
                return sequence.index(pair[0]) < sequence.index(pair[1])
            return pair in sequence
        if not holds(sequences[answer]):
            issues.append(f'语句排序所用关系{relation}:{pair}与正确项冲突')
        for key in excluded:
            if holds(sequences[key]):
                issues.append(f'语句排序{key}项也满足{relation}:{pair}，不能据此排除')
            else:
                covered.add(key)
    if covered != set(sequences) - {answer}:
        issues.append('语句排序排除依据未覆盖全部错项')
    return issues


def gd_reference(asks):
    """同一份分题型参照交给写题方与考官；分位数不是字数闸门。"""
    path = Path(__file__).resolve().parents[1] / 'hermes-skills/quiz-pipeline/references/gd-verbal-logic-reference.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    selected = {}
    for ask in asks:
        parts = str(ask.get('tag') or '').split('-')
        if len(parts) < 3:
            continue
        family = '逻辑填空' if parts[1] == '逻辑填空' else parts[2]
        family = GD_FAMILY_ALIASES.get(family, family)
        key = f'{parts[0]}-{family}'
        if key in data['profiles']:
            selected[key] = data['profiles'][key]
    return ('广东2024—2026考生回忆卷分题型参照：' + json.dumps(selected, ensure_ascii=False)
            + '\n字数含设问、删除空白，option_chars是四项总字数。p25—p75仅供选材和删冗余参考；'
            '超出不自动拒绝，落在范围内也不自动通过。先用最简自然表述保留完整信息，再按最短充分解法评档。'
            '删掉明显无关或重复的信息；不得删掉必要条件或为了凑字数扩写。'
            '对齐的是考点、模型和关键辨析动作；非政论题允许文化、社会、科普等主题，专业术语从简、可从题内语境理解。'
            '不因技术主题、术语数量或篇幅区别判退；专业概念可从题内语境理解且不影响识别模型即可。'
            '确需题外专业知识才能定答案时才补足信息或改题，不把主题改成通俗故事作为过审条件。')


ANCHOR_TYPES = (
    ('逻辑填空', r'逻辑填空'), ('语句填空', r'语句填空'), ('语句排序', r'排序'), ('细节判断', r'细节'),
    ('标题', r'标题'), ('中心理解', r'主旨|意图|中心'), ('词句理解', r'主旨|意图|中心'),
    ('加强', r'加强|前提'), ('削弱', r'削弱'), ('原因解释', r'原因解释'), ('论证结构', r'结构相似'),
    ('翻译推理', r'翻译'), ('组合排列', r'分析推理'), ('真假推理', r'真假'), ('论证缺陷', r'缺陷'),
)
ANCHOR_RULE = """本批难度按广东真题对照（gd-exam-standard-v2）：actual_difficulty 仍如实评 easy/mid/hard 并写依据，但 easy 本身不构成退回，上文“目标mid时实际easy须REJECT”不适用。
difficulty_ok 改为对照 gd_anchor（同题型广东真题，答案可信）判断：本题作答所需的必要辨析不明显少于该真题即为 true；
仅当本题明显比真题更直接（关键词原样对应即可定答案、其余三项均与题干明显无关、无需任何比较）时为 false；声明 hard 的题，actual_difficulty 为 mid 或 hard 且不低于锚题即 true（校准显示真题几乎不会被评 hard，故评 mid 不视为失败；评 easy 仍为 false）；声明 mid 的题若实际评 hard，仍视为偏离目标。并在 issues 写明与真题差在哪。不得为了比真题更难而要求加条件或加长题干。
"""


@functools.lru_cache(maxsize=1)
def _anchor_pool():
    root = Path(__file__).resolve().parents[1] / 'data' / 'zhenti'
    rows = []
    for path in sorted(root.glob('*广东*')):
        year = re.search(r'(20\d\d)', path.name).group(1)
        for q in json.loads(path.read_text(encoding='utf-8')).get('questions') or []:
            if (q.get('module') in ('言语理解与表达', '判断推理') and str(q.get('stem') or '').strip()
                    and isinstance(q.get('options'), dict) and q.get('has_figure') not in (True, 'True')
                    and '征集' not in str(q.get('stem'))):
                rows.append({**q, 'year': year})
    return rows


def gd_anchor(tag, key=''):
    """同题型粤真题一道作难度对照；优先2024—2026，按 key 稳定轮换，避免总拿同一道。

    锚题必须与本题同模块：锚题库里既有言语题也有判断推理题，而关键词（如“排序”）
    会同时命中“语句排序”和“分析推理-排序推理”，不过滤就会拿逻辑题给排序题作参照。
    """
    tag = str(tag or '')
    pattern = next((p for name, p in ANCHOR_TYPES if name in tag), None)
    if not pattern:
        return None
    module = tag.split('-', 1)[0]
    pool = [q for q in _anchor_pool()
            if q.get('module') == module
            and re.search(pattern, f"{q.get('subtype')}{q.get('knowledge_points')}")]
    recent = [q for q in pool if q['year'] >= '2024'] or pool
    if not recent:
        return None
    q = recent[int(hashlib.sha256(f'{tag}|{key}'.encode()).hexdigest(), 16) % len(recent)]
    return {'source': f"粤{q['year']}第{q.get('number')}题", 'stem': q['stem'],
            'module': q.get('module'),
            'options': [{'key': k, 'text': v} for k, v in q['options'].items()], 'answer': q.get('correct_answer')}



def gd_batch_metrics(questions):
    groups = {}
    for q in questions:
        tag = (q.get('tags') or [''])[0].split('-')
        family = '逻辑填空' if len(tag) > 1 and tag[1] == '逻辑填空' else tag[2] if len(tag) > 2 else '未知'
        family = GD_FAMILY_ALIASES.get(family, family)
        groups.setdefault(family, []).append(q)
    return {family: {
        'count': len(rows),
        'stem_median': statistics.median(len(re.sub(r'\s', '', str(q['stem']))) for q in rows),
        'options_median': statistics.median(sum(len(re.sub(r'\s', '', o['text'])) for o in q['options']) for q in rows),
        'questions': [{'id': q['external_id'], 'stem_chars': len(re.sub(r'\s', '', q['stem']))} for q in rows],
    } for family, rows in groups.items()}


def task_contract_issues(question, tag):
    """只拦截可确定的任务漂移，其余交由考官按实际设问检查。"""
    stem = str(question.get('stem') or '')
    ask = re.split(r'[。\n]', stem)[-1].strip()
    if not ask and stem:
        ask = re.split(r'[。\n]', stem.rstrip('。\n'))[-1]
    issues = []
    if '中心理解题' in tag and re.search(r'不包括|未提及|没有提及|未涉及|无法得知|不能得出|理解不正确', ask):
        if not re.search(r'主旨|中心|意图|核心观点|方面|维度', ask):
            issues.append('中心理解题实际设问为细节选非，须改回概括或意图任务')
    if '@quoted-argument-intent' in tag and not re.search(r'[“「][^”」]+[”」]|举例|事例|例子|列举|例如|比如|说过|曾说|指出|写道', stem):
        issues.append('引语论证理解缺少引语或例证载体，不能退化成普通意图题')
    return issues


_PLAIN_NUMBER = re.compile(r"^\s*[+-]?\d+(?:\.\d+)?%?\s*$")
_NUMERIC_OPTION = re.compile(r"^[\s$\\{}0-9.,+\-*/^()A-Za-zπµ%×÷]+$")
# 带单位的数值选项：数值主体 + 最多 4 个汉字单位（天/种/人/分钟/元/克/立方米/万元…）。
# 2026-11-10：只认纯数值会把「300天」「65分钟」判成文字选项，换位后破坏单调顺序。
_NUMERIC_UNIT_OPTION = re.compile(r"^[\s$\\{}0-9.,+\-*/^()A-Za-zπµ%×÷]+[\u4e00-\u9fff]{1,4}$")


def _numeric_like(text: str) -> bool:
    text = str(text or "")
    if not re.search(r"\d", text):
        return False
    if _NUMERIC_OPTION.match(text):
        return True
    return bool(_NUMERIC_UNIT_OPTION.match(text))


def _numeric_options(texts: list[str]) -> bool:
    """四个选项都是数值、算式或带单位的数值（数量、资料的数值题）。

    这类选项必须按大小升序或降序排列；换位会直接破坏顺序，而且换完也无法再"摊平"——
    正确项的字母位置由它落在第几档决定。所以答案分布只能靠写题时分配数值来保证。
    带单位的数值（「335元」「65分钟」「30万立方米」）同样算数值，不能被当成文字选项换位。
    """
    return all(_numeric_like(text) for text in texts)
BALANCE_MODULES = {"言语理解与表达", "判断推理", "数量关系", "资料分析", "政治理论", "常识判断"}

_OPTION_MENTION = re.compile(
    r"(?P<prefix>(?:正确答案|答案)(?:为|是)?\s*[:：]?\s*|(?:故选|应选|选择|排除|选项|选)\s*)"
    r"(?P<answer>[ABCD](?:\s*[、，,和及与]\s*[ABCD])*)(?![A-Za-z])"
    r"|(?<![A-Za-z])(?P<item>[ABCD](?:\s*[、，,和及与]\s*[ABCD])*)"
    r"(?=\s*(?:选项|项(?!目)|[两三四234]项|均|都|皆))"
    r"|(?P<heading>^\s*(?:[-*]\s*)?(?:\*\*)?)(?P<label>[ABCD])(?=(?:\*\*)?[.．、:：）)])",
    re.MULTILINE,
)


def remap_option_mentions(text: str, src: str, dst: str) -> str:
    """只换选项称呼，保留逻辑变量A/B、监测点A和A项目等实体名。"""
    mapping = str.maketrans({src: dst, dst: src})

    def replace(match):
        field = next(name for name in ('answer', 'item', 'label') if match.group(name) is not None)
        start, end = match.span(field)
        offset = match.start()
        return match.group()[:start-offset] + match.group(field).translate(mapping) + match.group()[end-offset:]

    return _OPTION_MENTION.sub(replace, text)


def swap_answer_letters(question: dict, src: str, dst: str) -> bool:
    """选项、解析、形式化选项及原文核验的字母始终同步。"""
    from normalize_ai_batch import swap_option_pair

    texts = {field: question[field] for field in ('explanation', 'analysis')
             if isinstance(question.get(field), str)}
    if not swap_option_pair(question, src, dst):
        return False
    for field, text in texts.items():
        question[field] = remap_option_mentions(text, src, dst)
    formal = question.get('formal')
    if isinstance(formal, dict):
        for field in ('options', 'option_conclusions'):
            if isinstance(formal.get(field), dict):
                options = formal[field]
                options[src], options[dst] = options[dst], options[src]
    evidence = question.get('source_evidence')
    if isinstance(evidence, dict):
        for check in evidence.get('checks') or []:
            check['key'] = {src: dst, dst: src}.get(check.get('key'), check.get('key'))
            if isinstance(check.get('reason'), str):
                check['reason'] = remap_option_mentions(check['reason'], src, dst)
    return True


def letters_movable(question: dict) -> bool:
    """文字单选可换字母；带图题和固定正误含义的判断题保留。"""
    category = str(question.get("category") or "")
    if category not in BALANCE_MODULES:
        return False
    if str(question.get("question_type") or "single") != "single":
        return False
    options = [item for item in (question.get("options") or []) if isinstance(item, dict)]
    by_key = {str(item.get("key") or ""): item for item in options}
    if len(options) != 4 or set(by_key) != set("ABCD"):
        return False
    if str(question.get("answer") or "") not in set("ABCD"):
        return False
    texts = [str(by_key[key].get("text") or "") for key in "ABCD"]
    if question.get('stem_images') or question.get('explanation_images') or any(o.get('images') for o in options):
        return False
    # 2026-11-08：数量/资料的数值选项必须单调，不能靠换位摊平答案字母。
    if category in {'数量关系', '资料分析'} and _numeric_options(texts):
        return False
    return category != '言语理解与表达' or not all(_PLAIN_NUMBER.match(text) for text in texts)


def balance_answer_letters(questions: list[dict], *, locked: set[str], seed: str) -> int:
    """审核前把文字单选正确项摊到A–D；已通过题保持不动。"""
    from normalize_ai_batch import letter_counts

    fixed: list[str] = []
    movable: list[dict] = []
    for question in questions:
        if not isinstance(question, dict):
            continue
        if question.get('question_type', 'single') != 'single':
            continue
        answer = str(question.get("answer") or "")
        qid = str(question.get("external_id") or "")
        if qid in locked or not letters_movable(question):
            if answer in set("ABCD"):
                fixed.append(answer)
            continue
        movable.append(question)
    if len(fixed) + len(movable) < 2 or not movable:
        return 0
    ideal = dict(zip("ABCD", letter_counts(len(fixed) + len(movable))))
    counts: Counter[str] = Counter(fixed)
    rng = random.Random(seed)
    changed = 0
    for question in movable:
        deficit = {letter: ideal[letter] - counts[letter] for letter in "ABCD"}
        best = max(deficit.values())
        letter = rng.choice([item for item in "ABCD" if deficit[item] == best])
        counts[letter] += 1
        src = str(question.get("answer") or "")
        if src != letter and swap_answer_letters(question, src, letter):
            changed += 1
    return changed


def balance_verbal_letters(questions: list[dict], *, locked: set[str], seed: str) -> int:
    """兼容原言语专用调用；已通过题保持不动。"""
    return balance_answer_letters(questions, locked=locked, seed=seed)


def validate_answer_spread(questions: list[dict]) -> None:
    """DSH 已审题不能再换位；分布集中时退回派审前的打散步骤。"""
    counts = Counter(q['answer'] for q in questions if isinstance(q, dict) and letters_movable(q))
    total = sum(counts.values())
    if total >= 5 and max(counts.values()) > (2 * total + 4) // 5:
        raise ValueError('单选答案过度集中：先用 --balance-options 打散选项，再重新取claims并派审；不能沿用换位前的审核证据')


def verbal_groups(asks: list[dict]) -> list[list[dict]]:
    """先按题族分开，再按族的组大小切开。填空一组建 3 题，片段和语句一组建 2 题。"""
    grouped = sorted(asks, key=lambda ask: (FAMILY_ORDER.index(family_of(ask.get("tag"))), int(ask.get("index") or 0)))
    groups = []
    for family in FAMILY_ORDER:
        rows = [ask for ask in grouped if family_of(ask.get("tag")) == family]
        size = GROUP_SIZE[family]
        groups.extend(rows[start:start + size] for start in range(0, len(rows), size))
    return groups


def verbal_corpus_refs(offset: int = 0) -> str:
    """从 data/manual-verbal-corpus/ 读取最近权威语料摘要。按组轮换，避免同批挤到同一题材。"""
    try:
        base = Path(__file__).resolve().parents[1] / "data" / "manual-verbal-corpus"
        days = sorted(base.iterdir(), reverse=True) if base.is_dir() else []
        for day in days:
            corpus = day / "corpus.json"
            if not corpus.is_file():
                continue
            data = json.loads(corpus.read_text(encoding="utf-8"))
            refs = []
            for _cat, items in (data.get("results") or {}).items():
                for item in items:
                    if int(item.get("authority") or 0) < 3:
                        continue
                    summary = str(item.get("summary") or "")
                    title = str(item.get("title") or "")
                    if not title or len(summary) < 20:
                        continue
                    refs.append(f"- [{item.get('site')}] {title}：{summary[:300]}")
            if refs:
                start = offset * CORPUS_PER_GROUP % len(refs)
                picked = (refs[start:] + refs[:start])[:CORPUS_PER_GROUP]
                return "真实权威语料参考（仅作题材来源，可基于其主题改写题干，不得照抄原文段落）：\n" + "\n".join(picked)
    except Exception:
        return ""
    return ""


USAGE_EXAMPLES = """以下是校准辨析方式的反例，不是指定题材、选词或禁用表：
教育部《成语典》“饮鸩止渴”的比喻义是只顾解决眼前困难、不顾后患，不要求性命攸关；“因地制宜”按不同环境的实际情况采取适当办法，不限自然地理。
因此，排除一个选项可说“本文未呈现其所强调的眼前困境”，不能说“没有生命危险就不能用”；可比较“量力而行”的能力限度与“因地制宜”的具体条件，不能声称后者只能用于地域。
“恶意辩驳”可以成立：若整组不及“攻讦”，须指出题文从论点转向个人攻击的具体对象变化，不能说辩驳是中性词所以不能和恶意搭配。
“挤压空间”常见，不等于“剥夺空间”非法。正项常用只是正项依据，不能代替错项的真实缺陷；若完整代入后无法辨出唯一最佳，应改题或明确拒绝。
程度辨析同样先找反例：“轻微震荡”“文书工作吞噬大量时间但业务仍可维持”在通常语义上可以成立，不能把“震荡”一律解释为剧烈、把“吞噬”一律解释为彻底毁灭。须回到题内可见的程度和动作差别。
比喻表达如“点燃活力”不能仅因更常搭配“希望”而判非法；“卓有成效”常形容成果，也不能据此推出它不能修饰路径。可以说明某项在当前语境下不如另一项精准，不可捏造普遍用法禁令。
以上来源仅支持对应词义，不得声称查过其他词典或捏造引文。"""

USAGE = """你审核现代汉语教学断言和排序排除依据，不做选择题，不知道标答。核对摘取的解析原句是否有会误导学习的实质错误。
语句排序原句须逐项对照options的真实序列：声称某句对捆绑能排除B/D时，检查B/D是否实际违反它；四项共有的句对不能排除任何项。核对指代的内容与范围，不能强制所有指代都紧邻先行句。排序依据错误即REJECT，不受整体答案是否正确影响。
对于搭配禁令先反证：被声称不合法的词组能否在自然汉语中构成含义明确的用法？尝试造一个自然例句。
常用频率低不等于搭配错误，较不精确不等于不能使用。不能从常与A搭配推出不可与B搭配。
普遍禁令存在自然反例时返回REJECT；“在本题不贴切/搭配不当”须按原句对象和上下文核对，不要求证明在任何语境都不能用。
不因讲解简洁、没有穷尽词义或采用不同老师的正确解法而拒绝。不编造题干没有的前提，不把中性词一律排除于负面语境。
context为原题语境，用于判断“在本句不合适”和“任何场合均不合法”的区别；只有声称普遍禁用才用其他语境反证。一般的择优说明不因存在其他可用语境而判错。
reason说明具体含义冲突或自然反例，不能仅复述“习惯搭配”。
每句可能含多条理由，任何一条错误都应REJECT，不能因为总体择优结果成立而忽略错误释义或虚构限制。
仅调用一次submit_review提交全部结果。每个c编号对应同名输入断言，值为字符串，以PASS或REJECT开头，后接该句具体依据或自然反例。所有编号都必须返回。
""" + USAGE_EXAMPLES

DIFFICULTY = """默认按广东省考常规中档mid命题，既命中指定知识点，也须有必要的语境或近似选项辨析。
显式关键词直接对应、错项明显无关的入门题不充当mid；不为凑难度加术语、生僻词、空格或复杂句。
actual_difficulty按作答必需的辨析动作逐条对照，取所需最高一档：
easy：一步可得，关键词、关联词或语境线索直接指向答案，错项与正确项差别明显；
mid：需一次额外动作，如结合上下文语境比较、辨析一对近义词或搭配、识别一层转折/递进/让步，或排除一个与正确项接近的干扰；
hard：常规模型外还需多层隐含推断、反复回读或复杂交叉约束，明显超过常规语境比较。不能仅因多空、概括后比较、核对两个错项就定hard；一个强线索定项再检验其余空仍可为mid。
边界不必争论。
difficulty_reason简述实际作答依据。考官对照declared_difficulty，目标mid时实际easy或hard须REJECT并说明应调整的辨析结构；盲解独立评档，不迎合目标。入库记录实际评级，不虚标。"""

COMMON_RULES = """答案依据来自给定文段及通常汉语用法，不需要外部专业知识或猜命题人意图。
每题必须有唯一正确或唯一最佳选项；若另有同样好或更好的选项，或必须补隐含前提才能定答案，应拒绝。
不把“全部/唯一”自动判错或“可能/往往”自动判对。讲解卡限定考点范围，其口诀不能替代原文证据。
只核对考查任务与目标是否一致，不因问法、句式、主题、正确解法与参考卡不同而拒绝。
重复应指实际论证/辨析骨架和错项设计相同，不能仅因两题都用“不仅…更…”等连接词就判重复。
"""

FILL_RULES = """逻辑填空：把各组选项全部代入，核对搭配对象、语义轻重、感情色彩和上下句关系。
常规择优比较即可；不能仅因另一个词孤立看也能使用就判双解，也不能凭“更顺口”排除同样合适的选项。
词语搭配和适用对象须符合通常用法，不能把常见搭配说成唯一合法搭配；不能仅凭“显露”等隐喻就硬分听觉、视觉并排除词语。
成语实词综合可以是成语、实词或二者同题；子点细分限定辨析动作，不改变父级题型。
四项以相关常见词形成可比选择；按完整题内语境定唯一最佳，不能因为某词在别处也能用就判双解，也不要求多个错项完整代入都成立。
"""

SENTENCE_RULES = """语句表达：排序要按指代、时序、话题推进和衔接比较所有备选次序，不能以固定首句口诀代替判断。
排序解析声称排除某项前，逐一核对该项的实际序列。四项共有的句对不能用来排除任何一项；指代可能总结整个句群，不一律要求紧邻先行句。
排序题按句意编号时须打乱句子呈现顺序，不将原文自然顺序直接编号成①②③④⑤⑥；四项均用圈号表示完整序列。
语句填空按横线所在位置衔接前后话题，不能改成主旨概括。
接语须依据末尾话题和未完成的信息预测紧接内容，不能把尾句换个说法再当下一句。
"""

READING_RULES = """片段阅读：主旨和标题须覆盖文段核心与重点，不能要求错项在任何语境下都错误；部分符合、片面或范围不当可构成不最佳。
细节判断须区分原文支持、原文反驳、无法确定，并核对选正或选非；未提及不等于事实为假。
词句理解须在原语境解释指定词句，不能脱离文段另给词典义。
诗句古语匹配按观点关系或场景情绪作答；不得杜撰古诗古语，不拼接、改字后冒充原句。
"""

FAMILY_RULES = {"fill": FILL_RULES, "sentence": SENTENCE_RULES, "reading": READING_RULES}

READING_LEVEL = """片段阅读按广东常见结构命题：主旨可以在转折后、结尾或总分结构中明确出现，也可以需要归纳，不强行藏主旨。
干扰项对应片面概括、范围偏差、主体变化等常见误读，有一个需要比较的近项即可；不要求每项高度纠缠。
文段语体按theme_plan：带register的题按政论语体写；其余可用文化、社会、科普、经济评论等。
"""

# 广东2024—2026言语材料约一半是政论评论/讲话/政策解读体，逻辑填空和语句填空尤甚。
GOV_REGISTER = """政论语体（本组theme_plan带register的题）：
仿报刊评论、讲话、政策解读的口吻写议论段落：宏观表态，可用对仗、排比和公文惯用搭配；主旨常落在对策句、表态句或“既要……又要……”的辩证句。
自然使用规范时政用语，如高质量发展、中国式现代化、全面深化改革、新质生产力、人民群众、党员干部、基层治理；广东领域的题点明广东、南粤或粤港澳大湾区。
不写具体数字、日期、统计数据、排名、会议原话、领导人讲话原文或姓名，不编造文件名称与条文，需要时用概括表述；广东题可写百千万工程、绿美广东、横琴、前海、南沙、河套等工作名称，不附数据。
用规范常见表达，不用“闭环锁”“生存盘”“逻辑跃迁”“引信”这类生造或技术化比喻词。
政论逻辑填空：题干约80—120字（含设问），一两句议论即可，不铺陈案例、不先打比方再展开；按item的brief填成语或实词，填成语时可用“既不……也不……”式对举。四项至少一项与正确项真实相近，其余可有一两项语义明显偏离，与真题干扰项分布一致。
政论语句填空：横线句用简洁的论断或口号式短句（通常8—18字），不写成长概括句。
"""

SENTENCE_LEVEL = """语句表达按指代、时间与话题推进自然设题，不强制凑足捆绑点数量；排序找到关键句对后仍须检验全段顺序；
排序按指定变式覆盖时间演变、总分结构、指代句群、话题推进，不把各变式都改写为“背景—问题—原因—对策”。
mid排序须有至少一个需结合句意比较的竞争次序，如相同首句后的句群位置、阶段总结或分述与总括的先后；仅凭显式关联词配对或明显首句即定项的按easy评，不用术语和篇幅冒充难度。
语句填空的正确句要同时接住前后话题；接语要顺着末尾未完成的信息往下走，不能复述尾句。
"""

FILL_LEVEL = """逻辑填空接近省考真题火候：正确项和至少一个干扰项要在词义上接近，必须靠语境、搭配或程度才能分开；
禁止三项都是明显不通的词。多空允许先由一个线索较强的空锁定，再代入其他空验证；不强制所有空交叉制约。
"""

# 逻辑填空以前先由词库指定一个正确项，另外三项只能围着它凑，容易凑成“一个答案加三个陪跑”
# （如建设者/参与者/实践者 vs 弄潮儿）。真题是反过来的：先有一组近义/易混词，再挑一个填进语境。
# 现在不再指定词，改成先组词、再写文段。
FILL_DESIGN = """逻辑填空先组词、再写自然文段：
每个空对应的四项必须字数一致、词性及语法功能一致、表达类型一致：实词对实词、成语对成语、熟语对熟语、关联词对关联词。同题不同空可以类型不同，多空选项只用空格分隔。
先组语义相关的常见词，再写符合其语法位置的文段，不用加“性”、加修饰语或删改固定表达凑长度；四项等长仍须有真实近项。
程度或搭配的取舍须有题内可见线索，不给错项硬贴“彻底毁灭、只能用于人、不能作定语”等标签。遇到自然反例仍成立的表达，改为比较本题侧重；若没有足够线索择优，就改题。
至少一个错项与正项有真实可比性，用语境、搭配对象、程度或色彩作具体取舍。色彩可以成为有效依据，不为增加纠缠而抹掉明显线索。
词语必须真实存在；允许常见熟语，不生造词或用冷僻词拉难度。语境分析通常填实词、成语，不默认变成只填关联词；仅在指定关联词考法时专练关联词。
多空可先由一空排除，再核对其余空；不要求各空都独立复杂或强行互相制约。
解析先指出题内线索，再说明正确项与最近错项的实际差别；不必给每个词下词典式定义，不标注引文或词语的字数。其余项明显偏离时简述即可，不额外编造“完全丧失、只能形容人”等通用限制。禁止用“新闻常用”“读着更顺”“大家更熟”这类理由定答案。
"""

FILL_AUDIT = """逻辑填空核对整组选项的语境差别与唯一最佳依据。至少有一个真实可比的错项，不按可代入项数量或色彩差异机械判退。
允许由一空定项后验证其他空。生造词、臆造用法禁令或缺少可见线索区分等优选项须退回；不要为增加纠缠要求多个错项也完整成立。
每道逻辑填空另返回 option_group_check：
{"form_ok":true,"form_reason":"整组选项形式与语义场是否可比，有无突出正确项的外形线索",
"competitive":true,"closest_distractor":"B","contrast_reason":"正确项与最近错项分别在哪一层语境适合、又由什么具体差异择优",
"context_quote":"从当前题干原样摘出用于区分两项的至少6字"}。
closest_distractor必须是本题错项字母。不能只说“其他三个无关”“结合上下文”或复述正确项释义来证明竞争有效；须指出最近错项的可比之处，再核对题内取舍依据。
“牵一发而动全身／举重若轻／标本兼治／见微知著”配“微小变化牵动全局”的直白释义，不构成有效近项竞争：唯一长熟语在形式上突出，三个错项的语义维度也远离答案，应form_ok=false、competitive=false并退回，不能因答案唯一而PASS。
同一空四项字数、词性或表达类型不一致须退回，四项等长也不能单独成为通过理由。
option_group_check另含blank_checks，逐空按A至D原样列出：{"words":["有限","微弱","显著","巨大"],"kinds":["实词","实词","实词","实词"],"parts_of_speech":["形容词","形容词","形容词","形容词"]}。kinds只能是实词、成语、熟语、关联词；逐项核实，不因都能作定语就把成语标成实词。多空按空的顺序返回多个检查。
若只是关键词直配、其余项明显偏离，competitive=false；mid/hard须退回。显式easy可没有竞争近项，closest_distractor为空，但仍核对形式成组并说明具体依据。
"""

ORDER_AUDIT = """每道语句排序另返回order_checks数组，将解析中的排除依据转成可复算关系：
{"relation":"adjacent","sentences":"②③","excluded_options":["B","D"],"analysis_quote":"解析中使用这一关系排除对应选项的原句","reason":"题干中支持这一关系的具体句意"}。
relation只用before（先于，不要求紧邻）、adjacent（有向紧邻）、first（首句）、last（尾句）；前两种sentences为两个圈号，后两种为一个圈号。每条须为正确项满足、被排除项不满足的必要关系，所有错项须覆盖，不能排除正确项。
analysis_quote须原样摘自当前analysis。逐项实际核对，四项共有②③时，此捆绑不能排除B或D；不要编造捆绑被打断。先核查每条解析断言，再给PASS，不能因为标答正确就放过错误排除。
按最短充分路径评档，不能把无排除作用的句对和确定答案后的通读计作必要难度。
"""

BLIND_HEAD = "你是言语理解独立作答者，看不到答案、解析或请求难度。\n"
BLIND_TAIL = """steps先给最短充分作答路径，再核对其他选项是否同样成立，不强迫把每空每词都展开；difficulty_reason据最短路径评档。also_valid只列除answer之外同样或更适合的选项。
条件不足或存在等优答案时unsolvable=true并说明；所有字段必须填写。
只输出JSON：{"questions":[{"id":"...","answer":"A","steps":"逐项比较及语境依据",
"actual_difficulty":"mid","difficulty_reason":"实际必要辨析及竞争项",
"also_valid":[],"unsolvable":false,"reason":""}]}
"""

EXAMINER_HEAD = "你是言语命题审核者。自己核对文段与各选项，再核对解析，不以标答或盲解结论作证据。\n"
EXAMINER_TAIL = """kaodian_ok核对declared_kaofa与topic定义，analysis_check先摘录实际设问并说明任务，再核对是否匹配；不能把细节、词句、接语、标题都改成主旨，但不强制特定设问词。
中心概括不得偷换为“不包括/未提及”的细节排除；引语论证理解须有实际引语或例证并考其作用、关系或语境含义，不能只贴引号就改成泛泛主旨题。
题面换主题可以，但必须保持对指定考点的锻炼价值：仅换题材、考点空泛、滑向相邻考点的题判kaodian_ok=false。
style_ok检查表达清楚、条件完整、没有明显无关或重复的信息，结合gd_reference核对考点和解题负担。科技主题、专业术语及篇幅区别本身都不构成退回理由；只在必须依赖题外知识才能作答时补足信息。不得仅凭超出字数分位数拒绝，也不得为了短而删条件。难度按DIFFICULTY和声明档位核对。
analysis_ok核对核心依据、选项关键差异和结论，analysis_check简述核查依据。允许老师式的简洁讲解，不要求逐空解释每个词或穷尽所有推理路径。
逐句核查解析的排他理由：把“更贴切/更常见”说成另一个词“不能搭配/只能用于某对象/语法错误”，须找出真实的语义或语法冲突；
若只是频率或侧重差别，不能证明另项用法错误，应analysis_ok=false。尤其不能根据讲解卡的简化口诀制造用法禁令。
即使正确答案仍是唯一最佳，错误的排除理由也必须退回修订；核查所有选项，不把标答成立当作解析成立。
necessity_claims是程序摘取的高风险用法断言；整体解析仍按上述要求核对，不要求为每个普通说明句另建记录。每个输入claim_index必须返回一项necessity_checks。
核对这些句子的词义、原文依据与排除理由；会误导学习的错误判valid=false，不因合理择优说明不够绝对或不够详尽而拒绝。
对搭配禁令，先用被排除词组尝试构造自然且含义明确的句子；若可以成立，原解析不能再声称该搭配不合法。
每条返回claim_index/valid/reason，reason说明构造的反例或真正的语义语法冲突；没有断言则为空数组。brief_ok按用户额外要求审核。
variant_match：declared_brief注明“本题考法变式：xxx”时，核对本题实际设问结构与解题动作是否属于该变式，返回{"ok":true,"reason":"依据"}；
退回该考点最常见默认考法、或只换场景不换解题动作则ok=false并写明差在哪。没有注明考法变式就给{"ok":true,"reason":"无细分考法"}。
只输出JSON：{"questions":[{"id":"...","actual_difficulty":"mid","difficulty_reason":"实际辨析依据",
"analysis_check":"文段依据及逐项核查","necessity_checks":[{"claim_index":0,"valid":true,"reason":"语境依据"}],
"verdict":"PASS","difficulty_ok":true,"kaodian_ok":true,"style_ok":true,"analysis_ok":true,"brief_ok":true,
"variant_match":{"ok":true,"reason":"依据"},"issues":[]}]}
任一实质问题返回REJECT和原因。不因参考卡写了固定步骤就排斥另一种正确解法。
"""


def rules_for(families) -> str:
    chosen = [family for family in FAMILY_ORDER if family in set(families or ())] or list(FAMILY_ORDER)
    return COMMON_RULES + "".join(FAMILY_RULES[family] for family in chosen)


def blind_system(families=None) -> str:
    return BLIND_HEAD + DIFFICULTY + rules_for(families) + BLIND_TAIL


def examiner_system(families=None, has_fill: bool = False) -> str:
    audit = FILL_AUDIT if has_fill else ""
    if families is None or 'sentence' in families:
        audit += ORDER_AUDIT
    return EXAMINER_HEAD + DIFFICULTY + rules_for(families) + audit + EXAMINER_TAIL


def is_blind_system(system: str) -> bool:
    return str(system).startswith(BLIND_HEAD)


def is_examiner_system(system: str) -> bool:
    return str(system).startswith(EXAMINER_HEAD)


BLIND = blind_system()
EXAMINER = examiner_system()

WRITER_SCHEMA = {
    "type": "object", "required": ["questions"], "additionalProperties": False,
    "properties": {"questions": {"type": "array", "items": {
        "type": "object",
        "required": ["index", "stem", "options", "answer", "analysis", "kaodian_signal"],
        "additionalProperties": False,
        "properties": {
            "index": {"type": "integer"},
            **{key: {"type": "string"} for key in ("stem", "analysis", "kaodian_signal")},
            "answer": {"type": "string", "enum": ["A", "B", "C", "D"]},
            "unsuitable": {"type": "boolean"},
            "options": {"type": "array", "items": {
                "type": "object", "required": ["key", "text"], "additionalProperties": False,
                "properties": {"key": {"type": "string", "enum": ["A", "B", "C", "D"]},
                               "text": {"type": "string"}},
            }},
        },
    }}},
}


def writer_prompt(run, asks, kept, cards):
    # 词库指定词通道已停用；旧数据或 DSH 传进来的 vocab_word/vocab_brief 不再进提示词。
    asks = [{key: value for key, value in ask.items() if key not in ("vocab_word", "vocab_brief")} for ask in asks]
    families = {family_of(ask.get("tag")) for ask in asks}
    diffs = {str(ask.get("difficulty") or "auto") for ask in asks}
    extra = []
    if any('-@poetry-' in str(ask.get('tag')) or '名言引语' in str(ask.get('brief')) for ask in asks):
        extra.append('本组诗句古语匹配、名言引语填句的四个选项，只用以下已核验引文的完整text，'
                     '不得增删字、拼接或改成现代句；文段也不得另造所谓古语。先选语义关系再设计语境，'
                     '区分观点匹配与场景情绪；遇到两句同样适合就改语境或错项，不强行定答案。'
                     '目标mid的诗句匹配，先选至少一个与正确项同季节、同类景象或相近情绪的有效干扰项，'
                     '再用文段一个明确的情境或情感差异作唯一取舍；不能让三个错项都因季节、对象或基调明显无关而直接排除。'
                     '文段不得把正确诗句逐句散文化扩写或逐一复现其标志意象；过易退回时重做辨析关系和干扰项，不能只换场景、同义改写。'
                     '保留指定考法，靠一次必要比较达到mid，不叠加多层隐含线索拔高到hard。'
                     '按分配的theme_plan.domain设计送别、劳动、协作等具体情境，不因选项是古诗就把domain改成文化与教育。'
                     '新scene可用custom种子，但domain仍须符合本组蓝图；不为套种子捏造古诗。\n'
                     + json.dumps([{'text': q['text'], 'meaning': q['meaning']} for q in literary_quotes()], ensure_ascii=False))
    if "fill" in families:
        # 先组词再写文段，与难度无关；easy 题也要四项成组。
        extra.append(FILL_DESIGN)
    if any((ask.get("theme_plan") or {}).get("register") for ask in asks):
        extra.append(GOV_REGISTER)
    if diffs - {"easy"}:
        if "reading" in families:
            extra.append(READING_LEVEL)
        if "sentence" in families:
            extra.append(SENTENCE_LEVEL)
        if "fill" in families:
            extra.append(FILL_LEVEL)
        if "hard" in diffs and "reading" in families:
            extra.append("hard档片段：文段信息密度更高、论证层次更隐蔽；至少一个干扰项与正确项高度相似，正确答案必须是唯一最佳。")
    corpus = ""
    if families & {"reading", "sentence"}:
        offset = min(int(ask.get("index") or 1) for ask in asks) // 2
        corpus = verbal_corpus_refs(offset)
    lines = [
        "你负责广东省考言语理解文字题。items每项一道，保留全局index。",
        json.dumps({"items": asks, "topic_definitions": cards, "already_kept": kept}, ensure_ascii=False),
        "目标是让学生练到指定知识点。目录定义限定考查范围，讲解卡的口诀只是参考，不要求复制其步骤或表达。",
        "按items的目标档位命题。默认mid对齐广东省考常规真题难度，不出明显线索直接对应的入门题，也不为难度堆术语、空格或复杂干扰。",
        DIFFICULTY,
        gd_reference(asks),
        rules_for(families),
        *extra,
        *([corpus] if corpus else []),
        "文段、选词、文体、设问和正确解法自由设计；语境自然、信息完整，四项A/B/C/D中有唯一正确或唯一最佳项。",
        "按指定题型命题：填空须有空格，成语实词综合可以是成语、实词或混合，排序有句子和次序选项。不得把指定子点换成相邻考点。",
        "先完整代入选项，确认题文能支持择优。允许部分词都可用，只需整组选项能区分。不要为了证明标答而添设原文没有的前提。",
        "基础训练的干扰项可直接对应常见误读，含义差异清楚即可，不必四组都放近义表达。若两组只是“都通顺但一个更常见”，没有可见线索区分，就换一个干扰项；不要用搭配习惯或程度轻重的空泛断言强行定答案。",
        "analysis只保留足以决定选项的关键线索、答案依据和其他整组选项的主要差异，通常100至200字即可（不是字数硬限制）。某一空已能区分，就代入核对其他空，不再逐词排除。删除不影响作答的附带词义断言，不写词源、词素拆字或抽象/具体对象分类。",
        "按含义和上下文解释何者更贴切，不从中性词推出负面语境不可用，不把常见搭配当唯一合法搭配，不用机械拆字编造词义。",
        "无明确反驳的选项可说文段未支持，不把未提及写成事实错误。若题文不足以区分同等最佳项，应改题，而非在解析里强行排除。",
        "参考卡的易错提醒不是本题必须展示的词义规则：即使训练搭配或色彩，也只解释本题实际语义关系，不强行把其他自然表达说成搭配非法、色彩冲突或程度不够。",
        "同批题材和辨析关系有变化，不照搬参考卡例题、不靠换词换场景重复同题；优先自然常见语境，不全用抽象技术议论文。",
        "附有退回原因时解决具体问题；repair=analysis_only时保留原题干、选项与答案，只修解析并接受重审。若题目本身双解或标答无依据，返回unsuitable:true。",
        "kaodian_signal说明实际考查动作。解析直接给学生，不输出试错、改题草稿。遵守每个item的brief。",
        "近期句式参考：do_not_reuse_molds里的句式套路本组不要再用；recent_openings只作开头参考："
        + json.dumps({key: value for key, value in (run.get("yanyu_avoid") or {}).items()
                      if key in {"recent_molds", "do_not_reuse_molds", "recent_openings"}}, ensure_ascii=False),
        *([themes.theme_prompt_block(run, [a['index'] for a in asks])] if run.get("theme_plan") else []),
        "只输出JSON：{\"questions\":[{\"index\":1,\"stem\":\"...\",\"kaodian_signal\":\"...\","
        "\"options\":[{\"key\":\"A\",\"text\":\"...\"},{\"key\":\"B\",\"text\":\"...\"},{\"key\":\"C\",\"text\":\"...\"},{\"key\":\"D\",\"text\":\"...\"}],"
        "\"answer\":\"A\",\"analysis\":\"...\"}]}。使用中文引号，确实不能满足范围时可返回unsuitable:true。",
    ]
    return "\n".join(lines)
