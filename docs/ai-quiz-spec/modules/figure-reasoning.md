# 图形推理

固定 `category=判断推理`、`sub_category=图形推理`，至少一张 SVG 放在 `stem_images`。题干用文字说明看图任务。图中标记与文字统一，所有选项比例、视向约定和清晰度一致。

平面和空间题的全部图片都须符合[广东省考真题黑白试卷风格](../README.md#黑白试卷硬约束)，只用黑、白和中性灰。约 420 px 宽显示和黑白打印时，线型、线宽、黑白填充、灰阶、斜线或点阵、文字与符号标记须足以区分图元。题干、选项、解析不得靠「红线」「蓝线」「绿色区域」等颜色提示指认部件或说明规律。

## 单模块五题套

混合卷仍用第 3 题。做 [tuxing-5](../tuxing-5-schema.md)（[JSON Schema](../tuxing-5.schema.json)）时，五题都按本页配图，平面题还可用「特殊规律」。每套 3 平面 + 2 空间或 4 平面 + 1 空间。

- 平面题每套至少 1 道九宫格（3×3）或六图分组分类（如 ①②③ / ④⑤⑥）。
- 每连续两套至少 1 道立体拼合或补全（`assembly`）。单套有 ≥2 道空间题时，该套内就须覆盖。交付和撤换时按批次 ID 核对。

## 平面题

主标签可选 `判断推理-图形推理-位置规律`、`判断推理-图形推理-样式规律`、`判断推理-图形推理-属性规律`、`判断推理-图形推理-数量规律` 或 `判断推理-图形推理-黑白块类`。

- **禁止**裸数面数 1–5、裸数黑块、单纯判断「既轴对称又中心对称」、用日字或五角星等课本图形直接考一笔画、无旋转去同存异或简单叠加。题干与图中禁画 `→`，两段图组间留白分隔。
- **每题至少满足下列一项**，加装饰不能使禁题合格。
  1. 规律细化，如辨对称轴条数、转角、是否穿过特定面或与线重合。
  2. 两层复合筛选，如按面数留下两项，再看最大面的形状。
  3. 高密度图形包装，如在复合线网中辨认曲直关系。
- 自绘静态 SVG。根元素写 `xmlns`、`viewBox` 及等比例宽高。留出边距，不引用外部字体和图片。检查能否分清接触与相交、实心与空心、开口与封闭。
- **分图**用一张题干图和四张选项图，各选项单独写 `images`，参看[样例](../examples/sample-fullratio5/questions.json)。**合版**用一张图放题干和标明 A–D 的四项，各选项 `text` 等于 `key`，不写选项图片。
- 先写明可验证的规律，再逐格验证。三个干扰项各偏离一个条件，例如旋转方向、移动步长或黑白变化。排查更简单的第二套规律。不得靠图注、文件名或不同画风暗示正确项。

## 空间题

主标签固定为 `判断推理-图形推理-空间类`。几何、视图和所有题图必须由仓库内核计算和绘制，禁止自行推算坐标后手绘。按题保留输入 JSON 和内核输出供复核。

- **Hydrogen 出 3D 空间题必须用当前仓库的 `scripts/spatial-kernel.mjs` 生成试卷图**。立体拼合或补全用 `assembly`，折成立方体用 `unfold` 的 `cube.exam.svg`。禁止手写平面全白等轴测 SVG、套用旧图或在生成后去掉明暗和格线。
- 立体图采用正交三分之四视角，单位格远近等大。Y 轴面白、Z 轴面浅灰、X 轴面深灰，换向时按轴保持灰阶。拼合图的细灰线分隔同部件的共面单位格，粗黑线表示轮廓、折边或部件分界。展开图、翻滚路线、三视图和截面仍是二维线稿。
- `section` 给足几何体和切面条件，A–D 各配一张候选截面图。分别运行四份输入，逐项改名前缀并保留 `.exam.svg`。只要 `spatial` 含 `section` 就须四图，禁止给圆、矩形、椭圆后用文字选项猜圆柱，也不能用合版字母代替。
- `unfold` 六面体至少有 1 对近似易混面，如斜线方向不同或黑三角所在角不同。让考生依据公共边、公共点或折叠后的图案朝向排错，禁用六面图案一眼可分的设计。

仅 `assembly` 的试卷图支持可选的 `--yaw`、`--pitch`，单位为度。方位角从 +Z 转向 +X，默认 −36°，每 360° 一周。仰角从水平朝 +Y 抬高，范围 −90° 至 90°，默认 26°。负数用等号传入。折叠立方体固定从右前上方看，保持 `view.top/front/right` 和面内图案方向。

以下命令均在仓库根目录执行，`batch` 指向自己的新批次目录。可先从背面复核凹槽和悬挑。**批次校验按默认角度重放**，自选视角只用于检查。交付前用默认命令重新生成整组，若关键部位被遮挡，调整模型摆放并复核所有选项。

```sh
node scripts/spatial-kernel.mjs assembly --input "$batch/puzzle.json" --yaw=-135 --pitch=38 --out-dir "$batch/check-back"
node scripts/spatial-kernel.mjs assembly --input "$batch/puzzle.json" --out-dir "$batch/render-assembly"
```

以下示例演示如何生成和核对三视图。

```sh
mkdir -p "$batch/images"
cat > "$batch/model.json" <<'JSON'
{"blocks":[
  {"x":0,"y":0,"z":0,"partId":"A","color":"#666666"},
  {"x":1,"y":0,"z":0,"partId":"B","color":"#666666"},
  {"x":1,"y":1,"z":0,"partId":"C","color":"#666666"}
]}
JSON
node scripts/spatial-kernel.mjs project --input "$batch/model.json" --out-dir "$batch/render"
cp "$batch/render/front.exam.svg" "$batch/images/front.exam.svg"
```

投影题写入以下字段，核对 `render/projections.json` 中与题意相关的视图。选择不会直接泄露所求结果的题图。可以给出不同视图后让考生判断四条文字陈述，也可分别生成四张选项图。

```json
{
  "tags": ["判断推理-图形推理-空间类"],
  "spatial": [{"command": "project", "input": "model.json"}],
  "stem_images": ["images/front.exam.svg"]
}
```

将命令中的 `project`、输入文件和清单同时替换，即可切换题型。以下链接提供可复现的完整输入。

| command | JSON 主字段 | 读数和 SVG |
|---|---|---|
| [project](../../../scripts/test-spatial-kernel.mjs) | `blocks` 各含整数 x、y、z（0–63）、partId 和 #RRGGBB 的 color | `projections.json`，front、left、top |
| [section](../../../scripts/test-spatial-section.mjs) | `{"solid":{"type":"cube","size":2},"plane":{"normal":[1,1,1]}}` | `section.json`，section |
| [assembly](../../../scripts/test-spatial-assembly.mjs) | `target` 体素数组、`pieces` 各含 id 与 voxels，按需给 placements 或 fixed | `assembly.json`，target、部件和可用的拼合图 |
| [unfold](../../../scripts/test-spatial-unfold.mjs) | `{"netId":"3-3-a","patterns":{"A":{"type":"diagonal"},"B":{"type":"diagonal","rotation":1}}}`，按需加 rollMoves 或 candidateView | `unfold.json`，net、cube、roll |

每次运行用 `images/` 之外的独立输出目录。对各模型可追加清单项，`input` 是批次根目录下的文件名，只用英文字母、数字、下划线或短横线加 `.json`。**只把需要的 `*.exam.svg` 原样复制到 `images/`**，可改前缀，须保留 `.exam.svg` 后缀。禁止提交 `*.color.svg`，也不得将彩色版改名冒充试卷版。批次校验会重放同一 CLI 并逐字比对题干、选项和解析图，裁剪、拼接、重存都会使内容不符。重放只证明图的来源。盲解仍要核对模型条件、视角、遮挡、镜像和所有干扰项。
