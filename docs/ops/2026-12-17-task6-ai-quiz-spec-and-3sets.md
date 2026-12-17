# Task6 Phase3/4：五道整体配比 AI 练题试产 · Neon 盲做筛选 · 3 套入库上线

- 时间：2026-12-17（Asia/Shanghai）
- 仓库：`/home/russellyuan/ExamSystem`
- 基线提交：`400d3ff`（Task6 Phase1/2 规范包已上线）
- 闭环：Hydrogen（`gemini-4-hydrogen-high`）出题 → `validate-batch.mjs` → Neon（`gemini-4-neon-xhigh`）独立盲做 → 仅 `SET_VERDICT: PASS` 入库

## 1. Hydrogen 试产稳定性

| 轮次 | 生成套数 | validate-batch | Neon PASS | Neon FAIL | 备注 |
|---|---:|---:|---:|---:|---|
| gen1 | 4 | 4/4 | 1 | 3 | cedar/maple/pine FAIL；oak PASS |
| gen2 | 4 | 4/4 | 2 | 2 | birch/willow FAIL；aspen/larch PASS |
| **合计** | **8** | **8/8** | **3** | **5** | 最终保留 3 套 |

### 淘汰原因（稳定性报告）

- `ai-fullratio5-20261217-cedar-01`：Q003 合版 SVG 含 `<!-- Opt C (Correct): ... -->` 明文泄题注释
- `ai-fullratio5-20261217-maple-02`：Q004 等高线图注压线/跨线 + SVG 泄题注释，图文歧义
- `ai-fullratio5-20261217-pine-03`：Q003 选项 SVG 含 `Correct Option A: 6 faces` 等泄题注释
- `ai-fullratio5-20261217-birch-05`：Q005 解析事实错误（将约 24.9% 的同比增速误写为 24.5%）
- `ai-fullratio5-20261217-willow-06`：Q003 题干将正/左视图台阶线误称为「高度变化」；Q004 `contour.svg` 超出 viewBox

失败样卷已移至 `/tmp/examsystem-task6/dropped/`（不入库）。

## 2. 最终入库 3 套（均为 Neon `SET_VERDICT: PASS`）

展示名格式：`广东省考行测-五道整体配比-20261217 · <slug>`

| batch_id | slug | Q3 图推 | Q4 科学 | 五题槽位摘要 | Neon |
|---|---|---|---|---|---|
| `ai-fullratio5-20261217-oak-04` | oak-04 | 空间 unfold 六面体折叠 | 物理·电路 | 言语逻辑填空 / 数量平均数 / 空间展开 / 并联电流 / 比重两期变化 | PASS |
| `ai-fullratio5-20261217-aspen-07` | aspen-07 | 平面 3×3 黑白异或 | 物理·浮力 | 言语细节判断 / 数量和差倍比 / 样式规律 / 称重法密度 / 混合增长率 | PASS |
| `ai-fullratio5-20261217-larch-08` | larch-08 | 空间 unfold 3-3-a | 物理·光学 | 言语逻辑填空 / 数量经济利润 / 空间展开 / 凸透镜成像 / 年均增量 | PASS |

盲做审计日志：

- `docs/ops/2026-12-17-task6-neon-blind-oak-04.md`
- `docs/ops/2026-12-17-task6-neon-blind-aspen-07.md`
- `docs/ops/2026-12-17-task6-neon-blind-larch-08.md`

## 3. 入库与数据安全

导入命令（各套独立）：

```sh
node scripts/import-batch.mjs /tmp/examsystem-task6/trials/<batch_id>
```

| 表 | 导入前 | 导入后 | 说明 |
|---|---:|---:|---|
| questions | 8987 | 9002 | +15，仅属 3 个 `ai-fullratio5-*` batch_id |
| materials | 414 | 416 | +2（aspen/larch 各 1 篇资料；oak 资料内嵌题干） |
| practice_sessions | 404 | 404* | 导入未改；*随后 Playwright 验活产生练习会话属预期副作用 |
| practice_answers | 5844 | 5844 | 未改 |
| practice_drafts | 3847 | 3847 | 未改 |
| mistakes | 1160 | 1160 | 未改 |

`public/q-images/<batch_id>/` 已复制 SVG（gitignore，与既有 AI 练题图片策略一致，仅存生产机）。

## 4. 生产验活（Playwright）

- 健康检查：`5173/` → 200；`3001/api/health` → 200
- 桌面 1440×1050 + 移动 390×844：
  - AI 练题「默认」列表可见 3 套 `五道整体配比-20261217 · {oak-04,aspen-07,larch-08}`
  - 各套进入会话后可见题干（非 `sr-only`），翻完 5 题
  - 全部 `/q-images/ai-fullratio5-*/*.svg` HTTP 200 且 `naturalWidth > 0`
  - 零 page/console 错误（忽略无头 Chromium dbus 噪音）

## 5. 回滚

- Git 快照：本提交（ops + 盲做日志）。规范/导入代码仍在 `400d3ff` 起的 main 上。
- 数据回滚（若需撤题）：对 3 个 `batch_id` 调用既有删除批次 API/脚本，并删除对应 `public/q-images/<batch_id>/`；勿动其它正式题库。
- 应用回滚：`git checkout <prev>` + `npm run build`（本 Phase 未改产品代码）。
