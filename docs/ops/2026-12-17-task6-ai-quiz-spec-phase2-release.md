# Task6 Phase2 发布记录 — 模型无关五道整体配比规范

- 时间：2026-12-17（Asia/Shanghai）
- 规格/工具提交：`ef8841f` feat(ai-quiz): Task6 model-agnostic full-ratio-5 spec + SVG validate/import
- 修复提交：`dda5962` fix(ai-quiz): keep SVG stem visible; split choiceSheet vs embeddedStem
- Neon round1：`VERDICT: FAIL`（合版/空间 SVG 误触 sr-only 隐藏题干）→ [2026-12-17-task6-neon-audit-round1.log](./2026-12-17-task6-neon-audit-round1.log)
- Neon round2：`VERDICT: PASS` → [2026-12-17-task6-neon-audit-round2.log](./2026-12-17-task6-neon-audit-round2.log)
- exam.db 基线未变：questions=8987, practice_sessions=404, practice_answers=5844, practice_drafts=3847, mistakes=1160, materials=414
- 生产：`npm run build` 后由现有 systemd 服务提供 5173/3001；本记录写入后执行构建与 GitHub push。
- 后续 Phase3/4：Hydrogen 试出 3–5 套五道整体配比 → Neon 盲解 → 仅保留 3 套 Neon 通过集入库 AI 练题。
