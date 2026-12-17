# Neon / 人工独立盲解表

复核者独立完成一套。作者准备只含题面、四项和必要图片、材料的副本，不改动待导入目录。第一轮隐藏所有 `answer`、`explanation`、`explanation_images`、知识点提示、推导过程和内核结果。可从仓库根目录用以下命令输出盲解用的题目 JSON，另附第五题材料和所引用的题面图片。

```sh
node -e '
const fs = require("node:fs")
const questions = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
console.log(JSON.stringify(questions.map(({ external_id, stem, stem_images, options, material_id }) =>
  ({ external_id, stem, stem_images, options, material_id })), null, 2))
' "$batch/questions.json"
```

1. 第一轮只读盲解副本。逐题记录所选字母、依据、最可能的第二解和排除理由。看不清、信息不足或没有唯一解时标记存疑。五题全部作答并固定记录后才打开原目录。
2. 第二轮逐题对照标准答案与解析。就算字母一致，也要核对事实、计算、单位、选项互斥性、科学原理和图文条件。空间题用输入重跑内核核对视角、镜像和答案。平面题排查同样简单的竞争规律。检查约 420 px 下的线条、图注和四项对应关系。
3. 核对五个槽位顺序、题量、标签、学科难度、是否漏图或漏材料，以及是否有泄题提示。跨套保留时核对科学方向配比。双解、无解、错解、事实错误、缺少条件、图像不可辨、超纲、槽位不符或未消除的疑点，任一项即判整套 FAIL。修正后重新盲解。

## 报告模板

每题均保留原始盲解意见。将尖括号内的内容替换为真实记录。末行只写一个结论，未全部通过时用 `SET_VERDICT: FAIL` 替换模板末行。

```text
BATCH_ID: <批次 ID>
Q001 | 盲选 <字母> | 依据及排他性 <记录> | 对照 <字母与解析> | <PASS/FAIL 和理由>
Q002 | 盲选 <字母> | 算式与单位 <记录> | 对照 <字母与解析> | <PASS/FAIL 和理由>
Q003 | 盲选 <字母> | 规律、视角与图像 <记录> | 对照 <字母与解析> | <PASS/FAIL 和理由>
Q004 | 盲选 <字母> | 原理、条件与图像 <记录> | 对照 <字母与解析> | <PASS/FAIL 和理由>
Q005 | 盲选 <字母> | 材料取数与口径 <记录> | 对照 <字母与解析> | <PASS/FAIL 和理由>
整套检查 | <五槽顺序、配比、学科方向、难度、歧义和需修改项>
SET_VERDICT: PASS
```
