# Task 3 · 空间工具箱截面实验生产发布

**发布通过。** 2026-12-17 17:07:39 完成生产构建和入口替换，17:08:43 完成数据库复核。全文使用 Asia/Shanghai（UTC+8）。在本机 `/home/russellyuan/ExamSystem` 的 `main` 分支操作，未重启服务，未推送远端。

从侧栏进入「空间工具箱 → 截面实验」，可选择 8 种立体、15 个预设，调整截平面并对照三维切口与二维图。桌面与手机触控模拟均通过。六表计数、主库与 WAL 的 SHA-256 前后一致。

## 版本与独立审计

| 用途 | Git 提交 |
| --- | --- |
| Task 2 三视图功能 | `40b9106f24f918e224cb4cd90762bbbdbc087d95` |
| Task 3 的父提交，回滚目标 | `2d0a64ae72f34390bc547d23fba5e56cdf599c1a` |
| Neon 审计和生产构建的 Task 3 功能 | `66e05b034c4bb16269ce3fa54f624880dc1a525c` |

Neon（`gemini-4-neon-xhigh`）第一轮结论为 **VERDICT: PASS**。几何算法、无 DOM 内核与 CLI 兼容性、UI 回归及生产数据安全四项均通过。[原始审计日志](2026-12-17-task3-neon-audit-round1.log) 的源文件修改时间为 17:04:51。归档时用 `cmp` 与 `/tmp/examsystem-task3/neon-round1.log` 逐字节比对，9,130 字节完全相同，第 59 行为完整结论。SHA-256 为 `55bdc40c862837808c488b1643458b24fd50a6d74a943af9f26305ebe4f09fd4`。

本次文档提交只新增原始日志和本记录。以下命令可查询其完整提交号及父提交，并复核 Git 中的日志内容。

```bash
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task3-spatial3d-crosssection.md)
git show -s --format='%H %P %s' "$release"
git show "$release:docs/ops/2026-12-17-task3-neon-audit-round1.log" | sha256sum
```

Neon 记录了两个非阻塞边界。圆锥极近底缘或顶点时，约 `10⁻¹¹` 至 `10⁻¹⁰` 量级的容差可能影响分类。直接调用三维预览的 `prepareSection` 时，圆锥省略 `height` 可能产生 `NaN`。页面偏移步长为 0.01，圆锥预设显式传入高度 2。本次保留通过审计的代码。

## 截面内核和页面

- [内核入口](../../src/spatialLab/kernel/index.js) 提供纯 ESM 接口，Node CLI 和浏览器共用。`sectionModel({ solid, plane })` 校验尺寸，把法向与偏移、方位角与仰角或三个非共线点统一为平面 `n·P = d`。单位法向决定正侧，`d` 为有符号距离。局部正交基用于计算二维轮廓，`pointOnPlane` 将轮廓还原到三维。
- `polygonSection.js` 对正方体、长方体、正三棱柱、正四面体、正四棱锥逐棱求交，去重并按极角排序，再按边长、平行关系和夹角分类。`revolutionSection.js` 对圆柱、圆锥、圆台求有效截弦区间，区分直边、完整圆锥曲线和底面截短的弓形。完整圆和椭圆用解析面积，弓形用复合 Simpson 积分。
- 结果含 `contours`、`classification`、`detail`、`metrics`、`hint` 和 `classicExamValid`。点、线和相离返回空截面，贴面保留轮廓并标记为无效内截面。`renderSectionSvg` 生成彩色和黑白线稿。原有 `projectModel` 和 `renderSvg` 继续支持积木三视图。
- `App.jsx` 按需加载 [SpatialLab.jsx](../../src/spatialLab/SpatialLab.jsx)。默认显示三视图，切换时用 `hidden` 保留搭建历史、平面和相机状态。立体拼合、翻滚展开仍禁用。[CrossSection.jsx](../../src/spatialLab/CrossSection.jsx) 读取预设与滑杆值，按 `pitch = 90° − 倾角` 调用内核。二维图、面积和提示取自同一次计算。
- `SectionCanvas.jsx` 使用 Three.js 正交相机与 OrbitControls，`drawSection.js` 用 Canvas 2D 绘制。剖开保留 `n·P ≤ d` 一侧，切口复用二维轮廓。相机操作不改变截面数据。截面实验只使用页面内存，未新增 API 或持久化。尺寸、坐标和输入约定详见[实现说明](2026-12-17-task3-spatial3d-crosssection-impl-notes.md)。

## 构建与生产验活

| 上海时间 | 操作 | 结果 |
| --- | --- | --- |
| 17:07:04–17:07:14 | `node --test scripts/test-spatial-*.mjs`，再分别运行 `test-spatial-kernel.mjs` 和 `test-spatial-section.mjs` | 合计 23/23，三视图 10/10、截面 13/13。失败、跳过、取消均为 0 |
| 17:07:17–17:07:39 | `npm run build`，Node 22.24.0、Vite 8.0.9 | 退出码 0，转换 2,145 个模块。Vite 构建耗时 15.94 秒，空间分包 164.25 kB，gzip 50.94 kB |
| 17:07:48、17:08:35–17:08:36 | CLI 两次执行与回读 | 非对称三视图、正六边形和抛物线弓形均通过。两次输出逐字节相同 |
| 17:07:55–17:08:11 | 生产站 Playwright | 桌面和手机触控模拟均通过，两个视口各 0 个错误 |
| 17:08:11 | `curl --noproxy '*'` 检查首页、静态分包与健康接口 | 首页、5 个静态资源、两个健康接口均返回 HTTP 200 |
| 17:08:36–17:08:42 | `node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs` | 退出码 0，无错误或警告 |

本轮运行空间专项测试，未运行全仓测试。构建提示插件耗时及既有 StudyBoost、Library 分包超过 500 kB，构建和发布均完成。

[build-web.mjs](../../scripts/build-web.mjs) 在临时目录构建，先发布带哈希的资源，再原子替换 `dist/index.html`。旧哈希保留供已打开的页面使用。此次重建前后首页 SHA-256 相同。生产前端 `examsystem-web.service`（PID 45778）通过 `server/prod.js` 从磁盘读取文件，代理到 `examsystem.service`（PID 45777）。两项用户服务在构建前后均为 `active/running`，PID 未变。

| 生产 GET | HTTP | 验证 |
| --- | ---: | --- |
| `http://127.0.0.1:5173/` | 200 | 1,091 字节，与 `dist/index.html` 逐字节一致 |
| `http://127.0.0.1:3001/api/health` | 200 | 直连，`ok=true`，`service=exam-system-backend` |
| `http://127.0.0.1:5173/api/health` | 200 | 经前端代理，`ok=true`，`service=exam-system-backend` |

从生产首页的模块脚本沿实际动态导入逐级取回 `index-D83HJfNi.js` → `App-9kP_Gj8Q.js` → `SpatialLab-B38dTTi1.js`。三份脚本、`jsx-runtime-m7G7yzlP.js` 和 `style-H5gA62PH.css` 的文件名均与本次构建输出一致，响应与 `dist/assets/` 逐字节一致。活跃空间分包包含 CrossSection 的 `sections` 页签、「截面实验」「三维截面」「剖开查看内部」「截面结果」及两个目标切法。浏览器实际进入了该页。

| 生产资源 | SHA-256 |
| --- | --- |
| `index.html` | `cfadc6957863ce533778dad731afba93aa94a40d30de2d5db4217e8ba3deb51e` |
| `SpatialLab-B38dTTi1.js` | `3895b3e4ba0bd11be26bcb446214c306cc7aba63ae5e819f3bf14cbb9790a11e` |

### Playwright 生产回归

运行 [`node scripts/e2e-spatial-section.mjs`](../../scripts/e2e-spatial-section.mjs)，复用本机 Playwright Core 1.66.0 和无头 Chromium 158.0.8127.0。用 `PW_MODULE` 指向本机的 `playwright-core`，用 `PLAYWRIGHT_BROWSERS_PATH` 指向浏览器目录，未安装项目依赖。

| 视口 | 操作方式 | 结果 |
| --- | --- | --- |
| 1440 × 1050 | 桌面鼠标点击、拖动 | PASS，8 种立体、15 个预设，错误 0 |
| 390 × 844 | 手机触控模拟，DPR 2 | PASS，8 种立体、15 个预设，错误 0 |

两个视口均从 `http://127.0.0.1:5173/` 进入，先比对首页与磁盘文件，再从侧栏打开空间工具箱。脚本比对三视图和截面 SVG 与共享内核输出，检查预设分类、偏移滑杆、彩色与黑白切换、剖开、旋转、缩放、复位、正对截面、水平切和侧面切，最后切回三视图核对状态。页面异常、崩溃、控制台错误、HTTP 错误及请求失败均为 0。

浏览器从生产站加载静态资源，禁用 Service Worker，所有 `/api/*` 请求（含鉴权）均由本地夹具应答。真实健康接口由上表的 curl 请求独立验证。本轮未测试真实登录、业务写入或实体手机。

## CLI 复现与冒烟结果

在仓库根目录用 Bash 执行下列命令。非对称模型沿用 [Task 2 的 12 块样例](2026-12-17-task2-spatial3d-threeview.md)，开启六连通校验。正方体用标准输入，圆锥用文件输入。

```bash
set -euo pipefail
work=$(mktemp -d)
node --input-type=module > "$work/asymmetric.json" <<'JS'
const colors = { A: '#ca7051', B: '#63968b', C: '#dba54d', D: '#738ca9', E: '#aa7b88' }
const blocks = [
  [0,0,0,'A'], [0,1,0,'A'], [0,2,0,'D'], [1,0,0,'A'], [2,0,0,'B'],
  [0,0,1,'A'], [2,0,1,'B'], [3,0,1,'C'],
  [0,0,2,'E'], [1,0,2,'E'], [1,1,2,'E'], [2,0,2,'B']
].map(([x,y,z,partId]) => ({ x, y, z, partId, color: colors[partId] }))
console.log(JSON.stringify({ blocks }))
JS
node scripts/spatial-kernel.mjs project --connected --input "$work/asymmetric.json" --out-dir "$work/project"
printf '%s\n' '{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1],"offset":0}}' |
  node scripts/spatial-kernel.mjs section --out-dir "$work/hex"
printf '%s\n' '{"solid":{"type":"cone","radius":1,"height":2},"plane":{"normal":[0,1,2],"offset":0}}' > "$work/cone.json"
node scripts/spatial-kernel.mjs section --input "$work/cone.json" --out-dir "$work/para"
printf 'CLI output %s\n' "$work"
```

### 三视图兼容性

`project` 生成 `projections.json` 和 `{front,left,top}.{color,exam}.svg`。回读确认原模型一致，三视图尺寸、每格部件与深度、三类边数均与 Task 2 基线相符。点号为空格，斜杠分行。

| 视图 | 宽 × 高 | 可见部件 | 深度 | 轮廓 / 台阶 / 分界边数 |
| --- | --- | --- | --- | --- |
| front | 4 × 3 | `D.../AE../EEBC` | `2.../20../0001` | 14 / 3 / 2 |
| left | 3 × 3 | `D../A.E/AAE` | `0../0.1/000` | 14 / 1 / 2 |
| top | 4 × 3 | `DAB./A.BC/EEB.` | `022./2.22/212.` | 18 / 4 / 3 |

### 截面

两个 `section` 目录各有 `section.json`、`section.color.svg`、`section.exam.svg`。两例均返回一个闭合轮廓，`classicExamValid=true`。

| 模型与切法 | 分类 | 顶点 / 直边 / 曲线段 | 实测面积 | 解析面积 |
| --- | --- | --- | ---: | --- |
| 棱长 2 的正方体，过中心且垂直于体对角线 | 六边形，细分为正六边形 | 6 / 6 / 0 | 5.196152422706634 | 3√3 |
| 半径 1、高 2 的圆锥，过原点且平行于母线 | 抛物线弓形 | 2 / 1 / 1 | 1.936491673123723 | √15 / 2 |

附加回读最初用 `10⁻¹²` 比对解析面积，圆锥数值积分的绝对误差约为 `2.0014 × 10⁻¹¹`。按[截面单测](../../scripts/test-spatial-section.mjs)的面积容差 `10⁻⁸` 复核通过。两轮 CLI 输出一致，未改内核或测试。三组输出共 3 份结果 JSON、10 张 SVG。所有 SVG 均通过 XML 解析且包含非空路径，5 张黑白线稿的路径均为黑色描边、无填充，无顶点标记或部件分界线。

## 数据库只读复核

基线取自 16:45:41 的 `/tmp/examsystem-task3/db-before.txt`。构建前和验活后各复制一次主库和 WAL 到 `/dev/shm` 的独立临时目录，比对源文件与副本的 SHA-256。仅对副本以 SQLite `mode=ro`、`PRAGMA query_only=ON` 打开，在同一读事务中执行六次 `COUNT(*)`。读完复核源文件哈希并清理副本。未对生产库执行 SQLite 写入、迁移或 checkpoint。

| 表 | 基线 16:45:41 | 构建前 17:07:04 | 验活后 17:08:43 | 变化 |
| --- | ---: | ---: | ---: | ---: |
| questions | 8987 | 8987 | 8987 | 0 |
| practice_sessions | 404 | 404 | 404 | 0 |
| practice_answers | 5844 | 5844 | 5844 | 0 |
| practice_drafts | 3847 | 3847 | 3847 | 0 |
| mistakes | 1160 | 1160 | 1160 | 0 |
| materials | 414 | 414 | 414 | 0 |

| 生产文件 | 构建前后相同的 SHA-256 |
| --- | --- |
| `data/exam.db` | `84dc4420d07f5985aacc08dd4e2c2a69ab354191d4ca78d22ad91d2494cee149` |
| `data/exam.db-wal` | `5c62f1a6bc503e6c173b304870ef93ad7bcd62995081d33f1e9c1280b99e5383` |

## 回滚预案

以下命令未执行。适用于本次文档提交仍为本地 `main` 顶端、工作树干净且本机依赖可用时。在仓库根目录用 Bash 选择一种方式。默认 `revert` 只撤销 Task 3 功能提交，保留审计记录。临时回到 Task 2 时，将 `mode=revert` 改为 `mode=checkout`，分离检出功能提交的父版本，不移动分支。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
mode=revert
feature=66e05b034c4bb16269ce3fa54f624880dc1a525c
previous=2d0a64ae72f34390bc547d23fba5e56cdf599c1a
release=$(git log -1 --diff-filter=A --format=%H -- docs/ops/2026-12-17-task3-spatial3d-crosssection.md)
test -z "$(git status --porcelain)"
test "$(git branch --show-current)" = main
test "$(git rev-parse HEAD)" = "$release"
test "$(git rev-parse HEAD^)" = "$feature"
test "$(git rev-parse "$feature^")" = "$previous"
case "$mode" in
  revert) git revert --no-edit "$feature" ;;
  checkout) git checkout --detach "$previous" ;;
  *) exit 1 ;;
esac
npm run build
systemctl --user is-active examsystem-web.service examsystem.service
curl --noproxy '*' -fsS http://127.0.0.1:5173/ | cmp - dist/index.html
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
curl --noproxy '*' -fsS http://127.0.0.1:5173/api/health
```

刷新首页，检查「三视图」可用且「截面实验」恢复为「即将上线」。回滚无需改动数据库或重启服务。若使用了临时分离检出，恢复时执行 `git checkout main`、`npm run build`，重复上述 HTTP 验活和 Task 3 浏览器回归。

## GitHub push 补记（盒子 gh）
- 时间（Asia/Shanghai）：2026-12-17 17:13:33 +0800
- 方式：盒子端从 gcp remote fast-forward merge 后，用 OnionLocker gh 凭据 push origin main
- 结果：origin/main == HEAD == 1fb8e5a7ab119ee9acd761cb51db93c664da5d3c
- 无 force-push，无历史改写

