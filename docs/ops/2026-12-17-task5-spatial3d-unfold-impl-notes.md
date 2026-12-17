# 空间工具箱 · 翻滚展开实现说明

Task 5，基线 `main@7942795`。以下时间均为 2026-12-17，Asia/Shanghai（UTC+8）。

## 入口与操作

从「空间工具箱」进入，默认仍显示「三视图」。三视图、截面实验、立体拼合和翻滚展开均可切换，保留各工具的现场。所有操作在浏览器内完成，不请求业务 API，不保存学情。

- **折拆纸盒**提供 11 种展开图和综合图案、箭头辨向、黑白分区、字母标记、数字骰子五套预设。初始进度 35%，拖动滑杆可在 0% 到 100% 之间观察，也可点「折叠」「暂停」「展开」。拖动模型改变观察方向，滚轮或双指缩放，点面或 A–F 按钮编辑图案和旋转。
- 点相对面按钮同时突出两面，再点取消。从公共边选择器选一条棱，红线指示两条纸边，折好后重合。方向以展开图为准。彩色图解同步显示高亮，黑白线稿只保留图案与边线。相机只改变画布视角，右侧始终显示同一展开图与标准等轴测视图，便于对照。
- **六面体翻滚**沿用当前纸盒。屏幕方向键和键盘方向键均可逐格滚动，支持撤销、重置，实时显示格点、顶面、底面和前面。翻滚方向固定在世界网格，转动观察相机不改变按键含义。离开该模式或切到其他工具后停止监听键盘。切换图纸、预设或编辑图案后会清空翻滚历史。
- 路径图中 0 是起点。重复经过同一格会列出步号，超过三次简写为首末步号。下方记录保留每步的方向和顶面。

## 平面与折叠

纸面用整数格，x 向右，y 向下。下表按行书写，斜线换行，点为空格。平移、旋转和翻转后的平面轮廓仅留一个代表。该去重只用于核对无标记格形。带图案的立体匹配严格禁止镜像。

| netId | 格形 | 固定正面 | 相对面 |
| --- | --- | --- | --- |
| 1-4-1-a | `.A/BCDE/.F` | C | AF、BD、CE |
| 1-4-1-b | `.A/BCDE/..F` | C | AF、BD、CE |
| 1-4-1-c | `A/BCDE/F` | B | AF、BD、CE |
| 1-4-1-d | `A/BCDE/.F` | C | AF、BD、CE |
| 1-4-1-e | `A/BCDE/..F` | D | AF、BD、CE |
| 1-4-1-f | `A/BCDE/...F` | B | AF、BD、CE |
| 2-3-1-a | `AB/.CDE/.F` | C | AD、BF、CE |
| 2-3-1-b | `AB/.CDE/..F` | D | AD、BF、CE |
| 2-3-1-c | `AB/.CDE/...F` | B | AD、BF、CE |
| 2-2-2-a | `AB/.CD/..EF` | B | AD、BE、CF |
| 3-3-a | `ABC/..DEF` | B | AC、BE、DF |

1. 检查六格、整数坐标、位置与编号唯一。取四邻居最多的格为固定正面，同度取输入靠前者。沿四邻接广度遍历，拒绝不连通、环路姿态冲突及两个面具有同一外法向的情形。单测从一格逐步生长，独立生成全部 35 种自由六连方，校验通过的 11 种恰好对应上表。
2. 世界坐标沿用右手系，+X 向右、+Y 向上、+Z 向前。正面的 u、v 分别为 +X、+Y，外法向 n = u × v = +Z。向右跨格得到 (−n, v, u)，向上跨格得到 (u, −n, v)，向左、下用对应逆旋转。满折时每个面中心为 n/2。全程保持图案朝外，纸背留白。
3. 两法向点积为 −1 的面相对，为 0 的面相邻。相邻面 B 的法向等于 A 的 v、u、−v 或 −u 时，分别对应 A 的上、右、下、左边。交换 A、B 即得另一条边。两面都从左上角顺时针沿边走，公共边起点与另一边终点相接，可据此核对八个公共点。
4. 画布沿内核生成的五条铰链按父子顺序累乘 Three.js Matrix4。对格差 (dx, dy)，从父面中心平移 (dx/2, −dy/2, 0)，绕局部 (dy, dx, 0) 轴旋转进度 × 90°，再在新坐标系做一次同样的平移。正交相机和 OrbitControls 控制视角，Canvas 2D 按投影的两条纹理轴绘图。投影重叠时用空间分离轴排出前后顺序，逆绘制顺序拾取。单测覆盖 3-3 型在 90% 时两端面角落的遮挡。

## 视图匹配与翻滚

`CUBE_ROTATIONS` 是行列式为 +1 的 24 个整数矩阵，按行存储，左乘列向量，索引 0 为恒等。匹配时对候选的上、前、右三个方位同时应用同一姿态。用旋转后的纸面 v 与该方位的标准 v、u、−v、−u 比较，依次得到顺时针 0、1、2、3 个直角，再加图案初始旋转并模 4。顶面标准向上指 −Z，前面和右面标准向上指 +Y。

候选每面提供 `face` 或 `patternId` 以及绝对 `rotation`。同时给两个编号时必须都一致。图案编号默认等于面编号，重复编号时枚举所有可能面。匹配成功返回 `{match:true, reason:null, rotationIndex}`，失败返回 `{match:false, reason}`。

| reason | 判据 |
| --- | --- |
| MISMATCHED_ADJACENCY | 缺面、未知编号或不能取得三个不同面 |
| OPPOSITE_FACES_ADJACENT | 能取三个不同面，但总含相对面 |
| INSIDE_OUT_OR_MIRROR | 存在三面互邻的组合，但 24 个正旋转都不能实现所给顺序 |
| WRONG_FACE_ORIENTATION | 顺序可实现，图案方向不全相符 |

出题时对四个候选分别调用 `matchCubeView`，检查恰好一项匹配。匹配器严格比较给定编号与四分之一转数。视觉上相同的图案应共用编号，并单独排除圆点任意旋转、对角线转 180° 等肉眼无法区分的干扰项。

| 移动 | 网格增量 (gx, gz) | 左乘世界旋转 |
| --- | --- | --- |
| up | (0, −1) | X 轴 −90° |
| down | (0, 1) | X 轴 +90° |
| left | (−1, 0) | Z 轴 +90° |
| right | (1, 0) | Z 轴 −90° |

翻滚动画绕接地棱转动，每步从整数姿态重新插值。直行四步恢复初始姿态，位置前进四格。右、下、左、上形成闭环，终点仍为 (0,0)，累积旋转（holonomy）为 `[[0,0,1],[-1,0,0],[0,-1,0]]`，等价于绕体对角线旋转 120°。依次走三圈恢复初姿。以 1-4-1-a 为例，起点与每次落地的顶面依次为 A、B、E、A、B。

## 公共 API

从 `src/spatialLab/kernel/index.js` 导入。内核使用纯 ESM，无 DOM、Canvas 或 Three.js 依赖。三视图、截面和拼合的原有导出保留。

| 导出 | 输入与输出 |
| --- | --- |
| `STANDARD_NETS`、`PATTERN_TYPES` | 展开图列表，每项含 id、group、cells。另有受支持图案名列表 |
| `validateNet(cells)` | 格子为 `{x,y,id?}`，省略 id 按输入顺序分配 A–F。返回 `{valid,reason}` |
| `foldNet(cells, patterns?)` | 返回 valid、root、faces、hinges。每面含 id、x、y、u、v、normal、pattern。非法展开图抛出含原因码的错误 |
| `oppositePairs(cube)`、`sharedEdges(cube)` | 三组面编号对和十二组 `{a,edgeA,b,edgeB}`。边名取 top、right、bottom、left |
| `cubeView(cube, rotationIndex=0)`、`matchCubeView(cube, candidate)` | 生成或检查 top、front、right 三面视图 |
| `rollCube(cube, moves, rotationIndex=0)` | 接受折叠结果，或按 top、bottom、front、back、left、right 给出的六组 `{face,rotation,patternId?}`。轨迹从第 0 步开始，每步含 move、gx、gz、rotationIndex、matrix、faces 及 top、bottom、front 面编号。把上一步 faces 作为新初态时位置和矩阵从原点与恒等重新计 |
| `unfoldModel(spec)` | 汇总折叠结果、相对面、公共边、标准 view。给出 candidateView 时增加 match，给出 rollMoves 时增加 rollTrace |
| `renderNetSvg(cube, mode)`、`renderCubeSvg(cube, mode)`、`renderRollSvg(trace, mode)` | 分别返回展开、等轴测、路径 SVG 字符串。绘图模式为 color（默认）或 exam |
| `renderUnfoldSvg(report, mode)` | 返回 net、cube，以及有轨迹时的 roll。立体图从 (+1,+1,+1) 观察，用 u 和 −v 的投影作为 SVG 变换的两列。图案路径与画布共用 |

`spec` 中 netId 和 cells 二选一。mode 默认 fold，也支持 render、match 和 roll。match 需要 candidateView，roll 需要 rollMoves。patterns 按面编号给出，未配置面默认显示字母。每个图案可给 id、type、rotation，旋转默认为 0。支持 arrow、diagonal、half-black、corner-triangle、L-mark、dot、letter 和 number。字母或数字可用 value 指定单个拉丁字母或一位数字。

```js
import { unfoldModel, matchCubeView } from './src/spatialLab/kernel/index.js';

const cube = unfoldModel({ netId: '1-4-1-a', patterns: { A: { type: 'arrow' } } });
const { top, front, right } = cube.view;
const candidates = [
  cube.view,
  { top: { ...top, rotation: 1 }, front, right },
  { top, front, right: { face: 'F', rotation: 0 } },
  { top, front: right, right: front },
];
const results = candidates.map((view) => matchCubeView(cube, view));
console.log(results.filter((r) => r.match).length); // 1
```

## CLI 示例

省略 `--input` 或传 `-` 从标准输入读取。省略 `--out-dir` 时输出 JSON，内含 svg。传入目录后写入 `unfold.json` 和 `net`、`cube`、可选 `roll` 各自的 `.color.svg` 与 `.exam.svg`。非法输入在 stderr 报错并以 1 退出。候选不匹配仍正常生成报告。

```bash
out=$(mktemp -d)
cat > "$out/fold.json" <<'JSON'
{"mode":"fold","netId":"1-4-1-a","patterns":{"A":{"type":"arrow","rotation":0},"B":{"type":"diagonal","rotation":1},"C":{"type":"half-black","rotation":1},"D":{"type":"corner-triangle"},"E":{"type":"L-mark"},"F":{"type":"dot"}}}
JSON
node scripts/spatial-kernel.mjs unfold --input "$out/fold.json" --out-dir "$out/fold"
node scripts/spatial-kernel.mjs unfold --input - --out-dir "$out/reject" <<'JSON'
{"mode":"match","netId":"1-4-1-a","patterns":{"A":{"type":"arrow","rotation":0}},"candidateView":{"top":{"face":"A","rotation":1},"front":{"face":"C","rotation":0},"right":{"face":"D","rotation":0}}}
JSON
node scripts/spatial-kernel.mjs unfold --out-dir "$out/roll" <<'JSON'
{"mode":"roll","netId":"1-4-1-a","rollMoves":["right","down","left","up"]}
JSON
```

## 文件清单

| 文件 | 改动 |
| --- | --- |
| `src/App.jsx`、`src/spatialLab/SpatialLab.jsx` | 更新入口简介，启用第四个工具，传递工具可见状态 |
| `src/spatialLab/kernel/index.js` | 追加公共导出 |
| `src/spatialLab/kernel/nets.js` | 11 种格形、校验、面坐标系、相对面与公共边 |
| `src/spatialLab/kernel/unfold.js` | 视图、匹配、翻滚与报告 |
| `src/spatialLab/kernel/unfoldSvg.js` | 共享图案和两种配色的三类 SVG |
| `src/spatialLab/Unfold.jsx`、`src/spatialLab/unfoldPresets.js` | 两个子模式、图案预设、编辑与图解 |
| `src/spatialLab/UnfoldCanvas.jsx`、`src/spatialLab/drawUnfold.js` | 相机、触控拾取、铰链与滚动动画、遮挡与网格 |
| `scripts/spatial-kernel.mjs` | 加入 unfold，复用既有 stdin、文件和输出目录逻辑 |
| `scripts/test-spatial-unfold.mjs` | 新增 15 项单测 |
| `scripts/spatial-browser.mjs`、`scripts/e2e-spatial-unfold.mjs` | 入口断言改为第四项可用，新增双端验收 |
| `docs/ops/2026-12-17-task5-spatial3d-unfold-impl-notes.md` | 本实现说明 |

## 验证

```bash
node --test scripts/test-spatial-*.mjs
node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs
npm run build
node scripts/e2e-spatial-unfold.mjs
node scripts/e2e-spatial-section.mjs
node scripts/e2e-spatial-assembly.mjs
```

| 上海时间 | 验证 | 结果 |
| --- | --- | --- |
| 21:13、21:25:28 | SQLite 只读计数和主库、WAL 的 SHA-256 | 两次计数和两个文件的哈希均一致 |
| 21:23:37–21:23:45 | ESLint | 通过，含 App、整个 spatialLab 和全部空间脚本 |
| 21:23:49–21:24:01 | 生产构建 | 通过。2,160 个模块，SpatialLab 219.31 kB，gzip 68.28 kB。StudyBoost 和 Library 仍有超过 500 kB 的分包提示 |
| 21:24:04–21:24:09 | 四个 CLI 子命令 | 三视图尺寸 4×3、3×3、4×3，正六边形截面面积约 5.19615，拼合找到 2 解。折叠、单面错转拒绝及翻滚闭环符合预期。34 张 SVG 均通过 ElementTree 解析 |
| 21:24:10–21:24:27 | 空间单测，合并与分开执行 | 三视图 10/10，截面 13/13，立体拼合 15/15，翻滚展开 15/15，合计 53/53 |
| 21:24:01–21:24:43 | 翻滚展开 Playwright | 11 种格形、五套图案、滑杆、双向动画、相机、点选面、相对面与公共边、编辑、双模式 SVG、四方向翻滚、键盘、撤销与重置通过 |
| 21:24:43–21:25:20 | 截面与拼合 Playwright 回归 | 三视图、8 种立体、15 个切法、6 个拼合预设、镜像无解、拆解与求解通过 |

Chromium 158.0.8127.0 在 1440×1050 桌面和 390×844 触控模拟下各运行三套脚本，页面异常、控制台错误、HTTP 错误和请求失败均为 0。脚本从 `http://127.0.0.1:5173/` 加载生产静态资源，校对 `dist/index.html`，API 全部由浏览器本地夹具应答。未使用真机或生产鉴权。可通过 `PW_MODULE` 指向现有 Playwright，通过 `PLAYWRIGHT_BROWSERS_PATH` 或 `CHROMIUM_PATH` 设置 Chromium，通过 `SPATIAL_SCREENSHOTS` 指定截图目录。未接入全仓 npm test。

本机 CLI 结果保存在 `/tmp/spatial-task5/cli/` 下的 project、section、assembly、fold、reject、roll 目录。后三个目录各有 `unfold.json` 和配套 SVG。reject 的诊断为 `WRONG_FACE_ORIENTATION`。

验证数据库使用 SQLite `mode=ro` 和 `PRAGMA query_only=ON`。questions 8987，practice_sessions 404，practice_answers 5844，practice_drafts 3847，mistakes 1160，materials 414。
