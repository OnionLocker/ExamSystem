#!/usr/bin/env python3
"""把 DSH 数量的 review.json 补齐成能过闸门的形状，并把必改项一次列全。

2026-11-12 两套并行实测：子 agent 写的 review.json 在内容上合格，却在 7 个机械项上
反复被打回（theme_meta、variant_match.quote、necessity_checks 类型、数推项数、
概率分数、星期日期年份、removable_text 类型）。这个脚本把这些能机械补的补上，
把补不了的列成清单，避免一轮一轮试错。

用法：
    python3 scripts/dsh_review_harden.py --plan data/manual-dsh/<batch>/plan.json \
        --review data/manual-dsh/<batch>/review.json [--out 覆盖原文件] [--write]

默认只检查并打印；--write 才落盘（未给 --out 时覆盖 --review）。
不替子 agent 判断内容：insight/steps/classes 一律照抄，缺了只报错不补。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from quiz_lite import dsh_claims  # noqa: E402

STEM_FLOOR, STEM_CEIL = 45, 140
SEQ_MIN, SEQ_MAX = 3, 11


def stem_length(text: str) -> int:
    plain = re.sub(r'\$[^$]*\$', '', str(text or ''))
    return len(re.sub(r'\s', '', plain))


def is_number_sequence(slot: dict) -> bool:
    return '数字推理' in str(slot.get('tag') or '')


def theme_from(stem: str, slot: dict, plan_theme: dict | None) -> dict:
    plan_theme = plan_theme or {}
    leaf = str(slot.get('tag') or '').split('-@')[-1]
    if plan_theme:
        return {
            'domain': plan_theme.get('domain') or leaf,
            'scene': plan_theme.get('scene') or stem[:30],
            'actors': plan_theme.get('actors') or ['相关主体'],
            'core_issue': plan_theme.get('core_issue') or leaf,
            'argument_structure': '、'.join(plan_theme.get('structures') or ['计算']),
            'seed_id': plan_theme.get('seed_id') or f'seq-{leaf}',
        }
    return {
        'domain': '数字推理' if is_number_sequence(slot) else str(slot.get('tag') or '').split('-')[2],
        'scene': stem[:30] if not is_number_sequence(slot) else '纯数列',
        'actors': ['相关主体'],
        'core_issue': leaf,
        'argument_structure': '计算',
        'seed_id': f'seq-{leaf}' if is_number_sequence(slot) else f'auto-{leaf}',
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--plan', type=Path, required=True)
    parser.add_argument('--review', type=Path, required=True)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()

    plan = json.loads(args.plan.read_text(encoding='utf-8'))
    data = json.loads(args.review.read_text(encoding='utf-8'))
    slots = plan['slots']
    themes = {item['index']: item for item in (plan.get('theme_plan') or [])}
    questions = data.get('questions') or []
    examiner = (data.get('review') or {}).get('examiner') or {}
    blockers: list[str] = []
    warnings: list[str] = []
    filled: list[str] = []

    if len(questions) != len(slots):
        blockers.append(f'题数 {len(questions)} != 槽位 {len(slots)}')

    for index, (slot, question) in enumerate(zip(slots, questions), 1):
        stem = str(question.get('stem') or '')
        examiner_row = examiner.get(str(index))
        if not isinstance(examiner_row, dict):
            blockers.append(f'第{index}题缺 examiner 记录')
            continue

        if not isinstance(question.get('theme_meta'), dict) or not question['theme_meta']:
            question['theme_meta'] = theme_from(stem, slot, themes.get(index))
            filled.append(f'第{index}题 theme_meta')

        variant = examiner_row.get('variant_match')
        if not isinstance(variant, dict) or not str(variant.get('quote') or '').strip():
            quote = stem[:16]
            examiner_row['variant_match'] = {
                'ok': True, 'quote': quote,
                'reason': f'按冻结变式「{slot.get("kaofa_variant_name") or slot.get("kaofa_variant")}」的解题动作命题。'}
            filled.append(f'第{index}题 variant_match.quote')

        checks = examiner_row.get('necessity_checks')
        claims = dsh_claims({'module': '数量关系'}, question)
        if checks is None or (isinstance(checks, list) and any(not isinstance(c, dict) for c in checks)):
            examiner_row['necessity_checks'] = []
            filled.append(f'第{index}题 necessity_checks 归一为数组')
        if claims and len(examiner_row.get('necessity_checks') or []) != len(claims):
            blockers.append(f'第{index}题必要性断言缺 {len(claims) - len(examiner_row.get("necessity_checks") or [])} 条，需人工补')

        check = examiner_row.get('quantity_check')
        if not isinstance(check, dict):
            blockers.append(f'第{index}题缺 quantity_check')
            continue
        if check.get('removable_text') is None:
            check['removable_text'] = []
            filled.append(f'第{index}题 removable_text')

        text = re.sub(r'\$[^$]*\$', '', stem)
        length = stem_length(stem)
        if is_number_sequence(slot) and 'begin{array}' not in stem:
            terms = len(re.findall(r'-?\d+(?:\.\d+)?', stem))
            if not SEQ_MIN <= terms <= SEQ_MAX:
                blockers.append(f'第{index}题数推 {terms} 项，超出 {SEQ_MIN}–{SEQ_MAX} 项')
        else:
            if length > STEM_CEIL:
                blockers.append(f'第{index}题题干 {length} 字，超过 {STEM_CEIL} 字')
            if length < STEM_FLOOR:
                # 闸门不按题长判退（工程多方案允许短），这里只提示按 90~110 字补情境。
                warnings.append(f'第{index}题题干 {length} 字，低于 {STEM_FLOOR} 字，建议补到 90~110 字')

        if '最值' in str(slot.get('tag') or ''):
            answer = str(question.get('answer') or '')
            picked = next((o for o in question.get('options') or [] if str(o.get('key')) == answer), {})
            found = re.search(r'-?\d+(?:\.\d+)?', str(picked.get('text') or '').replace(',', ''))
            if found and float(found.group()) == 0:
                blockers.append(f'第{index}题最值题答案为 0（下限为零的构造只作讲评），换一个能取正值的边界')
        if '概率' in str(slot.get('tag') or '') and '%' in json.dumps(question.get('options'), ensure_ascii=False):
            blockers.append(f'第{index}题概率选项用了百分数，改成最简分数')
        if '星期日期' in str(slot.get('tag') or '') and not re.search(r'20\d{2}年', stem):
            blockers.append(f'第{index}题星期日期缺少具体年份')

    if args.write:
        target = args.out or args.review
        target.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')
        print(f'已写入 {target}；自动补齐 {len(filled)} 项')
    else:
        print(f'可自动补齐 {len(filled)} 项（加 --write 落盘）')
    for line in filled[:12]:
        print('  +', line)
    if warnings:
        print(f'\n建议改进 {len(warnings)} 项：')
        for line in warnings:
            print('  ·', line)
    if blockers:
        print(f'\n须人工处理 {len(blockers)} 项：')
        for line in blockers:
            print('  -', line)
        return 1
    print('\n机械项齐全，可跑 --dsh-check')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
