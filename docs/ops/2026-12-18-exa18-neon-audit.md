# EXA-18 独立只读审计报告（Neon — Round 1）

- **审计对象**：`/home/russellyuan/ExamSystem`（`data/exam.db`、`scripts/backfill-gd-reference-2025-2027.py`、`public/q-images/references/zhenti-*`）
- **基线备份**：`/tmp/exa18-backup/exam.db.bak`
- **审计方式**：全过程严格只读（`sqlite3` URI `mode=ro`、Python `-B` 禁止生成字节码），独立编写检验逻辑对照 4 份原卷 PDF、3 份答案 PDF、3 份 `data/zhenti/*.json`、3 份 `data/manual-ziliao-calibration-20261113/*.json`，并对全部 105 张去重 PNG 逐一进行视觉检查。未修改任何仓库文件、正式数据库或 Git 状态。

---

## 一、审计结论总览

| 审计项 | 状态 | 核心核验结果 |
|---|---|---|
| 1. DB 完整性 | PASS | `PRAGMA integrity_check` = `ok`，`foreign_key_check` = 空；36 张表 schema 一致；`questions`（9022 行）及全部 34 张其余业务/用户表与备份逐行 SHA-256 完全一致；`reference_questions` 原有 1157 行（`id <= 1504`）未改动，新增 210 行（`id 1505..1714`，全部 `imported_by='exa18-backfill'`） |
| 2. 幂等性与查重 | PASS | `--dry-run` 只读试跑 `planned=0, inserted=0, skipped=220`；用只读 SQLite Backup API 完整复制（含 WAL）至 `/tmp/exa18/neon-copy.db` 后执行写入，`inserted=0, images=0, created_files=[]`；全库 1367 行无新增重复 `external_id`/`source`/题干 |
| 3. 内容准确性 | PASS | 独立按词坐标版面顺序重抽 4 卷答案，210 题答案 0 误差（含 2027 全部 15 道跨页题与 18 道独立演算复核题）；8 道判断题 `A/B -> T/F` 与 4 道多选题全部准确；210 题逐字对照 PDF 无非预期差异，通过 `referenceQuestions.js` 与 `reference_style.py` 全部结构校验 |
| 4. 资料分析材料 | PASS | 4 年 × 4 组共 16 份材料（80 题）全部带完整文字/标题与对应图表，同组 5 题文字与图像 SHA-256 完全一致，无串材料；2025 材料一（Q71–75）已从原卷第 13 页恢复完整社零表，修复原 JSON 误挂材料四残片的问题 |
| 5. 图片质量 | PASS | 181 处引用（116 题干/材料图 + 65 选项图，105 个唯一 PNG，最大 211 KB）全部存在、可解码、非空白；扫描 4 份 PDF 全部内嵌图像与矢量图确认 0 漏图；程序检测 0 越界裁切/答案泄漏；逐张视觉核验全部 105 张 PNG 及 9 道复合图推原卷对照确认裁切完整、A–D 顺序一致 |
| 6. 回忆版疑点 | PASS | 2027 Q33 忠实保留 `44，36，26，520，（ ）` 及原答案 `B`，并标注 `recall_note`；全批共 27 题 30 条 `recall_note:` 标签，均未篡改原文 |
| 7. 脚本质量 | PASS | 使用 SQLite `set_authorizer` 仅放行主库 `reference_questions` 的 `INSERT` 与只读查询；校验 4 份 PDF SHA-256；`--dry-run` 只读打开 DB 且不落盘图片；`BEGIN IMMEDIATE` + 独占新建 `"xb"` + `questions` 行数/变更数/分类计数多重断言 |

**阻塞性 / 严重 / 中等问题数：0**（仅记录 5 条低优先级/信息性观察项，不影响入库数据正确性与系统安全）。

---

## 二、分项独立验证详情

### 1. 数据库完整性与备份逐表比对
- `PRAGMA integrity_check` 返回 `[('ok',)]`；`PRAGMA foreign_key_check` 返回 `[]`。
- `sqlite_master` 全部 36 张表及索引 DDL 与 `/tmp/exa18-backup/exam.db.bak` 完全一致。
- 逐表按主键/全列排序做行级 JSON + SHA-256 校验：
  - `questions`：9022 行 -> **MATCH**
  - 用户学习与业务表：`mistakes` (1160)、`practice_answers` (5844)、`practice_sessions` (404)、`user_kv` (35)、`question_favorites` (264)、`practice_drafts` (3847)、`materials` (414)、`kaodian_profile` (303)、`kaodian_events` (3827)、`kaodian_assessment_history` (2192)、`kaodian_debts` (108)、`kaodian_aliases` (698)、`redo_packs` (41)、`redo_pack_items` (263)、`reference_context_runs` (6522)、`reference_digest_items` (1157)、`shenlun_*` 等共 34 张表 -> **全部 MATCH**。
  - `reference_questions`：备份 1157 行（`max(id)=1504`），现库 1367 行；`id <= 1504` 共 1157 行与备份 **逐行一致（old_equal=True）**；`id > 1504` 共 210 行（`id 1505..1714`），`imported_by` 全部为 `exa18-backfill`；`id <= 1504` 中无任何 `exa18-backfill`。
  - `sqlite_sequence` 仅 `reference_questions` 从 `1504` 推进至 `1714`，其余序列均未变化。
- 分年份入库范围核对：
  - 2024：20 行（Q71–Q90，无缺号）
  - 2025：80 行（Q1–Q90 跳过已有 10 题：Q7, 12, 13, 15, 18, 28, 66, 67, 69, 70）
  - 2026：20 行（Q71–Q90，无缺号）
  - 2027：90 行（Q1–Q90，无缺号）

### 2. 幂等性与重复行核查
- 对正式库执行只读 `--dry-run`：
  `Mode=dry-run candidates=220 planned=0 inserted=0 skipped=220 images=0 questions=9022 reference_questions=1367->1367`
- 通过只读连接 + SQLite `backup()` API 将包含 5 MB WAL 状态的正式库完整复制到 `/tmp/exa18/neon-copy.db`（1367 行），在独立临时静态目录 `/tmp/exa18/neon-public` 上以 `dry_run=False` 重跑 `run()`：
  `Mode=apply candidates=220 planned=0 inserted=0 skipped=220 images=0 questions=9022 reference_questions=1367->1367`，`created_files=[]`。
- 全库 1367 行去重核查：
  - 重复 `external_id`：0。
  - 涉及新增行（`id > 1504`）的重复 `source`：0。
  - 涉及新增行的重复规范化题干/设问：仅常规图形推理通用设问（如“下列选项中最符合所给图形规律的是”“从所给的四个选项中，选择最合适的一个填入问号处，使之呈现一定的规律性”），各自对应不同题图与 SHA-256，无实质重复。
  - 额外复核原有库中 2026 广东资料分析 10 行（`id 1482..1491`）确为 `广东模拟 · 资料分析规范样例`（`imported_by='ziliao-style'`），与 2026 真题无重叠；原有 2025 广东 13 行中除被跳过的 10 道真题外，其余 3 行为模考大赛题（`id 84, 90, 91`）。

### 3. 内容准确性（独立抽取 + 全量比对 + 抽算验证）
- **答案全量复核**：独立编写基于 `page.get_text("words")` 视觉坐标排序的答案抽取器，核对 2024/2025/2026 答案 PDF、`data/zhenti/*.json`、`data/manual-ziliao-calibration-20261113/*.json` 及 2027 原卷内嵌“正确答案”：
  - 2024（20 题）、2025（80 题）、2026（20 题）、2027（90 题）全部 **0 误差**。
  - 独立检测 2027 PDF 文字层顺序乱序情况：第 2–27 页共 26 页存在文本块 y 坐标逆序；使用第三套 `dict` 坐标聚类验证全部 90 道题号与 90 处“正确答案”严格一一交替配对（含 15 组跨页题号–答案对，如 Q23 p6→p7、Q30 p8→p9、Q35 p9→p10、Q46 p11→p12、Q67 p18→p19、Q69 p19→p20、Q89 p26→p27）。
  - 独立人工演算 2027 共 18 道数推/数学运算/资料分析题（Q31, 32, 34, 35, 36, 37, 38, 39, 40, 41, 42, 45, 73, 74, 76, 78, 81, 86），答案与入库结果 18/18 吻合，排除错位偏移风险。
- **判断题与多选题**：
  - 判断题共 8 题（2025 Q1–4：`T, T, T, F`；2027 Q1–4：`T, T, T, F`），全部 `question_type='judge'`、`options=[]`，`A/B` 正确映射为 `T/F`。
  - 多选题共 4 题（2025 Q9 `BD`、Q10 `AD`；2027 Q9 `CD`、Q10 `AC`），全部 `question_type='multi'`、4 选项完整、答案按字母排序。
- **逐字文本比对（全部 210 题）**：
  - 独立 `words` 视觉重排与 DB 逐字比对：2024（0 差异）、2026（0 差异）；2025 仅 3 处内嵌数学/数表公式转录（Q34 分数数列、Q35 数表、Q77 B 项 `1/2`）；2027 仅 4 处内嵌公式/数表转录（Q34 数表、Q35 分数数列、Q67 `ρ`/`V₁..V₄` 及选项分式、Q69 生长素浓度 `10⁻¹⁰`/`10⁻⁴`/`10⁻¹`/`10⁻⁴ mol·L⁻¹`）。上述 7 处已全部逐像素对照原卷裁图，转录 100% 准确（尤其确认 2027 Q69 B、D 两项在原卷确同为 `10⁻⁴ mol·L⁻¹`，且 D 项原卷确作“喷拔节孕穗期的水稻”）。
  - 2024–2026 对照 `data/zhenti/*.json`：2024 0 差异；2025 13 处差异均为修复旧 JSON 残缺（Q34/Q35/Q77 丢图字、Q90 四选项缺失、Q19/Q23 横线长度）；2026 4 处为去除 Q80 纯图选项的占位字母 `"A".."D"`。
  - 全部填空题（2025 Q16/17/19/20/23、2027 Q16–20/26）下划线均完整保留（含 2027 Q26 句首长横线）。
  - 无任何“正确答案”“你的答案”“粉笔”“第X页”“[依托材料]”或乱码/PUA 字符泄漏。
- **分类与下游兼容性**：
  - 全量检查 2027 Q1–Q90 人工标注（`LABELS_2027`）及 2024–2026 `category`/`sub_category`/`tags`，全部落入现有广东真题分类体系。
  - 全部 210 行通过 `server/routes/referenceQuestions.js` 校验规则（`EXTERNAL_ID_RE`、`CATEGORIES`、`QUESTION_TYPES`、`tags` 长度与条数、`difficulty`、`year`），且 `scripts/reference_style.py` 的 `structural_issue()` 报 0 问题，`source_tier` 全部为 `gd-real`。

### 4. 资料分析材料核验
- 4 年 × 4 组共 16 组材料（80 题）：每组 5 题均以 `【材料一/二/三/四】\n<材料正文或图题>\n\n<设问>` 组织，且同组 5 题材料正文唯一、附图内容字节一致，0 串材料。
- 跨页材料图表归属均正确（如 2024 材料二 p14+p15 共 2 图、2027 材料二 p22+p23 共 3 图、2027 Q89 选项图 A 在 p26、B–D 在 p27）。
- 重点核验 **2025 材料一（Q71–Q75）**：`data/zhenti/2025...json` 中原残片为 `"完成14717.12亿人公里，比上年增加8145.36亿人公里。"`（实为材料四铁路周转量句尾）；DB 已从原卷第 13 页完整裁取《2022-2023年 G省社会消费品零售额（单位：亿元）》整表作为 `material-1.png` 并在 `content` 中保留表题，同时材料四（Q86–Q90）已从第 15–16 页完整拼回文字与 2 张柱状图。
- 全部 16 份材料正文与原卷 PDF 逐字比对无遗漏（2025 材料一与 2027 材料三为纯图表材料，图题转录与图像一致）。

### 5. 图片全量核验
- 全部 181 处路径（78 道带图题，116 个 `stem_images` + 65 个 `options[].images`，105 个唯一 SHA-256 PNG，最大 211,810 bytes < 2 MB 限制）均存在于 `public/q-images/references/zhenti-*`，均有效可解码且 `is_unicolor=False`；`zhenti-*` 目录下孤儿文件数为 0。
- 扫描 4 份 PDF 全部相关页面（2024 p13–20、2025 p1–18、2026 p14–19、2027 p1–27）的所有内嵌栅格图（`get_image_info`）与矢量绘图（`get_drawings`），除封面、尾页二维码、页边装饰线及被跳过的 2025 已有题（Q66/67/69）外，**100% 已被脚本覆盖，无漏图**。
- 程序检测全部 `CHARTS`/`STEMS`/`OPTIONS` 裁切框：0 处包含“正确答案”“你的答案”或相邻题号，0 处边缘截断文字或图像。
- 将全部 105 张唯一 PNG 拼接为 7 张高分辨率红框边界审阅图并逐张目视审查，另对照渲染 2025 Q46–50、2027 Q46–50、2027 Q33 原卷区域确认：所有图表标题/坐标轴/图例/表尾完整，9 道复合图推拆分后选项 A–D 与原卷顺序完全一致、无选项字母或答案泄漏。

### 6. 回忆版疑点核验
- 2027 Q33（`id=1657`）：`content` 原样保留 `44，36，26，520，（ ）`，选项 `510 / 525 / 620 / 635`，答案 `B`，`tags` 包含 `recall_note:原卷数列为“44，36，26，520，（ ）”，疑有回忆笔误，保留原题和原答案。` — 已核对原卷第 9 页截图，100% 忠实保留未改写。
- 其余 26 题共 29 条 `recall_note:`（覆盖 2024 材料四及 Q86、2025 Q51/55/57/61 及材料二/三/四与 Q77/Q89、2027 Q64/Q65）均与原卷文字一致。

### 7. 脚本质量核验（`scripts/backfill-gd-reference-2025-2027.py`）
- **最小写权限防护**：`conn.set_authorizer(authorize)` 仅允许 `SELECT/READ/FUNCTION/TRANSACTION` 与 `main.reference_questions` 的非触发器 `INSERT`，从 SQLite 内核层杜绝 `UPDATE/DELETE/DDL` 及跨表写入。
- **防误写与一致性保护**：校验 4 份 PDF 的 SHA-256 防止版本错位；`--dry-run` 以 `?mode=ro` 打开数据库且仅在内存渲染；写入模式使用 `BEGIN IMMEDIATE`、普通 `INSERT`（无 `REPLACE`/`ON CONFLICT DO UPDATE`）、图片独占新建 `"xb"` + 同名文件逐字节校验、`questions` 固定行数（9022）前后校验、`total_changes == len(keep)` 校验、分组增量核对。
- **幂等查重**：按 `external_id` → 完整 `source` → `signatures`（图推叠加题干图 SHA-256、资料分析叠加材料上下文及 ≥25 字设问）三层判重，兼顾防重复与防误杀。

---

## 三、发现的问题与非阻塞观察项

> 本次审计 **未发现任何 Critical / High / Medium 级别问题**。以下 5 项均为 **Low / Info** 级非阻塞观察，供后续维护参考：

| 严重程度 | 位置 / 题号 | 说明与证据 |
|---|---|---|
| LOW | `scripts/backfill-gd-reference-2025-2027.py:349`（全部 78 道带图新题） | **图片路径编码风格与上传接口略有差异**：脚本写入未 percent-encode 的 UTF-8 路径（如 `/q-images/references/zhenti-2027年.../stem.png`），而 `server/routes/referenceQuestions.js:208` 对 `externalId` 做 `encodeURIComponent`。经核查 `referenceQuestions.js:180`（`decodeURIComponent`）、`reference_style.py:267`（`unquote`）及 Express 静态资源服务均能正确解析未编码 UTF-8 路径（`structural_issue` 为 0），当前功能无影响。 |
| LOW | `scripts/backfill-gd-reference-2025-2027.py:523-532` | **图片写盘位于事务 `executemany` 之前**：若 DB 插入在落盘后因异常回滚，已新建的 PNG 会留在磁盘（因脚本对已存在同名文件执行逐字节相等校验而非直接覆盖，重跑仍安全幂等，无数据破坏风险）。 |
| LOW | `scripts/backfill-gd-reference-2025-2027.py:559-562` | **CLI 仅暴露 `--dry-run`**：`run(db_path, public, dry_run)` 已良好参数化，但命令行未提供可选 `--db`/`--public` 参数，外部隔离测试需通过 Python 导入调用。 |
| INFO | `reference_digest_items` 表 | 回填按 EXA-18 边界只写 `reference_questions`，故 `reference_digest_items` 保持原有 1157 行不变（符合审计要求 1 与 7）；如后续出题流水线需要新题摘要，可另行刷新 digest。 |
| INFO | 2027 Q13 D、Q23、Q29、Q50、Q69 D | 若干原卷自带微小瑕疵已忠实按原卷保留（如 Q23 设问“上述这段意在强调”、Q69 D 项“喷拔节孕穗期的水稻”、Q50 题干序为“主视图和左视图”而图中左为左视图/右为主视图、Q13 D 半角逗号、Q29 直引号），均未改动原卷，属正常回忆版原貌。 |

---

## 四、审计后仓库只读性自检

- `git status -s` 仅显示原有未跟踪文件 `?? scripts/backfill-gd-reference-2025-2027.py`（SHA-256 `530b7eacda8fd39eaf12d6171d6e9f6a47a6caf199c8606f16b0c4f1c35ecc13` 未变）。
- `data/exam.db`、`data/exam.db-wal`、`data/exam.db-shm` 大小与修改时间（`Dec 18 14:07`）与审计前完全一致。
- 隔离测试副本与本报告均仅写于 `/tmp/exa18/`（`/tmp/exa18/neon-copy.db`、`/tmp/exa18/neon-audit-1.md`）。

VERDICT: PASS
