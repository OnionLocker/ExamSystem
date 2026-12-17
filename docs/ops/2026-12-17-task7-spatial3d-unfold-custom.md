# Task 7 · 空间工具箱翻滚展开自由编辑发布

**发布通过。** 2026-12-17 23:45:14（Asia/Shanghai，UTC+8）完成 Neon 只读审计归档与生产复核。工作目录为 `/home/russellyuan/ExamSystem`，分支为本地 `main`。未重启服务。生产静态资源已由 Codex 构建写入 `dist/`，`5173` 与 `3001` 健康。

从侧栏进入「空间工具箱 → 翻滚展开 → 折拆纸盒」，模板选择器新增「自由编辑 / 自定义」：可在 6×6 网格上移动/交换 A–F 六面；无效布局实时显示中文原因并禁用「折叠」与「折叠进度」；有效时自动归类到 11 种标准展开图之一并可正常折叠。右侧「展开对照」支持就地点选单面，并提供顺/逆时针 90° 旋转，与左侧三维画布实时同步。空间单测 56/56 通过；三套 Playwright 在桌面 1440×1050 与移动触控 390×844 共 6/6 通过。六张表行数与主库 SHA-256 前后一致。

## 版本与审计

| 用途 | Git 提交 |
| --- | --- |
| Task 7 父提交，回滚目标 | `d11b3637c65953848e843142757470b3c2b3631f` |
| Task 7 功能，本次审计和生产构建版本 | `dad752eccd5bbe2e0fe5901c40a51eb2a211100f` |

Neon（`gemini-4-neon-xhigh`）首轮独立审计结论为 **`VERDICT: PASS`**。自定义网校验与 11 类归类、UI 自由编辑/禁用折叠/展开对照就地旋转、零 DOM 内核与 CLI、生产数据安全四项均通过。Neon 仅执行只读审计。

[Neon 首轮原始日志](2026-12-17-task7-neon-audit-round1.log)来自 `/tmp/examsystem-task7/neon-round1.log`。`grep -nxF 'VERDICT: PASS'` 命中第 74 行。源日志 SHA-256 为 `2cd64d0c4957127291c1f89c2765cd7e58fc035360b0942a8ca49da9ff9f04a8`（8236 字节）。

审计有三点非阻塞备注：（1）布局未变且折叠动画播放中点击「还原布局」时，`FoldControls` 的 key 不变，正在进行的 `requestAnimationFrame` 可能继续推进；（2）下拉项后缀大写、状态条后缀小写，视觉可后续统一；（3）构建期间 WAL/SHM 哈希变动已如实披露，主库与六表行数未变。

实现细节见 [实现说明](2026-12-17-task7-spatial3d-unfold-custom-impl-notes.md)。

## 能力摘要

- **内核**：`classifyNet(cells)`（`src/spatialLab/kernel/nets.js`）返回 `valid` / `reason` / `chineseReason` / `netId` / `group`；`mode: "classify"` 经 `scripts/spatial-kernel.mjs` 可脚本调用。
- **UI**：`NetGrid.jsx` 自由编辑网格；无效时中文原因 + `disabled`「折叠」/「折叠进度」；有效时显示标准类名；`NetOverlay` + `TurnTools` 展开对照选面与 ±90° 旋转（`rotatePattern`）。
- **美学**：暖纸色 `#e8d5b0` / `#f2e4c4` / `#ddc89f` / `#1a1a1a`，`rounded-2xl`。

## 验证结果

| 项 | 结果 |
| --- | --- |
| `node --test` 四套空间单测 | 56/56 PASS |
| ESLint（改动文件） | 0 error / 0 warning |
| `npm run build` | PASS；入口与 `assets/SpatialLab-B2oASlhP.js` 与 `dist` 一致 |
| Playwright `e2e-spatial-unfold` 1440×1050 + 390×844 | PASS，错误 0 |
| Playwright `e2e-spatial-section` / `e2e-spatial-assembly` | PASS（双端） |
| `http://127.0.0.1:5173/` | HTTP 200 |
| `http://127.0.0.1:3001/api/health` | HTTP 200，`ok=true` |

Playwright 环境：

```bash
browser=/tmp/spatial-task2-mjI1Zjif/browser
export PW_MODULE="$browser/node_modules/playwright-core"
export PLAYWRIGHT_BROWSERS_PATH="$browser/pw"
export LD_LIBRARY_PATH="$browser/deps/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$browser/fonts/fonts.conf"
```

## 数据库只读核验

| 表 | 行数（前后一致） |
| --- | ---: |
| `questions` | 9002 |
| `practice_sessions` | 416 |
| `practice_answers` | 5844 |
| `practice_drafts` | 3847 |
| `mistakes` | 1160 |
| `materials` | 416 |

主库 `data/exam.db` SHA-256（前后一致）：`88a71aadfb75f8a78f942597b501ec184b2b8f0aa4ebb2d28bbf8baa1dc4f19f`。`git show dad752e --stat` 不含 `data/`。WAL/SHM 哈希在构建窗口有变化，主库与行数不变；见 `/tmp/examsystem-task7/ops-evidence.md`。

## 回滚

```bash
cd /home/russellyuan/ExamSystem
git reset --hard d11b3637c65953848e843142757470b3c2b3631f
npm run build
# 5173 读取 dist/，无需强制重启；必要时再重启 prod 进程
curl --noproxy '*' -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5173/
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
```
