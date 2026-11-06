"""数量文字题的命题与复算要求；目录、配额、补题和入库复用 quiz_lite。"""
import ast
import json
import re
from fractions import Fraction
from functools import lru_cache
from pathlib import Path

import theme_diversity as themes

CALIBRATION_POLICY = 'gd-quantity-reference-v1'
TRAINING_POLICY = 'gd-quantity-two-tier-v1'
STEM_POLICY = 'gd-quantity-short-v1'
REFERENCE_POLICIES = {CALIBRATION_POLICY, TRAINING_POLICY}


NUMBER_SEQUENCE_PREFIX = '数量关系-数字推理-'


def is_number_sequence_tag(tag):
    return str(tag or '').startswith(NUMBER_SEQUENCE_PREFIX)


FAMILY_ANCHOR_PRIORITY = ('递推数列', '多重数列', '分数数列', '幂次数列', '机械划分')


def family_reference_rows(tag, tiers=None):
    """数字推理放宽度量：本考点近三年没有真题时，借同类数字推理真题锚难度与结构。

    省考题型并非固定不变，多级数列之外的新考法随时可能加进来；没有同考点参照不该让整批规划失败，
    但参照仍须落在数字推理内部，不能跨到数学运算。数阵类参照要配图、结构不可比，排到最后；
    其余按“相邻项递推 → 分组 → 分数 → 幂次 → 机械”的远近取第一个。
    """
    base = str(tag or '').split('-@')[0]
    rows = [r for r in REFERENCE_ROWS()
            if is_number_sequence_tag(r['tag']) and str(r['tag']).split('-@')[0] != base
            and (tiers is None or r['difficulty'] in tiers)]

    def rank(row):
        name = str(row['tag'])
        point = name.split('-@')[0].split('-')[-1]
        order = (FAMILY_ANCHOR_PRIORITY.index(point) if point in FAMILY_ANCHOR_PRIORITY
                 else len(FAMILY_ANCHOR_PRIORITY))
        return ('grid-relations' in name, order, row['difficulty'] == 'hard', str(row['id']))

    return sorted(rows, key=rank)


def reference_rows(tag, tiers=None):
    """先找同变式的真题参照；同变式没有可用档位时，退到同考点的其他变式。

    变式只决定解题动作，考点和难度档仍可比；tiers 给定档位（如 {"easy","mid"}）时，
    同变式里只有更难档位就不再死守，改用同考点可用的中等参照。
    """
    tag = str(tag or '')
    keep = (lambda rows: rows) if tiers is None else (lambda rows: [r for r in rows if r['difficulty'] in tiers])
    exact = keep([r for r in REFERENCE_ROWS() if r['tag'] == tag])
    if exact:
        return exact, 'exact'
    base = tag.split('-@')[0]
    sibling = keep([r for r in REFERENCE_ROWS() if str(r['tag']).split('-@')[0] == base])
    return sibling, ('sibling' if sibling else 'none')


def REFERENCE_ROWS():
    from quantity_exam import REFERENCE
    return REFERENCE['references']


def reference_for(slot):
    tag = str(slot.get('tag') or '')
    match = re.search(r'广东(20\d{2}-\d+)', str(slot.get('brief') or ''))
    exact = [r for r in REFERENCE_ROWS() if r['tag'] == tag]
    base = tag.split('-@')[0]
    sibling = [r for r in REFERENCE_ROWS() if str(r['tag']).split('-@')[0] == base and r['tag'] != tag]
    rows = exact + sibling
    if not rows and is_number_sequence_tag(tag):
        rows = family_reference_rows(tag)
    if match:
        row = next((r for r in rows if r['id'] == match.group(1)), None)
    else:
        row = next(iter(rows), None)
    if not row:
        return None
    scope = 'exact' if row in exact else ('sibling' if row in sibling else 'family')
    year, number = map(int, row['id'].split('-'))
    original = next((q for q in reference_questions() if q['year'] == year and q['number'] == number), None)
    data = row.get('reference_data')
    if not data and original and '分数数列' not in row['tag'] and '题干缺失' not in original['stem']:
        data = {key: original[key] for key in ('stem', 'options', 'has_figure')}
    return {**row, **(data or {}), 'reference_scope': scope}


@lru_cache(maxsize=1)
def reference_questions():
    rows = []
    for year in (2024, 2025, 2026):
        path = next((Path(__file__).resolve().parents[1] / 'data/zhenti').glob(f'{year}年广东*.json'))
        data = json.loads(path.read_text(encoding='utf-8'))
        rows.extend({'year': year, 'number': q['number'], 'stem': q['stem'],
                     'options': q.get('options', {}), 'has_figure': q.get('has_figure', False)}
                    for q in data['questions'] if q['module'] == '数量关系')
    from quantity_exam import REFERENCE
    rows.extend({'year': int(r['id'].split('-')[0]), 'number': int(r['id'].split('-')[1]),
                 **r['reference_data']} for r in REFERENCE['references'] if r.get('reference_data'))
    return rows


def training_slots(slots):
    result = []
    for slot in slots:
        if slot.get('difficulty') == 'hard':
            raise ValueError('新数量训练仅支持基础与常规中等，不安排困难槽位')
        rows, scope = reference_rows(slot['tag'], tiers={'easy', 'mid'})
        reference = reference_for(slot)
        if reference and reference['difficulty'] == 'hard' and re.search(r'广东20\d{2}-\d+', str(slot.get('brief') or '')):
            raise ValueError('新数量训练不能绑定较难真题参照，请改选基础/常规中等参照')
        if not reference or reference['difficulty'] == 'hard':
            reference = next((r for r in rows if r['difficulty'] in {'easy', 'mid'}), None)
            if not reference and is_number_sequence_tag(slot['tag']):
                family = next((r for r in family_reference_rows(slot['tag'], tiers={'easy', 'mid'})), None)
                if family:
                    reference, scope = family, 'family'
        if not reference:
            raise ValueError(f"该考法缺少基础/常规中等真题参照：{slot['tag']}；请改选有参照的考法")
        scope = reference.get('reference_scope') or scope
        brief = str(slot.get('brief') or '')
        if not re.search(r'广东20\d{2}-\d+', brief):
            if scope == 'family':
                # 数字推理的新考法近三年没有真题：只借同类题锚难度与结构，不能写成考法依据，
                # 也不能用参照题的“只考什么”顶掉本题变式（2026-11-06 三题同构事故的同类错误）。
                # 变式本身的动作由 kaofa_variants 在下一步拼成“本题考法变式：…”，这里只补参照句。
                prefix = (f"本考法近三年广东真题未覆盖，难度与结构参照同类数字推理真题：广东{reference['id']}"
                          f"（{reference['title']}）；仍按本题变式命题，不照搬参照题的结构")
                brief = prefix + ('。' + brief if brief else '')
            elif scope == 'sibling':
                # 同考点参照只锚难度与结构，不能把参照变式的“只考什么”覆盖到本题变式上，
                # 否则会按参照的解题动作出题，把本题变式架空（2026-11-06 三题同构事故）。
                prefix = (f"真题难度与结构参照：广东{reference['id']}（{reference['title']}，同考点另一变式）；"
                          f"本题仍按上面的考法变式命题")
                brief = prefix + '。' + brief
            else:
                prefix = f"只考：{reference['brief']}。真题考法依据：广东{reference['id']}（{reference['title']}）"
                brief = prefix + '。' + brief
        result.append({**slot, 'brief': brief, 'reference_scope': scope})
    return result


def quantity_review_issues(question, examiner, slot, policy=CALIBRATION_POLICY, *, short_stem=False):
    reference = reference_for(slot)
    if not reference:
        return ['数量校准缺少同考法真题参照']
    check = examiner.get('quantity_check')
    if not isinstance(check, dict):
        return ['考官缺少 quantity_check 真题风格与难度校准证据']
    issues = quantity_stem_issues(question) if short_stem else []
    if policy == TRAINING_POLICY:
        if slot.get('difficulty') == 'hard' or reference['difficulty'] == 'hard':
            issues.append('日常训练不得使用困难槽位或较难真题作为生成参照')
        for field in ('training_value', 'added_burden'):
            if not isinstance(check.get(field), str) or not check[field].strip():
                issues.append(f'quantity_check 缺少 {field}')
        if check.get('burden_ok') is not True:
            issues.append('解题负担超出常规真题或存在无训练价值的附加限制')
    if check.get('reference_id') != reference['id']:
        issues.append('quantity_check.reference_id 与本题同考法真题参照不一致')
    for field in ('shortest_solution', 'difficulty_comparison', 'structure_reason'):
        if not isinstance(check.get(field), str) or not check[field].strip():
            issues.append(f'quantity_check 缺少 {field}')
    if check.get('structure_ok') is not True:
        issues.append('条件结构未对齐真题：' + str(check.get('structure_reason') or '缺少必要性依据'))
    removable = check.get('removable_text')
    if not isinstance(removable, list) or any(not isinstance(s, str) or not s.strip() for s in removable):
        issues.append('quantity_check.removable_text 须为可删除的题干原文数组')
    elif removable:
        issues.append('题面仍有可删除文字：' + '；'.join(removable))
    normalized = lambda s: re.sub(r'\s+', '', s).replace('（', '(').replace('）', ')')
    stem = normalized(str(question.get('stem') or question.get('content') or ''))
    if stem and any(stem == normalized(q['stem']) for q in reference_questions()):
        issues.append('题干直接复用本地真题原文或原数列，须设计新变式')
    return issues


REVIEW_CHECK = """本题附gd_reference时，考官必须给quantity_check：
{reference_id:参照题id, shortest_solution:本题最短充分解法,
difficulty_comparison:相对参照题增加或减少的必要思考, removable_text:[可删除的题干原文],
structure_ok:布尔值, structure_reason:条件组织是否与参照考法相当的具体理由}。
gd-quantity-two-tier-v1另须给training_value（本题训练的核心动作）、added_burden（相对参照新增的未知量、约束、分类或追踪负担；没有也须说明）、burden_ok布尔值。
先独立找出最短合理考场解法，再与参照题的解法比较。识别模型后仍需冗长枚举、反求额外参数、多轮折返或追踪例外，而这些不服务于核心考法时，burden_ok=false并退回，不以答案唯一正确放行。
先尝试删去目的、背景句和装饰修饰，再检查是否影响理解、求解或唯一性；确无可删才给空数组。
保留自然、完整的对象名称（如声屏障、机务组、建筑方案），不把任何可抽象成甲乙的名词都判冗余；不得因此要求补背景故事。
有可删文字必须REJECT；多套假设再问实际方案等结构，须按最短合理解法判断实际负担是否符合广东参照，不按方案数或阶段数一刀切。篇幅合规、难度相当且有训练价值时可以采用。
新训练数学运算题干通常不超过120字，硬上限140字（不含空白、公式命令和选项）；超过就重设计，不能删去必要条件硬压字数。
以最短正确解法（含代入、排除、比例、整体关系）评档，不按原解析行数、算术次数、术语或题长升级难度。
基础/中等/较难是教研判断，不是官方评级；参考档位是编排目标，允许如实评为其他档，不能为凑配额加条件。
不得照抄参照原题、原数列或只换同一场景的数字。"""

NUMBER_SEQUENCE_RULE = "数字推理只呈现数列本体和必要的填空提示，不写单位、统计口径、政策背景或应用场景，不把数列包装成数学应用题；数学运算才使用应用场景。数字推理题干短不算缺陷。数阵可保留数字表格与上、下、左、右、中心等必要位置说明，不提前透露运算规则。数阵用$$内的array数学数组对齐，行分隔符后留空白，不输出Markdown竖线表格。"

STEM_STYLE = """数量题恢复广东省考真题风格：开门见山，首句直接交代对象、任务或数量条件，随后给必要关系与明确设问。
数学运算保留自然、完整的对象名称，不追求逐字缩写；只保留识别对象、建立数学模型和消除歧义所需的信息；删除后不影响理解、条件或答案的背景句、修饰语必须删掉。
不写政策导语、行业介绍、工作意义、目的口号或背景故事；不得先铺一段背景再给数量条件，也不为题材多样性扩写业务流程。
例如直接写“某档案室需整理300份档案……”，不先介绍档案数字化的意义或专项行动背景。
常规数学运算题干以120字以内为目标，硬上限140字（不含空白、公式命令和选项），没有字数下限；必要条件装不下就重设计，不能省略机制、边界等必要信息，也不能移入选项、图片或附加材料绕过限制。
工程题允许多方案、多阶段或反求效率；不按结构本身判退，在篇幅合规的前提下，按最短合理解法核对广东省考常规难度与训练价值。
随机机制、时间边界、单位和会影响答案的规则必须保留；不能为缩短题干省略条件，也不提前揭示考生应推导的关系。
数字推理仍只给数列及必要填空提示。"""

STEM_STYLE += "\n保留真题必要关系和消歧条件；超出参照的附加限制应连同解题负担一起简化，不以必须组织条件或分类为由人为加难。"


def quantity_stem_issues(question):
    tags = question.get('tags') or []
    if question.get('category') != '数量关系' and not any(t.startswith('数量关系-') for t in tags):
        return []
    if themes.is_number_sequence(question):
        return []
    stem = str(question.get('stem') or question.get('content') or '')
    length = len(re.sub(r'\\[A-Za-z]+|[\s${}]', '', stem))
    issues = []
    if length > 140:
        issues.append(f'数学运算题干{length}字，超过140字上限；须重设计，不能省略必要条件')
    return issues


def sequence_stem_issues(question):
    if not themes.is_number_sequence(question):
        return []
    stem = str(question.get('stem') or question.get('content') or '')
    # Only conventional instructions may accompany a numerical sequence.
    text = re.sub(r'应填入|从所给|所给|选项|选出|满足|使|个|观察|下面|下列|数列|数字|规律|括号|填入|填空|选择|最恰当|最合适|符合|使之|一项|中的|应填|应为|应是|依次|根据|按照|问号|处|请|的|在|是|为', '', stem)
    if any('-@grid-relations' in str(tag) for tag in question.get('tags') or []):
        text = re.sub(r'下表|给出|数阵|外周|中心|对应|其中|运算|计算|得出|位置|表格|数值|缺失|同一|相同|同样|未知|组别|包含|遵循|填出|前|两|每|各|均|由|按|组|行|列|第|上|下|左|右|中|与|了|[一二三四五六七八九十百]+', '', text)
    issues = []
    if re.search(r'[\u4e00-\u9fff]', text):
        issues.append('数字推理题干只给数列本体，不得添加应用场景、背景故事或单位')
    if not question.get('stem_images') and len(re.findall(r'\d+', stem)) < 3:
        issues.append('数字推理题须有可识别的数列，不能仅给应用描述')
    return issues


# 解析复算：数量题的解析基本都是“算式 + 结论”，算式和结论对不上属于纯机械错误，
# 不该留给考官（2026-11-06 两套里 2 个 REJECT 都是这一类）。只查能确定求值的情形，
# 认不出的一律跳过，宁可漏报不发假警报。
MATH_SEGMENT = re.compile(r'\$\$(.+?)\$\$|\$(.+?)\$', re.S)
CLAIM_FOLLOW = re.compile(r'^\s*[，,。；;]?\s*(?:得|等于|=|即|为)\s*([0-9]+(?:\.[0-9]+)?)')
CLAIM_BEFORE = re.compile(r'「([0-9]+(?:\.[0-9]+)?)」[^「」]{0,24}?算[成得作]\s*$')
CLAIM_TOLERANCE = Fraction(1, 20)


def _to_python_number(expr):
    """把只含数字与四则运算的 TeX 片段转成 Python 表达式；含字母或未知命令时返回 None。"""
    text = str(expr)
    for _ in range(8):
        replaced = re.sub(r'\\frac\{([^{}]*)\}\{([^{}]*)\}', r'((\1)/(\2))', text)
        if replaced == text:
            break
        text = replaced
    text = (text.replace('\\times', '*').replace('\\cdot', '*').replace('\\div', '/')
            .replace('\\left', '').replace('\\right', ''))
    text = re.sub(r'\\[,;!]', '', text)
    text = re.sub(r'([0-9]+(?:\.[0-9]+)?)\s*\\?%', r'((\1)/100)', text)
    text = re.sub(r'[\s$]', '', text)
    text = text.replace('−', '-').replace('－', '-').replace('×', '*').replace('÷', '/')
    if not text or not re.fullmatch(r'[0-9+\-*/().]+', text):
        return None
    return text


def _fold(node):
    if isinstance(node, ast.Expression):
        return _fold(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return Fraction(str(node.value))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        value = _fold(node.operand)
        return None if value is None else -value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.UAdd):
        return _fold(node.operand)
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
        left, right = _fold(node.left), _fold(node.right)
        if left is None or right is None:
            return None
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        return None if right == 0 else left / right
    return None


def _evaluate(expr):
    python = _to_python_number(expr)
    if not python:
        return None
    try:
        tree = ast.parse(python, mode='eval')
    except SyntaxError:
        return None
    return _fold(tree)


def _linear_root(segment):
    """解 ax + b = c 这类一元一次方程；不是这个形状就返回 None。"""
    text = re.sub(r'[\s$]', '', str(segment))
    left, sep, right = text.partition('=')
    if not sep or '=' in right:
        return None
    match = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)?x((?:[+-][0-9]+(?:\.[0-9]+)?)*)', left)
    if not match:
        return None
    total = _evaluate(right)
    if total is None:
        return None
    coefficient = Fraction(match.group(1)) if match.group(1) else Fraction(1)
    if coefficient == 0:
        return None
    constant = sum((Fraction(token) for token in re.findall(r'[+-][0-9]+(?:\.[0-9]+)?', match.group(2) or '')),
                   Fraction(0))
    return (total - constant) / coefficient


def _claim_after(analysis, position):
    match = CLAIM_FOLLOW.match(analysis[position:])
    if not match:
        return None
    tail = analysis[position + match.end():position + match.end() + 1]
    return None if tail.startswith('%') else Fraction(match.group(1))


def _claim_before(analysis, position):
    match = CLAIM_BEFORE.search(analysis[max(0, position - 40):position])
    return Fraction(match.group(1)) if match else None


def _is_rounded(value, claim):
    """解析里 61÷5=12 这种取整写法不算错：只认与准确值同向的 floor/ceil。"""
    if claim.denominator != 1 or value.denominator == 1:
        return False
    return claim in {Fraction(value.numerator // value.denominator),
                     Fraction(-((-value.numerator) // value.denominator))}


def analysis_math_issues(question):
    """解析里的算式算不出它自己写的结论时退回；只判能确定求值的式子。"""
    tags = question.get('tags') or []
    if question.get('category') != '数量关系' and not any(str(t).startswith('数量关系-') for t in tags):
        return []
    analysis = str(question.get('analysis') or '')
    issues = []
    for match in MATH_SEGMENT.finditer(analysis):
        segment = (match.group(1) or match.group(2) or '').strip()
        if not segment or ',' in segment or segment.startswith('+'):
            continue
        if '=' in segment:
            sides = [part.strip() for part in segment.split('=') if part.strip()]
            if len(sides) == 2:
                left, right = _evaluate(sides[0]), _evaluate(sides[1])
                if left is not None and right is not None:
                    if left != right and not _is_rounded(left, right):
                        issues.append(f'解析算式不成立：${segment}$，左边为 {float(left):g}，右边为 {float(right):g}')
                    continue
                root = _linear_root(segment)
                claim = _claim_after(analysis, match.end())
                if root is not None and claim is not None and abs(claim - root) > CLAIM_TOLERANCE:
                    issues.append(
                        f'解析方程 ${segment}$ 解得 {float(root):.2f}，正文却写 {float(claim):g}')
            continue
        value = _evaluate(segment)
        if value is None:
            continue
        claim = _claim_after(analysis, match.end())
        source = '正文'
        if claim is None:
            claim, source = _claim_before(analysis, match.start()), '括注'
        if claim is not None and abs(claim - value) > CLAIM_TOLERANCE and not _is_rounded(value, claim):
            issues.append(
                f'解析算式 ${segment}$ 实为 {float(value):g}，{source}却写 {float(claim):g}')
    return issues

WRITER_SCHEMA = {
    'type': 'object', 'required': ['questions'], 'additionalProperties': False,
    'properties': {'questions': {'type': 'array', 'items': {
        'type': 'object', 'required': ['index', 'stem', 'options', 'answer', 'analysis'],
        'additionalProperties': False,
        'properties': {
            'index': {'type': 'integer'},
            **{k: {'type': 'string'} for k in ('stem', 'analysis')},
            'answer': {'type': 'string', 'enum': ['A', 'B', 'C', 'D']},
            'unsuitable': {'type': 'boolean'},
            'options': {'type': 'array', 'items': {
                'type': 'object', 'required': ['key', 'text'], 'additionalProperties': False,
                'properties': {'key': {'type': 'string', 'enum': ['A', 'B', 'C', 'D']},
                               'text': {'type': 'string'}},
            }},
        },
    }}},
}

DIFFICULTY = """数量日常训练仅安排easy基础与mid常规中等，以近三年广东同考法真题及其最短合理解法为标尺。
easy：识别关系后直接计算，直接、好算也是合格训练；mid：需要必要的条件整理、关系转换或少量分类，主要关系确定后能顺畅收尾。
hard仍用于识别并退回超出日常训练上限的题，不把它改标mid；不能按题长、术语、解析行数或算术次数机械评档。
gd-quantity-two-tier-v1中easy目标须实际easy，mid目标允许实际easy或mid，须如实记录；偏基础不因档位不足而加条件，任何一位审核认为hard都不得通过。
历史策略按其冻结规则校验，不修改历史题目的评级。答案唯一、条件完整、解析正确和考点命中仍须严格核查。"""

MATH = """先按题干全部条件独立求解，再核对选项。只允许使用题干给出的数据和通常的数学定义。
概率须明确随机机制、样本是否等可能、放回与否、是否独立，计数的分子分母用同一口径；条件概率须用条件下的样本空间。
“平均分配”只说明各组人数相等，不说明各种分配等可能；不得自行补上均匀随机假设。先找出题干定义的抽样机制，
再列样本空间；题干若未定义所求概率的机制，应判条件不足，不能因解析用了组合数就认可其假设。
多个对象各自等可能不代表彼此独立；用乘法计数或概率相乘时，核对联合机制是否由题干支持。
最值要同时证明界限和可达性，检验更优值（包括不在选项里的相邻整数），一种可行构造不等于最优或唯一构造。
工程等题须核对单位、效率、时段和交接时点。不要把隐含假设当成已知；同向不等式的两个界不能相互比较。
人员离开、返回与效率变化须明确先后时间段；“合作施工X天后”表示这X天双方都在岗，不能又将未定位的“期间曾离开”扣进这X天。
若意指从开工起经过X个自然日，应明确如此表述，并说明离岗是否发生在该时点之前、之后或跨过该时点。复核须按题干文字排时间线，不能只算累计人天正确就通过含糊或矛盾的施工过程。
轮休叠加周末或节假日时，必须明确周期起点，以及额外休息是否影响原周期推进：按自然日继续、暂停计数或重新计数不能靠解析补定。
“连续工作5天后休息”与“固定6个自然日周期、前5天计划工作”含义不同；若额外休息打断连续工作，不能仍直接按自然日取模。
复核时用不同合理计数口径检验是否产生不同答案；题干未排除会改变答案的另一口径，必须拒绝并说明缺少的规则。
解析不必照抄讲解卡的固定步骤，任何适用且正确的解法均可；重点是解题所必需的考点命中目标，不能换成相邻考点。
讲解卡定义训练范围，但卡内数学断言仍须验证，不能拿它替代证明；遇到“只能、不能、必须”先找反例，
只保留有条件支持的结论。工程总量可任选一致单位，单独或合作完工时间均可用于合理赋值。
星期日期题使用具体公历年份和日期，不用“某年”代替年份；平闰年、月天数或起点星期本身是考查步骤时，
必须留给考生判断，不在题干直接报出这些结论（如“该月共有31天”也不允许）。数字和实际日历必须相容。
格式：分数、根号、π等公式一律写在$…$内，带分数写成$10\\frac{10}{11}$，不得裸写\\frac。
概率数据和选项可按参照真题采用百分数、小数或最简分数，选择清楚好算的形式，不为了统一格式增加换算负担；分数须放在数学环境内。"""

BLIND = "你是数量关系独立解题人，看不到命题答案与解析。\n" + NUMBER_SEQUENCE_RULE + "\n" + MATH + "\n" + DIFFICULTY + """
每题独立作答，核验四个选项的唯一性。无正确选项、条件不足或矛盾时，unsolvable=true并说明原因。
steps给可核查的关键计算、分类或构造，不要为匹配选项倒推。actual_difficulty独立填写easy/mid/hard。
每题都须给出unsolvable布尔值和also_valid数组，即使题目正常且没有其他正确项也不能省略。
只输出JSON：{"questions":[{"id":"...","answer":"A","steps":"独立计算过程",
"actual_difficulty":"mid","difficulty_reason":"实际解题负担","also_valid":[],"unsolvable":false,"reason":""}]}
"""

EXAMINER = "你是数量关系复核人，须重新计算而非替命题人论证答案。\n" + NUMBER_SEQUENCE_RULE + "\n" + STEM_STYLE + "\n" + MATH + "\n" + DIFFICULTY + """
逐题检查：kaodian_ok（关键考法符合当前定义）、style_ok（表述清楚且适合行测）、analysis_ok（答案与推导正确）、
brief_ok（满足用户额外要求）、difficulty_ok（按本批冻结策略及上文难度规则判断，不能为档位不足加条件）。
style_ok必须核对开门见山和信息必要性：有可删且不影响理解或求解的背景铺垫、政策口号、行业介绍或业务叙事，
即使答案正确也须style_ok=false、verdict=REJECT，并在issues指出具体冗余原句及压缩方向。新训练超过140字须退回重设计；不按方案数或阶段数判退，实际难度仍须贴合广东参照。
先独立核对题干，再查原解析的每一个关键推断；即使最终答案对，中间错误也须拒绝。
necessity_claims中的每条原句逐一检验，不能把“可取”当“只能”；先尝试构造满足原题的反例。
analysis_check写出核查的算式、样本空间或边界与构造，不得只写“正确”。
题面情境、解法或表述与参考卡不同，不构成拒绝理由；真正改考相邻知识点才拒绝。
sibling_topics列出当前目录中的相邻考点；核对核心求解任务是否已落到另列考点，不能只凭题面用了工程等情境就认定命中。
variant_match：declared_brief注明“本题考法变式：xxx”时，核对本题实际设问结构与解题动作是否属于该变式，返回{"ok":true,"reason":"依据"}；
退回该考点最常见默认考法、或只换场景不换解题动作则ok=false并写明差在哪。没有注明考法变式就给{"ok":true,"reason":"无细分考法"}。
只输出JSON：{"questions":[{"id":"...","actual_difficulty":"mid","difficulty_reason":"实际解题负担",
"analysis_check":"复算依据","necessity_checks":[{"claim_index":0,"valid":true,"reason":"证明或反例"}],
"verdict":"PASS","difficulty_ok":true,"kaodian_ok":true,"style_ok":true,"analysis_ok":true,"brief_ok":true,
"variant_match":{"ok":true,"reason":"依据"},"issues":[]}]}
任一实质检查不通过返回REJECT及具体原因；没有必要性原句则necessity_checks为空数组。
"""

def writer_prompt(run, asks, kept, cards):
    return "\n".join([
        "你负责广东省考数量关系文字题命题。按items每项出一道，保留全局index。",
        json.dumps({"batch_id": run["batch_id"], "items": asks,
                    "exam_difficulty_policy": run.get("exam_difficulty_policy"),
                    "topic_definitions": cards,
                    "sibling_topics": {s['tag']: s.get('sibling_topics', []) for s in run.get('slots', [])
                                       if s['tag'] in cards}}, ensure_ascii=False),
        NUMBER_SEQUENCE_RULE,
        STEM_STYLE,
        *(['同考法真题参照（只学必要关系与负担，不抄题）：' + json.dumps(
            [reference_for(s) for s in run.get('slots', []) if reference_for(s)], ensure_ascii=False)]
          if run.get('exam_difficulty_policy') in REFERENCE_POLICIES else []),
        "知识定义限定训练范围，不是固定题面或解法模板。情境、数据、表达、解题路线由你设计。",
        "sibling_topics是当前目录另列的相邻考点，不是候选出题范围；按关键求解任务区分，不能只换情境就冒充目标考点。",
        "只有用户明确要求同构训练时才固定结构；通常应有不同条件组合和问法，避免同场景只换数字。",
        "auto批次自主安排基础与进阶，不固定各档数量；同一子点的多道题须有不同的必要推理动作或所求关系，换场景、改数字不算变式。",
        "设计时对照本批已生成题干，改变必要解题动作或所求关系，避免同一公式连续直套；不输出设计过程。",
        "先选参照真题的核心动作并设计最短考场解法，再确定自洽数据和题干；不叠加其他模型，不反求额外参数制造难度。",
        "难度来自目标考点的条件组织、关系转换或合理分类，不来自大数、术语和冗长计算，也不能为了升档偷换到相邻子点。",
        "用含代入、排除、比例、整体关系的最短合理解法自查实际负担；同考点不等于同难度，基础题不为凑中等增加限制。",
        "若上一轮退回，修正被指出的错误或多余负担；不因过于直接而叠加条件，不仅换场景。只输出最终题稿。",
        DIFFICULTY, MATH,
        *(["本冻结批次使用gd-quantity-reference-v1，档位仅作编排目标，按同考法参照和最短解法如实评级。"]
          if run.get('exam_difficulty_policy') == CALIBRATION_POLICY else []),
        "先设计自洽条件并完整求解，再设置一个正确项和三个有区分度的错项。",
        "四项A/B/C/D；数值选项按大小排列。答案字母自然分散，不为凑字母改数据。",
        "纯文字，题干给足数据，模拟情境不冒充真实统计；不出需图才能理解的题。",
        "analysis给考生看，保留完整关键推导，不输出试算、自改答案等草稿。",
        "本批已生成题干（避免重复）：" + json.dumps(kept, ensure_ascii=False),
        *([themes.theme_prompt_block(run, [a['index'] for a in asks])] if run.get("theme_plan") else []),
        '完成设计与复算后，只调用一次submit_questions，按工具字段提交本组所有最终题目并保留items的全局index。',
        '不在正文输出JSON、markdown、试算或修改稿，不提交多个版本；analysis不得用省略号占位。确实无法满足指定考点或明确难度时标记unsuitable:true。',
    ])
