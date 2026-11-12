"""Auditable arithmetic and style checks for the scoped Gemini workers."""
import json
import math
import re
from decimal import Decimal, ROUND_HALF_UP

VERSION = "gd-agent-v3"
DETAIL_MAX = 6
READING_PROFILES = {"text": (320, 800, 0), "table_only": (0, 60, 5),
                    "chart": (0, 300, 3), "mixed": (0, 500, 1)}
GD_PLACES = ("广东", "广州", "深圳", "珠海", "汕头", "佛山", "韶关", "湛江", "肇庆", "江门", "茂名", "惠州",
             "梅州", "汕尾", "河源", "阳江", "清远", "东莞", "中山", "潮州", "揭阳", "云浮", "珠三角", "粤东",
             "粤西", "粤北", "大湾区", "横琴", "前海", "南沙")
PLACEHOLDER = re.compile(r"(?<![A-Za-z])[A-Z]\s*[省市县区]|某(?:省|市|县|区|地区)|[甲乙丙丁][省市县]")
ARTIFICIAL = re.compile(r"严格限定|统计范围(?:仅|只)?(?:限定|限于)|本次统计范围|仅限于本|用于(?:命题|干扰|凑)|作为干扰")
VAGUE = re.compile(r"计算失误|计算错误|估算误差|估算偏差|计算偏差|粗心|口算失误|误差所致")
# 考生不会犯的凑数公式：除以(1+2r)一类、(r1+r2)×(1+r) 一类。
CONTRIVED = (
    re.compile(r"(?<![\d.])1\s*[+＋\-−－]\s*[2-9]\s*(?:[×*]\s*\(?\s*\d|r\b)"),
    re.compile(r"\(\s*\d+(?:\.\d+)?\s*[%％]\s*[+＋]\s*\d+(?:\.\d+)?\s*[%％]\s*\)\s*[×*]\s*\(\s*1\s*[+＋]"),
)
ARITH = re.compile(r"\d(?:\.\d+)?\s*[%％]?\s*\)?\s*[×÷*/+＋\-−－]\s*\(?\s*\d")
MATERIAL_RULES = """材料验收清单：
先生成多一至两位小数的原创底层金额，按同一底数推导总计，再把各数分别四舍五入到公报显示精度。
有穷尽分项才提供舍入台账，允许展示分项和等于合计；不得为凑台账添加无关指标，不能直接给合计加0.1造假。计数保持整数。
地名用广东省及其地市真实名称；禁止G省、S市、某省等占位，禁止“本次统计范围严格限定为”等人造口径句。
不穷尽的部分列举不得当作舍入缺口。面向考生的材料不要写现价口径或四舍五入分项差异的附注。
material额外携带rounding_checks数组（仅供验收，不给考生看），每组格式：
{"label":"2024年某指标合计","unit":"亿元","places":1,
 "parts":[{"label":"甲","raw":"114.36","shown":"114.4"},{"label":"乙","raw":"86.16","shown":"86.2"}],
 "total":{"label":"合计","raw":"200.52","shown":"200.5"}}
示例数字不得照抄；raw总计必须精确等于raw分项和，每个shown必须等于自身raw四舍五入结果。
所有shown及其指标须出现在正文或结构化图表；年份、地区、单位、范围须一致。不得为凑台账新添无关组。
正文与图表内的全部总分关系都要核对，台账不能代替统计口径审查。
审查增长率反推时也须尊重显示精度，不能通过更改答案或放宽容差掩盖不自洽。"""

QUESTION_RULES = f"""新增轨A质量清单：
问比重、占比、利润率等比率的两期变化，使用“上升/下降多少个百分点”，不问这些比率本身相对增长百分之几。
growth槽可问营业收入/利润额等绝对指标的同比增长率，不可为了百分点问法偷换槽位/主标签。
混合槽如问两部分的倍数关系，正确结果不得精确或按选项精度近似落成整数倍（例如5.0倍）；
不能微调标答，须依据合理底层数据更换取数对象或重设材料。优先自然混合加权增速，避免反推整数配比。
四个选项的错误路径须可实际复现；禁止审核用“计算失误/取数错误”等泛话替缺乏依据的干扰项辩护。
计算题解析须逐个写“X项：错误算式=结果”，程序会检查每个错误选项字母后紧跟算式；解析出现“计算失误/估算误差/粗心”即退回。
数值选项按真题需要取整或保留小数，显示值须不同且答案唯一；不统一要求3%间距，不禁止整数百分比。
错项与正确值的差距须≥2%，且四个选项按3位有效数字取整后互不相同；增长率绝对值小于8%时禁用“现期×(1−r)”错项（与÷(1+r)只差r²，考生无法区分）；相邻主体数值与正确主体相差不到5%时不得当分子错项。
差额/差值增长率题不得用“两增速相减”作干扰项，选项间距须≥2个百分点。饼图干扰项至少有一个扇区与正确图相差4个百分点以上，不得靠对调两个相近扇区（如23.8%与22.5%）制造错项。
图表主导篇多数题必须读取图表；图文混合篇按计划分工。解析明确取数位置，不得重复正文数字冒充读图。
问“高/低多少个百分点”的题，任何干扰项都不得等于两增速的相对比值（如7.4%与5.0%时的48.0%、1.48倍），否则按相对比较也成立形成双答案。
直接查找、文字理解和读图题按广东真题安排，同篇可有两题，全卷至多{DETAIL_MAX}题。
综合分析逐项给材料依据，涉及计算的陈述给算式；不强制每篇末题综合判断，不强制四篇问法不同。
解析中明确列出的纯数字算式须与写出的结果在展示精度内一致。按舍入后的增速反推基期，
结果可能与图表直接给的上年数略有不同；不得把图表旧数伪写成反推算式的计算结果。
选项图只用于槽位kind=chart_match的图表匹配题：四个选项都给figure数据，图中不标数值，正确图须与材料算出的值一致，干扰图凭形状可区分。饼图每一块都必须为正数且占比不低于8%，不得把某一块写成0。
区间式、升降+程度式选项按槽位option_format出，calculation写ranges；计数题选项为个数，排序题选项为四种排列。"""


def rounding_issues(material):
    errors = []
    groups = material.get("rounding_checks")
    if not isinstance(groups, list) or len(groups) > 12:
        return ["须提供rounding_checks数组；没有穷尽分项时写空数组"]
    visible = str(material.get("content") or "") + json.dumps(material.get("figure") or {}, ensure_ascii=False)
    numbers = {Decimal(s) for s in re.findall(r"-?\d+(?:\.\d+)?", visible)}
    for group in groups:
        try:
            places = group["places"]
            if type(places) is not int or not 0 <= places <= 3:
                raise ValueError("places须为0—3")
            if not group.get("label") or not group.get("unit"):
                raise ValueError("须标明具体指标/年份和单位")
            parts, total = group["parts"], group["total"]
            if not isinstance(parts, list) or not 2 <= len(parts) <= 24:
                raise ValueError("穷尽分项须为2—24项")
            quantum = Decimal(1).scaleb(-places)
            for item in [*parts, total]:
                raw, shown = Decimal(str(item["raw"])), Decimal(str(item["shown"]))
                if not item.get("label") or not raw.is_finite() or not shown.is_finite():
                    raise ValueError("分项标签/有限数值缺失")
                if raw.quantize(quantum, rounding=ROUND_HALF_UP) != shown:
                    raise ValueError(f"{item['label']}显示值不等于底数按精度舍入")
                if shown not in numbers:
                    raise ValueError(f"{item['label']}显示值不在正文或图表中")
            if sum(Decimal(str(p["raw"])) for p in parts) != Decimal(str(total["raw"])):
                raise ValueError("底层分项之和不等于底层总计，禁止人为改合计")
        except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
            errors.append(f"舍入台账无效：{exc}")
    if re.search(r"按现价|现价名义|现价计算|现行价格|四舍五入|分项之和与总计略有差异", str(material.get("content") or "")):
        errors.append("不要在材料中写现价口径或四舍五入分项差异的附注")
    return errors


def explanation_math_issues(text):
    """Check explicit literal arithmetic only; symbolic/estimate reasoning stays with reviewers."""
    from quality_orchestrator import safe_eval
    text = text.replace("\\n", "\n")
    pattern = r"(?:≈|=|＝)\s*(-?\d+(?:\.\d+)?)(%|％|个百分点)?"
    issues = []
    for match in re.finditer(pattern, text):
        # The RHS must be a complete number, not the start of another expression in a chain.
        if re.match(r"\s*[+＋*/×÷−－-]", text[match.end():]):
            continue
        left = re.search(r"[\d.\s()＋+*/×÷−－%％-]+$", text[:match.start()])
        if not left:
            continue
        expression = left[0].strip()
        shown, unit = match.groups()
        if not re.search(r"[+＋*/×÷]|(?<=\d)\s*[-−－]", expression):
            continue
        expression = expression.translate(str.maketrans("×÷−－＋", "*/--+"))
        expression = re.sub(r"(\d+(?:\.\d+)?)\s*[%％]", r"(\1/100)", expression)
        try:
            raw = float(safe_eval(expression))
            digits = len(shown.split(".")[1]) if "." in shown else 0
            tolerance = 0.5 * 10 ** -digits + 1e-8
            # 带%或“个百分点”时两种写法都合法：318.7÷1184.3≈26.91%（比值×100）与9.4−6.4=3.00个百分点（百分数直接运算）。
            candidates = (raw * 100, raw) if unit else (raw,)
            value = min(candidates, key=lambda v: abs(v - float(shown)))
            if math.isfinite(value) and abs(value - float(shown)) > tolerance:
                issues.append(f"解析算式不符展示精度：{left[0].strip()}{match[0]}；复算为{value:.8g}，须修正结果或明确改写估算过程")
        except (ValueError, SyntaxError, TypeError, ArithmeticError):
            continue  # Incomplete or symbolic fragments are not a mechanical proof.
    return issues


def material_text_issues(material):
    content = str(material.get("content") or "")
    visible = content + json.dumps(material.get("figure") or {}, ensure_ascii=False)
    errors = []
    if PLACEHOLDER.search(visible):
        errors.append(f"材料使用占位地名「{PLACEHOLDER.search(visible)[0]}」；改用广东省或地市真实名称")
    if not any(place in visible for place in GD_PLACES):
        errors.append("材料须使用广东省或其地市真实地名（如广东省、深圳、广州、佛山、东莞）")
    if ARTIFICIAL.search(content):
        errors.append(f"材料含人造口径句或命题提示「{ARTIFICIAL.search(content)[0]}」；按统计公报自然行文")
    percents = re.findall(r"(\d+(?:\.\d+)?)\s*[%％]", visible)
    integers = [p for p in percents if "." not in p]
    if material.get("reading_profile") is None and len(percents) >= 4 and len(integers) * 3 > len(percents):
        errors.append(f"材料百分比过整：{len(integers)}/{len(percents)}个为整数百分比，至少三分之二应带小数")
    return errors


def _option_values(question):
    values = {}
    for option in question.get("options") or []:
        text = re.sub(r"(?:19|20)\d{2}\s*年", "", str(option.get("text") or ""))
        numbers = re.findall(r"\d+(?:\.\d+)?", text)
        if len(numbers) != 1:
            return {}
        value = float(numbers[0])
        values[str(option.get("key"))] = -value if re.search(r"下降|降低|减少|回落|负", text) else value
    return values


def _option_unit(option):
    text = str(option.get("text") or "")
    for unit in ("百分点", "倍", "%", "％"):
        if unit in text:
            return "%" if unit == "％" else unit
    return ""


def _decimals(text):
    found = set()
    for token in re.findall(r"\d+(?:\.\d+)?", str(text)):
        try:
            found.add(Decimal(token).normalize())
        except ArithmeticError:
            continue
    return found


def _figure_values(figure):
    figure = figure or {}
    values = [v for series in figure.get("series") or [] for v in series.get("values") or []]
    values += [cell for row in figure.get("rows") or [] for cell in row[1:]]
    return _decimals(" ".join(str(v).replace(",", "") for v in values))


KIND_STEM_RULES = {
    "annual_growth": (r"年均", "年均增长题干须含“年均”"),
    "multiple": (r"倍", "倍数题须问“多少倍”"),
    "average": (r"平均|人均|户均|均价|每(?:个|家|人|户|件|吨|亩|台|辆|艘|项)|单位", "平均数题须问平均数、人均/户均等或其增速"),
    "share": (r"比重|占|份额", "比重题须问占比或比重"),
    "share_change": (r"比重|占比|份额", "比重变化题须问比重的两期变化"),
    "percentage_point": (r"百分点", "百分点题须在题干或选项使用“个百分点”"),
    "average_diff": (r"平均|人均|户均|均价|每(?:个|家|人|户|件|吨|亩|台|辆|艘|项|笔|次|架|名)", "平均数差值题须问平均数（人均、平均每…）的差值或比较"),
    "count": (r"几个|几项|几类|几年|几种|几家|有几|多少个|有\s*[（(]\s*[）)]\s*[个项类年种家]", "计数题须问“有几个”或“有（ ）个”"),
    "sort": (r"排序|排列|从高到低|从大到小|从多到少|由高到低|由大到小", "排序题须要求按某指标排序"),
    "projection": (r"如|若|假设|保持|按此|照此", "假设推算题须写明假设条件"),
    "delta_share": (r"增量|增加值|增长量|贡献|拉动|新增", "增量占比题须问增量占比、贡献率或拉动"),
    "cumulative": (r"累计|月均|日均|当月|季度|[一二三四]季度|\d+\s*[~～—\-－至]\s*\d+\s*月", "累计题须涉及累计、当月、季度或月均"),
    "chart_match": (r"图", "图表匹配题须问哪幅图最能反映"),
}

# 文字理解按蓝图分配的变式分派措辞：中心理解型和细节判断题各用各的词表。
# 资料分析的文字理解槽是“定位题”：回原文找词找句，不是言语理解的主旨/意图/出处题。
# 2026-11-06 修正：原来只按 kind 查一张细节判断词表，分配给 text-theme 的题写
# 「围绕/聚焦/目标」全被误退，只能靠猜「主题」两个字才过。
# 2026-11-07 修正：问法多样性在“定位”框架内做，不借用主旨概括、目的作用、材料出处等言语问法。
TEXT_READING_STEM_RULES = {
    "text-theme": (
        r"主题|主题词|口号|围绕|核心表述|关键词",
        "文字理解题（主题词定位）：问资料中某个专项/行动的提法、口号或主题词，选项是原文里的词，不做概括"),
    "text-action": (
        r"做法|措施|举措|抓手|路径|机制",
        "文字理解题（做法举措定位）：问资料中该项工作的具体做法或举措，选项逐条对应原文句子"),
    "text-object": (
        r"对象|面向|针对|覆盖|范围|群体",
        "文字理解题（对象范围定位）：问该项工作面向的对象、覆盖范围或针对的问题，选项对应原文表述"),
    "text-quote": (
        r"表述|原文|资料中提到|提及|说法|符合",
        "文字理解题（原文表述定位）：问资料中关于某项工作的表述，四个选项都与原文可比对，错项有明确出入"),
    "text-not-mentioned": (
        r"未提及|未提到|没有提到|不包括|不属于",
        "文字理解题（未提及排除）：问资料未提及或不属于的内容，解析逐项指出原文有无"),
}
TEXT_READING_FAMILIES = (
    ("absent", re.compile(r"未提及|未提到|没有提到|不包括|不属于")),
    ("quote", re.compile(r"表述|原文|资料中提到|提及|说法|符合")),
    ("object", re.compile(r"对象|面向|针对|覆盖|范围|群体")),
    ("action", re.compile(r"做法|措施|举措|抓手|路径|机制")),
    ("theme", re.compile(r"主题|主题词|口号|围绕|核心表述|关键词")),
)
TEXT_READING_FAMILY_LABELS = {"theme": "主题词定位", "action": "做法举措定位", "object": "对象范围定位",
                              "quote": "原文表述定位", "absent": "未提及排除", "other": "其他"}


def text_reading_family(stem):
    text = str(stem or "")
    for name, pattern in TEXT_READING_FAMILIES:
        if pattern.search(text):
            return name
    return "other"


TEXT_READING_DEFAULT_STEM_RULE = (
    r"主题|主题词|口号|围绕|核心表述|关键词|做法|措施|举措|抓手|路径|机制|对象|面向|针对|覆盖|范围|群体"
    r"|表述|原文|资料中提到|提及|说法|符合|未提及|未提到|没有提到|不包括|不属于",
    "文字理解题须按“定位”设问（回原文找主题词、做法、对象、表述或未提及项），不做主旨概括、不问目的作用或材料出处",
)


def stem_rule_for(slot: dict) -> tuple[str, str] | None:
    """按槽位实际分配的变式取题干措辞规则；未指定变式的旧批次取并集。

    文字理解题取五类问法的并集：问法多样性由 paper_issues 的轮换规则管，
    若这里仍按单一变式校验，轮换要求和措辞要求会互相锁死。
    """
    kind = str((slot or {}).get("kind") or "")
    if kind == "text_reading":
        return TEXT_READING_DEFAULT_STEM_RULE
    return KIND_STEM_RULES.get(kind)

NON_ARITH_KINDS = {"count", "sort", "chart_match", "text_reading"}


# 真题口径：18套广东/国考真题（2020—2026）的纯数值资料分析题里，四个选项最多需要3位有效数字即可分开，
# 没有一道需要第4位；正确答案与最近邻选项的最小间距1.94%、中位14.4%。
# 生成题常见的“现期×(1−r)”近似错项在|r|<8%时与÷(1+r)只差r²量级（r=1.6%时仅差2人），必落进禁区，故设为硬闸。
OPTION_GAP_FLOOR = 0.019
OPTION_GAP_HARD_FLOOR = 0.015
# 区间/升降+阈值式选项靠“不到/超过”和方向词区分，同一数字重复出现是设计如此，不进精度闸门。
RANGE_OPTION = re.compile(r"不到|以上|以下|超过|低于|高于|之间|[~～—]|[至]\s*\d")
# “多X/少X”“高X/低X个百分点”是方向陷阱题，同一幅度出现两次是考点，不是精度缺陷。
DIRECTION_OPTION = re.compile(r"多|少|上升|下降|增加|减少|提高|降低|增长|回落|负|高|低")
# 广东省考真题口径：年均增长率要开方（或二项式扣减）估算，真题选项间距 3~5 个百分点，
# 没有一道在 1~2 个百分点的缝隙里抠精度。2026-11-06 的 Q9748（24.5% vs 23.5%，只差1.0个百分点）
# 就是反例：相对差 4.1% 越过了下面的相对闸门，但考生估不出来。
# 普通两期增速是一步除法，1 个百分点靠截位直除就能分开，真题也这么出，所以本条只管年均。
RATE_GAP_MIN_POINTS = 3.0
ANNUAL_GROWTH_STEM = re.compile(r"年均")
PERCENT_OPTION = re.compile(r"^[-+]?\d+(?:\.\d+)?\s*[%％]$")


def _significant(value, digits=3):
    if not value:
        return 0.0
    return float(f"%.{digits - 1}e" % value)


def option_gap_issues(question, slot=None):
    """选项可估算性：正确项与最近干扰项须拉开到截位直除能唯一命中的程度。"""
    slot = slot or {}
    if str(slot.get("option_format") or "exact") != "exact":
        return []
    if str(slot.get("kind") or "") in NON_ARITH_KINDS:
        return []
    options = question.get("options") or []
    if len(options) != 4 or any(o.get("figure") or o.get("images") for o in options):
        return []
    if any(RANGE_OPTION.search(str(o.get("text") or "")) for o in options):
        return []
    if any(DIRECTION_OPTION.search(str(o.get("text") or "")) for o in options):
        return []
    answer = str(question.get("answer") or "")
    values = _option_values(question)
    if len(values) != 4 or answer not in values or not values[answer]:
        return []
    if len({_option_unit(o) for o in options}) != 1:
        return []
    if all(v == int(v) and 1900 <= v <= 2100 for v in values.values()):
        return []  # 年份选项，按时间先后区分，不适用数值间距
    correct = values[answer]
    nearest_key, nearest = min(((k, v) for k, v in values.items() if k != answer),
                               key=lambda kv: abs(kv[1] - correct) / max(abs(kv[1]), abs(correct)))
    gap = abs(nearest - correct) / max(abs(nearest), abs(correct))
    texts = [str(o.get("text") or "").strip() for o in options]
    stem = str(question.get("stem") or question.get("content") or "")
    if all(PERCENT_OPTION.match(text) for text in texts) and (
            ANNUAL_GROWTH_STEM.search(stem) or str(slot.get("kind") or "") == "annual_growth"):
        points = abs(nearest - correct)
        if points < RATE_GAP_MIN_POINTS:
            return [f"选项{nearest_key}「{nearest:g}%」与正确答案{answer}「{correct:g}%」只差{points:.1f}个百分点；"
                    f"年均增长率靠开方估算，广东省考真题选项间距 3~5 个百分点，须把该错法挪到"
                    f"≥{RATE_GAP_MIN_POINTS:g}个百分点外（换年份、换主体、换错法），不要在 1 个百分点里抠精度"]
    if gap < OPTION_GAP_HARD_FLOOR:
        return [f"选项{nearest_key}「{nearest:g}」与正确答案{answer}「{correct:g}」只差{gap:.2%}，截位直除无法区分；"
                f"换用差距≥{OPTION_GAP_FLOOR:.1%}的错法（换主体、换年份、方向颠倒），并同步改解析算式"]
    if len({_significant(v) for v in values.values()}) < 4:
        return ["四个选项按3位有效数字取整后仍有重复，须算到第4位有效数字才能作答；"
                "真题没有一道需要第4位，须拉开选项间距或换错法"]
    return []


# 饼图选项：各扇区占比是唯一可辨信息，正确图与任一干扰图至少要有一个扇区相差4个百分点（约14°）。
PIE_MIN_SLICE_GAP = 0.04
# 差额/差值增长率是“大数相减再除”，截位三位就能让结果偏1个百分点以上，选项间距须按绝对百分点拉开。
DIFFERENCE_STEM = re.compile(r"差额|差值|之差")
DIFFERENCE_GAP_MIN = 2.0


def chart_option_issues(question):
    """图表匹配题的选项图须凭形状可区分（饼图按扇区占比、其他按数据点）。"""
    options = question.get("options") or []
    if len(options) != 4 or not all(o.get("figure") for o in options):
        return []
    figure = options[0]["figure"] or {}
    if figure.get("kind") != "pie":
        return []

    def shares(item):
        values = [abs(float(v)) for v in (item.get("values") or [])]
        total = sum(values)
        return [v / total for v in values] if total else []

    answer = str(question.get("answer") or "")
    correct = next((o for o in options if str(o.get("key")) == answer), None)
    if correct is None:
        return []
    base = shares(correct["figure"])
    issues = []
    for option in options:
        if str(option.get("key")) == answer:
            continue
        other = shares(option["figure"])
        if not base or len(other) != len(base):
            continue
        worst = max(abs(a - b) for a, b in zip(base, other))
        if worst < PIE_MIN_SLICE_GAP:
            issues.append(f"{option.get('key')}项饼图与正确项的最大扇区差只有{worst * 100:.1f}个百分点，"
                          f"肉眼分不出来；干扰图须至少有一个扇区相差{PIE_MIN_SLICE_GAP * 100:.0f}个百分点以上")
    return issues


def difference_growth_issues(question):
    """差额增长率题的选项要按绝对百分点拉开，否则取数精度一抖就换答案。"""
    stem = str(question.get("stem") or "")
    if not DIFFERENCE_STEM.search(stem) or not re.search(r"增长|增速|增幅", stem):
        return []
    options = question.get("options") or []
    if len(options) != 4 or any(o.get("figure") or o.get("images") for o in options):
        return []
    if not all(("%" in str(o.get("text") or "")) or ("百分点" in str(o.get("text") or "")) for o in options):
        return []
    answer = str(question.get("answer") or "")
    values = _option_values(question)
    if len(values) != 4 or answer not in values:
        return []
    nearest = min(abs(v - values[answer]) for k, v in values.items() if k != answer)
    if nearest < DIFFERENCE_GAP_MIN:
        return [f"差额增长率对取数精度极敏感（截位三位就会偏1个百分点以上），本题最近选项只差{nearest:g}个百分点；"
                f"选项间距须≥{DIFFERENCE_GAP_MIN:g}个百分点，且不得用“两增速相减”作干扰项"]
    return []


def point_ratio_issues(question, kind=""):
    """百分点问法里，等于两增速相对比值的选项按“相对高多少”读法也成立。"""
    options = question.get("options") or []
    option_text = " ".join(str(o.get("text") or "") for o in options)
    if kind != "percentage_point" and "百分点" not in option_text:
        return []
    rates = {float(v) for v in re.findall(r"(\d+(?:\.\d+)?)\s*[%％]",
                                         str(question.get("stem") or "") + str(question.get("explanation") or ""))}
    issues = []
    for option in options:
        if option.get("key") == question.get("answer"):
            continue
        text = str(option.get("text") or "")
        percent = re.search(r"(\d+(?:\.\d+)?)\s*[%％](?!\s*个?百分点)", text)
        times = re.search(r"(\d+(?:\.\d+)?)\s*倍", text)
        if not (percent or times):
            continue
        value = float((percent or times)[1])
        digits = len((percent or times)[1].split(".")[1]) if "." in (percent or times)[1] else 0
        tolerance = 0.5 * 10 ** -digits + 1e-9
        for a in rates:
            for b in rates:
                if a == b or b <= 0 or value in (a, b):
                    continue
                target = a / b if times else (a / b - 1) * 100
                if target > 0 and abs(target - value) <= tolerance:
                    issues.append(f"{option.get('key')}项「{text}」等于{a:g}%与{b:g}%的相对比值，按相对比较也成立形成双答案；"
                                  "百分点题干扰项改用不随读法成立的错误（如把百分点差写成“高X%”）")
                    break
            else:
                continue
            break
    return issues


def question_style_issues(question, calculation=None, slot=None):
    issues = []
    slot = slot or {}
    stem = str(question.get("stem") or "")
    explanation = str(question.get("explanation") or "")
    family = question.get("family") or slot.get("family")
    kind = str(slot.get("kind") or "")
    if re.search(r"[？?]\s*[（(]\s*[）)]", stem):
        issues.append("题干不要在问号后追加空括号；按真题将空格和单位放进句子")
    if kind == "count":
        counts = _option_values(question)
        population = (calculation or {}).get("population")
        if population is None:
            match = re.search(r"(?:所列|共有|共|列出)[^。；]{0,20}?(\d+)\s*(?:个|项|类|种|家|年)", stem)
            population = int(match[1]) if match else None
        if population is not None and any(v < 0 or v > population or v != int(v) for v in counts.values()):
            issues.append(f"计数选项须为0—{population}之间的整数，不得超过所列对象总数")
        if len(counts) == 4 and list(counts.values()) != sorted(counts.values()):
            issues.append("计数选项须按个数从小到大排列")
    if kind == "share_change" and not slot.get("quick"):
        texts = [str(o.get("text") or "") for o in question.get("options") or []]
        if len(texts) == 4 and any(re.search(r"上升|下降|增加|减少", t) for t in texts):
            if sum(bool(re.search(r"上升|增加|提高", t)) for t in texts) != 2 or sum(bool(re.search(r"下降|减少|降低", t)) for t in texts) != 2:
                issues.append("升降幅度选项须为两种幅度各配升降，或同一阈值各配升降和不到/超过")
    if VAGUE.search(explanation):
        issues.append(f"解析用「{VAGUE.search(explanation)[0]}」搪塞干扰项；写出该选项对应的错误算式")
    if kind and question.get("family") and slot.get("family") and question["family"] != slot["family"]:
        issues.append(f"题目family={question['family']}与槽位{slot['family']}（{slot.get('kind_label') or kind}）不符；按槽位题型重出")
    for pattern in CONTRIVED:
        found = pattern.search(explanation)
        if found:
            issues.append(f"干扰项公式「{found[0]}」是考生不会犯的凑数算法；改用本题型常见错法（漏乘(1+r)、基期现期倒置、取错主体或年份等）")
            break
    issues.extend(point_ratio_issues(question, kind))
    stem_rule = stem_rule_for(slot)
    if stem_rule:
        pattern, message = stem_rule
        blob = stem + (" ".join(str(o.get("text")) for o in question.get("options") or [])
                       if kind in ("percentage_point", "share_change") else "")
        if not re.search(pattern, blob):
            issues.append(message)
    if kind == "share_change" and not re.search(r"百分点|上升|下降|提高|降低|变化|升降", stem + json.dumps(question.get("options"), ensure_ascii=False)):
        issues.append("比重变化题须问比重上升/下降或变化多少个百分点")
    if kind == "interval_growth" and not re.search(r"间隔|隔年", explanation):
        issues.append("间隔增长率题解析须写明间隔增长率公式R=r1+r2+r1×r2")
    ranged = str(slot.get("option_format") or "exact") in {"interval", "direction"}
    if ranged:
        texts = " ".join(str(o.get("text") or "") for o in question.get("options") or [])
        if slot.get("option_format") == "interval" and not re.search(r"不到|低于|以下|之间|超过|高于|以上|[~～—\-－至]", texts):
            issues.append("区间式选项须写成“不到X”“在X到Y之间”“超过Y”等区间")
        if slot.get("option_format") == "direction" and not (
                re.search(r"上升|增加|提高|高|多", texts) and re.search(r"下降|减少|降低|低|少", texts)):
            issues.append("升降+程度式选项须同时含上升与下降两个方向")
    qualitative = bool(slot.get("quick"))  # 定性升降判定：选项是主体名，比的是增速高低，没有“错误算式”可写
    if family not in {"detail", "judge", None, ""} and not ranged and kind not in NON_ARITH_KINDS and not qualitative:
        keys = [str(o.get("key")) for o in question.get("options") or []]
        missing = []
        for key in keys:
            if key == question.get("answer"):
                continue
            spots = [m.end() for m in re.finditer(rf"(?<![A-Za-z]){key}\s*(?:项|选项|[：:、])|选项\s*{key}(?![A-Za-z])", explanation)]
            if not any(ARITH.search(explanation[pos:pos + 120]) for pos in spots):
                missing.append(key)
        if missing:
            issues.append(f"解析未写出干扰项{'、'.join(missing)}的错误算式（格式如“{missing[0]}项：错误算式=结果”）")
        values = _option_values(question)
        if len(values) == 4:
            units = {str(o.get("key")): _option_unit(o) for o in question.get("options") or []}
            ordered = sorted(values.items(), key=lambda kv: kv[1])
            for (k1, v1), (k2, v2) in zip(ordered, ordered[1:]):
                if units.get(k1) != units.get(k2):
                    continue
                if v1 == v2:
                    issues.append(f"选项{k1}与{k2}显示数值相同，须保证选项可区分")
                    break
    issues.extend(option_gap_issues(question, slot))
    issues.extend(chart_option_issues(question))
    issues.extend(difference_growth_issues(question))
    issues.extend(_legacy_style_issues(question, slot))
    return issues


def cumulative_trap(text):
    # 提到累计或对累计数做计算本身不是陷阱，须明确混淆累计与当期/新增。
    period = r"(?:当年|本年|当期|本期|单月|当月|新增)"
    confusion = r"(?:误当|误作|误用|当作|视为|等同|混淆|不能当|不能作|并非|不等于|不代表|不是)"
    clause = r"[^。；\n]{0,40}"
    return bool(re.search(rf"累计{clause}{confusion}{clause}{period}|{period}{clause}{confusion}{clause}累计", text))


TRAP_PATTERNS = {
    "百分点与百分比": lambda t: "百分比" in t and "百分点" in t,
    "累计当当年": cumulative_trap,
    "缺数据无法比较": lambda t: bool(re.search(r"(?:无法|不能)(?:比较|判断|得出|确定|计算|求出)|未(?:给出|提及|提供)|缺少|缺乏|没有给出", t)),
}


LOOKUP_STEM = re.compile(r"排在?第[一二三四五六七八九十\d]+位|排名第|位列第|排序|(?:最多|最少|最大|最小|最高|最低)的(?:是|为)|为多少|是多少")


def _is_lookup(question, slot):
    family = question.get("family") or slot.get("family")
    if family == "detail":
        return True
    if family == "judge":
        return False
    return bool(LOOKUP_STEM.search(str(question.get("stem") or ""))) and not ARITH.search(str(question.get("explanation") or ""))


def paper_repair_targets(questions):
    """整卷冲突只退超额题；保留蓝图明确分配的读数题与前两篇陷阱题。"""
    targets = {}
    lookups = [q for q in questions if _is_lookup(q, {})]
    if len(questions) == 20 and len(lookups) > DETAIL_MAX:
        lookups.sort(key=lambda q: q.get('family') != 'detail')
        for question in lookups[DETAIL_MAX:]:
            targets[question['external_id']] = [f'整卷细节查找/读数/读图排序至多{DETAIL_MAX}题；保留原考点和考法，改用材料中需计算才能得到的量排序或比较，解析列出各主体算式。']
    traps = [q for q in questions if q.get('family') == 'judge'
             and any(test(str(q.get('explanation') or '')) for test in TRAP_PATTERNS.values())]
    for question in traps[2:]:
        targets.setdefault(question['external_id'], []).append(
            '整卷已有两篇使用文字陷阱；本题保留综合问法与考查组合，所有陈述改用材料数据核算，不依赖百分点/百分比、累计/当期或缺数据的文字陷阱。')
    return targets


def paper_issues(materials, questions, slots=None):
    """Cross-question checks that need the whole material (or paper)."""
    slots = slots or []
    slot_by_id = {}
    for index, question in enumerate(questions):
        matched = re.search(r"-M(\d{2})-Q(\d)$", str(question.get("external_id") or ""))
        position = (int(matched[1]) - 1) * 5 + int(matched[2]) - 1 if matched and len(slots) == 20 else index
        if position < len(slots):
            slot_by_id[question.get("external_id")] = slots[position]
    errors = []
    trap_papers = []
    for material in materials:
        mid = material.get("external_id")
        own = [q for q in questions if q.get("material_id") == mid]
        figure = material.get("figure") or {}
        profile = material.get("reading_profile")
        figure_only = {v for v in _figure_values(figure) - _decimals(material.get("content") or "")
                       if profile or v >= 10 or v != v.to_integral_value()}
        calculators = [q for q in own
                        if (q.get("family") or slot_by_id.get(q.get("external_id"), {}).get("family")) != "detail"]
        if profile in READING_PROFILES and figure.get("kind") != "none":
            needed = min(len(own), READING_PROFILES[profile][2])
            used_questions = [q for q in own if q.get("data_source") in ("figure", "both")
                              and figure_only & _decimals(q.get("explanation") or "")]
            if len(used_questions) < needed:
                missing = [q for q in own if q not in used_questions][:needed - len(used_questions)]
                for q in missing:
                    errors.append(f"{q.get('external_id')}: {profile}材料须有至少{needed}题读取图表独有数据，实际仅{len(used_questions)}题；本题须改用图表独有数据并标明data_source")
        elif figure.get("kind") in {"bars", "table"} and calculators:
            used = set()
            for question in calculators:
                used |= figure_only & _decimals(question.get("explanation") or "")
            if len(used) < 2:
                errors.append(f"{mid}: 图表独有数据只有{len(used)}个写进解析算式；至少两个图表数据须进入题目计算")
        for question in own:
            slot = slot_by_id.get(question.get("external_id"), {})
            if slot.get("kind") == "annual_growth" and figure.get("kind") == "bars":
                if len(_figure_values(figure) & _decimals(question.get("explanation") or "")) < 2:
                    errors.append(f"{question.get('external_id')}: 年均增长须用图中多年序列的至少两个数据")
            if (question.get("family") or slot.get("family")) == "judge":
                explanation = str(question.get("explanation") or "")
                hits = [name for name, test in TRAP_PATTERNS.items() if test(explanation)]
                if len(hits) > 1:
                    errors.append(f"{question.get('external_id')}: 综合分析同时依赖{'、'.join(hits)}文字陷阱；每篇至多一类")
                if hits:
                    trap_papers.append(mid)
    lookups = [q.get("external_id") for q in questions if _is_lookup(q, slot_by_id.get(q.get("external_id"), {}))]
    if len(questions) == 20 and len(lookups) > DETAIL_MAX:
        errors.append(f"{'、'.join(map(str, lookups))}: 细节查找/读数/读图排序全卷至多{DETAIL_MAX}题，当前{len(lookups)}题；改为需计算的题型")
    if len(set(trap_papers)) > 2:
        errors.append(f"{'、'.join(sorted(set(trap_papers)))}: 综合分析有{len(set(trap_papers))}篇依赖百分点/累计/缺数据文字陷阱，全卷至多两篇")
    reading = {}
    for question in questions:
        slot = slot_by_id.get(question.get("external_id"), {})
        if str(slot.get("kind") or "") != "text_reading":
            continue
        reading.setdefault(text_reading_family(question.get("stem")), []).append(question.get("external_id"))
    for family, ids in reading.items():
        if len(ids) > 1:
            errors.append(f"{'、'.join(map(str, ids))}: 文字理解题有{len(ids)}题都在问"
                          f"「{TEXT_READING_FAMILY_LABELS.get(family, family)}」，一套卷内须轮换问法"
                          "（主题词定位/做法举措定位/对象范围定位/原文表述定位/未提及排除），不得几篇都问“围绕的主题是”")
    return errors


def _legacy_style_issues(question, slot=None):
    issues = []
    stem = str(question.get("stem") or "")
    qualitative_share = bool((slot or {}).get("quick")) and (slot or {}).get("kind") == "share_change"
    if question.get("family") != "judge" and not qualitative_share and re.search(
        r"(?:利润率|比重|占比)(?:与|相?比|较|同比|相对|比上年|提高|增长|下降|降低|上升)", stem
    ) and "百分点" not in stem and not any("百分点" in str(o.get("text")) for o in question.get("options", [])):
        issues.append("比率两期变化须问百分点；growth槽请改问收入/利润额的增速，不能改成比率的比值增长率")
    answer = next((str(o.get("text")) for o in question.get("options", []) if o.get("key") == question.get("answer")), "")
    if question.get("family") == "mix_pull" and "倍" in answer:
        matched = re.search(r"(\d+(?:\.\d+)?)\s*倍", answer)
        if matched and math.isclose(float(matched[1]), round(float(matched[1])), abs_tol=1e-9):
            issues.append("混合倍数的正确选项为整数倍；重新设计取数/底层数据，不得直接微调答案")
    has_option_figures = any(o.get("figure") or o.get("images") for o in question.get("options", []))
    if (slot or {}).get("kind") == "chart_match" or question.get("family") == "chart_match":
        if not all(o.get("figure") for o in question.get("options", [])) or len(question.get("options", [])) != 4:
            issues.append("图表匹配题四个选项都须带figure（选项图数据）")
    elif has_option_figures:
        issues.append("只有槽位kind=chart_match的图表匹配题才能使用选项图")
    issues.extend(explanation_math_issues(str(question.get("explanation") or "")))
    return issues
