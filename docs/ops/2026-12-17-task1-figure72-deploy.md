# Task1 · 图推 72 题静态试练生产发布

2026-12-17，Asia/Shanghai。15:50 开始部署准备，15:51:37 核对生产基线。

## 上线范围

[Neon 独立审计原文](2026-12-17-task1-neon-audit-round1.log) 的结论为 **VERDICT: PASS**，0 项阻塞、4 项主要注意事项、5 项次要问题。全部 72 题通过双票盲解和 SVG 回读。未做真人盲测，部分题存在捷径或浅色线条，移动端字体、弱网加载和 iPad 草稿需继续观察。

采用「AI 练题 → 图推试练」按需加载静态题册。平面 7 组、空间 5 组，每组 6 题。试练作答只驻留页面内存。此次不执行正式入库，不改表。将来如需正式使用，另按需小批审核，保留本地出图环境，避免用主仓试导写入正式图片目录。

预部署备份位于 `/home/russellyuan/backups/examsystem-pre-task1-20261217-074953/`。已在临时副本核实恢复源为 `data__exam.db`，同目录的 4 KB 文件 `exam.db` 不作恢复源。报告里图推的 0 与实库不符，按 `category='判断推理' AND sub_category='图形推理'` 在备份和生产库均查得 105 题。

## 发布和验收记录

以下时间均为 2026-12-17 上海时间。

| 时间 | 操作 | 结果 |
| --- | --- | --- |
| 15:49:24 | Neon 审计结束 | PASS。原文按字节复制，SHA-256 为 `280140c610b09429c02b44bf7ecc4ecc468c4d842cd1ab17761128cfc742a834` |
| 15:51:37 | 只读生产快照、备份副本核对 | 下表 12 项全部一致，SQLite `quick_check` 返回 `ok` |
| 15:52 | 发布前检查 | 昨夜 `data/manual-figure-lab/20261216-night/archive/code.json` 的 43 项前后摘要全部匹配。已另存原首页并核对原站响应 |
| 15:52:40–15:52:55 | 仓库根执行 `npm run build` | Node 22.24.0、Vite 8.0.9，退出码 0。`scripts/build-web.mjs` 先发布资源、保留旧哈希，再原子切换 `dist/index.html`。Vite 提示部分分块大于 500 kB，试练按需加载约 2.60 MB，gzip 约 171 kB |
| 15:52:55 | systemd、监听、HTTP 检查 | `examsystem.service` 与 `examsystem-web.service` 均 active/running，`0.0.0.0:3001`、`0.0.0.0:5173` 均监听。直连 API 与网页代理的 `/api/health` 均返回 200、`ok=true`。没有 server 变更，静态服务按请求读磁盘，两服务均未重启 |
| 15:54:07–15:55:01 | Chromium 133 访问生产站 `http://127.0.0.1:5173/` | 首页、AI 练题、12 组试练、交卷、图解、重做及退出重进全部通过 |
| 15:55:07 | 只读复验 | 12 项计数、数据库快照、主文件和 WAL 摘要一致。正式图片目录的路径、文件大小及修改时间清单不变 |

生产首页与 `dist/index.html` 逐字节一致，SHA-256 为 `cfeea5f8156952bcfd8ab53d0162769394156fcbe1e98447d2a9677d1f430f81`。下列生产资源均经 HTTP 取回并与本机产物比对。

- `index-C3pCf1r8.js`、`jsx-runtime-m7G7yzlP.js`、`style-D3grXFJQ.css`
- `AIQuizHome-DfW-Aj-H.js`、`Library-vbiiVYJt.js`。试练脚本的 SHA-256 为 `820388dfd3e3ad1fb8400a27f8a3d440f49af175c6d5761526a7c18816b485c1`

### 浏览器实测

首次启动无头浏览器时导航文本定位超时。独立 HTML 样例复现文字尺寸为 0×0，加载 `tmp/figure-check-venv/activate.sh` 中的中文字体配置后恢复为 41×19。未调整生产代码、构建或断言，原脚本完整通过。两次临时登录均已注销并复核失效。

- 通过生产鉴权，首页点击「AI 练题」，确认题组列表接口返回 200，打开「图推试练」后才请求题册。页面显示 72 题，仅有平面 42 和空间 30 两个模块。
- 逐个点击平面 7 组、空间 5 组。每组答 6 题，刻意错首题，12 组均显示 5/6。逐题核对 72 个不同 ID、答案、解析文字，以及 72 张题图和 72 张图解。全部为 SVG data URL，浏览器解码成功、有正尺寸，内容与本次审定题册逐字相符。
- 题图与图解共 4 次放大、查看细节和关闭。桌面视口 1440×980，并抽测 390×844、820×1180 两种视口，试练内容无横向溢出。移动端使用 Chromium 模拟尺寸，未覆盖真机 Safari。重做清空本组，退出后重新进入无作答或分数残留。
- 测试浏览器仅放行本站只读请求，登录及注销单独处理。完整一轮在首页和 AI 练题启动阶段有 5 次练习相关 GET，已在浏览器端拦下 2 次启动期间的偏好同步写请求。试练期间父页面有 12 次出题队列 GET 轮询，`/api/practice` 请求 0，写请求 0，`study-log-change` 事件 0，页面异常和 HTTP 错误 0。没有创建或清理正式练习会话，未执行 `import-batch` 或 `quiz_lite` 入库。

## 正式数据核对

使用 SQLite `mode=ro`、`query_only=ON`，每次在同一读事务内取数。快照包含 WAL 中已提交的数据。

| 指标 | 部署前 | 部署后 | 差值 |
| --- | ---: | ---: | ---: |
| questions_total | 8987 | 8987 | 0 |
| 判断推理 / 图形推理 | 105 | 105 | 0 |
| practice_sessions | 404 | 404 | 0 |
| practice_answers | 5844 | 5844 | 0 |
| practice_drafts | 3847 | 3847 | 0 |
| mistakes | 1160 | 1160 | 0 |
| ai_daily_batch_runs | 156 | 156 | 0 |
| kaodian_profile | 303 | 303 | 0 |
| kaodian_events | 3827 | 3827 | 0 |
| kaodian_debts | 108 | 108 | 0 |
| kaodian_learning | 1 | 1 | 0 |
| materials | 414 | 414 | 0 |

| SHA-256 对象 | 部署前后共同值 |
| --- | --- |
| SQLite `Connection.serialize()` | `0a1b9d1123c7a0253bed331f0e448103c1d720726e0223669125ac515884be5e` |
| `data/exam.db` | `84dc4420d07f5985aacc08dd4e2c2a69ab354191d4ca78d22ad91d2494cee149` |
| `data/exam.db-wal` | `5c62f1a6bc503e6c173b304870ef93ad7bcd62995081d33f1e9c1280b99e5383` |

## Git 回退点

任务开始时本地 `main` 位于 `496f456f9c78e5ba96426718df063773548e7b15`，比远端 `bb3cc31bb7bbbe23a28df83abe0e96b8fa55caad` 领先 33 笔。工作区有 85 个变动路径。按昨夜起点归档对 7 个重叠文件分别暂存旧版和交付版，工作区原文保持不变。

1. `510a311872c1e8a8829755a16d2960415a7b2c49` 保存 P3 前的 49 个既有改动路径，含资料快训、标签校验、考法试点及仅下载地址变化的锁文件。该提交逐项符合昨夜清单的 43 个起点状态。
2. `38910f749faa8720176d6da9a1b677730b8a53bb` 为生产发布提交。清单内 10 项修改、33 项新增，含试练界面、审定题册、脚本、测试和技能文档，另附本记录及审计原文。

### 远端同步记录

15:57 执行 `git push origin main` 时，当前服务器账户没有 GitHub HTTPS 写入凭据，Git 在认证阶段退出，状态码 128。15:58:57 通过 `git ls-remote` 确认远端仍为 `bb3cc31bb7bbbe23a28df83abe0e96b8fa55caad`。生产发布与验收已完成，首次推送未完成。未改写历史，未强制推送。

为保留远端基点到生产发布提交之间的 35 笔提交，已在隔离仓库验证增量包能从上述基点快进到 `38910f7`。包保存在主机的 `/home/russellyuan/backups/examsystem-task1-20261217/figure72-release.bundle`，SHA-256 为 `b23d366c5c772d839768317b2b7cc8b07c55eb3d95a41625b4cde80022faff04`。本节为发布后补记。当前分支保留全部提交。

服务器取得写入权限后，从仓库根目录按下列命令同步并复核。若远端已分叉，停止并核对新增提交。

```bash
set -euo pipefail
git push origin main
test "$(git ls-remote --exit-code origin refs/heads/main | cut -f1)" = "$(git rev-parse HEAD)"
git status -sb
```

## 回滚操作

本次没有执行回滚。网页问题优先只回退前端。下面各段独立执行，运行前进入仓库根目录。构建或核验报错时停止，不继续切换服务。

### 快速切回原首页

发布时已保留旧资源并确认原入口脚本、样式和运行时仍返回 200。先核实当前仍是本次发布，再原子替换首页。静态服务按请求读取文件。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
old=/home/russellyuan/backups/examsystem-pre-task1-web-20261217-0750/index.html
echo "98b64b4bd4bf815836797ac0cd88d6e2e2e41f0d123988687f45aa14c73b0b1d  $old" | sha256sum -c -
echo 'cfeea5f8156952bcfd8ab53d0162769394156fcbe1e98447d2a9677d1f430f81  dist/index.html' | sha256sum -c -
for file in index-DcaltqKF.js jsx-runtime-m7G7yzlP.js style-Cs1INEB0.css; do
  curl -fsS --noproxy '*' "http://127.0.0.1:5173/assets/$file" -o /dev/null
done
pending=$(mktemp dist/.task1-rollback.XXXXXXXX)
install -m 644 "$old" "$pending"
mv -T "$pending" dist/index.html
curl -fsS --noproxy '*' http://127.0.0.1:5173/ | cmp - "$old"
```

### 必要时按旧提交重建

先确认没有后续发布或本地工作需要保留。此操作停留在分离的 HEAD，不移动 main。恢复新版时切回 `main` 再构建。API 代码相同，无需重启 API。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
test -z "$(git status --porcelain)"
git checkout --detach 510a311872c1e8a8829755a16d2960415a7b2c49
npm run build
systemctl --user restart examsystem-web.service
systemctl --user is-active examsystem-web.service examsystem.service
curl --retry 5 --retry-connrefused --noproxy '*' -fsS http://127.0.0.1:5173/ | cmp - dist/index.html
curl --noproxy '*' -fsS http://127.0.0.1:3001/api/health
```

### 仅在确认正式数据损坏时单独恢复

本次静态发布未改动数据库，常规回退跳过本段。恢复整库会让备份之后的新增记录离开当前库。先核对新增记录，安排停写并确认已保留需合并的数据。恢复前在独立目录验证备份，随后停服务，移存当前主文件及全部旁文件。不要把新旧 WAL 混用。若停服后任何一步报错，保持停写并检查移存目录。

已在临时目录分别检验单独的 `data__exam.db` 和带配套 WAL 的副本。两者均通过 12 项计数和 `quick_check`。单文件副本除 SQLite 的 100 字节文件头外全部内容与生产快照一致，带配套 WAL 的副本连同文件头也一致。以下使用已核实可独立恢复的单文件，旁文件由 SQLite 重新建立。

```bash
set -euo pipefail
cd /home/russellyuan/ExamSystem
B=/home/russellyuan/backups/examsystem-pre-task1-20261217-074953
umask 077
save=$(mktemp -d data/.before-task1-restore.XXXXXXXX)
echo "恢复暂存与原库移存目录 $save"
install -m 600 "$B/data__exam.db" "$save/restore.db"
echo "090e369ad12a4417caa60994d0db4110867c7aa517548e2e6d39a1e559f61158  $save/restore.db" | sha256sum -c -
python3 - "$save/restore.db" <<'PY'
import sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro&immutable=1', uri=True)
assert db.execute('PRAGMA quick_check').fetchall() == [('ok',)]
assert db.execute("SELECT count(*) FROM questions WHERE category='判断推理' AND sub_category='图形推理'").fetchone()[0] == 105
expected = dict(questions=8987, practice_sessions=404, practice_answers=5844,
                practice_drafts=3847, mistakes=1160, ai_daily_batch_runs=156,
                kaodian_profile=303, kaodian_events=3827, kaodian_debts=108,
                kaodian_learning=1, materials=414)
for table, n in expected.items():
    assert db.execute('SELECT count(*) FROM ' + table).fetchone()[0] == n, table
db.close()
PY
systemctl --user stop examsystem-web.service examsystem.service
if fuser data/exam.db; then
  echo '仍有进程占用数据库，停止恢复'
  exit 1
fi
for file in data/exam.db data/exam.db-wal data/exam.db-shm data/exam.db-journal; do
  if test -e "$file"; then
    mv "$file" "$save/"
  fi
done
mv "$save/restore.db" data/exam.db
systemctl --user start examsystem.service examsystem-web.service
systemctl --user is-active examsystem.service examsystem-web.service
for port in 3001 5173; do
  curl --retry 5 --retry-connrefused --noproxy '*' -fsS "http://127.0.0.1:$port/api/health"
done
```

恢复后再次按上表只读复核。移存目录保留在本机，直至确认无新增数据需要找回。

## 远端同步补记（ExamBot）

2026-12-17 Asia/Shanghai 约 16:05 后：服务器本机仍无 GitHub HTTPS 写入凭据。已在 Grok Bot 盒子上用已登录的 `gh`（OnionLocker）从 `gcp-debian:/home/russellyuan/ExamSystem` 快进拉取并执行 `git push origin main`。

- 推送前远端：`bb3cc31bb7bbbe23a28df83abe0e96b8fa55caad`
- 推送后远端/本地 HEAD：`1373c303a1dd1e9f00e64962d2d6906303b671b5`
- 服务器已 `git fetch origin main`，`main` 与 `origin/main` 对齐。
