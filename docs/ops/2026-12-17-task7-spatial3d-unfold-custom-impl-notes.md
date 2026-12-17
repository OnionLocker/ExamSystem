# EXA-8 · 翻滚展开自由编辑与单面旋转

Task 7，基线 `main@d11b363`。入口为「空间工具箱 → 翻滚展开 → 折拆纸盒」。编辑状态仅在当前页面内保留。

## 操作和实现

- `src/spatialLab/Unfold.jsx`、`NetGrid.jsx` 在「标准展开图」中增加「自由编辑 / 自定义」。6×6 网格沿用当前模板，先点 A–F，再点空格移动、点另一面交换或点原面取消。「还原布局」恢复进入时的格形，保留图案。移动或交换时停止动画，进度回到 0%。
- 每次改动都校验六格、四邻接、铰链和外法向。有效时显示标准图名，按实际格子及面号折叠、翻滚。无效时给出中文原因和调整提示，禁用折叠、滑杆和翻滚，保留网格与平面图案编辑，跳过 `foldNet`。
- `kernel/unfoldSvg.js` 的 `netLayout` 同时提供平面 SVG 和选面按钮的位置。点「展开对照」中的面后，可就地顺、逆时针转 90°。`unfoldPresets.js` 的 `rotatePattern` 只改指定面的四分之一转数，左右编辑器、平面图、折叠效果和画布共用同一图案状态。旋转保留折叠进度，网格移动的起点单独记录。

## 内核和命令行

`src/spatialLab/kernel/nets.js` 实现 `classifyNet(cells)`，由 `index.js` 导出。保留 `validateNet` 原接口。有效返回 `{valid:true,reason:null,netId,group}`，无效返回 `{valid:false,reason,chineseReason}`。只对无标记平面轮廓按平移、旋转和反射归类。三维沿用 +X 向右、+Y 向上、+Z 向前与 24 个行列式为 +1 的 `CUBE_ROTATIONS`。

`kernel/unfold.js` 和 `scripts/spatial-kernel.mjs` 增加 `unfold` 的 `classify` 模式，只输出带 mode 的 JSON，可选 `--out-dir` 写入 `unfold.json`。下例识别为 `1-4-1-b`。

```bash
node scripts/spatial-kernel.mjs unfold <<'JSON'
{"mode":"classify","cells":[{"x":1,"y":0},{"x":0,"y":1},{"x":1,"y":1},{"x":2,"y":1},{"x":3,"y":1},{"x":2,"y":2}]}
JSON
```

## 验证

```bash
node --test scripts/test-spatial-kernel.mjs scripts/test-spatial-section.mjs scripts/test-spatial-assembly.mjs scripts/test-spatial-unfold.mjs
node_modules/.bin/eslint src/spatialLab/{Unfold.jsx,NetGrid.jsx,unfoldPresets.js,kernel/{index,nets,unfold,unfoldSvg}.js} scripts/{spatial-kernel,test-spatial-unfold,e2e-spatial-unfold}.mjs
npm run build
source /tmp/examsystem-task7/browser.env
node scripts/e2e-spatial-unfold.mjs
node scripts/e2e-spatial-section.mjs
node scripts/e2e-spatial-assembly.mjs
curl --noproxy '*' -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5173/
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
```

- 空间单测 56/56 通过。`scripts/test-spatial-unfold.mjs` 覆盖 11 种格形的八种平面对称、换面与乱序、无效原因、单面双向旋转和 CLI。改动的 10 个 JS、JSX、MJS 文件均通过 ESLint。
- 生产构建通过。5173 返回 200，入口 HTML 和 `assets/SpatialLab-B2oASlhP.js` 与 `dist` 逐字节一致，3001 返回 `ok: true`。无服务重启。Vite 提示插件耗时及已有的 StudyBoost、Library 大分包。
- Chromium 158.0.8127.0 在 1440×1050 桌面和 390×844 触控模拟上通过三套 Playwright，每套退出码均为 0。页面、控制台、HTTP 和请求失败计数均为 0。此前有测试进程收到终止信号，已完整重跑。浏览器读取 5173 实际静态资源，业务 API 全由本地夹具拦截。
- `scripts/e2e-spatial-unfold.mjs` 保留原回归，新增按 SVG 格心逐面点选、动画中移面、断开与铰链冲突及重叠提示、修复、换面、归类、自定义折叠与翻滚、旋转前后 SVG 和画布像素对比。另跑截面、拼合，均覆盖三视图。

## 数据库只读核验

2026-12-17 UTC，工作前 15:25:11，最终构建和双端回归后 15:35:29。直接读取原文件计算哈希，SQLite 仅以 `mode=ro` 对临时目录内的主库与 WAL 副本计数。未向原库发起写操作或执行检查点。

| 表 | 前 | 后 |
| --- | ---: | ---: |
| `questions` | 9002 | 9002 |
| `practice_sessions` | 416 | 416 |
| `practice_answers` | 5844 | 5844 |
| `practice_drafts` | 3847 | 3847 |
| `mistakes` | 1160 | 1160 |
| `materials` | 416 | 416 |

| 文件 | 前后字节数 | 工作前 SHA-256 | 验收后 SHA-256 |
| --- | ---: | --- | --- |
| `exam.db` | 48173056 | `88a71aadfb75f8a78f942597b501ec184b2b8f0aa4ebb2d28bbf8baa1dc4f19f` | `88a71aadfb75f8a78f942597b501ec184b2b8f0aa4ebb2d28bbf8baa1dc4f19f` |
| `exam.db-wal` | 4120032 | `90103e2ccc1503cc8af0c1265548f50a629afde1e0b6cbba74f3c13676584524` | `a9db1d49813662b549c649e220ab9159b8edd8042bba23d68c31fc4fd5b8ad8d` |
| `exam.db-shm` | 32768 | `546492d0e9597ddf051623ce9ec0526d8f38650f94819f4a7e85eafbc0fbba9b` | `10acb4d58d112c2ee84b17ad01e2512234ba55ac86864042b428b4911b3488b7` |

主库哈希与六表行数一致。WAL 和 SHM 哈希发生变化，两者修改时间为 15:31:59 UTC，早于 15:32:38 的健康检查。未确定变化来源，不能据此认定全部数据内容未变。原始记录与差异保存在 `/tmp/examsystem-task7/` 的 `db-before.txt`、`db-after.txt` 和 `db.diff`。
