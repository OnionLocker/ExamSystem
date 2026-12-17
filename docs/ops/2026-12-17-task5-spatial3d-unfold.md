# Task 5 · 空间工具箱翻滚展开生产发布

**发布通过。** 2026-12-17 21:35:55 完成生产入口替换，21:37:19 完成数据库复核。本文时间均为 Asia/Shanghai（UTC+8）。工作目录为 `/home/russellyuan/ExamSystem`，分支为本地 `main`。未重启服务，未向 GitHub 推送。

从侧栏进入「空间工具箱 → 翻滚展开」，可切换「折拆纸盒」与「六面体翻滚」。三视图、截面实验、立体拼合和翻滚展开均已启用。空间单测 53/53 通过，三套 Playwright 脚本在桌面和移动触控模拟下共 6/6 通过。六张表的行数、主库与 WAL 的 SHA-256 前后一致。

## 版本与审计

| 用途 | Git 提交 |
| --- | --- |
| Task 5 父提交，回滚目标 | `79427951b9ac87e85f76d50e70ceca336057a6e8` |
| Task 5 功能，21:26:09 提交，本次审计和生产构建版本 | `a452eea0927a3c8be29cbabd7640b03a76aa3a49` |

Neon（`gemini-4-neon-xhigh`）首轮独立审计结论为 **`VERDICT: PASS`**。折叠与翻滚数学、无 DOM 内核和 CLI 兼容性、四模块界面、生产数据安全四项均通过。Neon 仅执行只读审计。下文的构建与验证均在审计结束后重新执行。

[Neon 首轮原始日志](2026-12-17-task5-neon-audit-round1.log)来自 `/tmp/examsystem-task5/neon-round1.log`，源文件修改时间为 21:32:35。21:35:23 原样复制，`cmp` 确认 8,363 字节全部相同，`grep -nxF 'VERDICT: PASS'` 命中第 98 行。两份日志的 SHA-256 均为 `5d7f5ccb56f04b03e7bcfa6f22fa2b8e9c0bd221aac8d5f7f65b0b12645c6ba1`。

审计有两点非阻塞备注。画布中的面完全侧对视线时，遮挡判断可能退回面心排序，此时该面投影面积为零。匹配器严格比较图案旋转值，使用圆点、对角线等旋转对称图案时，出题端需排除视觉上无法区分的选项。

运维提交只归档本文和原始日志。以下命令可查到本文首次入库的提交哈希、父提交及版本库中日志的摘要。

```bash
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task5-spatial3d-unfold.md)
git show -s --format='%H %P %s' "$release"
git show "$release:docs/ops/2026-12-17-task5-neon-audit-round1.log" | sha256sum
```

## 内核与操作

页面与 CLI 共用[空间内核](../../src/spatialLab/kernel/index.js)。完整格形、面编号和参数见[实现说明](2026-12-17-task5-spatial3d-unfold-impl-notes.md)。

- **展开图与外折。** [nets.js](../../src/spatialLab/kernel/nets.js) 收录 11 种标准网，`1-4-1` 有 6 种，`2-3-1` 有 3 种，`2-2-2` 和 `3-3` 各 1 种。`foldNet` 选邻居最多的格为固定正面，按四邻接广度遍历生成 5 条铰链，拒绝断连、环路姿态冲突和重面。各面保持右手系 `u × v = n`，向右跨格后变为 `(−n, v, u)`，向上为 `(u, −n, v)`。子面向纸背转动，图案朝外。满折时六个外法向各异。
- **相对面与公共边。** 法向点积为 −1 的面组成 3 对相对面，点积为 0 的面组成 12 对邻面。把对方法向与本面的 `v、u、−v、−u` 比较，依次定位上、右、下、左边。两面沿各自顺时针方向走同一条棱，起点和终点反向对应。
- **三面视图。** [unfold.js](../../src/spatialLab/kernel/unfold.js) 的 `cubeView` 生成顶、前、右三面。`matchCubeView` 枚举 [24 个正旋转](../../src/spatialLab/kernel/rotations.js)，要求三面在同一姿态下同时满足面编号或图案编号以及方向。图案编号可重复。每面的顺时针直角转数加初始图案转数后模 4。成功时返回 `rotationIndex`，失败时给出下表中的原因。
- **翻滚与 SO(3) 闭环。** `rollCube` 用行列式为 +1 的整数矩阵记录姿态。右、下、左、上依次左乘绕 Z 轴 −90°、X 轴 +90°、Z 轴 +90°、X 轴 −90° 的旋转。四步回到 `(0,0)`，累计旋转（holonomy）为 `[[0,0,1],[-1,0,0],[0,-1,0]]`，相当于绕体对角线转 120°，三圈恢复初始姿态。同向直行四步则恢复姿态并前进四格。
- **无 DOM 绘图。** [unfoldSvg.js](../../src/spatialLab/kernel/unfoldSvg.js) 用纯 ESM 输出展开图、等轴测立体和可选的轨迹 SVG，支持 `color` 彩色图解与 `exam` 黑白线稿。内核无需 DOM、Canvas 或 Three.js。[画布](../../src/spatialLab/drawUnfold.js)与 SVG 共用图案路径。动画按父子顺序绕铰链转动，折角为进度乘 90°，翻滚时绕接地棱转动，每步从整数姿态插值。

| 匹配失败原因 | 含义 |
| --- | --- |
| `MISMATCHED_ADJACENCY` | 缺面、未知编号或无法选出三个不同面 |
| `OPPOSITE_FACES_ADJACENT` | 选出的三面总包含一对相对面 |
| `INSIDE_OUT_OR_MIRROR` | 三面互邻，但正旋转无法得到候选顺序 |
| `WRONG_FACE_ORIENTATION` | 三面顺序可实现，但图案方向不全相符 |

[空间工具箱](../../src/spatialLab/SpatialLab.jsx)默认打开三视图，切换工具时保留各自状态。[翻滚展开](../../src/spatialLab/Unfold.jsx)在浏览器内运行，未新增业务接口或学情写入。

- **折拆纸盒**可切换 11 种展开图和 5 套预设，用滑杆或双向动画观察折叠，拖动相机、点选面、编辑图案和旋转角。选择相对面或公共边可对照平面和折后位置。
- **六面体翻滚**沿用当前纸盒，用屏幕按钮或方向键逐格滚动，查看格点、顶面、底面、前面、轨迹与步骤记录，支持撤销和重置。方向以世界网格为准，离开工具后停止监听方向键。

## 生产构建与 HTTP

21:35:42–21:35:55 运行 `npm run build`，退出码 0。Node.js 22.24.0、npm 10.9.9、Vite 8.0.9。Vite 用时 8.63 秒，转换 2,160 个模块，SpatialLab 为 219.31 kB，gzip 68.28 kB。构建报告插件耗时提示，StudyBoost 和 Library 压缩后仍超过 500 kB，均未阻止发布。

[build-web.mjs](../../scripts/build-web.mjs)先在临时目录构建，完整写入新资源并保留旧哈希文件，最后用 `rename` 原子替换 `dist/index.html`。本次重建前后首页 SHA-256 相同。两项用户服务均为 `active/running`，`examsystem-web.service` 的 PID 为 45778，`examsystem.service` 的 PID 为 45777，启动时间均为 12 月 16 日 13:08:37。

21:36:11–21:36:15 使用 `curl --noproxy '*'` 直连，沿 HTTP 响应中的引用逐级下载，首页及三个脚本分别与 `dist/` 下的对应文件逐字节一致。

| 请求 | HTTP | 验证结果 |
| --- | ---: | --- |
| `http://127.0.0.1:5173/` | 200 | 1,091 字节，加载 `index-CLN0kyMh.js` |
| `http://127.0.0.1:5173/assets/index-CLN0kyMh.js` | 200 | 引用 `App-BpH7aIPv.js` |
| `http://127.0.0.1:5173/assets/App-BpH7aIPv.js` | 200 | 入口简介含「折纸盒和六面体翻滚」，按需加载 SpatialLab |
| `http://127.0.0.1:5173/assets/SpatialLab-CWhx3RbJ.js` | 200 | 219,310 字节，含 `unfold`、四个模块名和两个子模式名，无「即将上线」 |
| `http://127.0.0.1:3001/api/health` | 200 | 后端直连，`ok=true`、`service=exam-system-backend` |
| `http://127.0.0.1:5173/api/health` | 200 | 前端代理，`ok=true`、`service=exam-system-backend` |

首页 SHA-256 为 `ccdb80de0abb1388ffd93ebbd62cd2becbbe265d6eca5ed5d2a02db305584084`。线上 SpatialLab 的 SHA-256 为 `f3a616e03cd82486026afa2111c9f0fa4e17e3444ad5e24e8547690e4cc458bf`。

## 空间单测与静态检查

21:35:38–21:35:42 执行 `node --test scripts/test-spatial-*.mjs`，耗时 3.617 秒，失败、取消、跳过和待办均为 0。21:35:52–21:35:57 分文件复跑，结果一致。

| 测试文件 | 核验内容 | 通过 |
| --- | --- | ---: |
| [test-spatial-kernel.mjs](../../scripts/test-spatial-kernel.mjs) | project 三视图、相机、编辑与 CLI | 10/10 |
| [test-spatial-section.mjs](../../scripts/test-spatial-section.mjs) | section 截面分类、曲面、临界位置与 CLI | 13/13 |
| [test-spatial-assembly.mjs](../../scripts/test-spatial-assembly.mjs) | assembly 正旋转、手性、求解、校验、拆解与 CLI | 15/15 |
| [test-spatial-unfold.mjs](../../scripts/test-spatial-unfold.mjs) | unfold 穷举 35 种自由六连方、11 × 24 个视图、无效网、铰链与遮挡、方向诊断、翻滚闭环与 CLI | 15/15 |
| **合计** | | **53/53** |

21:35:57–21:36:11 执行 `node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs`，退出码 0，无错误或警告。

## CLI 冒烟与复现

21:36:38–21:36:39 在独立临时目录运行 [spatial-kernel.mjs](../../scripts/spatial-kernel.mjs) 的 6 个用例，进程均以 0 退出。Python ElementTree 逐一解析 SVG 并核对根元素，彩色与黑白各 17 张，共 34/34 通过。21:36:53 完成 JSON 断言和拼合解复验。

| 用例 | 实测结果 | 输出 |
| --- | --- | --- |
| `project --connected` | 正视 4×3、左视 3×3、俯视 4×3 | `projections.json` 和 6 张 SVG |
| `section` | 边长 2 的正方体过中心沿法向 (1,1,1) 切出正六边形，面积 5.196152422706634 | `section.json` 和 2 张 SVG |
| `assembly` | 经典三块求得 2 组解，均经 `validatePlacement` 确认完整。`reachedLimit=true` 表示已达搜索上限 | `assembly.json` 和 12 张 SVG |
| `unfold` 折叠 | `1-4-1-a` 固定面 C，6 面、5 铰链、12 条公共边，相对面 A–F、B–D、C–E。顶、前、右为 A、C、D，初始旋转均为 0 | `fold/unfold.json` 和 4 张 SVG |
| `unfold` 匹配拒绝 | 仅将顶面 A 的箭头顺时针转 90°，得到 `match=false`、`reason=WRONG_FACE_ORIENTATION`。拒绝结果写入报告 | `reject/unfold.json` 和 4 张 SVG |
| `unfold` 翻滚闭环 | 含起点共 5 帧，顶面 A → B → E → A → B。终点 `(0,0)`，顶 B、底 D、前 F，姿态索引 10，矩阵与上文一致 | `roll/unfold.json` 和 6 张 SVG |

在仓库根目录用 Bash 运行以下示例。`unfold` 以 `netId` 选择标准网，也可改用 `cells` 输入六格坐标。`--out-dir` 分开写出 JSON 与 `net`、`cube`、可选 `roll` 的 `.color.svg` 和 `.exam.svg`。省略该参数时，SVG 随 JSON 写入标准输出。

```bash
set -euo pipefail
out=$(mktemp -d)
node --input-type=module -e '
  import { PRESETS } from "./src/spatialLab/editor.js";
  console.log(JSON.stringify(PRESETS[0]));
' | node scripts/spatial-kernel.mjs project --connected --out-dir "$out/project"

node scripts/spatial-kernel.mjs section --out-dir "$out/section" <<'JSON'
{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1],"offset":0}}
JSON

node --input-type=module -e '
  import { ASSEMBLY_PRESETS } from "./src/spatialLab/assemblyPresets.js";
  console.log(JSON.stringify({...ASSEMBLY_PRESETS[0], mode:"solve", maxSolutions:2}));
' | node scripts/spatial-kernel.mjs assembly --out-dir "$out/assembly"

node scripts/spatial-kernel.mjs unfold --out-dir "$out/fold" <<'JSON'
{"mode":"fold","netId":"1-4-1-a","patterns":{"A":{"type":"arrow"}}}
JSON

node scripts/spatial-kernel.mjs unfold --input - --out-dir "$out/reject" <<'JSON'
{"mode":"match","netId":"1-4-1-a","patterns":{"A":{"type":"arrow"}},
 "candidateView":{"top":{"face":"A","rotation":1},"front":{"face":"C","rotation":0},"right":{"face":"D","rotation":0}}}
JSON

node scripts/spatial-kernel.mjs unfold --out-dir "$out/roll" <<'JSON'
{"mode":"roll","netId":"1-4-1-a","rollMoves":["right","down","left","up"]}
JSON
printf '输出目录 %s\n' "$out"
```

## 生产 Playwright 验收

Playwright Core 1.66.0 与无头 Chromium 158.0.8127.0 从 `http://127.0.0.1:5173/` 加载生产静态资源，先断言首页 HTTP 200 及其字节与 `dist/index.html` 一致，再从侧栏进入空间工具箱。[浏览器夹具](../../scripts/spatial-browser.mjs)拦截同源 `/api/` 并在本地应答，后端健康检查由 curl 独立完成。验收范围不含真实登录、业务写入或真机操作。

| 上海时间 | 脚本 | 桌面 1440×1050 | 移动触控模拟 390×844 |
| --- | --- | --- | --- |
| 21:35:59–21:36:32 | [e2e-spatial-unfold.mjs](../../scripts/e2e-spatial-unfold.mjs) | PASS，错误 0 | PASS，错误 0 |
| 21:36:32–21:36:47 | [e2e-spatial-section.mjs](../../scripts/e2e-spatial-section.mjs) | PASS，错误 0 | PASS，错误 0 |
| 21:36:47–21:37:08 | [e2e-spatial-assembly.mjs](../../scripts/e2e-spatial-assembly.mjs) | PASS，错误 0 | PASS，错误 0 |

- 翻滚展开脚本先逐项比对 ThreeViews 的三个投影、CrossSection 的截面和 Assembly 的目标立体 SVG。随后遍历 Unfold 的 11 张展开图和 5 套预设，验证滑杆、双向动画、相机与选面、相对面与公共边、图案编辑与旋转、两种 SVG、四步闭环、键盘、撤销、重置及跨工具状态保留。
- 截面专项覆盖 8 种立体、15 个预设、偏移、剖开、相机和两种 SVG。拼合专项覆盖 6 个预设、手动补全、碰撞和越界、固定块、镜像无解、自动求解、拆解和两种 SVG。
- 21:37:08–21:37:15 另用 `runSpatial` 在两种视口逐一点击四个导航按钮，确认均可用、每次仅一个选中、工具箱内无「即将上线」，且两种子模式可切换。所有运行的页面异常、崩溃、控制台错误、HTTP 错误与请求失败均为 0。

本次复用本机已有的浏览器及其动态库和字体。以下临时路径仅适用于本机当前环境。

```bash
browser=/tmp/spatial-task2-mjI1Zjif/browser
export PW_MODULE="$browser/node_modules/playwright-core"
export PLAYWRIGHT_BROWSERS_PATH="$browser/pw"
export LD_LIBRARY_PATH="$browser/deps/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$browser/fonts/fonts.conf"
node scripts/e2e-spatial-unfold.mjs
node scripts/e2e-spatial-section.mjs
node scripts/e2e-spatial-assembly.mjs
```

## 数据库只读复核

21:35:34 与 21:37:19 两次以 SQLite `mode=ro` 打开 `data/exam.db`，启用并确认 `PRAGMA query_only=ON`，每次在单一读事务中对六表执行 `COUNT(*)`。每次查询前后分别计算主库及 WAL 的 SHA-256，并核对主库、WAL 和 SHM 的大小与修改时间。所有结果一致，未执行写入、迁移或 WAL 检查点操作。`git diff 7942795..a452eea -- data/` 为空。

| 表 | 指定基线 | 发布前 | 发布后 | 变化 |
| --- | ---: | ---: | ---: | ---: |
| questions | 8987 | 8987 | 8987 | 0 |
| practice_sessions | 404 | 404 | 404 | 0 |
| practice_answers | 5844 | 5844 | 5844 | 0 |
| practice_drafts | 3847 | 3847 | 3847 | 0 |
| mistakes | 1160 | 1160 | 1160 | 0 |
| materials | 414 | 414 | 414 | 0 |

| 文件 | 字节数 | 发布前后相同的 SHA-256 |
| --- | ---: | --- |
| `data/exam.db` | 48,173,056 | `84dc4420d07f5985aacc08dd4e2c2a69ab354191d4ca78d22ad91d2494cee149` |
| `data/exam.db-wal` | 955,872 | `7771037e69142136bd4f84480dd3091e176627dd405d8f74d6a5a0c4aef2d049` |

## 回滚预案

以下命令未执行。适用于本次运维提交仍在本地 `main` 顶端且工作树干净时。默认用 `revert` 撤销功能提交并保留审计记录。若仅需暂时切回 Task 4，将 `mode` 改为 `checkout`，以分离 HEAD 检出 `7942795`，保留 `main` 的位置。任选一种方式后都要重新构建并复查入口，无需操作数据库或重启服务。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
mode=revert
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task5-spatial3d-unfold.md)
test -z "$(git status --porcelain)"
test "$(git branch --show-current)" = main
test "$(git rev-parse HEAD)" = "$release"
test "$(git rev-parse HEAD^)" = "$(git rev-parse a452eea)"
test "$(git rev-parse a452eea^)" = "$(git rev-parse 7942795)"
case "$mode" in
  revert) git revert --no-edit a452eea ;;
  checkout) git checkout --detach 7942795 ;;
  *) exit 1 ;;
esac
npm run build
systemctl --user is-active examsystem-web.service examsystem.service
curl --noproxy '*' -fsS http://127.0.0.1:5173/ | cmp - dist/index.html
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
curl --noproxy '*' -fsS http://127.0.0.1:5173/api/health
```

沿用上文的浏览器环境执行回滚版本的 `node scripts/e2e-spatial-assembly.mjs`，验证前三个模块可用，翻滚展开恢复为「即将上线」。若采用临时检出，恢复时执行 `git checkout main` 与 `npm run build`，复查三个 HTTP 请求并重跑三套 Playwright 脚本。

## GitHub push 补记（盒子 gh）
- 时间（Asia/Shanghai）：2026-12-17 21:42:20 +0800
- 方式：盒子端从 gcp remote fast-forward merge 后，用 OnionLocker gh 凭据 push origin main
- 结果：origin/main == HEAD == 67623276ce791fad9f5fe8a10e1aa0b76664d99d
- 功能提交：a452eea0927a3c8be29cbabd7640b03a76aa3a49
- 无 force-push，无历史改写
