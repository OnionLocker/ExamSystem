# 平面与空间图推 · Agent 共用约束

适用于能读写当前仓库的任意 Agent。命题者直接设计题目，脚本只做选题、绘制、复算、送审和导入。全程不连接模型接口。范围只含已支持的平面与空间题型。科学推理正式练习仍限真题。

## 用户要练题

1. 先区分**已审原创**、**新命题**、**程序图推**和**指定真题**。要真题时只定位原卷。要求现场创作时先走下节，不能用抽取旧题冒充新题。需要立即练习可说明来源，选审定题或现有程序族。现有程序族每次新作图，细分条件须能保证。
2. 本地若缺绘图依赖且已安装验证环境，先在仓库根执行 `source tmp/figure-check-venv/activate.sh`。全程用普通 Python，禁止用 `-O`。查审定题用 `python3 scripts/figure_inventory.py --scope space --query 双盒`。不传关键词可列全册。搜索结果没有答案，给学员的试做材料不应含命题标签。
3. 已审题按下列命令预览。范围为 plane、space 或 all。题量 1 至 15。去掉 `--plan-only` 并加 `--no-import` 会生成试签批次和图，临时生成定义库，保留原库。真正要求入库时另取全新批次号，先核对计划，在相同条件下只去掉 `--plan-only`。正式练习才写系统。不要重复使用已有批次目录。
4. 点名具体动作先查清唯一解法，可用题号、规范解法、步骤或已核准的证据编号传给 `--variant`。多个动作分别出批。传 `--tag` 可与范围叠加。数量不足或条件不支持，说明缺口，不能撤掉条件碰运气。
5. 自主选题可用已有 compact 原文。只有确实需要且当前没有快照时，允许 `python3 scripts/learner_snapshot.py --compact | python3 scripts/quiz_lite.py --figure-set plane --count 5 --figure-snapshot - --batch-id 快照示例01 --plan-only`。加 `--focus weak` 严格限于有薄弱信号的范围。不能自行查库、导出、拼接学情。父级信号不证明某个细分规律做错。未传快照时只按审定稿、出题历史和真题证据选择。
6. 默认看同一输出目录最近 20 个已成功导入的审定批次。可以多次 `--figure-prior 旧批次目录` 追加试练或预览历史。查看 seen 标志，已有题不足应明确是否含复习。不同输出目录或经其他入口导入的题不会自动发现。查题和选题结果若有 practice_note，遵守使用限制。P07 可用数面而得同一选项，只作综合练习或按编号回看，不入细分专项或快照组题，不推断一笔画掌握度。网页的“图推试练”无记录，与正式批次分开。

```bash
python3 scripts/quiz_lite.py --figure-set plane --count 6 --batch-id 平面示例01 --plan-only
python3 scripts/quiz_lite.py --figure-set space --variant ref:double-net --count 1 --batch-id 双盒示例01 --plan-only
python3 scripts/quiz_lite.py --figure-set all --count 8 --batch-id 综合试签01 --no-import
```

## 用户要设计新题

**每次只处理一个任务。** 在隔离目录保留原图出处、最初想法、变更和失败，不往已签发批次补写。新卷提取是独立教研任务，依考法试点核原卷、主考法、候选与复现。候选不增加权重。原题仅作观察依据，不临摹题图。只有相同解题动作才挂 evidence_id，借用表面形状只记 sources。

- 每题先写出需要保持的关系、可变载体、读者要反推什么、错误选项模拟的失误。不给细分动作设固定配额。关注同一道理换未知量、换已知条件、改变观察方向，变色换数字仍算同法。
- 各题元数据含 id、scope、reader、family、difficulty（2 或 3）、principle、stem、rule、step、method、carrier、layout、sources、transfer、analysis、answer。用 `figure_inventory.py` 复用已有 method 命名。草案可以只列 id、method、carrier、layout、sources，保存成 JSON 数组交 `python3 scripts/figure_inventory.py --compare 草案.json` 核对同稿与跨批重复。人工再查同义改名、构图与干扰项。
- 以 `scripts/figure_families/core.py` 的 Svg 和 rasterize 为底座，交付 question、solution 两个静态 SVG 字符串。题图含题干和标为 A–D 的四项。图解标出依据，文字给出读者能手算的判据。设计数据、绘制、解题三者分开。先去答案再对四项的全部 24 种排列复算，错误项互换时答案必须跟着图走，独立判断每个选项时，用错误项替换正确项应无解，复制正确项应同时命中两处。若比较最值或选项共同构成条件，替换后必须独立重算新答案，不能假定无解。保留运行日志。
- readback 只能读取最终 SVG 的可见内容，允许槽位和局部坐标，不可把形状、答案、三维数组等当作隐藏标签。优先使用仓库已有读图器。全新机制必须按开发规则扩展并测试仓库中的静态读图器，缺少复算能力就留在开发区。只在 g 上用一次双坐标 translate，分组属性限定 data-cell、data-id、data-mark、data-part、data-step 和 data-view。不要在图元上旋转、缩放或藏入判据。不得从题包加载脚本。图上程序能证实设计解，不能排尽合理异解。
- 六图分类主动试其他规则。方格可调用本目录上级 scripts/plane_alternatives.py 的 check_grid，输入六幅黑格坐标及边长。检查连通、孔洞、行列、边界、对角线、连续长度和奇偶。再尝试方向、交点、面数、等角、各边长度及简单捷径。若能选另一项，换例图和干扰项，或恰当地限定比较依据再盲解。若同一答案可由无关捷径得到，不把它当作目标能力的独立证据。
- 空间题要明示能否镜像、投影方向、遮挡、颜色和总数。检查隐藏面的另一种合法还原，不能只验设计者心中的一个模型。折纸反向还原层叠，截面保留真长。栅格图及图解均要目检，题面与最终解答必须对应相同选项顺序。

## 独立复核和交付

`python3 scripts/figure_candidates.py freeze 稿件.json 新送审目录` 会核对新稿与当前已审题，生成 private.json、overlap.json、orders.json 及 one、two 两个仅含 PNG 的独立目录。提交的 JSON 数组不得自带 reviews 或 approval。不要把答案文件或控制台判题输出交给盲解者。两位独立解题者各只看自己的图。若当前会话没有多代理授权，保留送审目录供独立会话接手，作者不能代答。

每位读者将对象写为送审目录下的 one.json 或 two.json。reader 填独立会话标识。votes 是数组，各项含 id（如 001 的字符串）、choice、reason、confidence（高、中、低）、issue。没有问题的 issue 为空字符串。审核人逐题检查两份记录、备选规律、题图与解析，在 approved.json 写明选中的题号到审核理由的映射。任何低置信、分歧、异解或未解决问题都不准入。组装脚本对选中题要求两份 issue 均为空，原始异议应留档，不能清空记录冒充无异议。候选稿保留两位读者的置信度、意见、审批理由和审查时的稿件摘要。改图或换选项必须全新送审。不同标识不能替代真正的独立解题。

`python3 scripts/figure_candidates.py assemble 新送审目录 新候选目录` 只生成合并后的候选 catalog.json 和 catalog.sha256。按仓库开发权限由维护者在隔离副本验证、审查后替换 scripts/figure_families/reviewed 下的同名文件。核验原题未改、旧批次仍可复算、新稿全量回读、计划与试签、真实隔离入库及网页交卷。编制候选题册不直接发布，不改正式库。正式题册拒绝未登记的读图器，脚本不带模型接口。
