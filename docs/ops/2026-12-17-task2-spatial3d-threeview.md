# Task 2 · 空间工具箱三视图生产发布

2026-12-17，Asia/Shanghai（UTC+8）。16:35:58 完成发布，16:37:31 完成验活后的数据库复核。工作目录为 `/home/russellyuan/ExamSystem`。

**发布结果为通过。** 生产站侧栏「空间工具箱 → 三视图」可用，5173 静态资源和 3001 API 均健康。两个服务均未重启。未执行 seed、导入、迁移或学情写入。

## 审计和发布范围

[Neon 第一轮原始日志](2026-12-17-task2-neon-audit-round1.log) 于 16:34:01 结束，结论为 **VERDICT: PASS**，退出码 0。原始时间戳保留 UTC。归档文件与源文件逐字节一致，SHA-256 为 `a18a9408b4e53e9f074329729f4d859397450a8fdb3c7fee568a55c757724ed1`。

本轮部署沿用[上一轮实现](2026-12-17-task2-spatial3d-threeview-impl-notes.md)，未改动功能。发布前 `main` 为 `6666f3122968e42b011b24671bec5c2510fd0ae3`。代码、依赖锁、审计与本记录同次提交。可用以下命令定位本次发布的完整提交号。

```bash
git log -1 --format=%H --diff-filter=A -- docs/ops/2026-12-17-task2-spatial3d-threeview.md
```

### 架构与坐标

- `src/App.jsx` 按需加载 `src/spatialLab/SpatialLab.jsx`。三视图编辑器提供 7 × 7 × 7 搭建空间、五种部件和四组预设。模型及撤销历史仅驻留页面内存。截面实验、立体拼合、翻滚展开仍禁用。
- Three.js 0.187.0 提供正交相机和 OrbitControls，Canvas 2D 绘制外露面并支持拾取。页面、相机快捷视角与 CLI 共用 `kernel/` 中的视图定义。纯 JavaScript 内核不依赖 DOM，`projectModel` 生成网格和边，`renderSvg` 输出彩色图或黑白线稿。
- 右手系中 +X 向右、+Y 向上、+Z 朝前。视线沿观察者所在轴的反方向。`cells[row][col]` 从左上角开始，逐行向下读。每格只保留最近的可见块，空格为 `null`。

| 视图 | 观察者位置 | 图中向右 | 图中向上 |
| --- | --- | --- | --- |
| 正视 front | +Z | +X | +Y |
| 左视 left | −X | +Z | +Y |
| 俯视 top | +Y | +X | −Z |

相邻格一空一实生成轮廓边 `outline`，深度不同生成台阶边 `step`，同深度不同部件生成分界边 `part`。黑白线稿只保留轮廓和台阶。

## 构建与在线验活

| 上海时间 | 操作 | 结果 |
| --- | --- | --- |
| 16:35:40 前 | `node --test scripts/test-spatial-kernel.mjs`，对空间目录、两个空间脚本和 `src/App.jsx` 运行 ESLint | 内核 10/10 通过，ESLint 通过 |
| 16:35:47–16:35:58 | 仓库根目录执行 `npm run build` | Node 22.24.0、Vite 8.0.9，2,135 个模块，退出码 0。空间分包 140.88 kB，gzip 42.32 kB |
| 16:35:58–16:36:29 | 通过 127.0.0.1 检查 HTTP 和资源内容 | 5173 首页返回 200。5173 代理和 3001 直连的 `/api/health` 均返回 200、`ok=true`。首页、入口、App、空间分包、JSX 运行时及 CSS 与 `dist` 逐字节相同 |
| 16:36:29 | 非对称模型执行 CLI 并回读 | 1 份 JSON 与 6 张 SVG 通过，详见下节 |
| 16:37:10–16:37:22 | Playwright 无头 Chromium 158.0.8127.0 访问 `http://127.0.0.1:5173/` | 桌面 1440 × 1050 与手机触控模拟 390 × 844 均通过。页面异常、控制台错误、HTTP 错误及请求失败均为 0 |

`scripts/build-web.mjs` 先发布静态资源并保留旧哈希，再原子替换 `dist/index.html`。`examsystem-web.service`（5173，PID 45778）运行 `server/prod.js`，每次请求从磁盘读文件，转发 `/api` 到 `examsystem.service`（3001，PID 45777）。发布前后两项服务均为 active/running，PID 未变。

线上加载链路为 `index-CbOiSeFw.js` → `App-D0LdnuO3.js` → `SpatialLab-DbYmCME4.js`。在进入工具箱后才请求空间分包。

| 文件 | SHA-256 |
| --- | --- |
| 发布前首页 | `cfeea5f8156952bcfd8ab53d0162769394156fcbe1e98447d2a9677d1f430f81` |
| 发布后首页 | `141101dd9204b1d6415644bc100c07e22a6d6e2181389e5a934cee3096c7491d` |
| 线上空间分包 | `b5f28e6f5204bb7d0b29e9420fff8bf24d89e463085c626995cd276b0c39da8e` |

### 浏览器验证

使用临时登录会话，从首页点击「空间工具箱 → 三视图」，从「多部件拼装」切到「阶梯塔」，切换黑白线稿、恢复彩色，再撤销和重做。两种视口均检查三张图的实际解码尺寸、XML、非空轮廓路径和填充格数。每张图均与本次发布内核按页面统一画框生成的 SVG 逐字节匹配。下表列出解码后 SVG 的 SHA-256 前 12 位，撤销和重做后对应摘要完全复现。

| 状态 | front | left | top |
| --- | --- | --- | --- |
| 多部件拼装，19 块，彩色 | `5208b977fddb` | `d5ad1e81ce9b` | `83b70ab8d918` |
| 阶梯塔，26 块，彩色 | `3b9060d084a8` | `182fcd423259` | `9a67556c798a` |
| 阶梯塔，26 块，线稿 | `3e56cace7b83` | `4514f3e50bf2` | `01f1c7a74523` |

浏览器仅向本站转发只读请求。桌面和手机模拟各拦截 2 次启动时的 `PUT /api/kv/…` 偏好同步。登录和注销单独调用鉴权接口，结束时复核临时会话已失效。手机验证使用触控模拟，未做真机测试。

Vite 对既有 StudyBoost、Library 大分包给出体积警告。Neon 日志中的全仓 `npm test` 为 57/100，通过项包含空间测试。审计记录的失败涉及既有版面断言、默认 Python 缺依赖及 inotify 上限。本轮重跑了空间测试和相关 ESLint，未重跑全仓测试。

## 内核 CLI 与非对称样例

输入遵循 [model.schema.json](../../src/spatialLab/kernel/model.schema.json)。以下命令用 12 块复现此次验活的几何与部件配色，`--connected` 可额外检查共面六连通。

```bash
work=$(mktemp -d)
node --input-type=module > "$work/asymmetric.json" <<'JS'
const colors = { A: '#ca7051', B: '#63968b', C: '#dba54d', D: '#738ca9', E: '#aa7b88' };
const blocks = [
  [0,0,0,'A'], [0,1,0,'A'], [0,2,0,'D'], [1,0,0,'A'], [2,0,0,'B'],
  [0,0,1,'A'], [2,0,1,'B'], [3,0,1,'C'],
  [0,0,2,'E'], [1,0,2,'E'], [1,1,2,'E'], [2,0,2,'B']
].map(([x,y,z,partId]) => ({ x, y, z, partId, color: colors[partId] }));
console.log(JSON.stringify({ blocks }));
JS
node scripts/spatial-kernel.mjs project --input "$work/asymmetric.json" --out-dir "$work/out"
node scripts/spatial-kernel.mjs project --connected < "$work/asymmetric.json" > "$work/all.json"
```

生产验活执行了 `node scripts/spatial-kernel.mjs project --input /tmp/neon-spatial-audit/asymmetric.json --out-dir /tmp/task2-deploy-kernel-out`。回读 `projections.json` 后比对原模型、三视图尺寸、部件、深度和边数。按 XML 解析 `{front,left,top}.{color,exam}.svg` 六张图，逐条比对路径和网格填色，确认线稿省略分界边。结果与 Neon 手算一致，点号表示空格，斜杠分行。

| 视图 | 宽 × 高 | 可见部件 | 深度 | 轮廓 / 台阶 / 分界边数 |
| --- | --- | --- | --- | --- |
| front | 4 × 3 | `D.../AE../EEBC` | `2.../20../0001` | 14 / 3 / 2 |
| left | 3 × 3 | `D../A.E/AAE` | `0../0.1/000` | 14 / 1 / 2 |
| top | 4 × 3 | `DAB./A.BC/EEB.` | `022./2.22/212.` | 18 / 4 / 3 |

## 数据库只读证明

基线来自 `/tmp/exambot-task2/db-baseline.json`。两次均先对生产主库和 WAL 计算 SHA-256，复制到独立内存临时目录，确认副本与源文件哈希一致。仅对副本使用 SQLite `mode=ro`、`PRAGMA query_only=ON`，在同一事务内执行六次 `COUNT(*)`，随后复核源文件哈希并清理副本。

| 表 | 基线 16:08:27 | 部署前 16:35:12 | 验活后 16:37:31 | 变化 |
| --- | ---: | ---: | ---: | ---: |
| questions | 8987 | 8987 | 8987 | 0 |
| practice_sessions | 404 | 404 | 404 | 0 |
| practice_answers | 5844 | 5844 | 5844 | 0 |
| practice_drafts | 3847 | 3847 | 3847 | 0 |
| mistakes | 1160 | 1160 | 1160 | 0 |
| materials | 414 | 414 | 414 | 0 |

| 生产文件 | 部署前后相同的 SHA-256 |
| --- | --- |
| `data/exam.db` | `84dc4420d07f5985aacc08dd4e2c2a69ab354191d4ca78d22ad91d2494cee149` |
| `data/exam.db-wal` | `5c62f1a6bc503e6c173b304870ef93ad7bcd62995081d33f1e9c1280b99e5383` |

## 回滚到发布前版本

以下为预案，发布时未执行。确认当前仍为本次发布、工作树干净，沿用本机已安装的依赖。分离检出旧提交并重建，仅重启前端，保留 `main` 历史、API 服务与数据库。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
test -z "$(git status --porcelain)"
release=$(git log -1 --format=%H --diff-filter=A -- docs/ops/2026-12-17-task2-spatial3d-threeview.md)
test "$(git rev-parse HEAD)" = "$release"
git checkout --detach 6666f3122968e42b011b24671bec5c2510fd0ae3
npm run build
systemctl --user restart examsystem-web.service
systemctl --user is-active examsystem-web.service
systemctl --user is-active examsystem.service
curl --noproxy '*' --retry 5 --retry-connrefused -fsS http://127.0.0.1:5173/ | cmp - dist/index.html
curl --noproxy '*' -fsS http://127.0.0.1:5173/api/health
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
```

如需重新部署当前主线，确认版本后执行 `git checkout main`、`npm run build`，重复上述前端重启和 HTTP 验活。

## GitHub push 补记（盒子 gh）
- 时间（Asia/Shanghai）：2026-12-17 16:42:40 +0800
- 方式：从 gcp-debian 导出增量 bundle，盒子端用 OnionLocker gh 凭据 fast-forward push origin main
- 结果：origin/main == HEAD == 40b9106f24f918e224cb4cd90762bbbdbc087d95
- 无 force-push，无历史改写

