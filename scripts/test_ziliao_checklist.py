#!/usr/bin/env python3
"""Regression cases reported in the user's audit; no network or model calls."""
import re
from copy import deepcopy
from ziliao_checklist import (rounding_issues, question_style_issues, explanation_math_issues,
                              material_text_issues, paper_issues, cumulative_trap, paper_repair_targets,
                              option_gap_issues, _significant, chart_option_issues, stem_rule_for,
                              difference_growth_issues)


def main():
    for normal in ['五年累计值为1496.8+1574.3=3071.1亿元。',
                   '累计建成482处，覆盖1043个村，平均1043÷482≈2.16个。',
                   '两期累计受益人口增速=(297.35-286.53)÷286.53≈3.78%。']:
        assert not cumulative_trap(normal), normal
    for trap in ['累计值不能当当年。', '将累计受益人口误当作当年新增人数。', '当月新增值不等于累计值。']:
        assert cumulative_trap(trap), trap
    material = {"content": "收入合计200.5亿元，其中甲114.4亿元、乙86.2亿元。",
                "rounding_checks": [{"label": "收入", "unit": "亿元", "places": 1,
                                    "parts": [{"label": "甲", "raw": "114.36", "shown": "114.4"},
                                              {"label": "乙", "raw": "86.16", "shown": "86.2"}],
                                    "total": {"label": "合计", "raw": "200.52", "shown": "200.5"}}]}
    assert not rounding_issues(material)
    noted = deepcopy(material)
    noted["content"] += "注：涉及金额及增速均按现价计算；部分数据因四舍五入，分项之和与总计略有差异。"
    assert any("附注" in s for s in rounding_issues(noted))
    fake = deepcopy(material)
    fake["rounding_checks"][0]["total"]["raw"] = "200.53"
    assert any("底层分项" in s for s in rounding_issues(fake))
    fake = deepcopy(material)
    fake["rounding_checks"][0]["parts"][0]["shown"] = "114.3"
    assert any("舍入" in s for s in rounding_issues(fake))
    fake = deepcopy(material)
    fake["content"] = "收入合计200.6亿元，其中甲114.4亿元、乙86.2亿元。"
    fake["rounding_checks"][0]["total"] = {"label": "合计", "raw": "200.62", "shown": "200.6"}
    fake["rounding_checks"][0]["parts"][0]["raw"] = "114.44"
    fake["rounding_checks"][0]["parts"][1]["raw"] = "86.18"
    assert not rounding_issues(fake), rounding_issues(fake)
    assert question_style_issues({"family": "growth", "stem": "利润率比上年约增长多少？"})
    assert not question_style_issues({"family": "base_share", "stem": "利润率比上年上升多少个百分点？"})
    assert not question_style_issues({"family": "growth", "stem": "利润额比上年约增长多少？"})
    q = {"family": "mix_pull", "answer": "A", "options": [{"key": "A", "text": "5.0倍"}]}
    assert not question_style_issues(q)
    q["options"][0]["text"] = "5.3倍"
    assert not question_style_issues(q)
    assert question_style_issues({"family": "chart_match"})
    assert explanation_math_issues("5468.2 / (1 + 8.5%) ≈ 5041.6亿元")
    assert not explanation_math_issues("5468.2 / (1 + 8.5%) ≈ 5039.8亿元")
    assert not explanation_math_issues("两期比重差约0.43个百分点，9.1%≈1/11。")
    assert not explanation_math_issues("1952.7 × 9.1% / (1 + 9.1%) ≈ 162.9亿元")
    assert not explanation_math_issues("1952.7/(11+1)=1952.7/12≈162.7亿元")
    assert not explanation_math_issues("9.2%+6.2%+9.2%×6.2%=15.4%+0.5704%≈15.97%")
    assert not explanation_math_issues("0.6405×0.7%/1.049≈0.43个百分点")
    print("PASS: genuine rounding, fake rounding, percentage-point wording, integer mixture, unsupported charts")

    assert any("占位地名" in s for s in material_text_issues({"content": "G省港口吞吐量12.4亿吨。"}))
    assert any("真实地名" in s for s in material_text_issues({"content": "全省港口吞吐量12.4亿吨。"}))
    assert any("人造口径句" in s for s in material_text_issues({"content": "广东省本次统计范围严格限定为规上企业。"}))
    assert any("过整" in s for s in material_text_issues({"content": "深圳增长12%、15%、20%、8.6%。"}))
    assert not material_text_issues({"content": "广东省港口货物吞吐量21.36亿吨，增长3.4%，其中广州港6.85亿吨、深圳港3.12亿吨。"})

    slot = {"family": "growth", "kind": "growth_rate"}
    good = {"family": "growth", "stem": "2025年深圳港集装箱吞吐量同比增长约多少？", "answer": "B",
            "options": [{"key": "A", "text": "4.2%"}, {"key": "B", "text": "6.7%"},
                        {"key": "C", "text": "7.9%"}, {"key": "D", "text": "9.4%"}],
            "explanation": "(3312.6-3104.5)/3104.5≈6.7%，选B。A项：(3312.6-3180)/3180≈4.2%取错基期；"
                           "C项：(3312.6-3070)/3070≈7.9%取错年份；D项：(3312.6-3028)/3028≈9.4%取错行。"}
    assert not question_style_issues(good, slot=slot), question_style_issues(good, slot=slot)
    vague = deepcopy(good)
    vague["explanation"] = "(3312.6-3104.5)/3104.5≈6.7%，选B。A、C、D项为计算失误所致。"
    issues = question_style_issues(vague, slot=slot)
    assert any("计算失误" in s for s in issues) and any("干扰项" in s for s in issues)
    close = deepcopy(good)
    close["options"][0]["text"] = close["options"][1]["text"]
    assert any("显示数值相同" in s for s in question_style_issues(close, slot=slot))
    whole = deepcopy(good)
    whole["options"][1]["text"] = "25.0%"
    assert not any("整数百分比" in s for s in question_style_issues(whole, slot={"family": "growth", "kind": "share"}))
    assert any("年均" in s for s in question_style_issues(good, slot={"family": "avg_cmp", "kind": "annual_growth"}))
    assert any("间隔增长率" in s for s in question_style_issues(good, slot={"family": "growth", "kind": "interval_growth"}))
    contrived = deepcopy(good)
    contrived["explanation"] += "另：3.64/(1 + 2 * 0.078)≈3.15；(14.2% + 18.5%) * (1 + 18.5%)≈38.7%。"
    assert any("凑数" in s for s in question_style_issues(contrived, slot=slot))
    natural = deepcopy(good)
    natural["explanation"] += "基期3.64/(1+7.8%)≈3.38；间隔(1+8.8%)×(1+5.0%)-1≈14.2%。"
    assert not any("凑数" in s for s in question_style_issues(natural, slot=slot))
    drifted = dict(good, family="detail")
    assert any("不符" in s for s in question_style_issues(drifted, slot={"family": "avg_cmp", "kind": "average"}))
    rise = {"family": "base_share", "stem": "下列类别中，占合计比重比上年上升的是", "answer": "B",
            "options": [{"key": k, "text": t} for k, t in zip("ABCD", ["城区", "松山湖", "滨海湾", "水乡"])],
            "explanation": "合计增速5.7%。A项：4.1%-5.7%=-1.6个百分点；B项正确：8.5%-5.7%=2.8个百分点；"
                           "C项：5.0%-5.7%=-0.7个百分点；D项：3.2%-5.7%=-2.5个百分点。"}
    quick = {"family": "base_share", "kind": "share_change", "quick": True}
    assert not question_style_issues(rise, slot=quick), question_style_issues(rise, slot=quick)

    trend = {"family": "base_share", "stem": "2021—2024年，甲类占全部的比重在哪一年最高？", "answer": "B",
             "options": [{"key": k, "text": f"{year}年"} for k, year in zip("ABCD", range(2021, 2025))],
             "explanation": "A项：24÷60=40%。B项：36÷65≈55.4%。C项：37÷90≈41.1%。D项：30÷62≈48.4%。故选B。"}
    trend_slot = {"family": "base_share", "kind": "share_change", "kaofa_variant": "multi-year-share-trend"}
    assert not question_style_issues(trend, slot=trend_slot), question_style_issues(trend, slot=trend_slot)
    assert any("百分点" in issue for issue in question_style_issues(trend, slot={**trend_slot, "kaofa_variant": None}))

    chart = {"external_id": "b-M03", "content": "广东省快递业务量持续增长。",
             "figure": {"kind": "bars", "categories": ["2021年", "2022年", "2023年", "2024年", "2025年"],
                        "series": [{"name": "业务量", "values": [295.6, 301.2, 338.9, 362.4, 401.7]}]}}
    annual = {"external_id": "b-M03-Q1", "material_id": "b-M03", "family": "avg_cmp",
              "explanation": "(401.7-295.6)/4≈26.5亿件。"}
    judge = {"external_id": "b-M03-Q5", "material_id": "b-M03", "family": "judge",
             "explanation": "①362.4-338.9=23.5；②材料未给出2020年数据，无法比较；③累计值不能当当年。"}
    slots = [{"kind": "annual_growth", "family": "avg_cmp"}, {"kind": "judge", "family": "judge"}]
    assert not paper_issues([chart], [annual, dict(judge, explanation="①362.4-338.9=23.5；②401.7÷295.6≈1.36。")], slots)
    found = paper_issues([chart], [annual, judge], slots)
    assert any("文字陷阱" in s for s in found), found
    unused = dict(annual, explanation="增长约26亿件。")
    assert any("图表独有数据" in s for s in paper_issues([chart], [unused], slots[:1]))
    print("PASS: placeholder places, artificial scope, vague distractors, close options, kind keywords, chart usage, judge traps")

    point = {"external_id": "p-M01-Q4", "family": "growth", "answer": "B",
             "stem": "2024年外贸货物吞吐量同比增速比内贸货物吞吐量同比增速：",
             "options": [{"key": "A", "text": "高1.6个百分点"}, {"key": "B", "text": "高2.4个百分点"},
                         {"key": "C", "text": "高3.2个百分点"}, {"key": "D", "text": "高48.0%"}],
             "explanation": "外贸增长7.4%，内贸增长5.0%，7.4%-5.0%=2.4个百分点。A项：误取1.6个百分点；"
                            "C项：1.6×2=3.2；D项：(7.4-5.0)/5.0=48.0%。"}
    point_slot = {"family": "growth", "kind": "percentage_point"}
    assert any("相对比值" in s for s in question_style_issues(point, slot=point_slot))
    ratio = deepcopy(point)
    ratio["options"][3]["text"] = "是内贸的1.48倍"
    assert any("相对比值" in s for s in question_style_issues(ratio, slot=point_slot))
    unit = deepcopy(point)
    unit["options"][3]["text"] = "高2.4%"
    unit["explanation"] = unit["explanation"].replace("D项：(7.4-5.0)/5.0=48.0%", "D项：7.4-5.0=2.4，混淆百分点与百分比")
    assert not question_style_issues(unit, slot=point_slot), question_style_issues(unit, slot=point_slot)

    def q(mid, n, family, stem, explanation="由材料直接读出。"):
        return {"external_id": f"x-M{mid:02d}-Q{n}", "material_id": f"x-M{mid:02d}", "family": family,
                "stem": stem, "explanation": explanation}
    paper = [q(m, n, "judge" if n == 5 else "growth", "同比增长约多少", "(12.4-11.2)/11.2≈10.7%")
             for m in range(1, 5) for n in range(1, 6)]
    paper[0] = q(1, 1, "detail", "深圳港集装箱吞吐量为多少万标准箱？")
    paper[5] = q(2, 1, "detail", "广州港集装箱吞吐量为多少万标准箱？")
    paper[10] = q(3, 1, "detail", "珠海港集装箱吞吐量为多少万标准箱？")
    for index in (1, 6, 11):
        paper[index] = q(index // 5 + 1, 2, "detail", "资料未提及的是：")
    assert not any("读图排序" in s for s in paper_issues([], paper))
    paper[15] = q(4, 1, "share_add", "床位数排在第二位的是：", "城区13115张、松山湖8056张，第二位为松山湖。")
    assert any("读图排序" in s for s in paper_issues([], paper))
    targets = paper_repair_targets(paper)
    assert list(targets) == ['x-M04-Q1'], targets
    paper[15] = q(4, 1, "growth", "同比增量最多的是：", "2024年：218.4-191.8=26.6亿元，最多。")
    assert not any("读图排序" in s for s in paper_issues([], paper))
    assert not paper_repair_targets(paper)
    for m in range(1, 4):
        paper[(m - 1) * 5 + 4] = q(m, 5, 'judge', '判断正误', '12.4-11.2=1.2；24.8÷2=12.4；累计不能当当年。')
    assert list(paper_repair_targets(paper)) == ['x-M03-Q5']
    from ziliao_tracks import DETAIL_MAX, GD_QUOTA
    assert DETAIL_MAX == GD_QUOTA['detail'][1] == 6

    # 选项可估算性：9600（现期×(1−r)，r=1.6%，差2人）与9645（同一错项，r=6.2%，差0.38%）必须挂
    def opts(*texts, answer="B"):
        return {"family": "base_value", "answer": answer,
                "options": [{"key": k, "text": t} for k, t in zip("ABCD", texts)]}

    tight_9600 = opts("8036人", "8038人", "8167人", "8298人")
    assert any("截位直除无法区分" in s for s in option_gap_issues(tight_9600, {"kind": "base_value"}))
    assert any("截位直除无法区分" in s for s in question_style_issues(tight_9600, slot={"kind": "base_value"}))
    tight_9645 = opts("20822万人次", "20902万人次", "22198万人次", "23574万人次")
    assert any("0.38%" in s for s in option_gap_issues(tight_9645, {"kind": "base_value"}))
    # 9682 的最近邻是答案→5.88%，只是两个错项互相1.56%，不算缺陷
    assert not option_gap_issues(opts("6.5%", "12.6%", "12.8%", "13.6%", answer="D"), {"kind": "base_share"})
    # 9637 的2.01%在真题口径内（真题最小1.94%）
    assert not option_gap_issues(opts("4002.3", "3914.8", "4084.6", "4238.5", answer="A"), {"kind": "base_value"})
    # 区间/升降式、计数/排序/文字题不适用
    assert not option_gap_issues(tight_9600, {"kind": "base_value", "option_format": "interval"})
    assert not option_gap_issues(opts("1", "2", "3", "4", answer="C"), {"kind": "count"})
    # “多X/少X”方向陷阱题同幅度出现两次是考点，不能判成精度缺陷
    assert not option_gap_issues(opts("多1245亿元", "少1245亿元", "多1483亿元", "少1483亿元", answer="D"),
                                 {"kind": "percentage_point"})
    # 3位有效数字取整是把“28.61/28.64”判为不可分的原因
    assert len({_significant(28.61), _significant(28.64)}) == 1
    assert len({_significant(28.79), _significant(28.94)}) == 2
    # 年均增长率按绝对百分点拉开：Q9748 的 24.5% vs 23.5% 只差1.0个百分点，
    # 相对差4.1%过得了相对闸门，但开方估算分不出来；真题年均率类间距3~5个百分点。
    def rate_opts(*texts, answer="C", stem="2019—2023年，江门市省级专精特新中小企业数量的年均增长率约为："):
        return {"stem": stem, "answer": answer,
                "options": [{"key": k, "text": t} for k, t in zip("ABCD", texts)]}

    tight_rate = rate_opts("52.0%", "35.2%", "24.5%", "23.5%")
    assert any("个百分点" in s for s in option_gap_issues(tight_rate, {"kind": "annual_growth"}))
    assert any("个百分点" in s for s in question_style_issues(tight_rate, slot={"kind": "annual_growth"}))
    # 2.0个百分点仍低于真题口径，3.5个百分点才放行
    assert option_gap_issues(rate_opts("52.0%", "35.2%", "24.5%", "26.5%"), {"kind": "annual_growth"})
    assert not option_gap_issues(rate_opts("52.0%", "35.2%", "24.5%", "28.0%"), {"kind": "annual_growth"})
    # 普通两期增速是一步除法，1.2个百分点靠截位直除能分开，不进这条闸门
    assert not option_gap_issues(rate_opts("4.2%", "6.7%", "7.9%", "9.4%", answer="B",
                                           stem="2025年深圳港集装箱吞吐量同比增长约多少？"), {"kind": "growth_rate"})
    # 比重类不按百分点卡：23.8% 与 22.5% 这类间距在真题里存在
    assert not option_gap_issues(rate_opts("23.8%", "22.5%", "27.1%", "31.4%", answer="A",
                                           stem="2024年甲占全省的比重约为："), {"kind": "share"})
    # 百分点类选项自带单位，不进率类闸门
    assert not option_gap_issues(rate_opts("1.2个百分点", "0.4个百分点", "2.6个百分点", "3.1个百分点", answer="A",
                                           stem="比重比上年提高约："), {"kind": "percentage_point"})
    # 差额增长率：两增速相减(7.3-5.8=1.5)与正解1.4只差0.1个百分点，必须挂
    diff = {"stem": "两类活动场次的差额比上年增长约（ ）", "answer": "A",
            "options": [{"key": k, "text": t} for k, t in zip("ABCD", ["1.4%", "1.5%", "8.7%", "27.3%"])]}
    assert any("差额增长率" in s for s in difference_growth_issues(diff))
    ok_diff = {**diff, "options": [{"key": k, "text": t} for k, t in zip("ABCD", ["1.4%", "12.4%", "8.7%", "27.3%"])]}
    assert not difference_growth_issues(ok_diff)
    # 饼图干扰项：对调两个相近扇区(23.8%与22.5%)必须挂，换成14.3个百分点差才放行
    def pie(vals):
        return {"kind": "pie", "categories": ["市", "区", "企", "票"], "values": vals}
    close = {"answer": "C", "options": [
        {"key": "A", "figure": pie([2486.2, 1268.2, 1338.3, 537.6])},
        {"key": "B", "figure": pie([1338.3, 2486.2, 1268.2, 537.6])},
        {"key": "C", "figure": pie([2486.2, 1338.3, 1268.2, 537.6])},
        {"key": "D", "figure": pie([1500, 1200, 1100, 1830])}]}
    assert any("扇区差" in s for s in chart_option_issues(close))
    fixed = {**close, "options": [{"key": "A", "figure": pie([2486.2, 537.6, 1268.2, 1338.3])},
                                  *close["options"][1:]]}
    assert not chart_option_issues(fixed)
    # 文字理解题在“定位”框架内轮换问法：三篇都问“围绕的主题是”必须退
    slots = [{"kind": "growth"} for _ in range(20)]
    for index in (0, 5, 10):
        slots[index] = {"kind": "text_reading"}
    reading = [q(m, n, "detail", "同比增长约多少", "(12.4-11.2)/11.2≈10.7%") for m in range(1, 5) for n in range(1, 6)]
    reading[0] = q(1, 1, "detail", "“百万英才汇南粤”行动计划围绕的主题是", "原文第二段。")
    reading[5] = q(2, 1, "detail", "该行动围绕的主题词是", "原文第二段。")
    reading[10] = q(3, 1, "detail", "该行动围绕的核心表述是", "原文第三段。")
    assert any("轮换问法" in s for s in paper_issues([], reading, slots))
    reading[10] = q(3, 1, "detail", "资料提到的三项具体做法是", "原文第三段。")
    assert any("轮换问法" in s for s in paper_issues([], reading, slots))   # 仍有2题同族
    reading[5] = q(2, 1, "detail", "该项工作面向的对象是", "原文第二段。")
    assert not any("轮换问法" in s for s in paper_issues([], reading, slots))
    # 主旨概括属于言语问法，资料分析的文字题不许这么写
    assert not re.search(stem_rule_for({"kind": "text_reading"})[0], "这段文字主要说明什么")
    assert re.search(stem_rule_for({"kind": "text_reading"})[0], "资料未提及的是")
    print("PASS: percentage-point distractor equal to relative ratio, shared paper-wide lookup/sort limit, option gap gate, chart and difference gates, text-reading rotation")


if __name__ == "__main__":
    main()
