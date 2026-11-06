---
name: speed-math
description: 在 ExamSystem 创建速算专项练习，复盘手写演算并封存，生成新题验收。Hermes 与 DSH 共用同一程序。用于纯算式计算训练；完整资料分析材料题仍走 quiz-pipeline。
---

# 速算练习

仓库根目录为 `/home/ubuntu/ExamSystem`。以下命令在根目录执行。

## 出题

用户明确请求出题才创建；讨论方案不抢先出题。需要学情时只运行 `python3 scripts/learner_snapshot.py --compact`，不直接查库。

```bash
node scripts/speed-math.mjs types
node scripts/speed-math.mjs create '{"focus":"mixed","count":12}'
```

`focus` 只能用：`mixed`（薄弱点组合）、`ratio`（比例与倍数）、`percent`（百分数乘法与加减）、`base`（基期量）、`compound`（两步复合计算）、`threshold`（阈值）、`units`（单位）。这些是计算训练类型，不是新考点标签，不登记进 kaodian_profile。

题量4—24，必须为4的倍数；尊重用户指定，超出规格时说明限制，不静默改题量。默认12题，每组4题，建议10—15分钟。命令成功返回场次 `id`、`source`、`questions`，题目出现在侧栏「速算练习」。只报告真实返回的场次和题量。不得绕过程序自行编答案或使用 quiz_lite/资料整卷脚本生成纯算式。连续两次调用失败就报告原文并停止。

系统用数值程序生成、按题面指定的舍入规则/误差范围判分。开始时不返回答案；分组核对后该组锁定，交卷后查看完整结果。训练中记录组耗时，暂停和后台停留不计入；没有逐题耗时。

## 复盘

1. 先取学习快照，再运行 `node scripts/speed-math.mjs report <场次id>`，读取返回的 `report_path`。它包含本场原题、最终答案、程序判分、每组用时、问题备注及手写草稿图片路径。
2. 用可用的读图工具打开有草稿的图片。没有图片只能依据最终答案与用户说明分析，禁止把推测写成真实笔迹；没有逐题时间不得编造单题超时。
3. 逐题使用「作答结果 → 草稿诊断 → 考场算法 → 下次动作」，说清是方法、方向、中间运算、步骤遗漏还是精度问题。正确题也简述可复现的计算动作。语气直接，不羞辱、不编造认知规律。
4. 最后最多归纳两个主要卡点，给短训练建议。连续两轮新题低正确率且没有改善就换教法、拆步骤或暂缓，不无限加量。
5. 将完整点评保存到 `data/practice-reviews/speed-math/<场次id>-comment.md`，再执行：

```bash
node scripts/speed-math.mjs seal <场次id> --comment /home/ubuntu/ExamSystem/data/practice-reviews/speed-math/<场次id>-comment.md
```

命令成功才算封存；`profile_reviewed_at` 标记此速算场次已复盘。复盘状态不改变行测画像。纯算式表现不能直接认证资料分析的找数、建模和综合掌握；本流程不调用 kaodian_profile。

## 算法与精度

- 比例先找50%、75%、10%、1%等锚点，余数补差；阈值题优先把除法变成乘法比较。
- 百分数乘法拆成整百分数和零头；多项加法可凑整。
- 求基期先定方向，写 `B/(1+r)`，可用百化分、估商乘回或近似修正。`B(1−r)`只是近似，相对误差是 `r²`，不能称等价；接近选项边界或两个基期量做差时，需要补算。
- 复合计算分两行保留中间量，最后统一舍入，不能把第一步结果当答案。万人次÷万场的万相消，亿元÷万人换成元/人还要乘10000。
- 允许估算的题遵守题面误差要求；精确舍入题要达到题面精度。不要禁止直除，也不要把所有题都变成长除法；选择当前题目下可操作、精度足够的方法。
- 不要求每题一分钟，不把机构口号当用户实测用时目标。

## 新题验收

首次复盘封存后才创建验收，用真实来源id绑定：

```bash
node scripts/speed-math.mjs create '{"parent_id":"来源场次id","focus":"base","count":8}'
```

程序生成新题并拒绝与来源相同的算式。验收继续保留草稿，复盘时对照首次点评的动作逐题判断，不拿做完题量或旧题重算当掌握。查看记录可用 `node scripts/speed-math.mjs list`；它只列速算专项。

验收点评需先读取来源场次报告与 `<来源id>-comment.md`，核对上次动作。保存本场点评后，封存命令加 `--verdict pass`（动作与正确性均满足上次要求）或 `--verdict needs_work`（仍需练习）；证据不足就不填结论，保持已复盘待判断。只有绑定来源的新题验收在复盘后明确通过，来源卡片才显示「已验收」。通过计算技能验收仍不等于完整资料分析考点掌握。

Hermes 与 DSH 的技能入口必须链接到本目录，不能另维护一份答案规则。CLI 和网页 API 共用 `server/speedMath.js` 与 `server/speedMathStore.js`。
