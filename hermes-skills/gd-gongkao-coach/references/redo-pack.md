# 复盘重做打包

这是独立任务，放在新会话里做。先读取用户选中的 AI 练题复盘报告；没有报告路径或场次 id 时，请用户在 Hermes 里选中那场复盘，不凭旧聊天印象猜题号，也不查数据库。只选报告中确实作答过、需要重新认真做的历史原题：错题/空题、连续未掌握或解题步骤需要重建的题。一次粗心且已掌握、连续两次答对的不入选；合格题 1–15 道即可，不凑数、不生成或改写题目。

资料分析、政治理论、常识判断按同考点新材料复测，避开原题记忆。资料复测方式见[资料分析复盘模板](answer-parse-template.md)。

通过 `node /home/ubuntu/ExamSystem/scripts/create-redo-pack.mjs` 的标准输入提交 JSON，包含 `title`、`source_session_id`、`reason_summary`、`items`；每个 item 包含报告里的 `question_id`、具体 `reason`、`priority` 和现有 `knowledge_tags`。命令校验题目属于来源场次，成功回执才算创建；不要用需要网页 token 的 API 请求。打包不新增作答证据、不触发复盘封存。完成后告诉用户在「AI 练题 → 复盘重做」查看。
