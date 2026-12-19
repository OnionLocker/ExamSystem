# Helium 脚本加固 · 科学推理与图形推理接入

2026-12-20（UTC+8），EXA-39，仓库 `/home/russellyuan/ExamSystem`，分支 `main`，基线 `be829da`。Codex（`gpt-6.3-astra`）负责实现，Neon（`gemini-4-neon-xhigh`，plan 模式，只读文件）负责独立代码审计。

本轮落实[上一轮 4 套 65 题发布日志](2026-12-19-helium-4sets-65q-release.md)中 Neon 的两条非阻断建议，要求批次 ID 与生成流程的模块段一致，收紧图推复核触发条件。同时将科学推理（`ketui`）和图形推理（`tutui`）接入 Helium。**本轮未入库任何题目，未修改 `data/exam.db` 或已有批次。**

## 脚本改动

相对基线的 4 个脚本改动与 `/tmp/exa39/diff_r1.patch` 一致。

### `scripts/full-ratio-5.mjs`

`heliumProfiles` 新增 `helium-ketui`、`helium-tutui`。抽出 `heliumProfile(m)` 供识别和校验共用，`isHeliumBatch(m)` 改用 `heliumProfile(m) !== null` 判定。批次须满足 `kind === 'ai-generated'`，且从 `batch_id` 解析出的模块在支持列表内。

- 对带模块段的 `ai-quiz-spec-*` 和 `ai-helium-*` 流程，模块段须与批次 ID 完全一致。例如，`ai-helium-yanyu-*` 搭配 `ai-helium-luoji-15` 或 `ai-quiz-spec-luoji5` 均无法通过 Helium 识别。
- `generation.pipeline` 缺省、为 `null` 或为 `ai-quiz-spec-fullratio5` 时，识别行为不变。符合条件的批次仍按 Helium 处理，`isFullRatio5` 继续让 Helium 优先。

### `scripts/import-batch.mjs`

`figureBatch` 对题目的判定由 `q.figure?.reviewed_id != null` 改为 `q.figure != null`。即使 `figure` 只是空对象 `{}`，也会触发图推复核。字段缺省或为 `null` 时不触发这一条件。原有的 `figure_quiz` 声明和回执中非空的 `figure_audit` 仍能独立触发复核。

### `scripts/validate-batch.mjs`

| Helium 模块 | `sub_category` 必填值 | 主标签校验 |
|---|---|---|
| `helium-ketui` | 科学推理 | 沿用物理、化学、生物、地理四科校验。先将可识别的别名转为规范主标签，再交给 Python 复核。 |
| `helium-tutui` | 图形推理 | 补充图推专用校验，主标签规范化后的二级节点（`parsed.l2`）必须为「图形推理」。 |

### `scripts/test-ai-quiz-spec.mjs`

新增 5 个用例，扩展 2 个 CLI 安全用例。覆盖模块段匹配与错配、两类新批次的主标签和子类校验、图片缺失与路径越界，以及回执和图推复核拦截。导入测试使用临时数据库，核对 `figure` 缺省或为 `null` 时的题目字段、科推别名归一、题干与选项 SVG 的路径改写及复制前后文件内容。

## 入库安全边界

- 非 Helium 的 `figure_quiz`、`quiz_lite`、普通 AI 及旧批次仍须提供有效的 `.gate.json`，由 `generation_gate.py verify` 核验。
- 即使批次 ID 带有 Helium 前缀，声明 `figure_quiz` 或 `quiz_lite` 也无法跳过回执核验。缺少有效回执时，导入会被拦截。
- Helium 批次中只要有一道题满足 `q.figure != null`，导入脚本就会在跳过闸门、复制图片或写库前拦截该批次。普通闸门通过也无法替代图推复核。

## 回归验证

| 检查项 | 结果 | 保存的输出 |
|---|---|---|
| `test-ai-quiz-spec` | 137 通过，0 失败，0 跳过 | `/tmp/exa39/test_spec.out` |
| `test-practice-modules` | 退出码 0，输出 `ok: practice modules / DAILY_SLUG tuxing` | `/tmp/exa39/test_practice.out` |
| `validate-batch` | 12 个已有 Helium 批次全部通过，退出码均为 0，0 错误、0 警告 | `/tmp/exa39/validate_helium12.out` |

已有批次覆盖逻辑判断、数量关系、言语理解和资料分析，每个模块各 2 套组卷、1 套专项，共 170 题。科推和图推由新增测试样例覆盖。

## Neon 独立审计

审计日志 `/tmp/exa39/neon_audit.log` 的结论为 **`VERDICT: PASS`**。未发现阻断性问题，另记录 4 项非阻断建议。

1. 前端 `moduleOf` 和 `isFigurePack` 尚未识别 `tutui`、`ketui` 短名，练题页可能将批次归入「判断推理」。补齐路由前，建议图推的 `source` 使用「图形题目」，科推的 `category` 使用「科学推理」。
2. `ketui`、`tutui` 不应分别搭配 `ai-quiz-spec-kexue5`、`ai-quiz-spec-tuxing5`，否则模块段不匹配。建议使用 `ai-helium-ketui-<N>`、`ai-helium-tutui-<N>`，或省略 `pipeline`。
3. `tutui` 会校验已提供的图片，但尚未强制 `stem_images` 非空。题干漏图仍需在盲解或终审时发现。
4. 可补充两类负例，分别验证 `sub_category` 非空但填错（如「逻辑判断」）和 `tutui` 的 `category` 误填「科学推理」时能否正确拦截。
