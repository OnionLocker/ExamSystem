# 空间工具箱 · 三视图实现说明

2026-12-17 · Task 2 · 工作区验证完成，未部署。

## 入口与操作

侧栏「空间工具箱」按需加载 `src/spatialLab/SpatialLab.jsx`。模块表启用「三视图」，「截面实验」「立体拼合」「翻滚展开」显示「即将上线」并禁用。

- 从「多部件拼装」「L 形转角」「阶梯塔」「中空拱门」中选择预设，或清空后从底板开始。编辑区为 7 × 7 × 7，提供 A–E 五种部件。点外露面沿法向添加，右键或选择「删除」后点方块移除。换预设和清空也能撤销。最多保留 100 步，模型仅保存在当前页面内存中。
- 拖动旋转，滚轮、双指或加减按钮缩放。可切换等轴测、正视、左视、俯视，重置回等轴测。方向标中的端点代表观察者所在方向。底板在正视、左视时呈一条线，空模型可切回俯视开始搭建。
- `VoxelCanvas.jsx` 使用 Three.js 正交相机及 OrbitControls。`scene.js` 生成朝向观察者的外露面，`drawScene.js` 用 Canvas 2D 绘制，逆绘制顺序拾取。编辑和撤销重做由 `editor.js` 管理。桌面左右分栏，窄屏按搭建、实时投影、预设的顺序排列。

## 投影约定

`src/spatialLab/kernel/` 为纯 JavaScript，运行时无需 DOM 或 Three.js。相机快捷视角、方向标与内核共用 `VIEWS`。正交三视图、预设缩略图及 CLI 均调用 `projectModel` 和 `renderSvg`。页面用统一画框保持三图等比例，CLI 默认按各图边界留白。

右手坐标系，+X 向右，+Y 向上，+Z 朝前。视线沿观察者所在轴的反方向。

| 视图 | 观察者位置 | 图中向右 | 图中向上 |
| --- | --- | --- | --- |
| 正视 front | +Z | +X | +Y |
| 左视 left | −X | +Z | +Y |
| 俯视 top | +Y | +X | −Z |

`cells[row][col]` 从左上角按行读取。空格为 `null`，有方块时保留最近方块的坐标、部件、颜色和相对最近投影平面的深度 `depth`。相邻格一空一实产生轮廓边 `outline`，有深度差产生台阶边 `step`，同深度不同部件产生分界边 `part`。彩色版显示部件和单元格，黑白版只保留轮廓及台阶边。

## 调用内核

在项目根目录用 Node.js 22 运行。输入遵循 [model.schema.json](../../src/spatialLab/kernel/model.schema.json)。坐标为 0–63 的整数，禁止重复占位。`partId` 接受非空字符串或非负安全整数，`color` 使用六位十六进制色值。`meta` 可选。`--connected` 可要求全部方块通过共享面连通。

```bash
work=$(mktemp -d)
cat > "$work/sample.json" <<'JSON'
{
  "meta": { "title": "双色台阶" },
  "blocks": [
    { "x": 0, "y": 0, "z": 0, "partId": "A", "color": "#ca7051" },
    { "x": 1, "y": 0, "z": 0, "partId": "A", "color": "#ca7051" },
    { "x": 1, "y": 1, "z": 0, "partId": "B", "color": "#63968b" }
  ]
}
JSON
node scripts/spatial-kernel.mjs project --input "$work/sample.json" --out-dir "$work/out"
node scripts/spatial-kernel.mjs project --connected < "$work/sample.json"
```

第一条命令写出 `projections.json`（`model`、`views`）和 `{front,left,top}.{color,exam}.svg` 六张图。第二条将 `model`、`views`、`svg` 一并输出为 JSON。校验失败时错误写入 stderr，退出码为 1。

## 验收记录

- `node --test scripts/test-spatial-kernel.mjs` 通过 10/10，覆盖非对称读序、相机逐格比对、遮挡、多部件、孔洞与台阶边、七层边界、历史记录、校验及 CLI 往返。另用多部件预设执行文件命令，回读 JSON 并解析六张 SVG 均成功。空间目录与两个空间脚本通过 ESLint。
- 隔离副本 `npm run build` 成功，转换 2,135 个模块。空间工具箱独立分包 140.88 kB，gzip 42.32 kB。Vite 提示既有 StudyBoost 和 Library 分包超过 500 kB。构建脚本会替换所在副本的 `dist/index.html`，仓库原入口的 SHA-256 前后相同。
- Playwright 在隔离构建产物上使用模拟 API，覆盖 Chromium 桌面鼠标与手机触控模拟。侧栏进入、四角选格、堆叠和越界、两种删除方式、历史、预设、拖动、滚轮、双指缩放、相机切换与重置、两种 SVG 显示均通过。未连接生产服务或进行真机验证。
- 不含新增空间测试的隔离基线为 93/99。既有失败为 `test-daily-paper-order.mjs`、`test_figure_pipeline.py`、`test_figure_reviewed.py`、`test_quiz_lite.py`、`test_theme_diversity.py`、`test_ziliao_material_tools.py`。未改动相关测试、夹具及业务规则。
- 构建前后分别对数据库和 WAL 做一致性校验，使用临时副本以只读模式统计。两次均为 questions 8987、practice_sessions 404、practice_answers 5844，原库及 WAL 的 SHA-256 均未变化。未部署、重启、提交或推送。
