# Task8：单模块图推/科推出题能力验证 · 删混搭卷 · 4 套 Neon PASS 入库

时间：2026-12-17（Asia/Shanghai）  
仓库：`/home/russellyuan/ExamSystem`  
闭环：ExamBot 编排 → Codex `gpt-6.3-astra`（规范/导入闸门）→ Hydrogen `gemini-4-hydrogen-high`（出题）→ Neon `gemini-4-neon-xhigh`（独立盲做）

## 0. 用户澄清（[t20u]）

Task6 入库的 3 套「五道整体配比」混搭卷误解了意图。本任务验证的是：

- **图形推理**：每套 5 题，5/5 带图，按近年广东省考卷面 **平面 vs 空间** 内部分布随机配比  
- **科学推理**：每套 5 题，5/5 带清晰 SVG，按 **物理 / 化学 / 生物 / 地理** 内部分布随机配比  

用户明确要求删除 3 套混搭卷后重做。

## 1. 删除 3 套混搭卷（已授权）

经 `POST /api/questions/batches/delete` 删除并移除图片目录：

- `ai-fullratio5-20261217-oak-04`
- `ai-fullratio5-20261217-aspen-07`
- `ai-fullratio5-20261217-larch-08`

恢复基线：`questions=8987`，`materials=414`，`practice_answers=5844`，`practice_drafts=3847`，`mistakes=1160`（用户学习记录未触碰）。

## 2. 近年广东省考实证配比（exam.db 17 套 2027 广东行测模考）

### 图形推理（85 题 / 17 卷）

- 平面 : 空间 ≈ **57 : 28**（均约 **1.65 空间/卷**）
- 主导配比：`3平面+2空间` 或 `4平面+1空间`

### 科学推理（85 题 / 17 卷）

- 物理 40 : 化学 15 : 生物 15 : 地理 15  
- 主导：`2–3 物理 + 2 非物理`（如 `2物+1化+1生+1地` 或 `3物+1X+1Y`）

## 3. 规范与导入闸门（Codex + Neon）

| Commit | 内容 | Neon |
|---|---|---|
| `9e46068` | `tuxing-5` / `kexue-5` schema、`scripts/module-5.mjs`、校验接线与测试 | `VERDICT: PASS`（见 `2026-12-17-task8-neon-spec-audit.md`） |
| `c2fae7b` | `import-batch` 盲解放行；`practiceModules` 同日 slug 标题 | `VERDICT: PASS`（见 `2026-12-17-task8-neon-import-display-audit.md`） |

## 4. Hydrogen 试产 + Neon 盲做

### 图形推理

- Round1：4 套候选 → **0 PASS / 4 FAIL**（解析事实错、420px 微偏移不可辨、双解、装配遮挡等）→ `dropped/`
- Round2：4 套候选 → **1 PASS**（`elm-06`）/ 3 FAIL
- Round3：修复 `oak-05` 解析方位笔误 + 新建 `willow-09`/`yew-10` → **`oak-05` PASS**、`yew-10` PASS、`willow-09` FAIL

选用入库（互补配比）：**`elm-06`（4+1）+ `oak-05`（3+2）**

### 科学推理

- Round1：4 套候选 → **2 PASS / 2 FAIL**
- 入库：**`amber-01` + `opal-04`**

## 5. 最终入库 4 套（+20 题）

| batch_id | 模块 / AI 练题页 | 配比 | Neon |
|---|---|---|---|
| `ai-tuxing5-20261217-elm-06` | 图形题目 | 4平面（位置/属性/数量/特殊）+ 1空间（`section`） | PASS |
| `ai-tuxing5-20261217-oak-05` | 图形题目 | 3平面（数量/黑白块/样式）+ 2空间（`unfold`+`project --connected`） | PASS |
| `ai-kexue5-20261217-amber-01` | 科学推理 | 物理2 + 化学1 + 生物1 + 地理1 | PASS |
| `ai-kexue5-20261217-opal-04` | 科学推理 | 物理3 + 生物1 + 地理1 | PASS |

盲做报告：

- `docs/ops/2026-12-17-task8-neon-blind-elm-06.md`
- `docs/ops/2026-12-17-task8-neon-blind-oak-05.md`
- `docs/ops/2026-12-17-task8-neon-blind-amber-01.md`
- `docs/ops/2026-12-17-task8-neon-blind-opal-04.md`

## 6. 库表安全与验活

导入后：`questions=9007`（+20），`materials=414`，`practice_answers=5844`，`practice_drafts=3847`，`mistakes=1160`。  
旧 `ai-fullratio5-*` 题量 = 0。验活产生的 12 条空 `practice_sessions` 已清理，会话计数回到 404。

Playwright（`/tmp/examsystem-task8/live_verify.mjs`，Chromium 1259）：

- 桌面 `1440×1050`：4 套 × 5 题，全部 SVG `naturalWidth>0` / HTTP 200，无 `sr-only` 题干，0 控制台/页面错误  
- 移动 `390×844`：同上  
- 列表与图片目录均确认旧 3 套混搭卷消失  

结果：`TASK8_LIVE_VERIFY_PASS`（日志 `/tmp/examsystem-task8/logs/live-verify.log`）

## 7. 发布

- 生产：`npm run build` + 重启 `node server/prod.js`（5173/3001 → 200）  
- 本提交：运维日志与 Neon 盲做归档（`docs/ops/`）；规范/导入闸门见 `9e46068` / `c2fae7b`  
- `data/` 与 `public/q-images/*` 不入库（gitignore）；题图已在服务器 `public/q-images/<batch_id>/`
