# 空间工具箱 · 立体拼合实现说明

Task 4，基线 `main@39782f8`。下列时间均为 2026-12-17 的 Asia/Shanghai（UTC+8）。

## 页面操作

从「空间工具箱」进入，默认仍是「三视图」。切到「立体拼合」，下拉选择预设。三个已启用工具切换时各自保留状态。「翻滚展开」继续显示「即将上线」。拼合练习在浏览器本地完成，离开工具箱后释放状态，无服务端接口或学情写入。

| 预设 | 观察重点 |
| --- | --- |
| 3×2×2 · 经典三块 | T 形缺口。点「＋ C」，绕 Z 轴转三次，沿 +Z 平移一格即可手动完成 |
| 3×3×2 · 进阶四块 | 找贯穿三层的长边和顶层转角 |
| L 型 · 转角拼合 | 按实际格集合检查内角，外包盒内也可能越界 |
| 手性 · 镜像陷阱 | 同体积的左右手折链，24 种正旋转均无法重合 |
| 缺口补全 · 缺一块 | A、B 固定，只需调整 C，唯一解 |
| 4×2×2 · 长条互锁 | 三格直条定向，再放转角块 |

- 拖动改变观察方向，滚轮或双指缩放。点画布上的部件或字母按钮选中，点带加号的部件放入。锁形图标表示题设固定块。新加入的部件从原点开始，预摆部件从预设位置开始。
- X、Y、Z 按右手定则每次转 +90°。平移每次一格。「复位」恢复所选部件的起始姿态，「取出」把它退回待放区。「重置拼图」重新载入当前预设和相机。
- 蓝绿色虚线显示目标，红色叉号标出冲突格。状态栏按格统计碰撞、越界和未覆盖。「一键拼合」先尝试保留当前摆放，若无法续拼则只保留题设固定块再求解。镜像题显示无解，保留操作现场。
- 「爆炸拆解」滑杆需要至少两个已放部件。二维面板用固定等轴测视角显示目标、部件原形、当前摆放及完全拆开的示意图，可切换彩色和黑白线稿。拆解只改变显示坐标，不影响判定。

## 内核与数据约定

公共入口为 `src/spatialLab/kernel/index.js`。内核是纯 ESM，在 Node.js 22 和浏览器运行，无 DOM、Canvas 或 Three.js 依赖。沿用右手系，+X 向右，+Y 向上，+Z 向前。原有 `projectModel`、`sectionModel`、`renderSvg` 和 `renderSectionSvg` 调用不变。

### SO(3) 的立方体旋转子群

前两行分别取六个有向单位坐标轴中的一条和与它正交的四条之一，第三行取前两行的叉积。共有 6 × 4 = 24 个正交整数矩阵，行列式恒为 +1。矩阵按行存储，作用于列向量，索引 0 为恒等。页面绕世界轴的旋转左乘现有姿态。镜像预设只在构造目标时使用关于 `x+z=1` 的对称点，求解和手动操作均只接受旋转群中的索引。

| 导出 | 约定 |
| --- | --- |
| `CUBE_ROTATIONS`、`applyRotation(cell, rotationIndex)` | 24 个只读矩阵，按全局索引旋转单格 |
| `quarterTurn(rotationIndex, axis)` | `axis` 取 `'X'`、`'Y'`、`'Z'`，返回新索引 |
| `normalizePiece(cells)` | 各轴减最小值，按 x、y、z 数值顺序排序，不改输入 |
| `uniqueOrientations(cells)` | 旋转、归一化并按坐标序列去重，返回 `{ rotationIndex, voxels }[]`，索引仍属于全局旋转群 |
| `validatePlacement({ target, pieces, fixed, placements })` | 返回 `occupied`、`collisions`、`outOfBounds`、`uncovered`、`perPiece` 和 `complete` |
| `solveAssembly({ target, pieces, fixed, maxSolutions })` | 返回完整的摆放数组列表，每组包含固定块，可直接传回校验器 |
| `assembleModel(puzzle)` | 生成求解或验证报告，含体积、方向数、解、摆放及逐格校验 |
| `assemblyBlocks(perPiece, amount)` | 将校验结果转为显示体素，`amount` 从 0 到 1 |
| `assemblyViews(report)`、`renderAssemblySvg(blocks, mode)` | 获取各视图的体素列表，再生成 `color` 或 `exam` SVG 字符串 |

`target` 和每块的 `voxels` 都是非空、无重复的整数 `{x,y,z}` 数组。每个部件有唯一的非空字符串 `id`，可选 `#RRGGBB` 格式的 `color`。摆放为 `{pieceId, rotationIndex, offset:[ox,oy,oz]}`。先旋转再归一化，最后加整数偏移，所以偏移指定旋转后外包盒的最小角。目标保持原坐标。`fixed` 默认为空数组，校验时可只给可动部件，也可传回包含相同固定块的完整解。

占用、冲突和越界按坐标去重。越界相对目标体素集计算，包含孔洞。`perPiece[].cells` 保留每块变换后的所有格。所有部件各用一次，且无冲突、越界或漏格才完成。

### 搜索与绘制

先检查总体积和固定块。每个剩余部件的每个去重方向选一个真实体素，对齐每个待填格，排除伸出目标或挤占固定块的摆法。精确覆盖矩阵的列是待填格和未用部件，行是合法摆法。用 BigInt 位集检查冲突，每步优先选择剩余候选最少的列，再回溯。

`maxSolutions` 默认为 2，必须是正整数。解按部件编号和格位置区分，同一块的等价方向只算一次。不同编号同形块互换、目标整体对称下的不同摆法分别计数。`reachedLimit=true` 时 `solutionCount` 仅为已找到的数量。判唯一性应将上限设为至少 2。该搜索适合小型考试拼合题，解数上限不能消除无解时的组合搜索成本。

画布复用 Three.js 正交相机与 OrbitControls，由 Canvas 2D 绘制。画布与 SVG 共用朝向观察者的外露面、共面边判定及拆解位移。位移沿各部件质心相对整体质心的方向，同心时按部件顺序分开。SVG 从左上前方观察，彩色图保留计格细线，黑白图去掉同一部件内的共面格线，保留轮廓、折边和部件分界。无摆放时拼合图、拆解图只显示虚线目标。

## Node.js 与 CLI

```js
import { ASSEMBLY_PRESETS } from './src/spatialLab/assemblyPresets.js';
import { assembleModel, assemblyViews, renderAssemblySvg } from './src/spatialLab/kernel/index.js';

const report = assembleModel({ ...ASSEMBLY_PRESETS[0], maxSolutions: 2 });
const svg = renderAssemblySvg(assemblyViews(report).assembled, 'exam');
```

输入示例可直接保存为 JSON。

```json
{
  "target": [{"x":0,"y":0,"z":0},{"x":0,"y":1,"z":0}],
  "pieces": [{"id":"A","voxels":[{"x":0,"y":0,"z":0},{"x":1,"y":0,"z":0}]}],
  "fixed": [],
  "mode": "solve",
  "maxSolutions": 2
}
```

- `solve` 为默认模式，按 `fixed` 求解，`placements` 输出第一组解，无解时只保留固定块。`pieceStats` 包含各块的 `volume` 和 `orientationCount`。
- `validate` 和 `render` 必须提供 `placements`，按给定摆放校验并出图，跳过搜索。`solutions` 与 `solutionCount` 为 `null`。完整解的 `solvable` 为 `true`，其余为 `null`，表示尚未判定可解性。
- 省略 `--input` 或传 `-` 读取标准输入。省略 `--out-dir` 时输出 JSON，`svg` 字段包含各视图的两种字符串。传输出目录时写 `assembly.json`，以及 `target`、`piece-A` 等各部件、`assembled`、`exploded` 对应的 `.color.svg` 和 `.exam.svg`。文件名中的特殊字符按 URI 组件编码。非法输入写 stderr 并以 1 退出。

```bash
work=$(mktemp -d)
node --input-type=module -e "import {ASSEMBLY_PRESETS as p} from './src/spatialLab/assemblyPresets.js'; console.log(JSON.stringify(p[0]))" > "$work/classic.json"
node scripts/spatial-kernel.mjs assembly --input "$work/classic.json" --out-dir "$work/classic"
node --input-type=module -e "import {ASSEMBLY_PRESETS as p} from './src/spatialLab/assemblyPresets.js'; console.log(JSON.stringify(p[3]))" |
  node scripts/spatial-kernel.mjs assembly --input - --out-dir "$work/mirror"
node --input-type=module -e "import {PRESETS} from './src/spatialLab/editor.js'; console.log(JSON.stringify(PRESETS[0]))" |
  node scripts/spatial-kernel.mjs project --connected --out-dir "$work/project"
printf '%s\n' '{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1],"offset":0}}' |
  node scripts/spatial-kernel.mjs section --out-dir "$work/section"
```

## 变更文件

| 文件 | 内容 |
| --- | --- |
| `src/App.jsx`、`src/spatialLab/SpatialLab.jsx` | 页头和模块入口 |
| `src/spatialLab/Assembly.jsx`、`src/spatialLab/assemblyPresets.js` | 操作、二维面板、六个预设 |
| `src/spatialLab/AssemblyCanvas.jsx`、`src/spatialLab/drawAssembly.js` | 相机、拾取、虚影、状态与错误标记 |
| `src/spatialLab/editor.js`、`src/spatialLab/kernel/parts.js` | 共用原 PARTS 色板，保留编辑器导出 |
| `src/spatialLab/kernel/index.js`、`rotations.js`、`assembly.js`、`assemblySvg.js` | 公共导出、正旋转、摆放校验、求解、绘图 |
| `scripts/spatial-kernel.mjs`、`scripts/test-spatial-assembly.mjs` | CLI 与单元测试 |
| `scripts/spatial-browser.mjs`、`scripts/e2e-spatial-section.mjs`、`scripts/e2e-spatial-assembly.mjs` | 提取公共浏览器夹具，更新入口断言，保留截面专项回归并新增拼合回归 |
| `docs/ops/2026-12-17-task4-spatial3d-assembly-impl-notes.md` | 本实现说明 |

## 本机复验

| 上海时间 | 验证 | 结果 |
| --- | --- | --- |
| 20:44、20:54:31 | SQLite 只读六表统计，主库与 WAL 的 SHA-256 | 两次计数及两个文件的哈希均相同 |
| 20:53:43–20:53:51 | `npm run build` | 2,153 个模块，SpatialLab 188.77 kB，gzip 58.17 kB。Vite 提示已有 StudyBoost 和 Library 分包超过 500 kB |
| 20:53:54–20:53:55 | 三个 CLI 子命令 | 三视图 4×3、3×3、4×3。正方体截面为正六边形，面积约 5.19615。经典题达到 2 解上限，镜像题 0 解。共 28 张 SVG 通过 XML 解析 |
| 20:53:59–20:54:20 | 分开与合并运行单测、ESLint | 三视图 10/10，截面 13/13，拼合 15/15，合计 38/38。ESLint 通过 |
| 20:53:51–20:54:35 | Playwright，Chromium 158.0.8127.0 | 两套脚本分别通过桌面 1440×1050 与触控模拟 390×844。页面异常、控制台错误、HTTP 错误与请求失败均为 0 |

CLI 本机输出位于 `/tmp/spatial-task4/cli/`，其中 `classic/assembly.json` 和 `mirror/assembly.json` 分别对应可解与无解示例。单测使用 Python 3 标准库 ElementTree 解析 SVG。数据库计数通过 SQLite `mode=ro` 和 `PRAGMA query_only=ON` 读取。questions 8987，practice_sessions 404，practice_answers 5844，practice_drafts 3847，mistakes 1160，materials 414。

```bash
node --test scripts/test-spatial-*.mjs
node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs
npm run build
node scripts/e2e-spatial-assembly.mjs
node scripts/e2e-spatial-section.mjs
```

复用机器已有的独立 Playwright 环境，可用 `PW_MODULE` 指定 playwright-core 路径，用 `PLAYWRIGHT_BROWSERS_PATH` 或 `CHROMIUM_PATH` 指定 Chromium，按需设置 `SPATIAL_SCREENSHOTS`。两个脚本都读取 `http://127.0.0.1:5173/` 并对照 `dist/index.html`。所有 API 由浏览器本地夹具应答，未测试生产鉴权或真机。拼合脚本从侧栏进入，核对三视图、截面、手动补全、碰撞和越界、固定块、镜像无解、六题求解、相机、滑杆、状态保留及页面与内核的 SVG 一致性。截面脚本另覆盖 8 种立体和 15 个切法。按本期范围只运行空间相关测试，未改动全仓测试入口。
