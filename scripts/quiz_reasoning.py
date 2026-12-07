"""文字判断专用命题与审核；复用 quiz_lite 的目录、补题、回执和入库。

规则按题型族切片：演绎（翻译、真假、组合排列）、论证（加强、削弱、解释、缺陷）、结构、日常结论，
每次命题与审核只带本组题型需要的规则。演绎题另附 formal，由 logic_model 穷举判定答案唯一。
"""
import json
import re
from pathlib import Path

from logic_model import ASKS, family_of
import theme_diversity as themes


LOGIC_CONTEXTS = Path(__file__).resolve().parents[1] / 'hermes-skills/quiz-pipeline/references/logic-research.json'


def load_logic_contexts() -> list[dict]:
    """训练情境是命题入口；论文摘要只作可选背景，不作为真实性审核门槛。"""
    data = json.loads(LOGIC_CONTEXTS.read_text(encoding='utf-8'))
    rows = data.get('themes')
    if not isinstance(rows, list) or not rows:
        raise ValueError('逻辑训练情境库为空')
    ids = set()
    for row in rows:
        if not isinstance(row, dict) or any(not row.get(key) for key in ('id', 'domain', 'scene', 'actors', 'core_issue')):
            raise ValueError('逻辑训练情境缺少必要字段')
        if row['id'] in ids:
            raise ValueError('逻辑训练情境编号重复')
        ids.add(row['id'])
    return rows


def logic_context_seeds() -> dict:
    """科研训练情境 + 通用社会生活场景；两者比例由 theme-rules.json 的 logic_mix 按题型分配。"""
    import theme_diversity as themes
    rows = []
    for row in load_logic_contexts():
        # 原始 scene/core_issue 含英文论文标题与摘要，模型会照抄进 theme_meta 被语义审核退回。
        topic = str(row['scene']).split('：')[0].strip() or str(row['discipline'])
        rows.append({**{key: row[key] for key in ('id', 'domain', 'actors', 'structures')},
                     'scene': f'{topic}相关研究', 'core_issue': topic})
    general = [{key: row[key] for key in ('id', 'domain', 'scene', 'actors', 'core_issue', 'structures') if key in row}
               for row in themes.module_scenes(themes.load_seeds(), '判断推理')]
    scenes = rows + general
    return {'policy': 'open', 'domains': sorted({row['domain'] for row in scenes}), 'scenes': scenes}


def logic_corpus_refs(entries=()) -> str:
    """只带本组已分配情境的背景，取消另抽两条参考及延后登记造成的重复。"""
    if not entries:
        return ''
    lookup = {row['id']: row for row in load_logic_contexts()}
    chosen = []
    for entry in entries:
        sid = entry.get('seed_id')
        row = lookup.get(sid)
        if row is None:
            if str(sid).startswith('research-pmid-'):
                raise ValueError(f'逻辑训练情境不存在：{sid}')
            continue
        chosen.append({'index': entry['index'], 'scene': row['scene'],
                       'training_note': row['summary']})
    if not chosen:
        return ''
    return ('本组已选训练情境及可选背景（不是另选题材）：\n' + json.dumps(chosen, ensure_ascii=False)
            + '\n以考点和逻辑训练为先。可以自拟实验、调查、机制、条件和数据，但所有推理前提须在题内明确。'
            '不要求复现论文，不把自拟结果冒充真实研究；只取与本题推理有关的事件关系，'
            '可将研究主题写成普通人可理解的生活或生产情境，不强制附实验流程、样本数和机制背景。'
            '保留分配的场景身份，不另换题材规避重复检查。')


WRITER_SCHEMA = {
    'type': 'object', 'required': ['questions'], 'additionalProperties': False,
    'properties': {'questions': {'type': 'array', 'items': {
        'type': 'object', 'required': ['index', 'stem', 'options', 'answer', 'analysis', 'kaodian_signal'],
        'additionalProperties': False,
        'properties': {
            'index': {'type': 'integer'},
            **{k: {'type': 'string'} for k in ('stem', 'answer', 'analysis', 'kaodian_signal')},
            'unsuitable': {'type': 'boolean'},
            'options': {'type': 'array', 'items': {
                'type': 'object', 'required': ['key', 'text'], 'additionalProperties': False,
                'properties': {'key': {'type': 'string'}, 'text': {'type': 'string'}},
            }},
            'formal': {'type': 'object', 'required': ['vars', 'constraints', 'options', 'ask'], 'properties': {
                'vars': {'type': 'array', 'items': {'type': 'object', 'required': ['name', 'values'], 'properties': {
                    'name': {'type': 'string'}, 'values': {'type': 'array', 'items': {'type': 'string'}}}}},
                'background': {'type': 'array', 'items': {'type': 'string'}},
                'constraints': {'type': 'array', 'items': {'type': 'string'}},
                'options': {'type': 'object', 'required': list('ABCD'),
                            'properties': {k: {'type': 'string'} for k in 'ABCD'}},
                'ask': {'type': 'string', 'enum': list(ASKS)},
                'conclusion': {'type': 'string'},
                'option_conclusions': {'type': 'object', 'required': list('ABCD'),
                                       'properties': {k: {'type': 'string'} for k in 'ABCD'}},
                'target': {'type': 'string'},
            }},
            'formal_skip': {'type': 'string'},
        },
    }}},
}

DIFFICULTY = """默认按广东省考常规中档mid命题，需要必要的逻辑转换或近似干扰辨析；不出缺口原样给出的入门直辨题，不刻意堆叠条件拔高。
actual_difficulty按解题必需的思考动作逐条对照，取所需最高一档：
easy：一步可得，矛盾、标志词或论证缺口原样给出，直接辨析；
mid：需一次额外动作，如一次等价转换（只有…才、除非…否则等改写）、反对关系、一次假设代入，或排除一个与正确项接近的干扰；
hard：常规模型外需多层隐含转换、较多分支试排或复杂交叉约束，明显超过普通逆否、短链、一次假设或一次缺口比较。不能仅因两个推理步骤、短假言链或核对两个错项就定hard。
不强求边界、条件数或竞争错项数。
difficulty_reason说明实际思考动作。考官按declared_difficulty核对，目标mid时实际easy或hard须REJECT；目标hard时实际easy须REJECT（评mid可接受，须不低于锚题），盲解独立评级，不迎合目标，不虚标难度。
"""

COMMON_RULES = """只考当前目录中的文字逻辑判断；不出图形、空间、科学推理、定义判断或类比推理。
题面自足，答案来自题干与通常语义，不要求外部专业知识；模拟情境不冒充真实政策、科研结论或时事。
当前节点定义限定考点，讲解卡只作教学参考，不强制固定步骤、措辞、符号格式或唯一解法。
先区分设问：必然推出、可能成立、不能推出、加强、削弱、解释、缺陷、结构；不得混用判断标准。
题干必须明确给出作答任务（如找缺陷、找同构、必然或可能等），不能只陈述一段论证而省略设问，让学生从考点标签或选项猜任务。
逐项核对其他选项是否同等或更优；若无法以明确条件或论证差异区分，应拒绝，不猜命题意图。
解析结论与理由都须正确；不把一种可行情况写成唯一，不添加题干没有的排他条件。
解析只保留核定后的推理，不混入试写、自我更正或同一假设下互相矛盾的判断。
"""

DEDUCTION_RULES = """演绎题：区分充分必要、逆否与逆命题，“只有P才Q”为Q→P；否前不能否后、肯后不能肯前。
“或”默认相容，除非题面明确二选一；全称不自动保证对象存在。“有的”不等于“大多数”。
必然成立须排除反例；可能成立给一个满足全部条件的例子即可；不能推出包含未知与被反驳，不能一律当假。
真假推理须把每人整句话作为一条判断，“且/或/如果”按完整语义算真假，不暗加每人只说一个简单命题。
组合排列写清对象、名额、顺序与一一对应条件，检查所有可行情形；唯一答案不要求完整安排唯一。
涉及数值边界写清是否包含端点，不能混用“超过90”和“达到90”的否定；排队/日期间隔用“中间恰有2人/2天”或“序号相差2”，避免“相隔2天”的两种读法。
"""

DAILY_RULES = """日常结论不扩大对象、比例、时间或条件，不凭常识补材料，不把“可能”自动当正确。
必然成立须排除反例；“有的”不等于“大多数”，“多数”不等于“全部”。
"""

ARGUMENT_RULES = """加强/削弱按对论点的支持力度比较，不要求加强项单独证明结论、削弱项彻底推翻；多个有作用时须有唯一最强项。
必要前提的选项若包含某一种具体机制，必须证明该机制不可替代；不能把“可通过其他机制成立”误说成“否定此机制便完全无效”。
写必要前提选项时只补所需关联，不擅加题干未限定的具体实现途径；补充可行机制适合加强设问，不能自动当必要前提。
错项比较不能捏造群体占比、事件时间、效应大小；“多数”不得改读“少数”。若题干没有区分两项力度的依据，先修题面，不能编事实排除。
先识别论据、论点与缺口；区分样本偏差、另因、倒因、桥梁和必要前提。前提题否定检验不能当作所有加强题的硬要求。
原因解释须同时容纳并解释题干两方面现象，不能直接否定现象或只重复其中一面。
论证缺陷识别真实跳步，不靠主题词相似度；不从相关性推出确定因果。
排除一个竞争原因不能“直接证明”因果；多数情况有效不等于仅此一种机制，“通常只”不能改写为“绝对不能”。加强削弱的解析用支持/质疑表述实际效果，不夸成必然保证/根本不可能。
"""

STRUCTURE_RULES = """论证结构比较推理关系、方向和量词，不靠主题词相似度。
论证结构先将题干与四项统一翻译成同一种蕴含方向再比较。“只有P才Q，非P故非Q”是Q→P的逆否，与“如果A则B，非B故非A”同构，不能仅因一个用只有、另一个用如果而排除；若两项归一后同构须重写错项。
载体与情景自由多样（日常生活、商业运营、社会新闻、职场协作、健康运动等均可，不一律“某单位/某部门+管理制度”套话），结构比较只重推理关系与方向，载体和主题词不影响判定，答案唯一性由逐项审核兜底。
"""

STRUCTURE_WRITER = """论证结构题必须附formal，ask写same_structure，不用must_true代替结构比较。
vars声明1–6个命题或类别符号，一律写成{"name":"P","values":["bool"]}；每个选项内独立解释这些符号，命名不能改变结构。
constraints逐条写题干前提，conclusion写题干结论，background不填；options的A–D各写该项全部前提（用and连接），
option_conclusions的A–D各写该项结论，不能把结论混入前提。
表达式只用变量、中缀的and/or/not（写P and Q、P or Q、not P，不写or(P,Q)）、implies(P,Q)、iff(P,Q)、all(P,Q)、some(P,Q)。
三段论示例：题干“所有A是B，所有B是C，所以所有A是C”写vars=[{"name":"A","values":["bool"]},{"name":"B","values":["bool"]},{"name":"C","values":["bool"]}]，
constraints=["all(A, B)","all(B, C)"]，conclusion="all(A, C)"；某项“有的A是B，所有B是C，所以有的A是C”写options="some(A, B) and all(B, C)"，option_conclusions="some(A, C)"。
“只有P才Q”译为implies(Q,P)；“所有P都是Q”用all(P,Q)，“有的P是Q”用some(P,Q)，否定保留not。
程序归一连接词、前提顺序及变量重命名后须恰好一项同构；不同连接词不是排除同构项的依据。
例如题干implies(P,Q),Q，所以P；A项相同；C项implies(Q,P),P，所以Q，两项都是肯定后件，必须重写其中一项。
不支持的结构须返回unsuitable:true，不得省略formal或虚构成支持的结构。"""

FAMILY_RULES = {'deduction': DEDUCTION_RULES, 'daily': DAILY_RULES, 'argument': ARGUMENT_RULES, 'structure': STRUCTURE_RULES}
FAMILY_ORDER = ('deduction', 'daily', 'argument', 'structure')


def rules_for(families) -> str:
    """通用规则加本组题型族的专属规则；族未知时给全部，宁多勿漏。"""
    chosen = [f for f in FAMILY_ORDER if f in set(families or ())] or list(FAMILY_ORDER)
    return COMMON_RULES + ''.join(FAMILY_RULES[f] for f in chosen)


LOGIC = rules_for(FAMILY_ORDER)

FORMAL_WRITER = f"""演绎题（翻译推理、真假推理、组合排列）每题另附 formal，程序会穷举全部情形判定答案是否唯一：
- vars：每个未知量一项 {{"name","values"}}。name 用不含空格和符号的中文或字母；真假量 values 写 ["bool"]；数值量写成数字字符串如 ["1","2","35"]，程序自动当整数参与四则运算和比较；类别写 ["红","蓝"]，表达式里字符串加英文双引号。全部取值组合不超过40万种。
- constraints：题干每个条件一条表达式（Python 写法）：and/or/not、== != < <= > >=、in、+ - * %，以及 implies(p,q)、iff(p,q)、count(...)、exactly/atleast/atmost(k,...)、distinct(...)、adjacent(a,b)、abs/int/min/max。数值推算类组合排列同样可以形式化。设问里“如果……”的附加条件也写进来。
- 真假推理：每人一句话设一个布尔量（如 甲真），用 iff(甲真, 该句完整内容) 绑定，再写真话人数，如 exactly(1, 甲真, 乙真, 丙真)。
- 全称句（所有、凡是、每个）须对每个对象分别建模，不能只写其中一人；“或”按相容写 or，题面明确二选一才写 !=。
- options：A–D 各一条表达式，意思与选项文字逐一对应，不得改写成更容易判定的说法。
- ask：{'；'.join(f'{name}={label}' for name, label in ASKS.items() if name != 'same_structure')}。sufficient_premise 另写 conclusion；max/min 另写 target，选项写整数。
- background：题目结构设定（每人负责一个、只选派一人、名次无并列等）单独放这里，不写进 constraints。
- 程序判定须恰好一个选项满足设问且等于 answer；逐条删条件只给诊断，不据此推断解题步数或强制每条都参与。按最短充分解法审核实际难度。
- 确实无法有限穷举的题（如跨对象的直言三段论）不写 formal，改写 formal_skip 说明原因，改由逐句审核。
"""

REAL_LEVEL = """默认按广东省考常规中档命题（auto 同样适用）：用一个常见模型和一次关键转换或缺口比较形成辨析，不强制两个高相似干扰项。
四项围绕题干的关系设置常见误推，允许有易排项；不把题干长、术语多、条件多当成难度。
"""

DEDUCTION_DEPTH = """演绎题参照广东真题的推理量：
- 翻译推理：围绕必要充分、逆否、短链或补充前提安排自然条件，不强制3–4条条件或混用两类句式。条件以有用为主，但允许至多一条背景或冗余条件（真题常交代情境）；只有两条以上条件可删且答案不变，才算凑数。一次关键等价转换加核对即可作为常规中档，直接抄原句不算辨析。
- 题干不得替考生翻译或解释逻辑关系：禁止“即……”“也就是说”“换言之”“等价于”及括号注释式改写。
- 分析推理（组合排列）：优先相邻、不能同组、高低位、对应等固定模型，必要时换场景或加长任务描述，不另造复杂规则。保留所有有效约束；不硬凑条件条数或要求每条各排一项，允许借助排除法整合条件。声明 hard 时做两层属性交叉（主体×属性、属性×收入名次）并叠加不等式链，合法排列至少两种；条件仍须自然可读，不靠生造规则加难。
- 真假推理：至少 3 人表态且含复合命题（且/或/如果），需借助矛盾、反对关系或假设代入；不能有人直接说出答案。载体与情景自由多样（日常口角、会议讨论、员工值班、庭审辩论等均可，不一律“甲乙丙丁+三真两假”干瘪套话），设问与角色用贴近生活的真实情境展开，答案唯一性由判题器兜底。
"""

ARGUMENT_DEPTH = """论证题参照广东真题：简洁交代论据与结论，围绕搭桥、必要前提、强化论点、反例、另因或解释冲突等固定结构变形；缺口可清晰，不强行藏入多层机制。
必要前提问法必须是论证不可缺少的条件，整体否定该选项检验；一般支持只要求提高可信度，不能混用两种标准。设问按分配考法选择，不为丰富问法擅自改任务。
必要前提优先做概念、范围、手段与目标之间的搭桥；实验场景也可用，但不能把“无选择偏差、无明显副作用”等普通加强条件直接当成必要前提。否定选项后仍可能支持方案或存在其他路径时，应重新设计缺口，不能在解析里补硬标准。
结构相似题用短自然命题，保留前提、结论与量词否定，不把简单推式包装成科研报告。
载体与情景自由多样（社区调研、商业运营、体育运动、社会新闻、职场协作等均可，不一律“某单位/某政策+宏观报告”套话）。允许自拟实验和调查，机制与数据须符合题内明确设定，不要求真实论文出处；普通人能读懂背景，关键训练落在论证关系。
解析描述加强/削弱力度时禁用“切断因果/证明/保证/必然/彻底/根本”等绝对断言，改说“有力削弱/强化了归因概率/使推论更可信”等留有余地的表述；解析不得把“有助于削弱”夸大成“彻底否定”，也不得把“多数有效”夸大成“唯一机制”。
声明 hard 的削弱可用绝对化决策断言（只考虑/必须完全依靠/只能）配必要条件缺失作正解，干扰设“成果尚未转化应用”“成本过高、吸引力不足”这类次要可行性或偏离论题项；mid 仍保持缺口清晰，不强行藏入多层机制。
"""

DAILY_DEPTH = """日常结论题以生活、生产或调查事实为载体，只保留推理需要的信息，不强制研究机制、随访或样本数字；不考专业背景，只考“能推出/不能推出”。
设问按考法变式：正向归纳（@daily-infer）用“由此可以推出的是”，选非找茬（@daily-flaw）用“由此不能推出的是”，不得混用。
正向归纳时，正确项用“可能/部分/一定程度上/往往”等从弱词收拢机制，干扰项设“绝对化因果断言、无端比较、调查主体跨界、把伴随当因果”等坑；
选非找茬时，干扰项（即正解）设“强加因果、局部偷换整体、属性概念偷换、可能偷换必然、无依据添加比较”中的一种，其余三项须为可推出的从弱事实。
"""

GD_STYLE = """篇幅与情境参照广东2024—2026真题：加强、削弱、原因解释、论证缺陷题干（含设问）约100—150字，翻译推理与论证结构相似约60—110字，组合排列写清条件即可。
程序按字数硬性退题：加强超165字，削弱、论证缺陷超160字，原因解释超180字，翻译推理超120字，论证结构相似超100字，组合排列超170字；
选项平均字数上限：加强28、削弱33、原因解释30、翻译推理40、论证结构相似68、组合排列20。提交前自己数字数；修改时删铺垫，不删推理条件。
未分配科研训练情境的题不得写成“研究团队/研究人员/研究者发现”“实验表明”等科研叙事，用政府、企业、社区、学校、家庭或个人的日常事实表述。
只写推理必需的信息，不铺陈研究流程、样本量、仪器参数或机制细节；情境以日常生活、社会管理、消费经营、公共服务等一般人熟悉的场景为主，分到科研训练情境时写成通俗的研究发现。
论证结构相似的题干与四项多用日常对象或简单类属关系（如“水火是无情的”“建设生态公园可以保护生态环境”），不必每项都写成专业领域长句。
四个选项长度相近，正确项不明显长于其他选项；正确项需要限定词时，错项也写到相近篇幅。
"""

HIDE_TRAPS = """正确项可以沿用必要的原文概念，避免仅靠复述原句就锁定答案；常见干扰可落在方向、范围、主体或力度。不强制改写成隐晦措辞，不按绝对词数量判好坏；全称或必然命题可能就是正确项。
"""

FORMAL_EXAMINER = """item 带 formal 时，程序已按 formal 穷举判定（formal_result）。你只需核对 formal 是否忠实于题面：
每个题干条件都有对应约束、没有题干之外的额外条件、选项表达式与选项文字意思一致（全称/特称、或的相容、端点、主体不偷换）、ask 与设问一致。
返回 formal_ok（true/false）与 formal_reason（逐条对照的依据，或指出哪条约束/选项译错）；formal 不忠实则 verdict=REJECT。没有 formal 的题给 formal_ok=true、formal_reason="无形式化"。
ask=same_structure时程序比较的是推理结构：须逐项核对前提、结论、量词、否定和连接词方向；options只含前提，option_conclusions才是结论。
不能因“如果”和“只有”措辞不同判不同构；必须先统一翻译后比较。程序结果不保证翻译正确，译漏量词、颠倒方向或把结论塞进前提均须REJECT。
"""

BLIND_HEAD = "你是文字判断独立作答者，看不到标答、解析和请求难度。\n"
BLIND_TAIL = """steps给出最短充分推理及各选项关键差异；演绎题检查反例，论证题比较作用力度。
also_valid列除answer外同样或更符合设问的选项；矛盾、条件不足或无正确项时unsolvable=true。
输出JSON：{"questions":[{"id":"...","answer":"A","steps":"推理和逐项核对",
"actual_difficulty":"mid","difficulty_reason":"实际推理动作","also_valid":[],"unsolvable":false,"reason":""}]}。
"""

EXAMINER_HEAD = "你是文字判断审核者。独立核对题干与所有选项，然后核对解析；不能用标答作为正确证据。\n"
EXAMINER_CORE = """kaodian_ok检查当前定义与实际考查动作，analysis_check先摘录实际设问并说明任务。必要前提不得用普通加强项冒充；原因解释、选非、结构比较不能漂移，不因另一种正确解法判错。
style_ok检查表达清楚、条件完整、没有明显无关或重复的信息；结合gd_reference核对模型和实际解题负担。科研流程、数字、专业术语及技术主题都可以使用，不能仅因不像原卷语体而拒绝；篇幅上限由程序按字数校验，审核不另行退题。答案须由题内信息和逻辑关系确定，不依赖题外专业知识。
analysis_ok逐句核对原解析的推理方向、隐含前提、完整条件及逐项排除依据；analysis_check写出原句核查，不能只重做一遍题替代检查原文。
特别检查同一假设下的真假、数值与角色是否前后冲突。即使后文自行改正、最终答案正确，前文残留错误也须analysis_ok=false，要求删去错误草稿后重审；不能替作者自动更正后判PASS。
necessity_claims在本模块列出解析全部原句；每个claim_index返回necessity_checks的valid/reason。逐句判断该句在本设问下是否有依据，不是要求所有支持/削弱关系都为必然蕴含。对必然性或唯一性断言先尝试反例。
"""
EXAMINER_ARGUMENT = """论证题的“支持/削弱”不等于必然蕴含。解析若夸成“证明/保证/必然”，须验证这个更强结论，不能默默改读为“有帮助”。
“彻底颠覆、切断因果、表明主要由另一原因所致”同样是强断言。另因或倒因通常只削弱，不能据此断言原因完全无效；“有的群体较小”须有题干依据，不能靠想象。
"""
EXAMINER_TAIL = """brief_ok核对用户要求，跨题要求按batch_slots和batch_questions检查。答案、题型、冗余题面或声明档位不符等实质问题须REJECT；简洁且充分的讲解可以通过。
items只是本轮待审子集，分组审核或补题时少于整批是正常的，绝不能据items数量判缺题。总题量、标签与配额由程序校验；跨题语义要求只看batch_questions。只为items中的题返回记录，不因其他待补题牵连本题。
variant_match：declared_brief注明“本题考法变式：xxx”时，核对本题实际设问结构与解题动作是否属于该变式，返回{"ok":true,"reason":"依据"}；
退回该考点最常见默认考法、或只换场景不换解题动作则ok=false并写明差在哪。没有注明考法变式就给{"ok":true,"reason":"无细分考法"}。
输出JSON：{"questions":[{"id":"...","actual_difficulty":"mid","difficulty_reason":"实际推理动作",
"analysis_check":"设问、关键推理与选项核对","necessity_checks":[{"claim_index":0,"valid":true,"reason":"推导或反例"}],
"verdict":"PASS","difficulty_ok":true,"kaodian_ok":true,"style_ok":true,"analysis_ok":true,"brief_ok":true,
"variant_match":{"ok":true,"reason":"依据"},"formal_ok":true,"formal_reason":"依据","issues":[]}]}。
"""


SPOON_FED = re.compile(r"[（(]\s*即|即并非|也就是说|换言之|换句话说|等价于")


def option_length_issues(question: dict) -> list[str]:
    """广东真题正确项明显最长的约4%；正确项比次长项长四成且多出8字以上，考生可凭长度猜答案。"""
    lengths = {str(o.get('key')): len(re.sub(r'\s', '', str(o.get('text') or ''))) for o in question.get('options') or []}
    answer = str(question.get('answer') or '')
    others = [value for key, value in lengths.items() if key != answer]
    if answer not in lengths or not others:
        return []
    longest = max(others)
    if lengths[answer] >= 1.4 * longest and lengths[answer] - longest >= 8:
        return [f'正确项（{lengths[answer]}字）明显长于其他选项（最长{longest}字），可凭长度猜答案；压缩正确项或补足错项限定，使四项长度相近']
    return []


# 广东2024—2026真题题干（含设问）p75/最长：加强151/162、削弱145、原因解释137/176、翻译110、结构85/94、分析推理165。
# 上限取真题最长值附近（粤2026第60题162字、第53题176字不得被拦）；目标取p75。选项平均字数上限约为真题中位的1.3倍（加强21、削弱25、原因23、翻译30、结构48、分析11）。
STEM_LIMITS = (('加强题型', 165, 150), ('削弱题型', 160, 145), ('原因解释', 180, 140), ('论证缺陷', 160, 145),
               ('翻译推理', 120, 100), ('论证结构', 100, 85), ('组合排列', 170, 150))
OPTION_MEAN_LIMITS = (('加强题型', 28), ('削弱题型', 33), ('原因解释', 30), ('论证缺陷', 30),
                      ('翻译推理', 40), ('论证结构', 68), ('组合排列', 20))


def stem_length_issues(question: dict) -> list[str]:
    tag = (question.get('tags') or [''])[0]
    size = len(re.sub(r'\s', '', str(question.get('stem') or '')))
    issues = []
    for key, limit, target in STEM_LIMITS:
        if key in tag and size > limit:
            issues.append(f'题干（含设问）{size}字，超过广东真题常见篇幅上限{limit}字；删去铺垫与非推理必需信息，'
                          f'压到{target}字左右，不得删减推理条件')
            break
    options = [len(re.sub(r'\s', '', str(o.get('text') or ''))) for o in question.get('options') or []]
    for key, limit in OPTION_MEAN_LIMITS:
        if key in tag and options and sum(options) / len(options) > limit:
            issues.append(f'选项平均{sum(options) / len(options):.0f}字，超过广东真题常见上限{limit}字；'
                          '四项同步精简限定语，保持长度相近')
            break
    return issues


RESEARCH_VOICE = re.compile(r'研究团队|研究人员|研究者|研究小组|课题组|科研|实验(?:表明|发现|显示|组|结果|中|室)|受试')


def research_voice_issues(question: dict, plan_entry: dict | None) -> list[str]:
    """粤真题科研实验类约13%；未分到科研情境、也不是实验设计考法的题，不得写成科研叙事。"""
    tag = (question.get('tags') or [''])[0]
    if not plan_entry or str(plan_entry.get('seed_id') or '').startswith('research-') or 'experiment' in tag:
        return []
    if re.search(r'研究|科研|实验|学术|试验', ''.join(str(plan_entry.get(k) or '') for k in ('domain', 'scene', 'core_issue'))):
        return []
    hit = RESEARCH_VOICE.search(str(question.get('stem') or ''))
    if not hit:
        return []
    return [f'本题分配的是一般社会场景（{plan_entry.get("domain")}），题干却写成科研叙事（“{hit.group()}”）；'
            '改用政府、企业、社区、学校、家庭或个人的日常事实，推理结构与答案不变']


def stem_issues(question: dict) -> list[str]:
    """不花模型调用的题面检查：演绎题不得替考生翻译逻辑关系，正确项不能凭长度猜出，题干不超真题篇幅。"""
    tag = (question.get('tags') or [''])[0]
    stem = str(question.get('stem') or '')
    ask = re.split(r'[。\n]', stem.rstrip('。\n'))[-1]
    length = option_length_issues(question) + stem_length_issues(question)
    if length:
        return length
    if '@strengthen-premise' in tag and re.search(r'最(?:能|有力).*(?:支持|加强)', ask) and not re.search(r'前提|假设|必要条件', ask):
        return ['必要前提题实际变成普通加强，须恢复不可缺少条件的设问与否定检验']
    if family_of(tag) != 'deduction':
        return []
    hit = SPOON_FED.search(stem)
    return [f'题干替考生翻译了逻辑关系（“{hit.group()}…”），删去解释性改写，让考生自己翻译'] if hit else []


def blind_system(families=None) -> str:
    return BLIND_HEAD + DIFFICULTY + rules_for(families) + BLIND_TAIL


def examiner_system(families=None) -> str:
    families = set(families or FAMILY_ORDER)
    argument = families & {'argument', 'daily', 'structure'}
    formal = bool(families & {'deduction', 'structure'})
    return (EXAMINER_HEAD + DIFFICULTY + rules_for(families) + EXAMINER_CORE
            + (EXAMINER_ARGUMENT if argument else '') + (FORMAL_EXAMINER if formal else '') + EXAMINER_TAIL)


def is_blind_system(system: str) -> bool:
    return str(system).startswith(BLIND_HEAD)


def is_examiner_system(system: str) -> bool:
    return str(system).startswith(EXAMINER_HEAD)


BLIND = blind_system()
EXAMINER = examiner_system()

CLAIMS = """你只检查逻辑教学断言是否有依据，不做选择题，也不知道标答。context为题干，options为选项，claim为待核验原句。
若输入task为question_check，先核查明确设问，再独立比较全部选项，输出PASS与唯一选项理由，或REJECT与缺失设问/双解/无解理由。论证结构必须先将题干与每项统一写成P→Q、Q→P等形式，再比较；必要条件的逆否和充分条件的逆否是同一种结构，不能以汉语句式不同排除同构项。不得以“更贴近原句”从两项同构中硬选一项。
逐句查前提、推理方向、量词、排除理由和强弱程度。只用题干与对应选项，不把原解析自加的事实视为已知。
先检查每句中“直接证明、确系、根本无法、切断、彻底、唯一、必须、只能”等最强主张，reason引用该主张并给反例或依据。没有此类主张则检查该句核心关系。不能笼统写各项分析正确。
先尝试满足题干及选项的反例，再判原句。reason须指出具体依据或反例，不用“符合逻辑/解释合理”代替验证。
句中每条理由都要正确。最终择优没错，不代表中间理由可以错；一句含一个实质错误便REJECT。
不因解析简洁或不够复杂拒绝，不强求支持/削弱项本身能证明/推翻。一般力度比较有依据即可。
但原句若说“彻底颠覆/切断因果/表明主因”，就按这句强断言核查，不能自动改读为“有助于削弱”。
校准反例（不是禁用题材）：
1. 患病在先、改习惯在后，可以削弱“习惯引起患病”的证据，但仍可能加重已有病情；不能说彻底排除其因果作用。
2. 对照城市同样下降，只支持可能存在共同原因，不证明两个城市的实际主因相同，更不能直接断言一定是气候导致。
3. “大多数渔民离城”不等于“部分渔民在全市占比较小”，缺少人口或就诊构成不能补比例来排除另因。
4. 必要前提选项中的具体机制须整体否定：A通过机制M减少B，其否定可以是A通过另一机制N减少B；不能把否定“通过M有效”偷换为“A完全无效”。
遇到“必要前提、不可或缺、反面代入”，reason必须逐字对照options中被讨论选项的完整内容，写出包含限定词的准确否定与反例。禁止将选项简化后再否定。
例如结论“运动通过提高X来降低疾病Y”，选项“X通过减轻组织M炎症降低Y”：所需的是X有保护作用，不一定通过M。原句把该选项否定成“X对Y毫无作用”就是偷换，必须REJECT；不能用模型记忆的医学机理补齐题干。
5. 同一假设下先写某人说假话、后又说真话，即使最终改对仍有错误草稿，须REJECT并修正。
6. “联合后不会显著增强毒性”的否定只是毒性增强，不等于“任何剂量都不安全、无法继续开发”；题干未给安全门槛时，不能凭常识补成药物开发的必需条件。“不存在选择偏差”的否定也不等于干预完全无效，不能把排除一种混杂误当必需条件。针对选项完整否定核对论证关系，必要前提和一般支持分开。
所有编号都必须返回。仅调用一次submit_review，各c编号对应同名输入，值以PASS或REJECT开头，后接具体依据或反例。
"""


def writer_prompt(run, asks, kept, cards):
    diffs = {str(a.get('difficulty') or 'auto') for a in asks}
    families = {family_of(a.get('tag')) for a in asks}
    extra = []
    extra.append(GD_STYLE)
    if diffs - {'easy'}:
        extra.append(REAL_LEVEL)
        extra.append(HIDE_TRAPS)
        if 'deduction' in families:
            extra.append(DEDUCTION_DEPTH)
        if families & {'argument', 'structure'}:
            extra.append(ARGUMENT_DEPTH)
        if 'daily' in families:
            extra.append(DAILY_DEPTH)
    if 'hard' in diffs:
        extra.append(
            'hard档进一步要求：至少两个干扰项与正确项高度相似，需仔细权衡论证力度或逻辑方向才能排除；'
            '结论与论据之间的缺口更隐蔽，必要前提或削弱点不直接显式给出。'
        )
    from quiz_verbal import gd_reference
    return '\n'.join([
        '你负责广东省考文字判断专项。items每项一道，保留全局index。',
        json.dumps({'items': asks, 'topic_definitions': cards, 'already_kept': kept}, ensure_ascii=False),
        DIFFICULTY, rules_for(families),
        gd_reference(asks),
        *([FORMAL_WRITER] if 'deduction' in families else []),
        *([STRUCTURE_WRITER] if 'structure' in families else []),
        *extra,
        *([corpus] if (corpus := logic_corpus_refs([a['theme_plan'] for a in asks if a.get('theme_plan')])) else []),
        *([themes.theme_prompt_block(run, [a['index'] for a in asks])] if run.get("theme_plan") else []),
        '在考点内自由设计情境、设问和解法，四项A/B/C/D有唯一正确或唯一最佳项。不要写教材术语选择题代替实际推理。',
        '干扰项对应真实常见误推；同批变化论证关系或约束结构，不能只换人名、数字或行业。',
        'analysis直接给学生关键推理与其他选项的主要差异，简洁但充分；不要求固定标题、算式或穷尽所有解法。通常用100至200字说明关键依据即可（不是硬限），删除多余的强断言，不因选择题有最佳答案就宣称已证明因果。',
        'kaodian_signal说明实际考查动作。退回后处理具体错误；repair=analysis_only时保留题面、选项、答案只修解析，仍接受重审。',
        '题目本身双解、无解或跨考点须重写；确实不能满足范围返回unsuitable:true，不输出改题草稿。',
        '每个stem写完整明确的设问。只输出合法JSON，questions数组内只有题目对象，不追加难度评价或总结文字：{"questions":[{"index":1,"stem":"...","kaodian_signal":"...",'
        '"options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],'
        '"answer":"A","analysis":"..."}]}。',
    ])
