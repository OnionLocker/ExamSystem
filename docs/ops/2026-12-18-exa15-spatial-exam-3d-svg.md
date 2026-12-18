# EXA-15　空间推理试卷立体图与 pine-01 Q4 换图

2026-12-18，`main`，基线 `f7014df`。本次调整空间内核、CLI、回归测试和 [Hydrogen 配图规范](../ai-quiz-spec/modules/figure-reasoning.md)。题库仅替换 `public/q-images/ai-tuxing5-20261218-pine-01/` 下列 7 张图。图片由运行目录提供，按仓库约定不入 Git。

## 相机、明暗与遮挡

- 试卷拼合图采用正交三分之四视角。默认方位角 −36°、仰角 26°，远近格子等大。折叠立方体从右前上方看，方位角 36°、仰角 26°，保持 `view.top/front/right` 和图案朝向。纸面统一描九条可见棱，线宽 3.2，面边长基准 100。
- X、Y、Z 轴面依次用 `#cccccc`、`#ffffff`、`#e8e8e8`，各轴两侧同色。以单位格边长为 1，同部件共面拼缝为 `#666666`、宽 0.02，外轮廓、折边和部件分界为 `#000000`、宽 0.045。
- 剔除背面、与视线平行的面及内部接触面。正交射线沿各坐标分量单调穿过整数格，投影有面积重合的体素可按相机深度从远到近绘制。爆炸图有非整数位移，先沿格面分片再按片中心深度排序，切口不描线。
- `renderAssemblySvg(blocks, 'exam', { yaw, pitch })` 和 `assembly --yaw=-135 --pitch=38` 可切换观察方向。角度以度计，方位从 +Z 转向 +X，仰角限 ±90°。选项仅影响拼合试卷图。批次校验仍按原始输入和默认视角重放。未改命令、输出文件名或 JSON 结构。二维三视图、截面、展开图与滚动路径沿用原画法。

## 重渲与校对

原输入目录为 `/tmp/task11-trial/ai-tuxing5-20261218-pine-01/`。从仓库根目录执行以下命令，原始输入及旧输出均保留。

```sh
input=/tmp/task11-trial/ai-tuxing5-20261218-pine-01
for id in q4 q4-opts; do
  node scripts/spatial-kernel.mjs assembly --input "$input/$id.json" --out-dir "/tmp/exa15/$id"
  cmp "/tmp/task11-trial/work-pine/$id/assembly.json" "/tmp/exa15/$id/assembly.json"
done
```

旧图与 `~/exa15-backup/` 中的原件、`/tmp/task11-trial/work-pine/` 中对应输出逐字节一致。两份新旧 `assembly.json` 逐字节相同。逐图核对输入、旧报告、新报告的全部整数坐标，目标为 3×2×2，每个部件与选项均为 4 个单位格。已知部件 B 与选项 B 沿用同一来源。下表内核来源省略 `.exam.svg` 后缀。

| 在线文件 | 内核来源 | 体素数 | 旧 SHA-256 | 新 SHA-256 |
|---|---|---:|---|---|
| `q4-target.exam.svg` | `q4/target` | 12 | `727819e79a872c494988f89f11db6ae687546d0952172b4fc979c428be2cec23` | `2c370e1387cae91c51d9a4a5ee7d7b6f3dcb230f2dafdeb812cd0653d64754bd` |
| `q4-piece-a.exam.svg` | `q4/piece-A` | 4 | `99878f4fb20ba0b22c7ae0f7e281238323e151b09270b9307a6d5cd829804b95` | `d92c32d51083abfe44a0e2f84153254db7c3adca783a2bb91349dafb6693a0b4` |
| `q4-piece-b.exam.svg` | `q4/piece-B` | 4 | `9654069a1764aa2e2737c2a7814a6a3d37b593fa833bdbe70d29d788fecf59a2` | `8d2b0e381f4037bab43222f73237551ad123858643aa72cfdfb0a15dd7a6490c` |
| `q4-opt-a.exam.svg` | `q4/piece-C` | 4 | `d9954fe9ac14f4fd5b7394e9d4ccbed9f37bc235003d6032b4780a3fa42646bf` | `1a44bb79dbd34dd4d4fa29386bc19ccc084d6cd52df36aa06f4c30dd394eb531` |
| `q4-opt-b.exam.svg` | `q4/piece-B` | 4 | `9654069a1764aa2e2737c2a7814a6a3d37b593fa833bdbe70d29d788fecf59a2` | `8d2b0e381f4037bab43222f73237551ad123858643aa72cfdfb0a15dd7a6490c` |
| `q4-opt-c.exam.svg` | `q4-opts/piece-D2` | 4 | `1fc7b197d6bc2899554a5792d8388337376d861eae0a75d8c043dd2f954c258d` | `ca6a74014d3e4781d17c291e3e4a23f0dc15d366e2c46b603289726707b0417b` |
| `q4-opt-d.exam.svg` | `q4-opts/piece-D3` | 4 | `4ce30ea65b1acc450d13339ac6ba0e7e8241a456adc672d400f9c2a61b8c357d` | `b2cb6a57dd301f9a8c58785f30e94afaad9441b2925970c0be33645f94109eea` |

## 数据保护与部署

- 对照 `~/exa15-backup/all-qimages-before.txt` 和 `pine-sha256-before.txt` 重新枚举文件并计算 SHA-256。共 2,861 个文件，路径无增删，指定 7 张以外的 2,854 张哈希全部一致。pine-01 的 Q1–Q3 和 Q5 共 8 张均未变。
- 仅用文件哈希核对数据库，未执行导入、题目更新、学习记录写入或数据库查询。部署前后 `sha256sum -c ~/exa15-backup/db-before.txt` 的全部 8 项一致，另核对根目录空文件 `exam.db` 未变。以下三项为前后相同的 SHA-256。

```text
393e864d29078542b071bdb205d8b30efaf57238c3f32aac25c3c74c6a02459e  data/exam.db
247908c677fdb2a624af089ba0b45615c166786a8a34689920b3bf5ce8655da0  data/exam.db-shm
9d29fef44704f5e62dbd8ee3e8547f5e1829393aa5e3fd4be0dbff785d17f6ac  data/exam.db-wal
```

- `npm run build` 成功，Vite 提示部分其他分包超过 500 kB。执行 `systemctl --user restart examsystem-web.service` 后确认 `active (running)`。验收时服务主进程与 5173 唯一监听进程均为 PID 657536。首页与 `dist/index.html` 一致，7 个图片 URL 均返回 HTTP 200，响应内容与新内核输出逐字节一致。未另启 Web 进程。
- 图片 URL 保持原样，原有 HTTP 缓存期为 86,400 秒。已打开过的客户端如仍见旧图，强制刷新可重新取图。

## 验收记录

- `node --test scripts/test-spatial-*.mjs` 通过 61/61。用 Three.js 射线与实体包围盒求交，对照 SVG 中实际覆盖采样点的最后一面，整格同时比对面心。7 组形状覆盖凹槽、L 形、悬挑、螺旋、细高和两种非整数错位，检查 14 个角度，含正俯、正仰和轴向。11 种展开图均检查可见面、灰阶和图案手性。
- 用基线 CLI 对照两份拼合输入、11 种展开图、三视图及截面样例。报告、输出键、彩色图及二维试卷图均一致。7 个改动的 JS/MJS 文件通过 ESLint，0 错误、0 警告。
- `scripts/validate-svg.py` 检查独立输出目录的 142 张试卷图，并对已落地的 Q4 七图单独复查，两次均返回 `{}`。校验脚本从标准输入接收文件路径的 JSON 数组。
- Chromium 合成 `/tmp/exa15-preview.png`（2520×1341，旧图与已部署新图）和 `/tmp/exa15-stress-sheet.png`（2190×2381，6 种形状 × 5 个视角，另含拆解、折叠立方体和截面对照）。
- 补充检查联系表的 6 个模型和 Q4 目标。每个模型扫描 120 个方位角和 15 个仰角，共 12,600 个组合。对有朝向观察者的外露面的体素，两两求一条射线先后穿过其内部的可行距离区间。共核对 273,224 对有前后关系的体素，顺序错误 0。
- Playwright 使用 Chromium 160，在 1440×1050 桌面与 390×844 触控模拟下分别运行 `scripts/e2e-spatial-{assembly,unfold,section}.mjs`。6 组全部通过，页面错误 0。使用 5173 生产静态资源与本地 API 夹具，未用生产用户登录或真机测试。
- 默认环境的 `npm test` 首次被终止，随后由临时用户服务完整运行，62/104 个脚本通过。四个内核测试与 `test-ai-quiz-spec.mjs` 均通过。失败涉及缺少 Python 依赖、Vite 文件监听达到上限和试卷排序断言。使用同一份参考文件在 `f7014df` 复现了 `test-daily-paper-order.mjs` 的判断推理排序断言。
- 通过 `PYTHONPATH` 加载本机已有的 Pillow、CairoSVG 等依赖后，单独运行 `python3 scripts/test_figure_spatial.py`，11/11 通过。
- 隔离复测使用仓库跟踪文件、本次新增源码、现有 Node 依赖和本机 Python 依赖，未复制正式数据库或题库。`npm test` 通过 93/104，包含全部空间内核、Python 空间题和 AI 出题规范测试。其余 11 个脚本在相同隔离条件下用 `f7014df` 逐个复跑，均失败，失败用例名称一致。涉及缺少参考资料、既有图形流程输出解析、Cairo 与字体、数量和言语出题、主题计数与资料选项间距。未改动这些模块。
- 用 Chromium 从 5173 直接加载 Q4 七图，按 420 px 宽绘制到 Canvas。每图都检出两档灰色和黑色，RGB 三通道不相等的像素共 0 个。
