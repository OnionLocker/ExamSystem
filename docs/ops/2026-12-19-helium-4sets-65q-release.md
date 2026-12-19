# Helium 四套 65 题 · 终审、入库与上线验证

2026-12-19，`main`，基线 `599f97c`。言语理解、逻辑判断、数量关系、资料分析四套共 65 题通过独立终审并入库，新增 4 篇材料。线上首页已提供最新构建，资料分析 5 张图表均可下载。批次接口需登录，四套入库情况以数据库只读核验结果为准。

## 盲解与终审

按用户要求，涉及抽题或题目的盲解与终审不再由 Neon 执行。四套均由 AGY `gemini-helium-high` 生成，再由独立上下文中的 AGY `gemini-helium-high` 盲解与终审。代码审计仍由 Neon（`gemini-4-neon-xhigh`）执行。

言语理解首轮终审判 `FAIL`（`/tmp/exa24/stage2_audit.log`）。Q010 与已入库的 `ai-yanyu5-20261219-set01-Q003` 跨套主题重合，修订后二轮通过。四套定稿均为 `SET_VERDICT: PASS`。

| 模块 | 批次 | 盲解 | 难度均分 | 题风最低分 | 题风均分 | 终审日志 |
|---|---|---:|---:|---:|---:|---|
| 言语理解 | `ai-helium-yanyu-20261219-set01` | 15/15 | 3.0333…/5 | 4.0/5 | 4.2/5 | `/tmp/exa24/stage2_audit2.log` |
| 逻辑判断 | `ai-helium-luoji-20261219-set01` | 15/15 | 3.0/5 | 3.0/5 | 3.8333…/5 | `/tmp/exa25/stage2_audit.log` |
| 数量关系 | `ai-helium-shuliang-20261219-set01` | 15/15 | 3.00/5 | 3.5/5 | 61/15≈4.07/5 | `/tmp/exa26/stage2_audit.log` |
| 资料分析 | `ai-helium-ziliao-20261219-set01` | 20/20 | 3.10/5 | 3.5/5 | 整卷 4.075/5 | `/tmp/exa27/stage2_audit.log` |

## 导入脚本兼容与代码复审

为支持每套 15 题或 20 题的 Helium 整套批次，Codex 修改了 7 个文件，分别为 `scripts/full-ratio-5.mjs`、`scripts/import-batch.mjs`、`scripts/module-5.mjs`、`scripts/test-ai-quiz-spec.mjs`、`scripts/validate-batch.mjs`、`scripts/yanyu-5.mjs`、`scripts/ziliao-5.mjs`。

Neon 代码初审 `VERDICT: FAIL`（`/tmp/exa28/neon_code.log`），修复后复审 `VERDICT: PASS`（`/tmp/exa28/neon_code2.log`）。复审保留两条非阻断建议。

- `isHeliumBatch` 尚未要求 `batch_id` 中的模块段与 `pipeline` 模块一致。
- `figureBatch` 的判断条件可进一步收紧为 `q.figure != null`。

`node scripts/test-ai-quiz-spec.mjs` 通过 132/132（`fail 0`），`node scripts/test-practice-modules.mjs` 通过（退出码 0）。

## 备份与入库核验

入库前对 `data/exam.db` 做 WAL 安全备份，备份文件为 `/tmp/exa28/exam.db.bak`，SHA-256 为 `ad032008395306af56be724759682d37a870ba8e242ddcba07968bf2d8af89c9`，`integrity_check` 返回 `ok`。

入库后用 Python `sqlite3` 以 `mode=ro` 只读查询，与备份逐行比对。三张表的原有记录均未改动。

| 表 | 备份时行数 | 入库后行数 | 原有行改动 | 新增行 |
|---|---:|---:|---:|---:|
| `questions` | 9072 | 9137 | 0 | +65 |
| `materials` | 416 | 420 | 0 | +4 |
| `reference_questions` | 1367 | 1367 | 0 | 0 |

逐套将入库题目内容与 `batches/*/questions.json` 比对，四套的 `mismatches` 均为 0。

| 批次 | 题数 | 题目 ID | `sub_category` 分布 | 材料 ID |
|---|---:|---|---|---|
| `ai-helium-yanyu-20261219-set01` | 15 | 16907–16921 | 逻辑填空 6、片段阅读 4、语句表达 3、细节判断 2 | 无 |
| `ai-helium-luoji-20261219-set01` | 15 | 16922–16936 | 逻辑判断 15 | 无 |
| `ai-helium-shuliang-20261219-set01` | 15 | 16937–16951 | 数字推理 5、数学运算 10 | 无 |
| `ai-helium-ziliao-20261219-set01` | 20 | 16952–16971 | 比重 6、平均数 4、综合分析 4、增长率 2、增长量 2、比较类 1、基期量 1 | 760–763 |

## 资料分析图表

M001 为纯文字材料，无图。M002、M003、M004 共用到 5 张 PNG。逐张核对 `batches/ai-helium-ziliao-20261219-set01/images/` 下的批次原图和 `public/q-images/ai-helium-ziliao-20261219-set01/` 下的发布文件，再从 `http://127.0.0.1:5173/q-images/ai-helium-ziliao-20261219-set01/<文件>` 下载。5 张图均返回 HTTP 200，内容类型均为 `image/png`，每张图的原图、发布文件与下载内容的 SHA-256 完全一致。

| 材料 | 文件 | 大小 | SHA-256 |
|---|---|---:|---|
| M002 | `m02-table.png` | 143600 B | `840b6a3a8fd024f678c0fb2d8a634fd5d8f9c6a79b18946d98ded76e592844cd` |
| M003 | `m03-bars.png` | 41199 B | `63bc33c6268a1474511005d493305b8f6525f6c08420984a02c55e3a6b94786a` |
| M003 | `m03-line.png` | 39230 B | `73e22cc5b0c943d6295729691ef95252cbefdc31c33654804f3b2064d2612483` |
| M004 | `m04-table.png` | 124024 B | `fef4bfdd0b6024a4f7d87ee9be5b791e6742f409fef569b633416e4ec4929eaf` |
| M004 | `m04-pie.png` | 42763 B | `60a68cbf91fa5e9335a251ec604ddfdfe81db70ca3d406c1284c9a2822921f43` |

与基线 `599f97c` 一致，`.gitignore` 忽略 `public/q-images/*`，仅保留 `.gitkeep`。图表原图随 `batches/<batch>/images/` 入库。

## 构建与线上验证

- 前端构建日志 `/tmp/exa28/build.log` 记录「✓ built in 12.34s」「Published dist/index.html」。
- `examsystem-web.service` 与 `examsystem.service` 均为 `active`，进程均于 2026-12-19 13:09:20（UTC+8）启动，与构建发布时间一致。线上首页引用的 `assets/index-DZaurrhA.js` 与 `dist/index.html` 中的引用一致，确认线上正在提供最新构建。
- `http://127.0.0.1:5173/`、`https://127.0.0.1:5173/` 和 `http://127.0.0.1:3001/api/health` 均返回 HTTP 200。
- 未登录时，`/api/questions/meta/batches` 和 `/api/questions?batch_id=<各 Helium 批次>` 均返回 HTTP 401。两个接口均需鉴权，本次未发起带鉴权的请求。四套批次在数据库中均可查到，登录后的接口可见性未经验证。
