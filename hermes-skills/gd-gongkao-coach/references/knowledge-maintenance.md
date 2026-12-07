# 知识点维护

用户逐个讨论考点。问概念直接回答；明确要求修改知识点时，只处理指定节点和必要父子关系。

**网页内容唯一维护入口：** `node /home/ubuntu/ExamSystem/scripts/knowledge-content.mjs`。首次维护先读 `knowledge-content/README.md`，之后按目标 `outline` → `get 标签 节点ID` → `apply 标签 补丁.json`。已有稳定节点 ID 时直接 get；整份重组则一次 get 全文、集中串行 apply、最后一次读回，按 README 安全传递含公式的正文。不扫描全库、不查历史题，不探查源码或 UI，不运行出题或构建。

知识点学习状态由用户在网页上确认：未确认时是“待学习/学习中”，点击“我已学过”后才建立基线；只有基线之后的新作答错误才进入“知识债”，旧错题不会回灌。Hermes 不得凭聊天内容代用户置为已学，也不要把待学习节点叫知识债。

- 总览、方法、细分考法各有独立 Markdown；细分挂到对应方法的 parentId。保持标准公式、例题和易错提醒排版。
- API 只修改网页内容，支持新增、正文更新、显示改名、调整归属、停用和恢复；保存即生效，按 revision 防止覆盖。
- 增加讲解页签时不手动 --register。出题直接使用 catalog 返回的稳定 tag（outline 中为 linkTag）或精确显示名，由生成脚本在实际出题前登记所选叶子定义；只查询、讨论或改网页不增加作答样本。显示改名/停用影响历史作答 0 条，保留稳定 ID、旧路径和内容版本；停用前说明哪些子页一起隐藏。
- 真正新增、改名、合并或删除画像标签才走 `knowledge-point-extension.md`：先登记或说明受影响的历史证据数量，保留别名；无法确认数量不执行画像迁移。
- src/**（含 canon.js）、server/**、scripts/** 与依赖、部署配置不属于知识内容维护权限。不要绕过内容接口改源码，不需要 npm build。
- 完成后简短报告具体节点、归属、版本及返回的 linkTag；接口失败不得声称成功。用户未要求保存时不写入。

知识点的细分、改名、合并、删除属于教研工作，Agent 有完整权限。

### 允许的操作

```bash
python3 scripts/kaodian_profile.py --register / --record / --mastery / --recompute
python3 scripts/kaodian_taxonomy.py  # 词表校验与规范化
```

可以写入：
- `src/knowledge/fenbiTree.json` 的别名段
- `hermes-skills/gd-gongkao-coach/references/solver-canon/**` (考点卡片)
- `hermes-skills/**/knowledge-point-extension.md` (新考点登记)

### 边界条件

1. **新增考点**
   - 必须先 `--register` 登记
   - 标签格式：`模块-一级-二级` (科学推理走 `科学推理-学科-考点`)
   - 不得在会话里临时另造同义标签

2. **删除或合并考点**
   - 必须先说明影响到哪些历史证据 (`kaodian_events` 里有多少条)
   - 必须保留别名映射，不得让历史流水失去归属

3. **改动 fenbiTree.json 的叶子名**
   - 必须同步检查 `scripts/fenbi_taxonomy.py::tags_for_canon_lookup` 的反查
   - 确保改名后仍能命中 solver-canon 里的旧主标签

仅改网页讲解按[网页维护接口](knowledge-content/README.md)操作；画像标签变更按[新增与兼容规约](knowledge-point-extension.md)处理。
