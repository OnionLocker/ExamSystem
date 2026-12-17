# 空间工具箱 · 截面实验实现说明

2026-12-17 · Task 3 · 时间均为 Asia/Shanghai（UTC+8）

## 入口与操作

进入「空间工具箱」后默认打开「三视图」。点「截面实验」，选择立体或从「经典切法」下拉框中选一项。预设覆盖正方体正六边形、梯形、五边形、切角三角形，圆锥三类圆锥曲线和过锥顶截面等共 15 种切法。

- 拖动旋转，滚轮或双指缩放。相机工具依次为正对截面、缩小、放大、重置。绿色虚线框表示截平面，深绿色描出交线。打开「剖开查看内部」后保留法向负侧，若转到背面可以用「正对截面」查看切口。
- 「水平切」「正面切」「侧面切」分别过原点，法向为 +Y、+Z、−X。倾角表示截平面与水平面的夹角。拖动偏移量沿单位法向平移。切换立体载入该立体的第一种预设。临界角仅在显示时舍入，复现平行母线等切法可重新选预设。
- 二维图等比例适应画框，面积以实体尺寸的平方单位给出。相机旋转、缩放和剖开不会改变二维图。窄屏把结果移到画布和滑杆之间。
- 两个已启用的模块在同一工具箱内切换时保留编辑历史和相机。离开工具箱后状态释放。立体拼合、翻滚展开仍禁用。截面不读写服务端、题库或学情。本期只截下表八种凸实体，积木模型沿用三视图投影。

## 内核与数据约定

从 `src/spatialLab/kernel/index.js` 导入 `sectionModel`、`planeFromPoints`、`pointOnPlane` 和 `renderSectionSvg`。内核为纯 ESM，命令行及浏览器共用，不依赖 DOM、Canvas 或 Three.js。`projectModel`、`VIEWS`、`renderSvg` 的调用和返回值保持不变。

沿用右手系，+X 向右，+Y 向上，+Z 朝前。上下底在 `y = ±height/2`，底面中心在 Y 轴上。锥顶在上方。正四面体与正三棱柱的一个底面顶点位于底面中心的 +Z 方向。

| solid.type | 输入尺寸及默认值 |
| --- | --- |
| cube | 棱长 `size = 2` |
| cuboid | 必填 `size = [x长, y高, z深]` |
| triangularPrism | 正三角形底边 `size = 2`，`height = 2` |
| tetrahedron | 棱长 `size = 2`，高由棱长乘 √(2/3) 得出 |
| squarePyramid | 正方形底边 `size = 2`，`height = 2` |
| cylinder、cone | `radius = 1`，`height = 2` |
| frustum | `radiusTop = 0.5`，`radiusBottom = 1`，`height = 2` |

尺寸必须为正数。页面每个立体的具体尺寸由 `sectionPresets.js` 指定。平面可按以下三种方式之一输入。

- `{ normal: [nx, ny, nz], offset: d }` 将非零法向归一化为 n，方程为 n·P = d。d 是有符号距离，默认 0，和法向量长度无关。
- `{ yaw, pitch, offset: d }` 使用度数。方位角 yaw 从 +Z 转向 +X，法向仰角 pitch 从水平向 +Y 抬起。n = (sin yaw cos pitch, sin pitch, cos yaw cos pitch)。界面倾角为 90° − pitch。
- `{ points: [A, B, C] }` 等价于 `planeFromPoints(A, B, C)`，按 (B−A) × (C−A) 定向，d = n·A。拒绝共线和重复点。

局部原点 O = dn。当 q = hypot(nx, nz) 非零时，u = (nz, 0, −nx)/q，否则 u = +X。v = n × u，满足 u × v = n。从法向正侧看，u 向右，v 向上。`pointOnPlane(basis, [s,t])` 还原 O + su + tv。SVG 只在绘制时翻转纵轴。

```js
import { sectionModel, renderSectionSvg } from './src/spatialLab/kernel/index.js';

const result = sectionModel({
  solid: { type: 'cube', size: 2 },
  plane: { normal: [1, 1, 1], offset: 0 },
});
const color = renderSectionSvg(result, 'color');
const exam = renderSectionSvg(result, 'exam');
```

结果包含输入实体 `solid`、归一化的 `plane`、`basis = { origin, u, v }` 和 `contours`。非空时只有一圈逆时针二维点，隐式闭合，首点不重复。`classification` 给出基本类型，`detail` 细分正六边形、等腰梯形、正方形等，`hint` 给出判断提示。

- `metrics` 返回 `area`、`bounds = [[sMin,sMax],[tMin,tMax]]`、`vertexCount`、`edgeCount`（直边数）、`curveCount`。曲线采样点不算顶点。单底截短有一弧一弦、两个端点，两底截短有两弧两弦、四个端点。
- `classicExamValid` 表示有正面积且真正切入实体内部。与整面重合时保留轮廓并标为 false。点、线、相离统一返回空截面、空轮廓、空边界值 null 和零面积。

## 算法与渲染

多面体逐棱求交，合并相邻面共享的点，投到局部平面后按绕中心的极角排序。用三角形有向面积求和，按边长、平行性与夹角细分形状。凸多面体每个面最多给出一条截边，正方体不能截出七边形。

旋转体在高度 y 处的半径 r(y) 为一次函数。令 b = ny，y = bd + qt，w = qd − bt。在上下底之间求两个一次不等式 r(y) ± w ≥ 0 的公共区间，半弦长为 √((r−w)(r+w))。过锥顶或虚顶点、沿圆柱轴向的情形直接返回直边多边形。其余根据二次项和底面截弦识别圆、椭圆、椭圆弓形、抛物线弓形或双曲线弓形。

每侧按半周余弦取 512 个区间，显式保留端点和最宽弦，再镜像闭合。完整椭圆和圆用解析面积，截短曲线用复合 Simpson 积分。彩色 SVG 标出多边形顶点，线稿仅保留黑白轮廓。三维画布复用 Three.js 正交相机、OrbitControls 和原方向标，用 Canvas 2D 绘制。剖开沿 n·P ≤ d 裁剪，切口逐点还原自同一份二维结果。仅三维外观将圆周离散为 128 段。

## CLI 示例

在项目根目录用 Node.js 22 运行。省略 `--input` 或传 `-` 读取标准输入。省略 `--out-dir` 时标准输出为结果 JSON，另含 `svg.color` 和 `svg.exam`。指定输出目录时分别写入 `section.json`、`section.color.svg`、`section.exam.svg`。非法输入写 stderr 并以 1 退出。

```bash
work=$(mktemp -d)
printf '%s\n' '{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1],"offset":0}}' |
  node scripts/spatial-kernel.mjs section --out-dir "$work/hex"
printf '%s\n' '{"solid":{"type":"cone","radius":1,"height":2},"plane":{"normal":[0,1,2]}}' > "$work/cone.json"
node scripts/spatial-kernel.mjs section --input "$work/cone.json" --out-dir "$work/para"
node --input-type=module -e "import {PRESETS} from './src/spatialLab/editor.js'; console.log(JSON.stringify(PRESETS[0]))" |
  node scripts/spatial-kernel.mjs project --connected --out-dir "$work/project"
```

## 文件清单

| 文件 | 变更 |
| --- | --- |
| `src/App.jsx`、`src/spatialLab/SpatialLab.jsx` | 更新页头文案，启用截面实验，保留工具切换前的状态 |
| `src/spatialLab/CrossSection.jsx`、`sectionPresets.js` | 立体和切法选择、控制面板、结果与考点 |
| `src/spatialLab/SectionCanvas.jsx`、`drawSection.js` | 相机与手势、裁剪、轮廓及切口绘制 |
| `src/spatialLab/kernel/index.js`、`plane.js`、`solids.js` | 公共导出、平面基与实体定义 |
| `src/spatialLab/kernel/polygonSection.js`、`revolutionSection.js`、`section.js`、`sectionSvg.js` | 求交、分类、指标、提示及彩色、黑白两种 SVG |
| `scripts/spatial-kernel.mjs` | 增加 section 子命令 |
| `scripts/test-spatial-section.mjs`、`scripts/e2e-spatial-section.mjs` | 内核、CLI 和浏览器回归 |
| `docs/ops/2026-12-17-task3-spatial3d-crosssection-impl-notes.md` | 本实现说明 |

## 本机验证

| 时间 | 检查 | 结果 |
| --- | --- | --- |
| 16:46、16:57:22 | 主库和 WAL 的 SHA-256，SQLite 只读统计 | 两个文件的哈希前后一致，六表计数符合基线 |
| 16:54:58 | CLI 文件和标准输入冒烟 | 正视 4×3、左视 3×3、俯视 4×3。正六边形面积 5.1961524227，抛物线弓形面积 1.9364916731。10 张 SVG 全部通过 XML 解析 |
| 16:56:32–16:56:45 | 分开及合并运行空间单测，检查相关代码 | 三视图 10/10，截面 13/13，合计 23/23。ESLint 通过 |
| 16:56:45–16:56:59 | `npm run build` | 通过，转换 2,145 个模块，空间工具箱分包 164.25 kB，gzip 50.94 kB。Vite 提示插件耗时及已有 StudyBoost、Library 分包超过 500 kB |
| 16:56:59–16:57:16 | Playwright，Chromium 158.0.8127.0 | 桌面 1440×1050 和手机触控模拟 390×844 均通过，页面异常、控制台错误、HTTP 错误和请求失败均为 0 |

SQLite 使用 `mode=ro` 和 `PRAGMA query_only=ON`，在同一读事务内仅执行六表计数。questions 8987，practice_sessions 404，practice_answers 5844，practice_drafts 3847，mistakes 1160，materials 414。

复验命令如下。现有 `scripts/check.mjs` 按文件名自动收集两个单测脚本，本轮未运行全仓测试。

```bash
node --test scripts/test-spatial-kernel.mjs
node --test scripts/test-spatial-section.mjs
node --test scripts/test-spatial-*.mjs
node_modules/.bin/eslint src/App.jsx src/spatialLab scripts/*spatial*.mjs
npm run build
node scripts/e2e-spatial-section.mjs
```

浏览器脚本要求本机已有 Playwright 和 Chromium。可通过 `PW_MODULE` 指向独立安装的 playwright-core，通过 `PLAYWRIGHT_BROWSERS_PATH` 或 `CHROMIUM_PATH` 指定浏览器，通过 `SPATIAL_SCREENSHOTS` 设置可选截图目录。本次复用机器已有的 Playwright 环境，未增加项目依赖。

脚本访问现有 `http://127.0.0.1:5173/`，校验响应与 `dist/index.html` 一致，再从侧栏进入空间工具箱。鉴权和其他 API 由浏览器本地夹具应答，不发生产 API 请求。测试核对三视图预设、切换后的状态、全部截面预设的 SVG 和分类、偏移滑杆、快捷切法、剖开、旋转、缩放、复位与两种线稿模式。手机使用 Chromium 触控模拟，未做真机或生产鉴权测试。
