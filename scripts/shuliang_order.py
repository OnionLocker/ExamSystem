#!/usr/bin/env python3
"""数量关系配比卷的题序：按真题里各考点的实际出场位次排，不按生成顺序。

口径来自 18 套广东/国考真题（2020—2026，325 道数量关系）的归一位次：
数字推理固定在最前（0.14），数学运算按各自平均位次从中段排到末段。
年龄0.34 → 和差倍比0.36 → 经济利润0.41 → 工程0.48 → 不定方程0.53 → 行程0.55
→ 最值0.55 → 统筹0.57 → 平均数0.59 → 排列组合0.59 → 概率0.61 → 容斥0.64
→ 周期日期0.68 → 几何0.70 → 浓度0.87

专项训练（单一考点）排序后仍然是原顺序，等于不打乱。
"""
import re

# 数字推理内部：多重/多级在前（0.30/0.33），递推（0.47）、机械（0.55）、分数最后（0.78）
DIGIT_ORDER = (
    ("多级数列", ("多级", "差分", "差数列", "商数列", "作差", "作商")),
    ("多重数列", ("多重", "交叉", "分组", "奇偶")),
    ("递推数列", ("递推", "和数列", "递推和")),
    ("幂次数列", ("幂次", "幂")),
    ("机械划分", ("机械", "数位", "循环移位", "拆分")),
    ("分数数列", ("分数",)),
)

# 数学运算顺序按真题平均位次
MATH_ORDER = (
    ("年龄问题", ("年龄",)),
    ("和差倍比问题", ("和差倍比", "比例", "基础应用", "计算", "方程", "盈亏", "鸡兔同笼", "还原")),
    ("经济利润问题", ("利润", "经济")),
    ("工程问题", ("工程", "牛吃草")),
    ("不定方程问题", ("不定方程", "不等式")),
    ("行程问题", ("行程", "相遇", "追及", "流水", "火车")),
    ("最值问题", ("最值", "极值", "抽屉", "构造")),
    ("统筹规划", ("统筹", "规划")),
    ("平均数问题", ("平均数", "平均")),
    ("排列组合问题", ("排列组合", "排列", "组合", "隔板", "插空")),
    ("概率问题", ("概率",)),
    ("植树问题", ("植树",)),
    ("容斥原理", ("容斥",)),
    ("周期循环与日期星期", ("周期", "星期", "日期", "余数")),
    ("几何问题", ("几何", "图形", "面积", "体积", "周长")),
    ("浓度问题", ("浓度", "溶液", "混合比例")),
    ("等差数列", ("等差数列", "数列求和")),
)


def _tag_text(question):
    tags = question.get("tags") or []
    if isinstance(tags, str):
        return tags
    return str(tags[0]) if tags else ""


def rank_of(question):
    """返回排序键：数字推理 0xxxx，数学运算 1xxxx，未知放最后。"""
    text = _tag_text(question)
    if "数字推理" in text:
        for index, (_, keys) in enumerate(DIGIT_ORDER):
            if any(key in text for key in keys):
                return 1000 + index
        return 1099
    for index, (_, keys) in enumerate(MATH_ORDER):
        if any(key in text for key in keys):
            return 2000 + index
    return 2999


def order_questions(questions):
    """按真题位次稳定排序；同考点保持原相对顺序。"""
    return sorted(questions, key=rank_of)


def topic_name(question):
    """标题用的考点名：优先取标签里的系统考点（第三段），没有再用位次序的键名。"""
    text = _tag_text(question)
    parts = [part for part in text.split("-") if part and not part.startswith("@")]
    if len(parts) >= 3:
        return parts[2]
    for _, keys in DIGIT_ORDER + MATH_ORDER:
        if any(key in text for key in keys):
            return keys[0]
    return ""


def topic_label(question):
    text = _tag_text(question)
    for _, keys in DIGIT_ORDER + MATH_ORDER:
        if any(key in text for key in keys):
            return keys[0]
    return ""


SOURCE_LIST = re.compile(r"^(?P<head>.*?-)(?P<topics>[^-]+(?:、[^-]+)*)-(?P<tail>(?:简单|中等|困难|综合|ladder|auto)-[^-]*)$")


def reorder_source(source, questions):
    """把标题里的考点列表按新题序重排；对不上格式就原样返回。"""
    labels = []
    for question in questions:
        label = topic_name(question)
        if not label:
            return source
        if label not in labels:  # 同一考点只列一次
            labels.append(label)
    match = SOURCE_LIST.match(source or "")
    if not match:
        return source
    return f"{match['head']}{'、'.join(labels)}-{match['tail']}"
