#!/usr/bin/env python3
"""演绎类逻辑题的形式化判定：穷举有限情形，确定哪些选项满足设问、答案是否唯一。

命题人把题干写成变量与约束，把每个选项写成表达式；判定交给程序，不靠模型逐句自证。
适用翻译推理、真假推理、组合排列（分析推理）；same_structure比较论证结构，不判断论证内容真假。
加强、削弱、解释等论证题不适用。

formal 结构：
  {
    "vars": [{"name": "甲", "values": ["1", "2", "3"]}, {"name": "面试", "values": ["bool"]}],
    "background": ["distinct(甲, 乙, 丙)"],   # 题目结构设定（每人一个、只选一人、无并列），不查冗余
    "constraints": ["implies(面试, 笔试)", "exactly(1, 甲说真, 乙说真)"],
    "options": {"A": "甲 == 1", "B": "...", "C": "...", "D": "..."},
    "ask": "must_true",
    "conclusion": "...",   # ask=sufficient_premise 时必填
    "target": "..."        # ask=max/min 时必填，选项写成数值
  }

表达式是 Python 语法子集：and/or/not、比较、in、+ - * %、整数与带引号字符串，以及
implies(p, q)、iff(p, q)、count(...)、exactly/atleast/atmost(k, ...)、distinct(...)、adjacent(a, b)、abs(x)。

用法：python3 scripts/logic_model.py formal.json [--answer B]
"""
from __future__ import annotations

import ast
import itertools
import json
import re
import sys

MAX_SPACE = 400_000
# 按小类题型分档：翻译推理空间小，组合排列天然大。统一 40 万等于用大类卡小类。
SPACE_BY_FAMILY = {"翻译推理": 200_000, "真假推理": 400_000, "组合排列": 2_000_000, "分析推理": 2_000_000}


def space_limit(tag: str = "") -> int:
    for key, limit in SPACE_BY_FAMILY.items():
        if key in str(tag or ""):
            return limit
    return MAX_SPACE
KEYS = ("A", "B", "C", "D")

ASKS = {
    "must_true": "一定为真",
    "must_false": "一定为假",
    "possible": "可能为真",
    "not_must_true": "不一定为真",
    "sufficient_premise": "补充后能推出结论",
    "max": "最大值",
    "min": "最小值",
    "same_structure": "推理结构相同",
}

STRUCTURE_POLICY = "logic-structure-v1"

FUNCS = {
    "implies": lambda p, q: (not p) or bool(q),
    "iff": lambda p, q: bool(p) == bool(q),
    "count": lambda *xs: sum(bool(x) for x in xs),
    "exactly": lambda k, *xs: sum(bool(x) for x in xs) == k,
    "atleast": lambda k, *xs: sum(bool(x) for x in xs) >= k,
    "atmost": lambda k, *xs: sum(bool(x) for x in xs) <= k,
    "distinct": lambda *xs: len(set(xs)) == len(xs),
    "adjacent": lambda a, b: abs(a - b) == 1,
    "abs": abs,
    "int": int,
    "min": min,
    "max": max,
}

ALLOWED = (ast.Expression, ast.BoolOp, ast.And, ast.Or, ast.UnaryOp, ast.Not, ast.USub, ast.UAdd,
           ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Mod, ast.Compare, ast.Eq, ast.NotEq, ast.Lt,
           ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Name, ast.Load, ast.Constant, ast.Tuple,
           ast.List, ast.Call)


DEDUCTION_WORDS = ("翻译推理", "真假推理", "组合排列", "分析推理", "分析类")


def family_of(tag) -> str:
    """逻辑判断标签 → 题型族：deduction（可形式化）/ structure / daily / argument。"""
    text = str(tag or "")
    if any(word in text for word in DEDUCTION_WORDS):
        return "deduction"
    if "论证结构" in text:
        return "structure"
    if "日常结论" in text:
        return "daily"
    return "argument"


class FormalError(ValueError):
    pass


def _value(raw):
    if isinstance(raw, bool) or isinstance(raw, int):
        return raw
    text = str(raw).strip()
    if text.lower() in ("true", "真"):
        return True
    if text.lower() in ("false", "假"):
        return False
    if re.fullmatch(r"-?\d+", text):
        return int(text)
    return text


def parse_vars(spec) -> dict[str, list]:
    """vars 可写成 [{"name","values"}] 或 {"名": [取值]}；取值写 "bool" 表示真/假两种。"""
    items = spec.items() if isinstance(spec, dict) else (
        (row.get("name"), row.get("values")) for row in spec or [] if isinstance(row, dict))
    domains: dict[str, list] = {}
    for name, values in items:
        name = str(name or "").strip()
        if not name.isidentifier() or name in FUNCS or name in ("True", "False"):
            raise FormalError(f"变量名不合法：{name!r}（须为不含空格和符号的标识符，不能与函数同名）")
        if name in domains:
            raise FormalError(f"变量重复声明：{name}")
        values = list(values or [])
        if [str(v).lower() for v in values] in (["bool"], ["boolean"]):
            values = [False, True]
        values = list(dict.fromkeys(_value(v) for v in values))
        if not values:
            raise FormalError(f"变量 {name} 没有取值")
        domains[name] = values
    if not domains:
        raise FormalError("形式化缺少变量")
    return domains


def _normalize_punct(text: str) -> str:
    """全文标点归一化（引号内不动）：模型常把「：」「（）」「，」写进表达式，直接判语法错太亏。"""
    pairs = {"：": ":", "（": "(", "）": ")", "，": ",", "；": ";", "＋": "+", "－": "-",
             "＊": "*", "／": "/", "＝": "=", "＜": "<", "＞": ">", "！": "not ", "　": " "}
    out, quote = [], False
    for char in str(text or ""):
        if char in "\"'":
            quote = not quote
            out.append(char)
        elif quote:
            out.append(char)
        else:
            out.append(pairs.get(char, char))
    return "".join(out)


def _names_in(text: str, names: set[str]) -> set[str]:
    try:
        tree = ast.parse(_normalize_punct(text), mode="eval")
    except SyntaxError:
        return set(names)
    return {node.id for node in ast.walk(tree) if isinstance(node, ast.Name) and node.id in names}


def compile_expr(text, names: set[str], label: str):
    source = str(text or "").strip()
    if not source:
        raise FormalError(f"{label} 表达式为空")
    try:
        tree = ast.parse(source, mode="eval")
    except SyntaxError:
        source = _normalize_punct(source)
        try:
            tree = ast.parse(source, mode="eval")
        except SyntaxError as exc:
            raise FormalError(f"{label} 表达式语法错误：{source}（{exc.msg}）") from None
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED):
            raise FormalError(f"{label} 含不允许的语法 {type(node).__name__}：{source}")
        if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in FUNCS and not node.keywords):
            raise FormalError(f"{label} 只能调用 {'/'.join(FUNCS)}：{source}")
        if isinstance(node, ast.Name) and node.id not in names and node.id not in FUNCS and node.id not in ("True", "False"):
            raise FormalError(f"{label} 用了未声明的变量 {node.id}：{source}")
        if isinstance(node, ast.Constant) and not isinstance(node.value, (bool, int, str)):
            raise FormalError(f"{label} 常量只能是整数、真假或字符串：{source}")
    return compile(tree, f"<{label}>", "eval")


def _squash(text) -> str:
    return re.sub(r"\s+", "", str(text or ""))


def structure_signature(premises: list[str], conclusion: str, names: set[str]) -> tuple:
    """归一连接词、前提顺序和命题名称，保留前提/结论位置及量词。"""
    def group(op, parts):
        parts = sorted(set(child for part in parts
                           for child in (part[1:] if part[0] == op else (part,))))
        return parts[0] if len(parts) == 1 else (op, *parts)

    def negate(part):
        if part[0] == 'not':
            return part[1]
        if part[0] in ('and', 'or'):
            return group('or' if part[0] == 'and' else 'and', [negate(p) for p in part[1:]])
        if part[0] in ('forall', 'exists'):
            return ('exists' if part[0] == 'forall' else 'forall', negate(part[1]))
        return ('not', part)

    def convert(node):
        if isinstance(node, ast.Name) and node.id in names:
            return ('var', node.id)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
            return negate(convert(node.operand))
        if isinstance(node, ast.BoolOp) and isinstance(node.op, (ast.And, ast.Or)):
            return group('and' if isinstance(node.op, ast.And) else 'or', [convert(p) for p in node.values])
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
            if node.func.id == 'not_' and len(node.args) == 1:
                return negate(convert(node.args[0]))
            if node.func.id in ('and_', 'or_') and len(node.args) >= 2:
                return group(node.func.id[:-1], [convert(p) for p in node.args])
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and node.func.id in ('implies', 'iff', 'all', 'some')
                and len(node.args) == 2 and not node.keywords):
            left, right = map(convert, node.args)
            if node.func.id == 'implies':
                return group('or', [negate(left), right])
            if node.func.id == 'all':
                return ('forall', group('or', [negate(left), right]))
            if node.func.id == 'some':
                return ('exists', group('and', [left, right]))
            return (node.func.id, left, right)
        raise FormalError('结构表达式只能用已声明变量、and/or/not、implies/iff/all/some')

    def parse(text):
        if not isinstance(text, str) or not text.strip() or len(text) > 500:
            raise FormalError('结构表达式须为1–500字符的字符串')
        # 模型常把连接词写成函数形式 or(P, Q)、not(Q)，在 Python 里是语法错误；这里按函数位置改写。
        source = re.sub(r'(?:(?<=^)|(?<=[(,])|(?<=[(,]\s))\s*(and|or|not)\s*\(', r'\1_(', text.strip())
        try:
            tree = ast.parse(source, mode='eval')
        except (SyntaxError, RecursionError):
            raise FormalError(f'结构表达式语法错误：{text}；连接词写成 P and Q、P or Q、not P，'
                              '量词写成 all(A, B)、some(A, B)，蕴含写成 implies(P, Q)') from None
        if sum(1 for _ in ast.walk(tree)) > 80:
            raise FormalError('结构表达式过长，请使用更紧凑的命题')
        return convert(tree.body)

    if not isinstance(premises, list) or not 1 <= len(premises) <= 8:
        raise FormalError('结构题须给出1–8条前提')
    parts, target = [parse(p) for p in premises], parse(conclusion)
    parts = [child for part in parts for child in (part[1:] if part[0] == 'and' else (part,))]
    signatures = []
    for order in itertools.permutations(sorted(names)):
        mapping = {name: index for index, name in enumerate(order)}

        def rename(part):
            if part[0] == 'var':
                return ('var', mapping[part[1]])
            children = tuple(rename(p) for p in part[1:])
            if part[0] in ('and', 'or', 'iff'):
                children = tuple(sorted(children))
            return (part[0], *children)

        signatures.append((tuple(sorted(set(rename(p) for p in parts))), rename(target)))
    return min(signatures)


def structure_names(spec) -> set[str]:
    """结构比较只用符号名，不穷举取值；类别符号写什么取值都接受。"""
    items = spec.keys() if isinstance(spec, dict) else (
        row.get("name") for row in spec or [] if isinstance(row, dict))
    names = [str(name or "").strip() for name in items]
    bad = [name for name in names if not name.isidentifier() or name in FUNCS or name in ("True", "False")]
    if bad:
        raise FormalError(f"变量名不合法：{bad[0]!r}（须为不含空格和符号的标识符，如 P、Q、A、B）")
    if len(set(names)) != len(names):
        raise FormalError("变量重复声明")
    # shortcut: 最多六个命题，复杂结构需要时再改用图同构，避免阶乘枚举失控。
    if not 1 <= len(names) <= 6:
        raise FormalError('结构比较须声明1–6个命题或类别符号，如 [{"name":"A","values":["bool"]},'
                          '{"name":"B","values":["bool"]}]')
    return set(names)


def solve_structure(formal: dict) -> dict:
    names = structure_names(formal.get('vars'))
    options, conclusions = formal.get('options'), formal.get('option_conclusions')
    if (not isinstance(options, dict) or sorted(options) != list(KEYS)
            or not isinstance(conclusions, dict) or sorted(conclusions) != list(KEYS)):
        raise FormalError('结构题 options 与 option_conclusions 须恰好给出 A/B/C/D')
    given = formal.get('constraints')
    if formal.get('background'):
        raise FormalError('结构题前提须全部放入 constraints，不使用 background')
    target = structure_signature(given, formal.get('conclusion'), names)
    matches = {key: structure_signature([options[key]], conclusions[key], names) == target for key in KEYS}
    return {'ask': 'same_structure', 'space': 1, 'models': 1,
            'options': {key: '同构' if matched else '不同构' for key, matched in matches.items()},
            'correct': [key for key in KEYS if matches[key]]}


def solve(formal: dict, *, limit: int | None = None) -> dict:
    """穷举全部情形，返回每个选项的状态与满足设问的选项。"""
    if not isinstance(formal, dict):
        raise FormalError("formal 必须是对象")
    if formal.get('ask') == 'same_structure':
        return solve_structure(formal)
    ask = str(formal.get("ask") or "").strip()
    if ask not in ASKS:
        raise FormalError(f"ask 只能是 {'/'.join(ASKS)}，收到 {ask!r}")
    domains = parse_vars(formal.get("vars"))
    names = set(domains)
    space = 1
    for values in domains.values():
        space *= len(values)
    limit = limit or MAX_SPACE
    if space > limit:
        raise FormalError(f"情形总数 {space} 超过 {limit}，请缩小取值范围或改用更紧凑的变量")
    constraint_texts = list(formal.get("background") or [])
    constraint_texts += list(formal.get("constraints") or [])
    labels = [f"设定{i + 1}" for i in range(len(formal.get("background") or []))]
    labels += [f"约束{i + 1}" for i in range(len(formal.get("constraints") or []))]
    constraints = [compile_expr(text, names, label) for text, label in zip(constraint_texts, labels)]
    constraint_codes = [(code, _names_in(text, names)) for code, text in zip(constraints, constraint_texts)]
    if not formal.get("constraints"):
        raise FormalError("形式化缺少题干约束")
    options = formal.get("options") or {}
    if sorted(options) != list(KEYS):
        raise FormalError("options 须恰好给出 A/B/C/D 四项")
    numeric = ask in ("max", "min")
    if numeric:
        target = compile_expr(formal.get("target"), names, "target")
        try:
            wanted = {key: int(str(options[key]).strip()) for key in KEYS}
        except ValueError:
            raise FormalError("ask=max/min 时选项须写成整数") from None
        compiled = {}
    else:
        compiled = {key: compile_expr(options[key], names, f"选项{key}") for key in KEYS}
    conclusion = compile_expr(formal.get("conclusion"), names, "conclusion") if ask == "sufficient_premise" else None

    env_globals = {"__builtins__": {}, **FUNCS}
    order = list(domains)
    models = 0
    truth = {key: [0, 0] for key in KEYS}          # [成立次数, 不成立次数]
    premise = {key: [0, 0] for key in KEYS}        # sufficient_premise：[加上后情形数, 其中结论不成立数]
    values_seen: set = set()
    # 逐层剪枝：变量一绑定，就把只依赖已绑定变量的约束立刻判掉。组合排列动辄几十万情形，
    # 早绑定的约束能砍掉一个量级；跨全变量的 distinct 仍要等到最后一层才判。
    due: dict[int, list] = {}
    for code, used in constraint_codes:
        depth = max((order.index(name) for name in used), default=-1) + 1
        due.setdefault(depth, []).append(code)

    def walk(depth: int, env: dict):
        if depth == len(order):
            yield env
            return
        name = order[depth]
        for value in domains[name]:
            env[name] = value
            if all(eval(code, env_globals, env) for code in due.get(depth + 1, ())):
                yield from walk(depth + 1, env)
        env.pop(name, None)

    for env in walk(0, {}):
        try:
            models += 1
            if numeric:
                values_seen.add(eval(target, env_globals, env))
                continue
            concl = eval(conclusion, env_globals, env) if conclusion is not None else None
            for key, code in compiled.items():
                held = bool(eval(code, env_globals, env))
                truth[key][0 if held else 1] += 1
                if conclusion is not None and held:
                    premise[key][0] += 1
                    premise[key][1] += 0 if concl else 1
        except FormalError:
            raise
        except Exception as exc:  # 类型不匹配等：如字符串与整数比较
            raise FormalError(f"表达式求值出错：{type(exc).__name__}: {exc}") from None

    status, correct = {}, []
    if numeric:
        best = (max if ask == "max" else min)(values_seen) if values_seen else None
        for key in KEYS:
            status[key] = f"{wanted[key]}" + ("（=" + ASKS[ask] + "）" if wanted[key] == best else "")
            if best is not None and wanted[key] == best:
                correct.append(key)
    else:
        for key in KEYS:
            yes, no = truth[key]
            if models == 0:
                status[key] = "题干无可行情形"
            elif no == 0:
                status[key] = "一定为真"
            elif yes == 0:
                status[key] = "一定为假"
            else:
                status[key] = "可能为真也可能为假"
            hit = {
                "must_true": models and no == 0,
                "must_false": models and yes == 0,
                "possible": yes > 0,
                "not_must_true": models and no > 0,
                "sufficient_premise": premise[key][0] > 0 and premise[key][1] == 0,
            }[ask]
            if ask == "sufficient_premise":
                status[key] = ("补充后能推出结论" if hit else
                               "补充后与题干矛盾" if premise[key][0] == 0 else "补充后仍推不出结论")
            if hit:
                correct.append(key)
    result = {"ask": ask, "space": space, "models": models, "options": status, "correct": correct}
    if numeric:
        result["target_values"] = sorted(values_seen)[:20]
    return result


DEPTH_SPACE_MAX = 50_000   # 逐条删减要重算多次，情形太多时不做深度检查


def redundant_constraints(formal: dict, answer: str, limit: int | None = None) -> list[int]:
    """逐条删条件后的答案稳定性；各条可单独删除不等于可同时删除，更不等于解题步数。"""
    constraints = list(formal.get("constraints") or [])
    redundant = []
    for index in range(len(constraints)):
        reduced = {**formal, "constraints": constraints[:index] + constraints[index + 1:]}
        if not reduced["constraints"]:
            continue
        try:
            result = solve(reduced, limit=limit)
        except FormalError:
            continue
        if result["models"] and result["correct"] == [answer]:
            redundant.append(index)
    return redundant


def check(formal: dict, answer: str, *, depth: bool = True, limit: int | None = None,
          require_multi: bool = False) -> dict:
    """核对唯一答案；depth=True 另报告删条件诊断，难度由完整解法审核。

    require_multi=True 用于声明的 hard 组合排列：除答案唯一外，还要求存在两种以上合法排列，
    否则属于"一解直排"，考生排完即得答案，难度撑不起 hard。
    """
    try:
        result = solve(formal, limit=limit)
    except FormalError as exc:
        return {"verdict": "REJECT", "issues": [f"形式化无法判定：{exc}"]}
    issues = []
    answer = str(answer or "").strip().upper()
    status = "；".join(f"{k}：{v}" for k, v in result["options"].items())
    if result["models"] == 0:
        issues.append("按形式化，题干条件自相矛盾，没有任何情形同时满足全部条件")
    elif not result["correct"]:
        issues.append(f"按形式化，没有选项满足设问「{ASKS[result['ask']]}」（{status}）")
    elif len(result["correct"]) > 1:
        issues.append(f"按形式化，{'、'.join(result['correct'])} 都满足设问「{ASKS[result['ask']]}」，答案不唯一（{status}）")
    elif result["correct"] != [answer]:
        issues.append(f"按形式化，满足设问的是 {result['correct'][0]}，题面键定 {answer}（{status}）")
    if not issues and require_multi and result["ask"] == "must_true" and result["models"] < 2:
        issues.append("声明 hard 的组合排列只有一种合法排列，属一解直排；须做成两层属性交叉，"
                      "让合法排列至少两种、只有正确项在所有排列中成立")
    if not issues and result["ask"] in ("must_true", "possible"):
        given = {_squash(c) for c in [*(formal.get("background") or []), *(formal.get("constraints") or [])]}
        if _squash((formal.get("options") or {}).get(answer)) in given:
            issues.append("正确项只是复述题干已给条件，不需要推理，须改为推出的新结论")
    if not issues and depth and result['ask'] != 'same_structure' and result["space"] <= DEPTH_SPACE_MAX:
        result["redundant"] = redundant_constraints(formal, answer, limit=limit)
    return {**result, "verdict": "PASS" if not issues else "REJECT", "issues": issues}


def check_question(question: dict, *, require_structure: bool = False) -> dict | None:
    """命题审核和入库共用适用性检查，旧题未声明结构协议时保留原审核路径。"""
    family = family_of((question.get('tags') or [''])[0])
    formal = question.get('formal')
    structural = isinstance(formal, dict) and formal.get('ask') == 'same_structure'
    skip_reason = str(question.get('formal_skip') or '').strip()
    if family == 'structure' and (require_structure or structural):
        # 极短逻辑谬误相似题（如粤2027 Q57/Q65：前件联言元数简化或混入概念偷换/因果谬误）
        # 允许声明 formal_skip 交由独立盲解与考官语义审查，不强锁严格符号同构。
        if not structural and not formal and len(skip_reason) >= 8:
            return None
        if question.get('question_type', 'single') != 'single' or not structural:
            return {'verdict': 'REJECT', 'issues': ['论证结构单选题须提供ask=same_structure的完整形式化']}
    elif structural:
        return {'verdict': 'REJECT', 'issues': ['same_structure只能用于论证结构单选题']}
    elif family != 'deduction' or question.get('question_type', 'single') != 'single' or not isinstance(formal, dict):
        return None
    tag = str((question.get('tags') or [''])[0])
    hard_order = str(question.get('difficulty')) in {'4', '4.0'} and '组合排列' in tag
    return check(formal, question.get('answer'), limit=space_limit(tag), require_multi=hard_order)


def main(argv: list[str] | None = None) -> int:
    import argparse
    parser = argparse.ArgumentParser(description="演绎类逻辑题形式化判定")
    parser.add_argument("formal", help="formal JSON 文件路径，- 表示标准输入")
    parser.add_argument("--answer", default="")
    args = parser.parse_args(argv)
    text = sys.stdin.read() if args.formal == "-" else open(args.formal, encoding="utf-8").read()
    formal = json.loads(text)
    out = check(formal, args.answer) if args.answer else solve(formal)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if not args.answer or out.get("verdict") == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
