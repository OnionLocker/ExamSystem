# Task 4 · 空间工具箱立体拼合生产发布

**发布通过。** 2026-12-17 21:04:16 完成生产构建与入口发布，21:05:31 完成数据库复核。本文时间均为 Asia/Shanghai（UTC+8）。操作目录为 `/home/russellyuan/ExamSystem`，分支为本地 `main`。未重启服务，未向 GitHub 推送。

从侧栏进入「空间工具箱 → 立体拼合」可使用 6 个拼合预设。桌面和移动触控模拟均通过三视图、截面实验和拼合回归。空间单测 38/38 通过，六表计数、主库与 WAL 的 SHA-256 前后一致。

## 发布版本与 Neon 审计

| 用途 | 提交 |
| --- | --- |
| Task 3 截面实验功能 | `66e05b034c4bb16269ce3fa54f624880dc1a525c` |
| Task 4 的父提交，回滚目标 | `39782f8a410306bd79d64ee75c210da43c3ccccf` |
| Task 4 功能，20:55:41 提交，Neon 审计及本次构建版本 | `79bc61e315c7600193dd0ee99ecfe0720430fc2b` |

Neon（`gemini-4-neon-xhigh`）首轮独立审计结论为 **VERDICT: PASS**。审计覆盖上述父提交与功能提交之间的 18 个文件，旋转与精确覆盖、无 DOM 内核与 CLI 兼容性、UI、生产数据安全四项均通过。Neon 只读审计未执行部署。下文构建、HTTP、CLI、单测、浏览器和数据库结果均来自审计后的本机复验。

- [Neon 首轮原始日志](2026-12-17-task4-neon-audit-round1.log)源自 `/tmp/examsystem-task4/neon-round1.log`，源文件修改时间 21:00:53。21:03:23 复制后用 `cmp` 确认 7,212 字节完全一致，`grep -nxF 'VERDICT: PASS'` 命中第 46 行。
- 日志 SHA-256 为 `f81530f3982749b76f69bb43a3e7c80602b9839184c1519e9b76121a55a16fa9`。
- Neon 提醒，当前无解提示专指镜像。现有预设中仅「手性 · 镜像陷阱」无解，提示与题意一致。若以后加入其他无解类型，需按原因调整提示。

本次运维提交仅新增原始日志和本文。可按本文首次入库的记录查询提交号、父提交及归档日志摘要。

```bash
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task4-spatial3d-assembly.md)
git show -s --format='%H %P %s' "$release"
git show "$release:docs/ops/2026-12-17-task4-neon-audit-round1.log" | sha256sum
```

## 拼合内核与页面

Node CLI 和页面共用[纯 ESM 内核](../../src/spatialLab/kernel/index.js)。内核不依赖 DOM、Canvas 或 Three.js。输入、坐标和接口约定见[实现说明](2026-12-17-task4-spatial3d-assembly-impl-notes.md)。

1. [旋转](../../src/spatialLab/kernel/rotations.js)取 6 个有向坐标轴之一为第一行，再从 4 条正交轴中选第二行，第三行用叉积确定。得到 SO(3) 中立方体的 24 个正旋转，整数正交矩阵的行列式均为 +1，排除反射。绕世界 X、Y、Z 轴每次正转 90°。部件旋转后平移到各轴最小坐标为零的位置，排序去重，再按整数偏移摆放。
2. [求解器](../../src/spatialLab/kernel/assembly.js)先核对体积及固定块，再枚举完全落在空闲目标格内的摆法。精确覆盖矩阵把每个待填格和每个待用部件各设为一列，每个合法摆法占一行。搜索用 BigInt 位集排除重叠，优先处理候选最少的列并回溯。`validatePlacement` 按实际目标格检查碰撞、越界和漏格，要求每个部件恰好使用一次。
3. [等轴测 SVG](../../src/spatialLab/kernel/assemblySvg.js)从左上前方观察，输出目标、各部件、当前拼合及拆解图。彩色图保留计格线，黑白线稿保留轮廓、折边与部件边界。拆解沿质心方向移动显示坐标，不影响校验。无摆放时拼合图与拆解图显示虚线目标。
4. [空间工具箱](../../src/spatialLab/SpatialLab.jsx)默认打开三视图，切换三个已启用的工具时保留各自状态，翻滚展开仍禁用。[拼合页](../../src/spatialLab/Assembly.jsx)支持放入、取出、旋转、平移、锁定题设固定块和冲突提示。一键拼合先保留当前摆放尝试续拼，失败后只保留固定块重试。[三维画布](../../src/spatialLab/AssemblyCanvas.jsx)用 Three.js 正交相机和 OrbitControls 控制视角，Canvas 2D 与 SVG 共用外露面和拆解计算。拼合操作只使用浏览器内存，未新增接口或持久化。

## 构建与线上资源

21:03:54–21:04:16 在功能提交上运行 `npm run build`，退出码 0。Node.js 22.24.0、npm 10.9.9、Vite 8.0.9。Vite 用时 10.81 秒，转换 2,153 个模块。SpatialLab 为 188.77 kB，gzip 58.17 kB。已有 StudyBoost 和 Library 分包经代码压缩后仍超过 500 kB，Vite 给出体积警告。

[build-web.mjs](../../scripts/build-web.mjs)先在临时目录构建，将完整资源发布到 `dist/assets`，保留旧哈希文件供已打开的页面使用，最后通过 `rename` 原子替换 `dist/index.html`。构建前后首页 SHA-256 均为 `ae17cddf96adfdd956e427580180648c51ab676bac6207ac2c23bce98bbf6402`。两项用户服务在构建前后都为 `active/running`，`examsystem-web.service` 的 PID 为 45778，`examsystem.service` 的 PID 为 45777。

21:04:31–21:04:32 通过 `curl --noproxy '*'` 直连，沿本次 HTTP 响应中的引用逐级取回脚本，所有静态响应均与 `dist/` 对应文件逐字节一致。

| 请求 | HTTP | 核验 |
| --- | ---: | --- |
| `http://127.0.0.1:5173/` | 200 | 1,091 字节，指向 `index-Cg_-5E3l.js` |
| `http://127.0.0.1:5173/assets/index-Cg_-5E3l.js` | 200 | 引用 `App-DkmbGdJq.js` |
| `http://127.0.0.1:5173/assets/App-DkmbGdJq.js` | 200 | 含「立体拼合」，引用 `SpatialLab-CfJvWP4q.js` |
| `http://127.0.0.1:5173/assets/SpatialLab-CfJvWP4q.js` | 200 | 188,778 字节，含 `assembly`、「立体拼合」「拼合预设」「一键拼合」「镜像陷阱」「爆炸拆解」 |
| `http://127.0.0.1:3001/api/health` | 200 | 直连后端，`ok=true`、`service=exam-system-backend` |
| `http://127.0.0.1:5173/api/health` | 200 | 经前端代理，`ok=true`、`service=exam-system-backend` |

线上 SpatialLab 的 SHA-256 为 `fe4f89e0bafea3b9b7bafcef961d18c3e6d7c38c17ff9a9490a45db5f4803745`。

## 单元测试与静态检查

21:03:49–21:03:54 执行 `node --test scripts/test-spatial-*.mjs`，并逐文件复跑。合并运行耗时 2.583 秒，失败、取消、跳过、待办均为 0。

| 测试文件 | 覆盖范围 | 通过 |
| --- | --- | ---: |
| [test-spatial-kernel.mjs](../../scripts/test-spatial-kernel.mjs) | project 三视图、相机、编辑与 CLI | 10/10 |
| [test-spatial-section.mjs](../../scripts/test-spatial-section.mjs) | section 截面分类、曲面、临界位置与 CLI | 13/13 |
| [test-spatial-assembly.mjs](../../scripts/test-spatial-assembly.mjs) | assembly 正旋转、手性、精确覆盖、固定块、校验、拆解和 CLI | 15/15 |
| **合计** | | **38/38** |

21:05:23–21:05:31 执行 `node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs`，退出码 0，无错误或警告。

## CLI 冒烟与复现

21:04:56–21:05:07 调用 [spatial-kernel.mjs](../../scripts/spatial-kernel.mjs)，四个用例均成功。使用 Python ElementTree 逐份解析并核对 SVG 根元素，彩色与黑白各 14 张，合计 28/28 通过。

| 命令与输入 | 实测结果 | 产物 |
| --- | --- | --- |
| `project --connected`，多部件拼装 | 正视 4×3、左视 3×3、俯视 4×3 | `projections.json` + 6 张 SVG |
| `section`，边长 2 的正方体，法向 (1,1,1)，偏移 0 | 正六边形，面积 5.196152422706634 | `section.json` + 2 张 SVG |
| `assembly`，3×2×2 经典三块 | `solvable=true`、`solutionCount=2`、`reachedLimit=true`。两组解均经 `validatePlacement` 回验完整，实际解数至少为 2 | `classic/assembly.json` + 12 张 SVG |
| `assembly`，手性镜像陷阱 | `solvable=false`、`solutionCount=0`、`reachedLimit=false`、`placements=[]`，校验未完成 | `mirror/assembly.json` + 8 张 SVG |

在仓库根目录用 Bash 复现。两套拼合输入均使用 `solve` 模式，`maxSolutions=2`。输出目录由 `mktemp` 创建。

```bash
set -eo pipefail
out=$(mktemp -d)
node --input-type=module -e '
  import { PRESETS } from "./src/spatialLab/editor.js";
  console.log(JSON.stringify(PRESETS[0]));
' | node scripts/spatial-kernel.mjs project --connected --out-dir "$out/project"

printf '%s\n' '{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1],"offset":0}}' |
  node scripts/spatial-kernel.mjs section --out-dir "$out/section"

node --input-type=module - "$out" <<'JS'
import { writeFileSync } from 'node:fs';
import { ASSEMBLY_PRESETS as puzzles } from './src/spatialLab/assemblyPresets.js';
for (const [name, i] of [['classic', 0], ['mirror', 3]]) {
  const input = { ...puzzles[i], mode: 'solve', maxSolutions: 2 };
  writeFileSync(process.argv[2] + '/' + name + '.json', JSON.stringify(input));
}
JS
for name in classic mirror; do
  node scripts/spatial-kernel.mjs assembly --input "$out/$name.json" --out-dir "$out/$name"
done
printf '输出目录 %s\n' "$out"
```

## 生产 Playwright 回归

两套脚本都访问 `http://127.0.0.1:5173/`。浏览器先断言 HTTP 200 和首页字节与本地构建一致，再从侧栏进入空间工具箱。使用 Playwright Core 1.66.0 和无头 Chromium 158.0.8127.0。

| 上海时间 | 脚本 | 桌面 1440×1050 | 移动触控模拟 390×844 |
| --- | --- | --- | --- |
| 21:04:46–21:05:06 | [e2e-spatial-assembly.mjs](../../scripts/e2e-spatial-assembly.mjs) | PASS，错误 0 | PASS，错误 0 |
| 21:05:06–21:05:19 | [e2e-spatial-section.mjs](../../scripts/e2e-spatial-section.mjs) | PASS，错误 0 | PASS，错误 0 |

- 拼合脚本先核对 ThreeViews 的三个 SVG 与 CrossSection 的预设截面。随后检查 Assembly 全部 6 个预设，验证手动补全、碰撞、越界、取放、重置、相机、固定块、自动求解、镜像无解、爆炸拆解、彩色和黑白 SVG、切换工具后保留状态及页面宽度。
- 截面专项另测 8 种立体、15 个预设、偏移、剖开、旋转、缩放、复位、正对截面、水平切、侧面切和两种 SVG。两套脚本均未检测到页面异常、崩溃、控制台错误、HTTP 错误或请求失败。
- [浏览器夹具](../../scripts/spatial-browser.mjs)加载真实生产静态资源，拦截所有同源 `/api/` 请求并在本地应答。生产健康接口由上面的 curl 单独核验。测试范围不含真实登录、业务写入和真机操作。

21:04:20 首次启动 Chromium 时缺少 `libnspr4.so`，未进入页面。复用本机独立浏览器目录中的动态库和字体配置后，两套脚本均正常运行。未安装依赖或修改项目脚本。以下 `browser` 为本次使用的临时路径，复验时可指向同样结构的本机环境。

```bash
browser=/tmp/spatial-task2-mjI1Zjif/browser
export PW_MODULE="$browser/node_modules/playwright-core"
export PLAYWRIGHT_BROWSERS_PATH="$browser/pw"
export LD_LIBRARY_PATH="$browser/deps/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export FONTCONFIG_FILE="$browser/fonts/fonts.conf"
node scripts/e2e-spatial-assembly.mjs
node scripts/e2e-spatial-section.mjs
```

## 数据库只读复核

21:03:42 和 21:05:31 分别读取 `data/exam.db` 与 `data/exam.db-wal` 的字节并在独立临时目录生成同名副本。每次都校验副本与复制前后源文件的 SHA-256 相同。仅对临时副本使用 SQLite `mode=ro` 和 `PRAGMA query_only=ON`，在同一读事务中执行六次 `COUNT(*)`，结束后清除副本。未在生产库上运行 SQL、迁移或 WAL 检查点操作。

| 表 | 指定基线 | 发布前 | 发布后 | 变化 |
| --- | ---: | ---: | ---: | ---: |
| questions | 8987 | 8987 | 8987 | 0 |
| practice_sessions | 404 | 404 | 404 | 0 |
| practice_answers | 5844 | 5844 | 5844 | 0 |
| practice_drafts | 3847 | 3847 | 3847 | 0 |
| mistakes | 1160 | 1160 | 1160 | 0 |
| materials | 414 | 414 | 414 | 0 |

| 文件 | 发布前后相同的 SHA-256 |
| --- | --- |
| `data/exam.db` | `84dc4420d07f5985aacc08dd4e2c2a69ab354191d4ca78d22ad91d2494cee149` |
| `data/exam.db-wal` | `7771037e69142136bd4f84480dd3091e176627dd405d8f74d6a5a0c4aef2d049` |

## 回滚预案

以下操作未执行。适用于本次运维提交仍在本地 `main` 顶端且工作树干净的情况。先选择一种方式。默认 `revert` 生成撤销功能的提交，保留审计记录。如仅需临时切换，将 `mode` 改为 `checkout`，以分离 HEAD 检出上一版本 `39782f8`，保留 `main` 的位置。两种方式都需重新构建。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
mode=revert
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task4-spatial3d-assembly.md)
test -z "$(git status --porcelain)"
test "$(git branch --show-current)" = main
test "$(git rev-parse HEAD)" = "$release"
test "$(git rev-parse HEAD^)" = "$(git rev-parse 79bc61e)"
test "$(git rev-parse 79bc61e^)" = "$(git rev-parse 39782f8)"
case "$mode" in
  revert) git revert --no-edit 79bc61e ;;
  checkout) git checkout --detach 39782f8 ;;
  *) exit 1 ;;
esac
npm run build
systemctl --user is-active examsystem-web.service
systemctl --user is-active examsystem.service
curl --noproxy '*' -fsS http://127.0.0.1:5173/ | cmp - dist/index.html
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
curl --noproxy '*' -fsS http://127.0.0.1:5173/api/health
```

使用上文浏览器环境运行回滚版本的 `node scripts/e2e-spatial-section.mjs`，确认三视图与截面实验可用，立体拼合恢复为「即将上线」。回滚无需操作数据库或重启服务。若采用临时检出，恢复时执行 `git checkout main` 和 `npm run build`，再复查上述 HTTP 请求并运行两套 Task 4 浏览器脚本。

## GitHub push 补记（盒子 gh）
- 时间（Asia/Shanghai）：2026-12-17 21:09:08 +0800
- 方式：盒子端从 gcp remote fast-forward merge 后，用 OnionLocker gh 凭据 push origin main
- 结果：origin/main == HEAD == 02f1e90fbf08ba5931ce0a84183b9bb410e7e3e8
- 无 force-push，无历史改写

