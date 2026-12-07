# 找题与作答数据定位

按以下优先级直接定位，不翻 `server/`、不猜测旧路径：

### 路径一：已提供报告 Markdown
- 用户消息已给出报告绝对路径时，直接 `read_file` 该路径；题号、题目 id、对错、用时以报告为准，**不再查询 `exam.db`**。
- 常见归档目录：
  - AI 练题报告：`/home/ubuntu/ExamSystem/data/practice-reviews/` 与 `/home/ubuntu/ExamSystem/data/practice-reviews/hermes/`
  - 录屏 / 套题复盘：`/home/ubuntu/ExamSystem/data/exam-reviews/`

### 路径二：系统「AI练题 / 全卷模拟」只读查库（用户未贴路径时）
1. **先跑快照拿最新场次标识**（本轮已附快照则复用）：
   ```bash
   python3 scripts/learner_snapshot.py --compact
   ```
   从输出 `最近练习：` 行直接取得最近交卷的批次名（如 `collected-original-mock-gd-2027-zg-03`）、正确数与时间。
2. **只读查询 SQLite**（本机用 `python3` 以只读模式连接 `/home/ubuntu/ExamSystem/data/exam.db`）：
   - 数据库路径：`/home/ubuntu/ExamSystem/data/exam.db`（URI：`file:/home/ubuntu/ExamSystem/data/exam.db?mode=ro`）
   - 核心表与字段：
     - `practice_sessions`：场次表（`id`, `category` 存批次 `batch_id`, `total`, `correct`, `duration_sec`, `started_at`, `ended_at`, `profile_reviewed_at`, `audit_of_session_id`）
     - `practice_answers`：逐题作答（`session_id`, `question_id`, `user_answer`, `is_correct`, `time_spent_sec`, `answered_at`；同题取 `MAX(id)`）
     - `questions`：题库表（`id`, `external_id`, `batch_id`, `source`, `category`, `sub_category`, `question_type`, `content`, `options`, `correct_answer`, `explanation`, `stem_images`, `explanation_images`, `tags`, `material_id`）
     - `materials`：资料分析等共享材料（`id`, `content`, `images`）
     - `practice_drafts`：草稿索引（`session_id`, `question_id`, `filename`）
   - **卷名别名映射**：前端显示名（如「超格三」「中公」「第 3 套」）通常在 `questions.source` 而非 `batch_id`。找不到时先执行：
     ```sql
     SELECT DISTINCT batch_id, source FROM questions
     WHERE source LIKE '%关键词%' OR batch_id LIKE '%关键词%';
     ```
   - **手写草稿原图路径**：`/home/ubuntu/ExamSystem/data/draft-images/<filename>`
   - **题干/材料/选项图片物理根路径**：`/home/ubuntu/ExamSystem/public/`（数据库内 URL 如 `/q-images/...` 对应 `public/q-images/...`）

### 路径三：外部上传 PDF 与本地真题库
- 粉笔 / 外部上传 PDF：`/home/ubuntu/ExamSystem/data/uploads/YYYY.MM.DD/pdf/`（未指定文件时取最新修改的 PDF，用 `fitz` 抽文本核对作答）
- 本地广东真题 JSON 库：`/home/ubuntu/ExamSystem/data/zhenti/*.json`

### 路径四：网页「录屏上传」做题视频
- 视频存放目录：`/home/ubuntu/ExamSystem/data/exam-videos/`（文件名为 `YYYYMMDD-HHMMSS_<备注或原名>.<ext>`，未指定具体文件时按修改时间取最新视频）
