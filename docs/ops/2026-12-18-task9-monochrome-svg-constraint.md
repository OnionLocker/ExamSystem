# Task9 黑白 SVG 出题约束与 Neon 审计记录

2026-12-18 · `main` · 基线 `d29d0e7` · 受审提交 `5c2df9aa2a03c48fdb1edfd2ad93d2c93451fca8`

**Neon 独立审计结论为 `VERDICT: PASS`，无阻断问题。** 用户要求保留已入库题目和图片原样，只调整后续出题约束。新出的带图题统一采用广东省考真题黑白试卷风格，不回查、重绘或替换存量图片。

审计原文见 [`docs/ops/2026-12-18-task9-neon-audit.log`](2026-12-18-task9-neon-audit.log)。该文件从 `~/task9-work/neon1.log` 原样复制，`cmp` 逐字节比对一致。

## 受审提交的改动

- **出题规范**要求图推、科推、资料图表等题型的题干、选项、材料和解析图仅用黑、白及中性灰。用线型、线宽、灰阶、纹理和标记指代对象，文字不得依赖颜色。盲解须复核约 420 px 宽显示及黑白打印时的可读性，任一图违规或无法区分即判整套不通过。
- `validate-batch.mjs` 同时检查已引用和 `images/` 下未引用的 SVG，拒收 `*.color.svg`。`validate-svg.py` 在 XML 解析后检查颜色属性及内联样式。十六进制与 RGB 颜色须三通道相等，HSL 饱和度须为零，透明度不能豁免彩色。
- `full-ratio-5.mjs` 重放空间内核，只接受带 `.exam.svg` 后缀且与试卷版输出逐字一致的文件。`test-ai-quiz-spec.mjs` 补充灰阶放行、彩色拦截、未引用图及彩色版改名等用例。

`git show --stat 5c2df9a` 的文件清单与统计如下。

```text
 docs/ai-quiz-spec/README.md                    | 11 +++-
 docs/ai-quiz-spec/full-ratio-5-schema.md       |  2 +
 docs/ai-quiz-spec/kexue-5-schema.md            |  1 +
 docs/ai-quiz-spec/modules/figure-reasoning.md  | 16 ++---
 docs/ai-quiz-spec/modules/science-reasoning.md |  3 +-
 docs/ai-quiz-spec/neon-blind-solve-rubric.md   |  8 ++-
 docs/ai-quiz-spec/tuxing-5-schema.md           |  3 +-
 scripts/full-ratio-5.mjs                       | 11 ++--
 scripts/test-ai-quiz-spec.mjs                  | 84 ++++++++++++++++++++++++--
 scripts/validate-batch.mjs                     | 20 ++++++
 scripts/validate-svg.py                        | 81 +++++++++++++++++++++++++
 11 files changed, 216 insertions(+), 24 deletions(-)
```

## 验证结果

复核在 `5c2df9a` 上进行。测试与批次校验使用 `EXAM_DB=:memory:`，未执行入库。

| 检查 | 实测结果 |
| --- | --- |
| `node --test scripts/test-ai-quiz-spec.mjs` | 35/35 通过，失败 0，跳过 0 |
| `node scripts/test-practice-modules.mjs` | 退出码 0，输出 `ok: practice modules / DAILY_SLUG tuxing` |
| `node scripts/validate-batch.mjs docs/ai-quiz-spec/examples/sample-fullratio5` | 示例批次 `ai-fullratio5-20261217-sample-01` 的 5 题通过 |
| `python3 scripts/validate-svg.py` 检查示例目录全部 6 个 SVG | 返回 `{}`，无报错 |
| `./node_modules/.bin/eslint scripts/full-ratio-5.mjs scripts/test-ai-quiz-spec.mjs scripts/validate-batch.mjs` | 本次改动的 3 个 JavaScript 文件均通过，0 错误、0 警告 |

### 全量 lint 未通过

当前工作区运行 `npm run lint` 退出码为 1，共 **19 个错误、0 个警告**。限定范围运行 `./node_modules/.bin/eslint src server scripts eslint.config.js vite.config.js`，仅复现基线的 1 个错误。受审提交没有新增 ESLint 错误。

- **基线源码已有 1 个错误**，位于 `src/aiPractice/WeaknessPanel.jsx:57:5`，`load()` 触发了 `react-hooks/set-state-in-effect` 规则。将 `git archive d29d0e7` 导出到临时目录，复用相同的 `node_modules` 运行 `npm run lint`，退出码为 1，仅报同一处错误。该文件与基线逐字节一致。
- **其余 18 个错误来自工作区临时副本**，均在 `tmp/figure-sandbox-*/src/studyLog/heatmap.js:51:5` 报告找不到规则 `react-hooks/exhaustive-deps`。`git check-ignore -v` 确认这 18 个文件均由 `.gitignore:61` 的 `tmp/` 忽略。它们不在基线归档中，但工作区的 `eslint .` 会扫描它们。

## Neon 的四项非阻断建议

在临时目录构造最小 SVG，直接运行 `scripts/validate-svg.py`，复现了以下四类校验结果。建议留待后续按需加固，本次归档未调整代码或规范。

1. 内联 `style` 中的 `border-*` 分向边框简写（如 `border-top: 4px solid red`）、`text-emphasis: filled red` 和 `-webkit-text-stroke: 2px red` 可漏检。可扩展简写属性的颜色检查。
2. `<feColorMatrix>` 和 `<feComponentTransfer>` 可通过校验，渲染时可能把灰度变为彩色。可限制这两类滤镜。
3. XML 属性 `solid-color="red"` 可通过，内联 `style="solid-color: red"` 会被拒绝。可统一两处对 `-color` 后缀的检查。
4. 合法的灰度回退 `fill="url(#h) #333"` 与不引入颜色的模糊滤镜 `filter: blur(2px)` 会被误拒。可分别完善回退色和滤镜函数的识别。

## 存量数据核对

归档前后复核结果一致，数据库主文件、图片路径清单和五表行数均与 Neon 审计记录吻合。原库启用了 WAL，统计时将 `data/exam.db` 和 `data/exam.db-wal` 一并复制到临时目录，以 SQLite 只读模式打开副本。原始主文件、WAL 和 SHM 的 SHA-256 在复核前后均未变化。

| 核对项 | SHA-256 |
| --- | --- |
| `sha256sum data/exam.db` | `393e864d29078542b071bdb205d8b30efaf57238c3f32aac25c3c74c6a02459e` |
| `public/q-images` 的 2,833 个文件路径排序后生成的清单 | `ccb7eeb9f57f39cc504955093f0b49da3adb2c42c17a562832cc2605b84d6073` |
| 对每个图片文件计算 SHA-256 后汇总的清单 | `28ba966b471152eb7aecbda797827f3c75feabd54ba759adf2e8929ba08802d5` |

图片路径清单与文件内容清单分别用以下命令复核。

```bash
find public/q-images -type f | sort | sha256sum
find public/q-images/ -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum
```

| 表 | 行数 |
| --- | ---: |
| `questions` | 9007 |
| `materials` | 414 |
| `practice_answers` | 5844 |
| `practice_drafts` | 3847 |
| `mistakes` | 1160 |
