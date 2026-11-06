import unittest

import ask_coverage_audit as audit


def row(module, family_text, stem, options=(), kp="", real=False, paper="p", year="2026"):
    item = audit.record(module, family_text, stem, list(options), kp, real=real)
    item["paper"], item["year"] = paper, year
    return item


class AskCoverageAudit(unittest.TestCase):
    def test_except_explanation_missing_from_ai_is_a_gap(self):
        real = [row("判断推理", "逻辑判断-原因解释", "……以下各项如果为真，最不能解释这一现象的是：", real=True, paper=f"r{i}")
                for i in range(2)]
        real += [row("判断推理", "逻辑判断-原因解释", "……以下最能解释这一现象的是：", real=True, paper="r2")]
        ai = [row("判断推理", "判断推理-逻辑判断-原因解释", "……以下哪项最能解释上述现象？", paper=f"a{i}") for i in range(4)]
        forms = {r["form"]: r for r in audit.audit(real, ai)}
        self.assertEqual(forms["最不能解释（选非）"]["status"], "gap")
        self.assertEqual(forms["最能解释（正选）"]["status"], "ok")

    def test_form_absent_in_recent_years_is_reported_separately(self):
        real = [row("判断推理", "逻辑判断-真假话", "只有一人说真话，则一定正确的是", real=True, paper=f"r{i}", year="2021")
                for i in range(3)]
        real += [row("判断推理", "逻辑判断-加强", "要使上述论证成立，需要补充的前提是", real=True, paper="r9")]
        ai = [row("判断推理", "判断推理-逻辑判断-加强题型", "要使上述论证成立，需要补充的前提是", paper="a1")]
        forms = {r["form"]: r for r in audit.audit(real, ai)}
        self.assertEqual(forms["真假话"]["status"], "old-only")

    def test_connective_detection_ignores_content_words(self):
        base = {"module": "言语理解与表达", "family": "逻辑填空", "tail": "", "stem": "", "kp": "", "real": False}
        self.assertTrue(audit._connective_fill({**base, "options": ["虽然 但是", "不仅 而且", "因为 所以", "只有 才"]}))
        self.assertFalse(audit._connective_fill({**base, "options": ["更新", "也许", "既定", "焕新"]}))


if __name__ == "__main__":
    unittest.main()
