# EXA-16　多角度奇形怪状空间推理专项套 prism-01

2026-12-18，`main`，基线 `e4f17ce`（空间内核多角度 `yaw/pitch` 与三阶灰度升级）。本次只新增批次 `ai-tuxing5-20261218-prism-01`，未改内核代码。图片与数据库按仓库约定不入 Git。

## 批次

- 批次目录：`/tmp/exa16-spatial/ai-tuxing5-20261218-prism-01`
- 标题说明：奇形怪状多角度空间推理专项 5 题套（SpatialLab 3D 升级内核），来源「广东省考行测-图形推理空间专项-20261218」。
- 共 29 张 `*.exam.svg`，已复制到 `public/q-images/ai-tuxing5-20261218-prism-01/`，与批次原图逐字节一致。

| 题号 | 题型与形态 | 视角 | 答案 | 难度 | Neon R2 难度评分 |
|---|---|---|---:|---:|---:|
| Q001 | 15 格不规则立体拼合，含凹槽与悬挑 | yaw 56°，pitch 25°（右前上方） | B | 3 | 3.5 / 5 |
| Q002 | 15 格穿孔拱架拼合 | yaw −132°，pitch 38°（后左上方高位） | D | 4 | 4.0 / 5 |
| Q003 | 13 格不规则多立方体左视图 | 立体图 yaw −38°，pitch 28°；左视图正交投影 | A | 4 | 3.5 / 5 |
| Q004 | 六面体 2-3-1 展开图折叠 | 展开图与折叠立方体视图 | C | 4 | 4.0 / 5 |
| Q005 | 2×2×2 正方体过三点截面（五边形） | 立体图 yaw −38°，pitch 28° | B | 3 | 3.0 / 5 |

题目 ID 为 `16852`–`16856`。

## 审核过程

- Hydrogen Round 1 生成 5 题。Neon Round 1 盲解 5/5 命中，但判定 `VERDICT: FAIL`：Q001 干扰项 D 有方块被遮挡约 96.65%；Q004 解析绕序顺逆时针表述有误；另有 Q001 解析方位措辞、Q003 解析 B/D 台阶线区别与深度 0 表述、盲审预览图需去除答案等意见。
- Hydrogen Round 2 定向修复：重排 Q001/Q002 部件并施加非平凡三维旋转，消除严重遮挡；修正 Q004、Q001、Q003 解析；另出纯盲审预览图 `/tmp/exa16-blind-preview.png`。
- Neon Round 2 独立只读复审，结论 `VERDICT: PASS`（日志 `/tmp/exa16-spatial/neon_r2.log`）：
  - Round 1 六项意见 6/6 通过。Q004 绕序、对角线与黑三角位置核对无误，全卷零颜色词。
  - 24 种三维纯旋转独立穷举：Q001 仅 B 有解，Q002 仅 D 有解，两题四个选项两两互不同构，且均无全 0° 平移解。
  - 盲解 5/5 命中，综合难度 3.6 / 5。
  - 按 `kernel-manifest.json` 重放到 `/tmp/exa16-neon-replay-r2`，29/29 SHA-256 一致；`validate-svg.py` 返回 `{}`；`validate-batch.mjs` 通过；`git status --short` 为空。
  - 附注：Neon R2 测得 Q002 目标立体最小可见投影面积为 0.2467（Hydrogen 自测为 0.2504），略低于 0.25 的参考线；Neon 判定各体素清晰可辨，未列为问题。
- 过程记录：Neon R2 第一次调用 `validate-svg.py` 时把文件名作为命令行参数传入，而该脚本从标准输入读取路径 JSON 数组，导致子进程等待输入约 9 分钟。向该子进程发送 SIGINT 解除等待后，Neon 改用标准输入重跑并得到 `{}`，随后给出 PASS。

## 入库与数据保护

- 入库前 `data/exam.db` 题目总数 9017，`ai-tuxing5-20261218-prism-01` 为 0 行。入库前备份：`/tmp/exa16-spatial/backup/exam.db.before-prism`。
- 执行 `node scripts/import-batch.mjs /tmp/exa16-spatial/ai-tuxing5-20261218-prism-01`，退出码 0，写入 5 题、复制 29 张图片。
- 入库后题目总数 9022（+5），prism-01 共 5 行。
- 对题目全行做 SHA-256：`ai-tuxing5-20261218-pine-01`、`ai-kexue5-20261218-quartz-01`、正式题（非 `ai-` 批次，8987 题）以及 prism-01 以外全部题目的哈希，入库前后完全一致。materials、practice_answers、mistakes、practice_sessions、reference_questions 行数不变。
- `public/q-images` 原有 2,861 个文件哈希全部不变，新增 29 个后共 2,890 个。

## 线上验证

- `examsystem-web.service`（user）为 `active (running)`，主进程 PID 657536，5173 唯一监听进程；3001 为 PID 45777。未重启服务。
- 29 个 `https://127.0.0.1:5173/q-images/ai-tuxing5-20261218-prism-01/*.exam.svg` 全部返回 HTTP 200（`image/svg+xml`）。从外部访问 `https://34.146.252.239:5173/q-images/ai-tuxing5-20261218-prism-01/q001-target.exam.svg` 返回 200。
- 交付总览图：`/tmp/exa16-preview.png`。
