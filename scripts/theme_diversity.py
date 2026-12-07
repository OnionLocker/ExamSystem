#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""整套题目的题材多样性：主题分配、逐题题材元数据、成对语义拦截与可审计记录。

设计边界：
- 题材是独立于考点训练的维度；本模块不改写 tags、考法、题型、题量、答案、难度或既有审核口径。
- 种子库是开放式的选材池，不是允许题材的白名单。库外场景可以以 seed_id=custom 正常参与，
  经审计通过后由 record_custom_scenes 记入 data/manual-theme-diversity/custom-scenes.jsonl。
- 只有“具体场景和核心矛盾/论点实质相同”才算重复；同属医疗、养老、科技等大领域不算。
- 有明确共用材料的组题（相同 material_id / shared_group）不按独立题目做题材去重。
"""

from __future__ import annotations

import difflib
import hashlib
import json
import random
import re
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
THEME_POLICY = "scenario-diversity-v1"
DEFAULT_RULES = ROOT / "hermes-skills" / "quiz-pipeline" / "references" / "theme-rules.json"
DEFAULT_SEEDS = ROOT / "hermes-skills" / "quiz-pipeline" / "references" / "theme-seeds.json"
CUSTOM_LEDGER = ROOT / "data" / "manual-theme-diversity" / "custom-scenes.jsonl"
SCENE_NO_REUSE_FROM = date(2026, 11, 4)
THEME_MODULES = ("数量关系", "言语理解与表达", "判断推理")
UNIQUE_DOMAIN_MODULES = ("言语理解与表达", "判断推理")

TOPIC_ALIASES = {
    "医疗": "医疗卫生",
    "医药": "医疗卫生",
    "卫生": "医疗卫生",
    "养老": "养老服务",
    "银发": "养老服务",
    "教育": "教育",
    "学校": "教育",
    "就业": "就业与职业",
    "职业": "就业与职业",
    "住房": "住房与社区",
    "社区": "住房与社区",
    "交通": "交通出行",
    "出行": "交通出行",
    "能源": "能源与电力",
    "电力": "能源与电力",
    "生态": "生态环保",
    "环保": "生态环保",
    "环境": "生态环保",
    "食品": "食品安全",
    "安全": "食品安全",
    "科技": "科技创新",
    "创新": "科技创新",
    "人工智能": "人工智能与数据",
    "AI": "人工智能与数据",
    "数据": "人工智能与数据",
    "文化": "文化传承",
    "非遗": "文化传承",
    "体育": "体育健身",
    "健身": "体育健身",
    "旅游": "文化旅游",
    "文旅": "文化旅游",
    "农业": "农业与乡村",
    "乡村": "农业与乡村",
    "制造": "制造业与供应链",
    "供应链": "制造业与供应链",
    "金融": "金融与消费",
    "消费": "金融与消费",
    "法治": "法治与司法",
    "法律": "法治与司法",
    "司法": "法治与司法",
    "应急": "应急与公共安全",
    "治理": "基层治理",
    "基层": "基层治理",
    "网络": "网络与平台经济",
    "平台": "网络与平台经济",
    "互联网": "网络与平台经济",
}


def _text(value: Any) -> str:
    return str(value or "").strip()


def _compact(value: Any) -> str:
    return re.sub(r"[\s\W_]+", "", _text(value).lower(), flags=re.UNICODE)


def scene_used(scene: dict, used: list[dict]) -> bool:
    """同主题下按场景文字或固定种子识别；custom 不是可复用的种子编号。"""
    return any(
        _compact(scene.get("domain")) == _compact(old.get("domain"))
        and (_compact(scene.get("scene")) == _compact(old.get("scene"))
             or scene.get("seed_id", scene.get("id")) not in (None, "", "custom")
             and scene.get("seed_id", scene.get("id")) == old.get("seed_id"))
        for old in used
    )


def unused_scenes(scenes: list[dict], used: list[dict]) -> list[dict]:
    pairs = {(_compact(row.get("domain")), _compact(row.get("scene"))) for row in used}
    ids = {(_compact(row.get("domain")), row["seed_id"]) for row in used
           if row.get("seed_id") not in (None, "", "custom")}
    return [row for row in scenes
            if (_compact(row.get("domain")), _compact(row.get("scene"))) not in pairs
            and (_compact(row.get("domain")), row.get("seed_id", row.get("id"))) not in ids]


def history_rules(module: str, batch_id: str, day: date, roots: list[Path]) -> dict:
    """从已通过的最终题材审计回填全部历史，不读取作答或画像，不把失败稿算已用。"""
    if module not in UNIQUE_DOMAIN_MODULES:
        return {}
    match = re.match(r"^daily-(\d{8})-", batch_id)
    if match:
        day = max(day, datetime.strptime(match[1], "%Y%m%d").date())
    if day < SCENE_NO_REUSE_FROM:
        return {}
    used = {}
    for root in set(roots):
        for name in ("used-verbal-scenes.jsonl", "used-theme-scenes.jsonl"):
            ledger = Path(root) / "manual-theme-diversity" / name
            if not ledger.exists():
                continue
            for line in ledger.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                row = json.loads(line)
                row.setdefault("module", "言语理解与表达")
                if row.get("batch_id") != batch_id:
                    used[(_compact(row["domain"]), _compact(row["scene"]), row.get("seed_id", ""))] = row
    paths = {path for root in roots for path in Path(root).rglob("theme-audit.json")}
    for path in sorted(paths):
        if any(part.startswith(("_dsh-failed", ".dsh-staging")) for part in path.parts):
            continue
        audit = json.loads(path.read_text(encoding="utf-8"))
        if audit.get("module") not in UNIQUE_DOMAIN_MODULES or audit.get("ok") is not True \
                or audit.get("batch_id") == batch_id:
            continue
        for item in audit.get("items") or []:
            if not isinstance(item, dict) or not item.get("domain") or not item.get("scene"):
                raise ValueError(f"历史题材审计缺少主题/场景：{path}")
            row = {"batch_id": audit.get("batch_id"), "module": audit["module"],
                   **{key: _text(item.get(key)) for key in ("domain", "scene", "seed_id")}}
            used[(_compact(row["domain"]), _compact(row["scene"]), row["seed_id"])] = row
    return {"scene_no_reuse_from": SCENE_NO_REUSE_FROM.isoformat(), "used_scenes": list(used.values())}


def record_theme_scenes(audit: dict, history_root: Path) -> None:
    """入库后永久留存使用记录，删除批次产物也不让旧场景重回候选池。"""
    if audit.get("module") not in UNIQUE_DOMAIN_MODULES or audit.get("ok") is not True:
        return
    target = history_root / "manual-theme-diversity" / "used-theme-scenes.jsonl"
    target.parent.mkdir(parents=True, exist_ok=True)
    rows = [{"batch_id": audit["batch_id"], "module": audit["module"], **{key: _text(item.get(key))
             for key in ("domain", "scene", "seed_id")}} for item in audit["items"]]
    with target.open("a", encoding="utf-8") as handle:
        handle.write("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))


def is_number_sequence(question: dict) -> bool:
    tags = question.get("tags") or [question.get("tag") or ""]
    return any(str(tag).startswith("数量关系-数字推理") for tag in tags) or (
        question.get("category") == "数量关系" and question.get("sub_category") == "数字推理"
    )


def load_rules(path: Path | str | None = None) -> dict:
    target = Path(path) if path else DEFAULT_RULES
    data = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("policy") != THEME_POLICY:
        raise ValueError(f"主题规则文件无效：{target}")
    quotas = data.get("quotas")
    if not isinstance(quotas, list) or not quotas:
        raise ValueError("主题规则缺少 quotas")
    for row in quotas:
        if not isinstance(row, dict) or not all(
            isinstance(row.get(key), int) for key in ("max_questions", "min_distinct_scenes", "max_per_domain")
        ):
            raise ValueError("主题规则 quotas 字段须为整数")
    data["quotas"] = sorted(quotas, key=lambda row: row["max_questions"])
    return data


def load_seeds(path: Path | str | None = None) -> dict:
    target = Path(path) if path else DEFAULT_SEEDS
    data = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("policy") != "open":
        raise ValueError(f"主题种子库须为开放式（policy=open）：{target}")
    domains = data.get("domains")
    scenes = data.get("scenes")
    if not isinstance(domains, list) or not domains or not isinstance(scenes, list):
        raise ValueError("主题种子库缺少 domains/scenes")
    if len(set(domains)) != len(domains):
        raise ValueError("主题种子库 domains 存在重复领域")
    seen_ids: set[str] = set()
    domain_set = set(domains)
    for scene in scenes:
        if not isinstance(scene, dict):
            raise ValueError("主题种子条目必须是对象")
        missing = [key for key in ("id", "domain", "scene", "actors", "core_issue") if not scene.get(key)]
        if missing:
            raise ValueError(f"主题种子缺少字段 {missing}：{scene.get('id')}")
        if scene["id"] in seen_ids:
            raise ValueError(f"主题种子 id 重复：{scene['id']}")
        if scene["domain"] not in domain_set:
            raise ValueError(f"主题种子领域未登记：{scene['domain']}")
        if not isinstance(scene["actors"], list) or not scene["actors"]:
            raise ValueError(f"主题种子 actors 须为非空数组：{scene['id']}")
        seen_ids.add(scene["id"])
    counts: dict[str, int] = {}
    for scene in scenes:
        counts[scene["domain"]] = counts.get(scene["domain"], 0) + 1
    empty = [domain for domain in domains if counts.get(domain, 0) == 0]
    if empty:
        raise ValueError(f"主题种子库领域没有具体场景：{empty}")
    return data


def quota_for(count: int, rules: dict | None = None, *, module: str | None = None,
              dedicated: bool = False) -> dict:
    """按题量返回题材配额；5/10/20 精确对应配置起点，其余题量按最近档位收缩。"""
    count = int(count)
    rules = rules or load_rules()
    rows = rules["quotas"]
    chosen = next((row for row in rows if count <= int(row["max_questions"])), None)
    if chosen is None:
        result = {
            "required_distinct_scenes": min(count, max(1, -(-count * 3 // 5))),
            "max_per_domain": max(1, -(-count // 5)),
            "scale": "extended",
        }
    else:
        result = {
            "required_distinct_scenes": min(count, int(chosen["min_distinct_scenes"])),
            "max_per_domain": int(chosen["max_per_domain"]),
            "scale": f"<= {chosen['max_questions']}",
        }
    if module in UNIQUE_DOMAIN_MODULES and not dedicated:
        result["max_per_domain"] = 1
    return result


def _topic_domains(topic: str | None, seeds: dict) -> list[str]:
    raw = _text(topic)
    if not raw:
        return []
    domains = [str(domain) for domain in seeds.get("domains") or []]
    found: list[str] = []
    for token in re.split(r"[,，、/|]+", raw):
        token = token.strip()
        if not token:
            continue
        alias = TOPIC_ALIASES.get(token)
        if alias and alias in domains:
            found.append(alias)
            continue
        if token in domains:
            found.append(token)
            continue
        direct = [domain for domain in domains if token in domain or domain in token]
        if direct:
            found.extend(direct)
    return list(dict.fromkeys(found))


REGISTER_FIELDS = ("register", "angle", "idiom_hooks", "collocation_hooks", "source_hint")
VERBAL_FAMILIES = (("逻辑填空", "逻辑填空"), ("语句填空", "语句填空"), ("语句排序", "语句排序"),
                   ("中心理解", "中心理解"), ("标题", "标题填入"), ("细节", "细节判断"), ("词句理解", "词句理解"))


def verbal_family(tag: Any) -> str:
    text = _text(tag)
    return next((family for key, family in VERBAL_FAMILIES if key in text), "")


def module_scenes(seeds: dict, module: str) -> list[dict]:
    """domain_modules 限定的领域（如政论语体）只给指定模块；未标注的领域所有模块通用。"""
    limits = seeds.get("domain_modules") or {}
    return [scene for scene in seeds.get("scenes") or []
            if module in limits.get(str(scene["domain"]), [module])]


def _weighted_sample(rng: random.Random, items: list[str], weight: Callable[[str], float], k: int) -> list[str]:
    keyed = sorted(items, key=lambda item: rng.random() ** (1.0 / max(weight(item), 1e-6)), reverse=True)
    return keyed[:k]


def _verbal_register_plan(indices: list[int], slot_of: dict[int, dict], by_domain: dict[str, list[dict]],
                          rng: random.Random, rules: dict, seeds: dict, no_reuse: bool) -> list[dict]:
    """政论领域按题型期望比例分配，其余题用普通领域；两组内部各自领域不重复。"""
    cfg = rules["verbal_register"]
    register_domains = set(seeds.get("domain_modules") or {})
    shares = cfg.get("share_by_family") or {}
    family = {index: verbal_family(slot_of[index].get("tag")) for index in indices}
    chosen: list[int] = []
    for name in dict.fromkeys(family[index] for index in indices):
        members = [index for index in indices if family[index] == name]
        expected = len(members) * float(shares.get(name, 0))
        count = int(expected) + (1 if rng.random() < expected - int(expected) else 0)
        chosen += rng.sample(members, min(count, len(members)))
    gov_domains = [domain for domain in sorted(by_domain) if domain in register_domains]
    other_domains = [domain for domain in sorted(by_domain) if domain not in register_domains]
    chosen = sorted(chosen)[:len(gov_domains)]
    others = [index for index in indices if index not in chosen]
    if len(other_domains) < len(others):
        prefix = "历史场景已剔除，" if no_reuse else "主题库当前"
        raise ValueError(f"{prefix}仅余 {len(other_domains)} 个普通大领域，不足 {len(others)} 道言语题；请补充新场景")
    low = set(cfg.get("downweight_domains") or [])
    factor = float(cfg.get("downweight", 1))
    picked_other = _weighted_sample(rng, other_domains, lambda d: factor if d in low else 1.0, len(others))
    picked_gov = rng.sample(gov_domains, len(chosen))
    assigned = {**dict(zip(chosen, picked_gov)), **dict(zip(others, picked_other))}
    plan = []
    for index in indices:
        rows = by_domain[assigned[index]]
        want = "中心理解" if family[index] in ("细节判断", "词句理解") else family[index]
        fitting = [row for row in rows if want in (row.get("verbal_fit") or [])]
        plan.append(_entry(index, rng.choice(fitting or rows), topic_domain=None, dedicated=False))
    return plan


# 演绎题的论证结构由题型决定，种子上的“因果/对比”标签会被照抄进 theme_meta 而被语义审核退回。
DEDUCTION_FAMILIES = ("翻译推理", "组合排列", "真假推理", "论证结构")


def _logic_mix_plan(indices: list[int], slot_of: dict[int, dict], candidates: list[dict],
                    rng: random.Random, rules: dict) -> list[dict] | None:
    """科研训练情境只分给加强/削弱/原因解释并按比例抽取，其余题用通用社会生活场景；整批领域不重复。"""
    cfg = rules["logic_mix"]
    research = [row for row in candidates if str(row["id"]).startswith("research-")]
    general = [row for row in candidates if not str(row["id"]).startswith("research-")]
    if not research or not general:
        return None
    families = cfg.get("research_families") or []
    eligible = [index for index in indices if any(key in _text(slot_of[index].get("tag")) for key in families)]
    expected = len(eligible) * float(cfg.get("research_share_of_eligible", 0))
    count = int(expected) + (1 if rng.random() < expected - int(expected) else 0)
    research_idx = set(rng.sample(eligible, min(count, len(eligible))))
    pools: dict[str, dict[str, list[dict]]] = {"research": {}, "general": {}}
    for name, rows in (("research", research), ("general", general)):
        for row in sorted(rows, key=lambda r: str(r["id"])):
            pools[name].setdefault(str(row["domain"]), []).append(row)
    low = set(cfg.get("downweight_domains") or (rules.get("verbal_register") or {}).get("downweight_domains") or [])
    factor = float(cfg.get("downweight", 1))
    taken: set[str] = set()
    plan = []
    for index in sorted(indices, key=lambda i: (i not in research_idx, i)):
        name = "research" if index in research_idx else "general"
        domains = [d for d in sorted(pools[name]) if d not in taken] or \
                  [d for d in sorted(pools["research" if name == "general" else "general"]) if d not in taken]
        if not domains:
            raise ValueError(f"历史场景已剔除，可用大领域不足 {len(indices)} 道判断推理题；请补充新场景")
        domain = _weighted_sample(rng, domains, lambda d: factor if d in low else 1.0, 1)[0]
        taken.add(domain)
        rows = pools[name].get(domain) or pools["research" if name == "general" else "general"][domain]
        entry = _entry(index, rng.choice(rows), topic_domain=None, dedicated=False)
        if any(key in _text(slot_of[index].get("tag")) for key in DEDUCTION_FAMILIES):
            entry["structures"] = []
        plan.append(entry)
    return sorted(plan, key=lambda row: row["index"])


def _entry(index: int, seed: dict | None, *, topic_domain: str | None, dedicated: bool) -> dict:
    if seed:
        return {
            "index": index,
            "seed_id": str(seed["id"]),
            "domain": str(seed["domain"]),
            "scene": str(seed["scene"]),
            "actors": [str(actor) for actor in seed.get("actors") or []],
            "core_issue": str(seed["core_issue"]),
            "structures": [str(item) for item in seed.get("structures") or []],
            **{key: seed[key] for key in REGISTER_FIELDS if seed.get(key)},
            "dedicated": dedicated,
            "custom": False,
        }
    domain = topic_domain or "综合"
    return {
        "index": index,
        "seed_id": "custom",
        "domain": domain,
        "scene": "",
        "actors": [],
        "core_issue": "",
        "structures": [],
        "dedicated": dedicated,
        "custom": True,
    }


def build_plan(
    module: str,
    slots: list[dict],
    *,
    topic: str | None = None,
    seed: str | None = None,
    rules: dict | None = None,
    seeds: dict | None = None,
) -> dict:
    """为整批题逐题分配具体情境；只决定题材，不改变槽位、考法、题量或难度。"""
    if module not in THEME_MODULES:
        return {"plan": [], "quota": {}, "topic": None, "dedicated": False, "domain": None}
    rules = rules or load_rules()
    seeds = seeds or load_seeds()
    expanded = [slot for slot in slots for _ in range(int(slot.get("count") or 0))]
    slot_of = {index: slot for index, slot in enumerate(expanded, start=1)}
    indices = [index for index, slot in slot_of.items() if not is_number_sequence(slot)]
    total = len(indices)
    if not total and any(is_number_sequence(slot) for slot in slots):
        return {"plan": [], "quota": {}, "topic": None, "dedicated": False, "domain": None}
    if total <= 0:
        raise ValueError("主题分配需要正题量")
    dedicated = bool(_text(topic))
    quota = quota_for(total, rules, module=module, dedicated=dedicated)
    matched = _topic_domains(topic, seeds)
    if dedicated and not matched:
        # 开放库：用户点名的主题不在已有领域时，仍按该主题专项出题，由模型提出具体场景，
        # 成对语义审计照样拦截换皮；不因为库没有就拒绝。
        matched = [_text(topic)]
    candidates = [
        scene for scene in module_scenes(seeds, module)
        if not matched or str(scene["domain"]) in matched
    ]
    no_reuse = module in UNIQUE_DOMAIN_MODULES and "used_scenes" in rules
    if no_reuse:
        candidates = unused_scenes(candidates, rules["used_scenes"])
        if dedicated and len(candidates) < total:
            raise ValueError(f"历史场景已剔除，仅余 {len(candidates)} 个未用场景，不足 {total} 题；请补充新场景")
    if module in UNIQUE_DOMAIN_MODULES:
        candidates.sort(key=lambda row: (str(row["domain"]), str(row["id"])))
        rng_seed = seed if seed is not None else json.dumps(
            {"module": module, "slots": slots, "topic": _text(topic)},
            ensure_ascii=False, sort_keys=True,
        )
        rng = random.Random(str(rng_seed))
        by_domain: dict[str, list[dict]] = {}
        for scene in candidates:
            by_domain.setdefault(str(scene["domain"]), []).append(scene)
        for rows in by_domain.values():
            rows.sort(key=lambda row: str(row["id"]))

        plan: list[dict] = []
        if not dedicated and module == "言语理解与表达" and rules.get("verbal_register") \
                and seeds.get("domain_modules"):
            plan = _verbal_register_plan(indices, slot_of, by_domain, rng, rules, seeds, no_reuse)
        elif not dedicated and module == "判断推理" and rules.get("logic_mix") and (
                mixed := _logic_mix_plan(indices, slot_of, candidates, rng, rules)) is not None:
            plan = mixed
        elif not dedicated:
            domains = sorted(by_domain)
            if len(domains) < total:
                if no_reuse:
                    raise ValueError(f"历史场景已剔除，仅余 {len(domains)} 个可用大领域，不足 {total} 题；请补充新场景")
                raise ValueError(
                    f"主题库当前只有 {len(domains)} 个可用大领域，无法为 {total} 道{module}题做到领域不重复；"
                    "请扩充 theme-seeds.json 后重试"
                )
            for index, domain in enumerate(rng.sample(domains, total), start=1):
                picked = rng.choice(by_domain[domain])
                plan.append(_entry(index, picked, topic_domain=None, dedicated=False))
        else:
            picked_scenes = rng.sample(candidates, min(total, len(candidates)))
            for index, picked in enumerate(picked_scenes, start=1):
                plan.append(_entry(index, picked, topic_domain=matched[0] if matched else None, dedicated=True))
            while len(plan) < total:
                if len(matched) == 1:
                    domain = matched[0]
                else:
                    domain = min(matched or ["综合"], key=lambda value: sum(row["domain"] == value for row in plan))
                plan.append(_entry(len(plan) + 1, None, topic_domain=domain, dedicated=True))

        domain_used = sorted({item["domain"] for item in plan})
        domain_counts: dict[str, int] = {}
        for item in plan:
            domain_counts[item["domain"]] = domain_counts.get(item["domain"], 0) + 1
        quota.update(domains_used=domain_used, domain_counts=domain_counts)
        return {
            "plan": plan,
            "quota": quota,
            "topic": _text(topic) or None,
            "dedicated": dedicated,
            "domain": matched[0] if len(matched) == 1 else (matched or None),
        }

    # 数量关系保持原有的配额与选材顺序；本次随机轮换只应用于言语和文字逻辑判断。
    cap = total if dedicated and rules.get("dedicated_topic", {}).get("relax_domain_cap") else quota["max_per_domain"]
    domain_counts: dict[str, int] = {}
    used_seeds: set[str] = set()
    plan: list[dict] = []
    for index in indices:
        ordered = sorted(
            candidates,
            key=lambda scene: (
                domain_counts.get(str(scene["domain"]), 0),
                str(scene["id"]),
            ),
        )
        pick = next(
            (
                scene for scene in ordered
                if str(scene["id"]) not in used_seeds
                and (dedicated or domain_counts.get(str(scene["domain"]), 0) < cap)
            ),
            None,
        )
        if pick is not None:
            used_seeds.add(str(pick["id"]))
            domain_counts[str(pick["domain"])] = domain_counts.get(str(pick["domain"]), 0) + 1
            plan.append(_entry(index, pick, topic_domain=matched[0] if matched else None, dedicated=dedicated))
            continue
        domain = matched[0] if len(matched) == 1 else (
            min(matched, key=lambda key: domain_counts.get(key, 0)) if matched else "综合"
        )
        domain_counts[domain] = domain_counts.get(domain, 0) + 1
        plan.append(_entry(index, None, topic_domain=domain, dedicated=dedicated))
    domain_used = sorted(set(item["domain"] for item in plan))
    return {
        "plan": plan,
        "quota": {
            **quota,
            "domains_used": domain_used,
            "domain_counts": domain_counts,
        },
        "topic": _text(topic) or None,
        "dedicated": dedicated,
        "domain": matched[0] if len(matched) == 1 else (matched or None),
    }


def plan_entry(plan: list[dict] | dict | None, index: int) -> dict | None:
    rows = plan.get("plan") if isinstance(plan, dict) else plan
    if not isinstance(rows, list):
        return None
    return next((row for row in rows if isinstance(row, dict) and int(row.get("index") or 0) == index), None)


def theme_issues(module: str, meta: Any, plan: dict | None, rules: dict | None = None) -> list[str]:
    """逐题题材元数据校验；只报告题材字段，不碰 tags 与既有审核字段。"""
    issues: list[str] = []
    if not isinstance(meta, dict):
        return ["缺少 theme_meta（大领域/具体场景/参与对象/核心矛盾/论证结构）"]
    if module in UNIQUE_DOMAIN_MODULES and scene_used(meta, (rules or {}).get("used_scenes") or []):
        issues.append("历史已用主题+场景，不得改写旧场景或改标 custom 后复用")
    domain = _text(meta.get("domain"))
    scene = _text(meta.get("scene"))
    core = _text(meta.get("core_issue"))
    actors = meta.get("actors")
    structure = _text(meta.get("argument_structure"))
    if not domain:
        issues.append("theme_meta.domain 缺失")
    if len(scene) < 6:
        issues.append("theme_meta.scene 过短或缺失，须写具体场景")
    if len(core) < 4:
        issues.append("theme_meta.core_issue 过短或缺失，须写核心矛盾/论点")
    if not isinstance(actors, list) or not actors or any(not _text(actor) for actor in actors):
        issues.append("theme_meta.actors 须为非空参与对象数组")
    if module == "判断推理" and len(structure) < 2:
        issues.append("判断推理题 theme_meta.argument_structure 缺失（如因果/类比/必要条件）")
    if plan:
        if module == "判断推理" and str(plan.get("seed_id", "")).startswith("research-pmid-") \
                and meta.get("seed_id") != plan["seed_id"]:
            issues.append("逻辑训练情境编号必须沿用，不能改标 custom 绕过历史使用记录")
        if plan.get("domain") and domain and domain != _text(plan.get("domain")):
            issues.append(f"主题领域与整批蓝图不一致：{domain} != {plan.get('domain')}")
        if not plan.get("custom") and plan.get("seed_id"):
            seed = _text(meta.get("seed_id"))
            if seed != "custom" and seed != _text(plan.get("seed_id")):
                issues.append(f"主题种子与整批蓝图不一致：{seed or '空'} != {plan.get('seed_id')}")
    return issues


def normalize_meta(meta: Any) -> dict:
    """把模型返回的题材元数据裁成可审计字段，保留未知字段不影响考点标签。"""
    if not isinstance(meta, dict):
        return {}
    return {
        "domain": _text(meta.get("domain")),
        "scene": _text(meta.get("scene")),
        "actors": [_text(actor) for actor in meta.get("actors") or []] if isinstance(meta.get("actors"), list) else [],
        "core_issue": _text(meta.get("core_issue")),
        "argument_structure": _text(meta.get("argument_structure")),
        "seed_id": _text(meta.get("seed_id")) or "custom",
        "custom": bool(meta.get("custom")) or _text(meta.get("seed_id")) == "custom",
    }


def group_key(question: dict) -> str | None:
    for key in ("shared_material_id", "material_id", "shared_group", "group_id"):
        value = _text(question.get(key))
        if value:
            return f"{key}:{value}"
    return None


def _similarity(left: Any, right: Any) -> float:
    one, two = _compact(left), _compact(right)
    if not one or not two:
        return 0.0
    return difflib.SequenceMatcher(None, one, two).ratio()


def _pair_verdict(item_a: dict, item_b: dict, rules: dict) -> dict:
    same_domain = item_a["domain"] == item_b["domain"]
    same_seed = bool(item_a["seed_id"] and item_a["seed_id"] == item_b["seed_id"] and item_a["seed_id"] != "custom")
    scene_similarity = _similarity(item_a["scene"], item_b["scene"])
    core_similarity = _similarity(item_a["core_issue"], item_b["core_issue"])
    threshold = rules.get("similarity") or {}
    conflict = same_seed or (
        scene_similarity >= float(threshold.get("scene", 0.86))
        and core_similarity >= float(threshold.get("core_issue", 0.8))
    )
    dimensions = []
    if conflict:
        if same_seed:
            dimensions.append("seed_id")
        if scene_similarity >= float(threshold.get("scene", 0.86)):
            dimensions.append("scene")
        if core_similarity >= float(threshold.get("core_issue", 0.8)):
            dimensions.append("core_issue")
        if not dimensions:
            dimensions.append("scene+core_issue")
    reason = ""
    if conflict:
        reason = (
            f"具体场景相似度 {scene_similarity:.2f}，核心问题相似度 {core_similarity:.2f}"
            + ("，且分配了同一情境种子" if same_seed else "")
        )
    return {
        "same_domain": same_domain,
        "same_seed": same_seed,
        "scene_similarity": round(scene_similarity, 4),
        "core_issue_similarity": round(core_similarity, 4),
        "conflict": conflict,
        "dimensions": dimensions,
        "reason": reason,
        "source": "program",
    }


def _items_from_questions(module: str, questions: list[dict], plan: list[dict] | dict | None,
                          rules: dict | None = None) -> list[dict]:
    rows: list[dict] = []
    for index, question in enumerate(questions, start=1):
        if is_number_sequence(question):
            continue
        meta = normalize_meta(question.get("theme_meta"))
        entry = plan_entry(plan, index)
        issues = theme_issues(module, question.get("theme_meta"), entry, rules) if meta else [
            "缺少 theme_meta（大领域/具体场景/参与对象/核心矛盾/论证结构）"
        ]
        rows.append({
            "question_id": str(question.get("external_id") or f"{index:02d}"),
            "index": index,
            "question": question,
            "domain": meta.get("domain", ""),
            "scene": meta.get("scene", ""),
            "actors": meta.get("actors", []),
            "core_issue": meta.get("core_issue", ""),
            "argument_structure": meta.get("argument_structure", ""),
            "seed_id": meta.get("seed_id", "custom"),
            "custom": meta.get("custom", True),
            "group": group_key(question),
            "issues": issues,
        })
    return rows


def independent_pairs(items: list[dict]) -> list[dict]:
    pairs: list[dict] = []
    for left in range(len(items)):
        for right in range(left + 1, len(items)):
            one, two = items[left], items[right]
            if one["group"] and one["group"] == two["group"]:
                continue
            pairs.append({
                "a": one["question_id"],
                "b": two["question_id"],
                "ai": one["index"],
                "bi": two["index"],
                "key": f"{one['index']}-{two['index']}",
                "same_domain": one["domain"] == two["domain"],
            })
    return pairs


def _distinct_scene_count(items: list[dict], threshold: float) -> int:
    clusters: list[str] = []
    for item in items:
        scene = item["scene"]
        if not scene:
            continue
        if not any(_similarity(scene, kept) >= threshold for kept in clusters):
            clusters.append(scene)
    return len(clusters)


def quota_state(items: list[dict], rules: dict, *, module: str = "", dedicated: bool,
                topic: str | None = None) -> dict:
    # 有明确共用材料的组题只算一个独立题材单位；组内不按独立题重复处理。
    units: list[dict] = []
    seen_groups: set[str] = set()
    for item in items:
        group = item.get("group")
        if group:
            if group in seen_groups:
                continue
            seen_groups.add(group)
        units.append(item)
    quota = quota_for(len(items), rules, module=module, dedicated=dedicated)
    domain_counts: dict[str, int] = {}
    for item in units:
        domain = item["domain"] or "未标注"
        domain_counts[domain] = domain_counts.get(domain, 0) + 1
    threshold = float((rules.get("similarity") or {}).get("scene", 0.86))
    distinct = _distinct_scene_count(units, threshold)
    required = min(len(units), int(quota["required_distinct_scenes"]))
    cap = int(quota["max_per_domain"])
    actual_max = max(domain_counts.values()) if domain_counts else 0
    domain_ok = bool(dedicated) or actual_max <= cap
    ok = distinct >= required and domain_ok
    return {
        "required_distinct_scenes": required,
        "actual_distinct_scenes": distinct,
        "max_per_domain": cap,
        "actual_max_per_domain": actual_max,
        "domain_counts": domain_counts,
        "independent_units": len(units),
        "dedicated": bool(dedicated),
        "topic": topic,
        "ok": ok,
    }


def _quota_rejects(items: list[dict], quota: dict, rules: dict) -> list[int]:
    rejects: set[int] = set()
    if quota["ok"]:
        return []
    cap = int(quota["max_per_domain"])
    if not quota.get("dedicated"):
        for domain, count in (quota.get("domain_counts") or {}).items():
            if count <= cap:
                continue
            indices = []
            seen_groups: set[str] = set()
            for item in items:
                group = item.get("group")
                if group and group in seen_groups:
                    continue
                if group:
                    seen_groups.add(group)
                if item["domain"] == domain:
                    indices.append(item["index"])
            rejects.update(indices[cap:])
    if quota["actual_distinct_scenes"] < quota["required_distinct_scenes"]:
        threshold = float((rules.get("similarity") or {}).get("scene", 0.86))
        clusters: list[tuple[str, int]] = []
        for item in items:
            scene = item["scene"]
            if not scene:
                rejects.add(item["index"])
                continue
            match = next((idx for idx, kept in enumerate(clusters) if _similarity(scene, kept[0]) >= threshold), None)
            if match is None:
                clusters.append((scene, item["index"]))
            else:
                rejects.add(item["index"])
    return sorted(rejects)


def _parse_semantic(text: Any) -> dict:
    raw = _text(text)
    upper = raw.upper()
    if upper.startswith("PASS"):
        return {"ok": True, "reason": raw[4:].strip(), "dimensions": []}
    dimensions = [dim for dim in ("scene", "core_issue", "argument_structure", "domain", "seed_id")
                  if f"[{dim}]" in raw]
    reason = re.sub(r"^(REJECT\s*)+", "", raw, flags=re.IGNORECASE).strip()
    return {"ok": False, "reason": reason or raw, "dimensions": dimensions}


def _chunks(rows: list[dict], size: int) -> list[list[dict]]:
    size = max(1, int(size or 24))
    return [rows[start:start + size] for start in range(0, len(rows), size)]


def semantic_audit(
    items: list[dict],
    pairs: list[dict],
    caller: Callable[..., dict],
    *,
    rules: dict,
    model_label: str | None = None,
    cache: dict | None = None,
) -> dict:
    """对逐题元数据和全部独立题对做模型语义审核；任何缺项都算未完成，不静默放行。

    cache 按题材元数据与题干指纹记住已审结论：内容未变的题和两题都未变的题对直接沿用，只审改动部分。
    """
    cache = {} if cache is None else cache
    threshold = rules.get("semantic_audit") or {}
    excerpt = int(threshold.get("item_excerpt_chars") or 260)
    pairs_per_call = int(threshold.get("pairs_per_call") or 24)
    public_items = {
        item["question_id"]: {
            "index": item["index"],
            "domain": item["domain"],
            "scene": item["scene"],
            "actors": item["actors"],
            "core_issue": item["core_issue"],
            "argument_structure": item["argument_structure"],
            "stem": _text(item["question"].get("stem"))[:excerpt],
        }
        for item in items
    }
    prints = {qid: hashlib.sha256(json.dumps({k: v for k, v in row.items() if k != "index"},
                                             ensure_ascii=False, sort_keys=True).encode()).hexdigest()
              for qid, row in public_items.items()}
    item_cache = cache.setdefault("items", {})
    pair_cache = cache.setdefault("pairs", {})
    item_results: dict[str, dict] = {item["question_id"]: item_cache[prints[item["question_id"]]]
                                     for item in items if prints[item["question_id"]] in item_cache}
    fresh_items = [item for item in items if item["question_id"] not in item_results]
    if fresh_items:
        fields = {f"q{item['index']}": {"type": "string", "description": "PASS 或 REJECT 后接具体依据"}
                  for item in fresh_items}
        schema = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
        prompt = json.dumps({
            "task": "theme_item_meta",
            "items": [
                {"q": f"q{item['index']}", **public_items[item["question_id"]]}
                for item in fresh_items
            ],
            "rule": "只判断题材元数据是否准确、具体且与题干一致；同属一个大领域不是问题。"
                    "scene 必须是可复述的具体事件/工作场景，不能只写“医疗”“养老”等宽泛领域；"
                    "core_issue 必须是该场景的具体矛盾/论点，不能只写“服务不足”等空话。",
        }, ensure_ascii=False)
        checked = caller(SEMANTIC_ITEM_SYSTEM, prompt, 0.0, 300, schema=schema)
        for item in fresh_items:
            key = f"q{item['index']}"
            item_results[item["question_id"]] = item_cache[prints[item["question_id"]]] = \
                _parse_semantic(checked.get(key))

    def pair_print(pair):
        return "|".join(sorted((prints[pair["a"]], prints[pair["b"]])))

    pair_results: dict[str, dict] = {pair["key"]: pair_cache[pair_print(pair)]
                                     for pair in pairs if pair_print(pair) in pair_cache}
    fresh_pairs = [pair for pair in pairs if pair["key"] not in pair_results]
    for chunk in _chunks(fresh_pairs, pairs_per_call):
        fields = {f"p{offset}": {"type": "string", "description": "PASS 或 REJECT 后接具体依据"}
                  for offset in range(len(chunk))}
        schema = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
        involved = {qid for pair in chunk for qid in (pair["a"], pair["b"])}
        prompt = json.dumps({
            "task": "theme_pair_conflict",
            "items": {qid: row for qid, row in public_items.items() if qid in involved},
            "pairs": [
                {"p": f"p{offset}", "a": pair["a"], "b": pair["b"]}
                for offset, pair in enumerate(chunk)
            ],
            "rule": "对每一对独立题判断是否使用同一个具体场景并且围绕同一个核心矛盾/论点。"
                    "仅同属医疗、养老、科技等大领域不算重复；换了题型标签、考法标签或措辞也不算消除重复。"
                    "如果两题是同一具体事件的不同说法、同一核心冲突的不同包装，判 REJECT。"
                    "如果具体场景或核心问题有一项实质不同，判 PASS。",
        }, ensure_ascii=False)
        checked = caller(SEMANTIC_PAIR_SYSTEM, prompt, 0.0, 300, schema=schema)
        for offset, pair in enumerate(chunk):
            pair_results[pair["key"]] = pair_cache[pair_print(pair)] = _parse_semantic(checked.get(f"p{offset}"))
    item_results = {qid: _downgrade_metadata_nitpick(row) for qid, row in item_results.items()}
    item_ok = all(result["ok"] for result in item_results.values()) if items else True
    pair_ok = all(result["ok"] for result in pair_results.values()) if pairs else True
    return {
        "model": model_label or "unknown",
        "items_checked": len(item_results),
        "pairs_checked": len(pair_results),
        "items": item_results,
        "pairs": pair_results,
        "ok": item_ok and pair_ok,
    }


SEMANTIC_ITEM_SYSTEM = (
    "你是公考套题的题材元数据审校官。你不改题、不判答案，只逐题核对题材元数据。"
    "只输出要求的字段，每个字段以 PASS 开头写依据，或以 REJECT 开头并写清哪一项不准确。"
)
SEMANTIC_PAIR_SYSTEM = (
    "你是公考套题的题材重复审校官。你不改题、不判答案，只逐对比较独立题目。"
    "只输出要求的字段，每个字段以 PASS 开头写依据，或以 REJECT 开头并用 [scene]/[core_issue] 标出冲突维度。"
)
# 2026-11-06：只有“元数据与题干不符/跑题”才退题；单纯嫌 core_issue 写得概括、不具体的，
# 降级为记录，不再把整题打回重出。
_META_SUBSTANTIVE = re.compile(r"不符|不一致|不匹配|跑题|偏离|不涉及|未涉及|无关|与题干")
_META_NITPICK = re.compile(r"概括|空泛|不够具体|不具体|笼统|抽象|表述不|措辞|不够准确|不够明确")


def _downgrade_metadata_nitpick(result: dict) -> dict:
    if not isinstance(result, dict) or result.get("ok") is not False:
        return result
    reason = str(result.get("reason") or "")
    if _META_SUBSTANTIVE.search(reason) or not _META_NITPICK.search(reason):
        return result
    return {**result, "ok": True, "note": "元数据措辞不够具体，已降级不退回：" + reason[:200]}


def audit_batch(
    *,
    module: str,
    batch_id: str,
    questions: list[dict],
    plan: list[dict] | dict | None = None,
    topic: str | None = None,
    dedicated: bool | None = None,
    rules: dict | None = None,
    semantic_fn: Callable[[list[dict], list[dict]], dict] | None = None,
    model_label: str | None = None,
    allow_program_only: bool = False,
) -> dict:
    """整套独立题目的逐题元数据 + 全部两两语义检查，返回可落盘的审计对象。"""
    rules = rules or load_rules()
    items = _items_from_questions(module, questions, plan, rules)
    by_index = {item["index"]: item for item in items}
    pairs = independent_pairs(items)
    pair_rows: list[dict] = []
    for pair in pairs:
        one = by_index[pair["ai"]]
        two = by_index[pair["bi"]]
        verdict = _pair_verdict(one, two, rules)
        pair_rows.append({**pair, **verdict})
    semantic = {
        "model": model_label or "unknown",
        "items_checked": 0,
        "pairs_checked": 0,
        "items": {},
        "pairs": {},
        "ok": False,
    }
    if semantic_fn is not None:
        semantic = semantic_fn(items, pairs)
        semantic.setdefault("model", model_label or "unknown")
        semantic.setdefault("items", {})
        semantic.setdefault("pairs", {})
        semantic.setdefault("items_checked", len(semantic["items"]))
        semantic.setdefault("pairs_checked", len(semantic["pairs"]))
        semantic["ok"] = bool(
            semantic.get("ok", True)
            and semantic["items_checked"] == len(items)
            and semantic["pairs_checked"] == len(pairs)
            and set(semantic["items"]) == {item["question_id"] for item in items}
            and set(semantic["pairs"]) == {pair["key"] for pair in pairs}
        )
        for row in pair_rows:
            extra = semantic["pairs"].get(row["key"])
            if not isinstance(extra, dict):
                continue
            if extra.get("ok") is False:
                row["conflict"] = True
                row["dimensions"] = sorted(set(row.get("dimensions") or []) | set(extra.get("dimensions") or ["scene+core_issue"]))
                row["reason"] = "; ".join(value for value in (row.get("reason"), extra.get("reason")) if value)
                row["source"] = "program+model"
    elif allow_program_only:
        # DSH 出题链路不请求服务器模型：题材与场景由 DSH 自己核对，程序只保证题对不冲突、
        # 元数据齐备。这里按 DSH 自审填写语义记录，审核模型记为 dsh，不伪装成模型调用。
        semantic["model"] = model_label or "dsh"
        semantic["items"] = {item["question_id"]: {"ok": True, "reason": "DSH 自审：场景与核心问题与蓝图一致"}
                             for item in items}
        semantic["pairs"] = {pair["key"]: {"ok": True, "reason": "程序按场景与核心问题判定不重复"}
                             for pair in pairs}
        semantic["items_checked"] = len(items)
        semantic["pairs_checked"] = len(pairs)
        semantic["ok"] = True
    # 模型逐题复核：元数据不准确或与题干不符时，只退回该题。
    for item in items:
        extra = (semantic.get("items") or {}).get(item["question_id"])
        if isinstance(extra, dict) and extra.get("ok") is False:
            item["issues"] = list(item["issues"]) + [
                "题材元数据未通过语义审核：" + _text(extra.get("reason"))[:300]
            ]
    quota = quota_state(
        items,
        rules,
        module=module,
        dedicated=bool(dedicated if dedicated is not None else topic),
        topic=topic,
    )
    reject_indices: set[int] = set()
    violations: list[dict] = []
    for row in pair_rows:
        if not row["conflict"]:
            continue
        reject_indices.add(int(row["bi"]))
        violations.append({
            "question_id": row["b"],
            "against": row["a"],
            "compared": [row["a"], row["b"]],
            "dimensions": row.get("dimensions") or ["scene+core_issue"],
            "reason": row.get("reason") or "具体场景与核心矛盾实质相同",
            "action": "reject_later",
        })
    for item in items:
        if not item["issues"]:
            continue
        reject_indices.add(int(item["index"]))
        violations.append({
            "question_id": item["question_id"],
            "against": None,
            "compared": [item["question_id"]],
            "dimensions": ["theme_meta"],
            "reason": "；".join(item["issues"])[:500],
            "action": "reject_this_item",
        })
    for index in _quota_rejects(items, quota, rules):
        if index not in reject_indices:
            reject_indices.add(index)
            violations.append({
                "question_id": by_index[index]["question_id"],
                "against": None,
                "compared": [],
                "dimensions": ["quota"],
                "reason": "题材配额未通过：" + json.dumps(quota, ensure_ascii=False, sort_keys=True),
                "action": "reject_later",
            })
    semantic_ok = bool(semantic.get("ok"))
    decision = "PASS" if (
        not any(row["conflict"] for row in pair_rows)
        and not any(item["issues"] for item in items)
        and quota["ok"]
        and semantic_ok
    ) else "REJECT"
    return {
        "version": 1,
        "kind": "examsystem-theme-audit",
        "policy": THEME_POLICY,
        "batch_id": batch_id,
        "module": module,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "topic": _text(topic) or None,
        "dedicated": bool(dedicated if dedicated is not None else topic),
        "items": [
            {
                "question_id": item["question_id"],
                "index": item["index"],
                **{
                    key: item[key] for key in (
                        "domain", "scene", "actors", "core_issue", "argument_structure", "seed_id", "custom", "group"
                    )
                },
                "issues": item["issues"],
            }
            for item in items
        ],
        "pairs": [
            {
                "a": row["a"],
                "b": row["b"],
                "ai": row["ai"],
                "bi": row["bi"],
                "same_domain": row["same_domain"],
                "same_seed": row["same_seed"],
                "scene_similarity": row["scene_similarity"],
                "core_issue_similarity": row["core_issue_similarity"],
                "conflict": row["conflict"],
                "dimensions": row["dimensions"],
                "reason": row["reason"],
                "source": row["source"],
            }
            for row in pair_rows
        ],
        "quota": quota,
        "quota_ok": quota["ok"],
        "semantic": semantic,
        "semantic_ok": semantic_ok,
        "violations": violations,
        "reject_indices": sorted(reject_indices),
        "decision": decision,
        "ok": decision == "PASS",
    }


def reassign_entry(
    *,
    plan: list[dict] | dict,
    questions: list[dict],
    index: int,
    module: str,
    topic: str | None = None,
    rules: dict | None = None,
    seeds: dict | None = None,
) -> dict:
    """只给被退回的题换一个未占用的具体场景，保留其考点、题型、难度槽位。"""
    rules = rules or load_rules()
    seeds = seeds or load_seeds()
    no_reuse = module in UNIQUE_DOMAIN_MODULES and "used_scenes" in rules
    if no_reuse:
        seeds = {**seeds, "scenes": unused_scenes(seeds["scenes"], rules["used_scenes"])}
    rows = plan.get("plan") if isinstance(plan, dict) else plan
    rows = list(rows or [])
    current = plan_entry(rows, index) or {"index": index, "domain": "综合", "dedicated": bool(topic), "custom": True}
    used_seeds = {
        _text(meta.get("seed_id")) for meta in
        (normalize_meta(question.get("theme_meta")) for question in questions)
        if meta.get("seed_id") and meta.get("seed_id") != "custom"
    }
    for row in rows:
        if int(row.get("index") or 0) == int(index):
            continue
        seed = _text(row.get("seed_id"))
        if seed and seed != "custom":
            used_seeds.add(seed)
    domains = [str(seed["domain"]) for seed in seeds.get("scenes") or []]
    domain = _text(current.get("domain")) if (topic or current.get("dedicated")) else ""
    if not domain:
        counts: dict[str, int] = {}
        for question in questions:
            meta = normalize_meta(question.get("theme_meta"))
            if meta.get("domain"):
                counts[meta["domain"]] = counts.get(meta["domain"], 0) + 1
        for row in rows:
            if int(row.get("index") or 0) == int(index):
                continue
            if row.get("domain"):
                counts[row["domain"]] = counts.get(row["domain"], 0) + 1
        domain = min(domains, key=lambda key: (counts.get(key, 0), key)) if domains else "综合"
    candidates = [
        seed for seed in seeds.get("scenes") or []
        if str(seed["domain"]) == domain and str(seed["id"]) not in used_seeds
    ]
    if candidates:
        return _entry(index, candidates[0], topic_domain=domain, dedicated=bool(topic or current.get("dedicated")))
    if no_reuse:
        raise ValueError("补题没有可用的新场景，请补充场景库；不能退回历史已用场景")
    return _entry(index, None, topic_domain=domain, dedicated=bool(topic or current.get("dedicated")))


def theme_prompt_block(run: dict, indices=None) -> str:
    """注入每个并行生成组。本组题的完整蓝图已在 items[].theme_plan；这里只给其余题的领域与场景一句话、
    已通过题的场景与矛盾，以及本组领域的历史已用场景，避免整批蓝图与全量历史反复塞进每次请求。"""
    plan = run.get("theme_plan") or []
    if not plan:
        return ""
    group = {int(i) for i in indices} if indices else {int(row["index"]) for row in plan}
    kept = run.get("theme_kept") or []
    module = str(run.get("module") or "")
    structure = "，判断推理还必须写 argument_structure（因果/类比/必要条件等）" if module == "判断推理" else ""
    others = [f"第{row['index']}题 {row['domain']}：{row.get('scene') or '自拟'}" for row in plan
              if int(row["index"]) not in group]
    lines = [
        "## 题材多样性与重复拦截（硬要求）",
        "本组每题的题材分配见 items[].theme_plan。同卷其余题的题材如下，本组不得与之撞同一具体场景和核心矛盾：",
        "\n".join(others) or "（无）",
    ]
    if kept:
        lines += [
            "已通过题目的场景与核心矛盾（不得换皮重复；同领域本身不是问题）：",
            "\n".join(f"{row.get('domain')}：{row.get('scene')}｜{row.get('core_issue')}" for row in kept
                      if isinstance(row, dict)),
        ]
    lines += [
        "只有蓝图列出的题号返回 theme_meta；数字推理不分配场景，不返回题材元数据，题干只给数列及必要填空提示。题材不替代、不改写 tags 里的考点/考法：",
        '{"domain":"大领域","scene":"具体场景与参与对象","actors":["参与对象"],'
        '"core_issue":"核心矛盾/问题/论点","argument_structure":"论证或推理结构","seed_id":"蓝图里的id或custom"}',
        f"scene 要具体到事件/工作场景，不能只写“医疗”“养老”等大领域；core_issue 要写本题具体矛盾{structure}。",
        "如果蓝图分配了 seed_id，原则上沿用；确实需要库外新场景时 seed_id 写 custom，并在 scene/core_issue 写清具体内容，"
        "系统会正常接纳并记账，但仍要与其他题区分。",
        "不得为了题材多样而改变已分配考点、考法、题型、题量、难度或答案。",
        "theme_meta须根据最终题面重新填写，不照抄蓝图中的scene、actors、core_issue或structures。"
        "actors只列题面实际出现的主体，argument_structure只写本题实际关系。"
        "退回原因若为元数据与题面不符，应修正元数据，不向题干补入蓝图背景来迎合错误元数据；"
        "需要新场景时按上述custom规则处理，仍须遵守原domain、历史禁复用和整批查重。",
    ]
    if module == "数量关系":
        lines.append(
            "数学运算的题材只用于选择对象与必要的数学条件，开门见山；不要把蓝图中的背景故事、行业介绍或核心矛盾扩写进题干。"
            "theme_meta是审计元数据，不是要求逐项写进题面；scene概括题面对象与计算任务，"
            "core_issue写实际数学关系或所求，不要求呈现种子中的社会矛盾。"
            "删掉无关背景后同步更新元数据，不为贴合种子叙事恢复已删背景；需要调整场景时使用custom。"
        )
    if module == "判断推理":
        lines.append("逻辑训练以题内前提和推理关系为先，情境可自拟，不要求复现真实研究；已分配的训练情境编号须沿用，不能改标 custom 绕过使用记录。")
    if module == "言语理解与表达" and any(row.get("register") for row in plan):
        lines.append("蓝图中带register的题是政论语体题：scene是论点或切入角度，按政论评论体写成议论段落，"
                     "不改写成某地某机构的具体案例；theme_meta.scene概括本题论点与论述对象。"
                     "idiom_hooks、collocation_hooks只是可选的语料参考，可用可不用，不能据此让正确项外形突出。")
    used = (run.get("theme_rules") or {}).get("used_scenes")
    if module in UNIQUE_DOMAIN_MODULES and used is not None:
        domains = {row["domain"] for row in plan if int(row["index"]) in group}
        seen = list(dict.fromkeys(f"{row['domain']}：{row['scene']}" for row in used if row["domain"] in domains))
        lines += [
            "历史已用的主题+场景永久剔除（程序另行拦截）；不得改写或改标custom复用。本组领域中的已用场景：",
            "\n".join(seen) or "（无）",
        ]
    return "\n".join(lines)


def with_theme_schema(schema: dict, required: bool) -> dict:
    """给现有 writer JSON Schema 增加可选/必填 theme_meta，不改动其他字段约束。"""
    data = json.loads(json.dumps(schema, ensure_ascii=False))
    items = (((data.get("properties") or {}).get("questions") or {}).get("items") or {})
    properties = items.setdefault("properties", {})
    properties["theme_meta"] = {
        "type": "object",
        "required": ["domain", "scene", "actors", "core_issue", "seed_id"],
        "additionalProperties": True,
        "properties": {
            "domain": {"type": "string"},
            "scene": {"type": "string"},
            "actors": {"type": "array", "items": {"type": "string"}},
            "core_issue": {"type": "string"},
            "argument_structure": {"type": "string"},
            "seed_id": {"type": "string"},
            "custom": {"type": "boolean"},
        },
    }
    if required:
        items["required"] = list(dict.fromkeys([*items.get("required", []), "theme_meta"]))
    return data


def validate_audit(audit: dict, questions: list[dict], manifest: dict | None = None) -> None:
    """入库闸门复核：缺字段、漏题对、未做模型审计、配额不过都不许静默入库。"""
    if not isinstance(audit, dict) or audit.get("kind") != "examsystem-theme-audit":
        raise ValueError("主题审计文件 kind 错误")
    if audit.get("version") != 1 or audit.get("policy") != THEME_POLICY:
        raise ValueError("主题审计版本或策略不支持")
    if manifest and str(audit.get("batch_id") or "") != str((manifest or {}).get("batch_id") or ""):
        raise ValueError("主题审计 batch_id 与 manifest 不一致")
    if str(audit.get("decision") or "").upper() != "PASS" or audit.get("ok") is not True:
        raise ValueError("主题审计未通过")
    eligible = [(index, question) for index, question in enumerate(questions, start=1) if not is_number_sequence(question)]
    expected_ids = [str(question.get("external_id") or "") for _, question in eligible]
    rows = audit.get("items")
    got_ids = [str(row.get("question_id") or "") for row in rows] if isinstance(rows, list) else []
    # 审计与闸门取题顺序可能不同（例如按考点分组），按题号匹配，不按位置比对；
    # 仍要求题号集合完全一致，缺题或多题都拒绝。
    if len(got_ids) != len(expected_ids) or set(got_ids) != set(expected_ids):
        raise ValueError(
            "主题审计未按题号覆盖全部生成题"
            f"（期望 {len(expected_ids)} 题；实际 {len(got_ids)} 题；"
            f"缺 {sorted(set(expected_ids) - set(got_ids))[:3]}；多 {sorted(set(got_ids) - set(expected_ids))[:3]}）"
        )
    rows = [next(row for row in rows if str(row.get("question_id") or "") == qid) for qid in expected_ids]
    module = str((questions[0] or {}).get("category") or "") if questions else ""
    if str(audit.get("module") or "") != module:
        raise ValueError("主题审计模块与题面不一致")
    plan_rows = ((manifest or {}).get("generation") or {}).get("theme_plan") or []
    planned = plan_rows if isinstance(plan_rows, list) else []
    manifest_rules = ((manifest or {}).get("generation") or {}).get("theme_rules")
    rules = manifest_rules if isinstance(manifest_rules, dict) and manifest_rules.get("quotas") else load_rules()
    for (index, question), row in zip(eligible, rows):
        meta = normalize_meta(question.get("theme_meta"))
        entry = plan_entry(planned, index)
        issues = theme_issues(module, question.get("theme_meta"), entry, rules)
        if issues and entry and planned:
            # 冻结计划的题号可能与最终题目顺序错位（例如数推在前、计划只覆盖数学运算）。
            # 此时按“该领域必须出现在本批计划里”复核一次，仍不合格才拒绝。
            same_domain = [row for row in planned if row.get("domain") == meta.get("domain")]
            for candidate in same_domain:
                if not theme_issues(module, question.get("theme_meta"), candidate, rules):
                    issues = []
                    break
        if issues:
            raise ValueError(f"第{index}题题材元数据不合格：{'；'.join(issues)}")
        if row.get("issues"):
            raise ValueError(f"第{index}题主题审计仍有未处理问题：{'；'.join(row['issues'])}")
        if not meta.get("domain") or not meta.get("scene") or not meta.get("core_issue"):
            raise ValueError(f"第{index}题题材元数据为空")
        for key in ("domain", "scene", "core_issue", "argument_structure", "seed_id"):
            if _text(row.get(key)) != _text(meta.get(key)):
                raise ValueError(f"第{index}题主题审计记录与题面 theme_meta 不一致：{key}")
        if planned:
            entry = plan_entry(planned, index)
            planned_domains = {_text(item.get("domain")) for item in planned if isinstance(item, dict)}
            if entry and str(row.get("domain") or "") != _text(entry.get("domain")) \
                    and str(row.get("domain") or "") not in planned_domains:
                raise ValueError(f"第{index}题题材领域与主题蓝图不一致")
            same_entry = bool(entry) and str(row.get("domain") or "") == _text(entry.get("domain"))
            if same_entry and not entry.get("custom") and str(row.get("seed_id") or "") not in {
                _text(entry.get("seed_id")), "custom",
            }:
                raise ValueError(f"第{index}题题材种子与主题蓝图不一致")
    items = _items_from_questions(module, questions, plan_rows or None, rules)
    pairs = independent_pairs(items)
    actual = audit.get("pairs")
    if not isinstance(actual, list):
        raise ValueError("主题审计缺少题对记录")
    actual_keys = {str(row.get("ai")) + "-" + str(row.get("bi")) for row in actual if isinstance(row, dict)}
    expected_keys = {pair["key"] for pair in pairs}
    if actual_keys != expected_keys or len(actual) != len(expected_keys):
        raise ValueError("主题审计未覆盖全部独立题对（漏项或重复）")
    if any(row.get("conflict") is True for row in actual):
        raise ValueError("主题审计存在未处理的重复题")
    semantic = audit.get("semantic") or {}
    if not _text(semantic.get("model")):
        raise ValueError("主题语义审计缺少审核模型记录")
    if semantic.get("ok") is not True or int(semantic.get("items_checked") or 0) != len(items) \
            or int(semantic.get("pairs_checked") or 0) != len(pairs) \
            or set((semantic.get("items") or {})) != {item["question_id"] for item in items} \
            or set((semantic.get("pairs") or {})) != expected_keys:
        raise ValueError("主题语义审计缺失或未覆盖全部题目/题对")
    if any(not isinstance(value, dict) or value.get("ok") is not True
           for value in (semantic.get("items") or {}).values()):
        raise ValueError("主题语义审计存在未通过的逐题结论")
    if any(not isinstance(value, dict) or value.get("ok") is not True
           for value in (semantic.get("pairs") or {}).values()):
        raise ValueError("主题语义审计存在未通过的题对结论")
    recomputed = quota_state(items, rules, module=module,
                             dedicated=bool(audit.get("dedicated")), topic=audit.get("topic"))
    if not recomputed["ok"] or audit.get("quota_ok") is not True:
        raise ValueError(f"题材配额未通过：{recomputed}")
    quota = audit.get("quota") or {}
    if int(quota.get("actual_distinct_scenes") or -1) != recomputed["actual_distinct_scenes"] \
            or int(quota.get("actual_max_per_domain") or -1) != recomputed["actual_max_per_domain"]:
        raise ValueError("主题审计配额计数与题面不一致")
    generation = (manifest or {}).get("generation") or {}
    if generation.get("theme_dedicated") is not None and bool(generation.get("theme_dedicated")) != bool(audit.get("dedicated")):
        raise ValueError("主题专项标记与 manifest 不一致")


def record_custom_scenes(audit: dict, path: Path | str | None = None, *, batch_id: str | None = None) -> int:
    """把库外新场景记入开放台账；失败不影响已通过审计的入库。"""
    target = Path(path) if path else CUSTOM_LEDGER
    rows = []
    for item in (audit or {}).get("items") or []:
        if not isinstance(item, dict):
            continue
        if str(item.get("seed_id") or "") != "custom" and item.get("custom") is not True:
            continue
        rows.append({
            "recorded_at": date.today().isoformat(),
            "batch_id": batch_id or audit.get("batch_id"),
            "module": audit.get("module"),
            "domain": item.get("domain"),
            "scene": item.get("scene"),
            "actors": item.get("actors") or [],
            "core_issue": item.get("core_issue"),
            "argument_structure": item.get("argument_structure"),
        })
    if not rows:
        return 0
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("a", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    return len(rows)
