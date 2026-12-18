# EXA-14 · 5173 HTTPS 换证与 iPadOS 兼容性排查

2026-12-18（Asia/Shanghai） · `/home/russellyuan/ExamSystem` · `main` · 首轮基线 `ee696fb` · 第二轮基线 `70057a2`

**第二轮已将 5173 交回用户级 `examsystem-web.service`，验收时 PID 为 `643804`。** [公网 HTTPS 首页](https://34.146.252.239:5173/)与 `/api/health` 均返回 200。TLS 1.2 和 1.3 在显式信任新证书后通过公网 IP 校验。未接入报错的 iPad，Safari / Edge 真机结果待确认。

## 0. 已复现的故障

旧版 `ensureTls()` 仅在文件缺失时生成证书。`hostname -I` 看不到公网入口，旧 SAN 还保留了先前的内网 IP `10.1.0.8`。把旧证书指定为信任锚后，`openssl verify -verify_ip 34.146.252.239` 仍报 `error 64: IP address mismatch`。[RFC 9525 §6.4](https://www.rfc-editor.org/rfc/rfc9525.html#section-6.4) 要求 IP 与 SAN 中的 iPAddress 精确匹配。

旧证书有效期 3650 天，标记为 `CA:TRUE`，缺少 KU 和 EKU。[Apple HT210176](https://support.apple.com/en-us/103769) 要求服务器证书具有 `serverAuth` 等属性。[HT211025](https://support.apple.com/en-us/102028) 的 398 天限制适用于预装根 CA 签发的证书。本部署也采用 398 天上限，新签 365 天。

旧版只看首字节 `0x16`，暂停后将收到的整块数据退回。Node 22.24.0 的 TLS 初始化先读取已有缓冲，旧代码随后才在下一轮回调中恢复原始 socket。旧版分片、合并写入测试均通过，未观察到 ClientHello 丢字节。没有真机握手记录，无法把 `ERR_SSL_PROTOCOL_ERROR` 唯一归因于某项证书缺陷。

## 1. 服务端修改

- [server/prod.js](../../server/prod.js) 绑定端口成功后才检查证书。文件缺失、过期、未生效、有效期超限、密钥不匹配、自签名损坏、算法或扩展不符、必要 SAN 缺失时，在私有临时目录生成并复核新证书，再替换文件。合规证书复用。检查在进程启动时执行。
- SAN 固定包含 `34.146.252.239`、`127.0.0.1` 和 `localhost`，合并本机 IP 与进程环境变量 `PUBLIC_IP`、`CERT_SANS`。追加值按逗号或空白分隔，可写裸 IP、主机名或带 `IP:` / `DNS:` 前缀的名称。
- TCP 以 `pauseOnConnect` 接入，首次 `readable` 时读出并原样退回全部缓冲。HTTP 交给解析器后恢复读取，HTTPS 由 `TLSSocket` 接管，不再额外恢复底层 socket。等待升级时暂停客户端，保留双方握手后的缓冲。上游拒绝升级时写完响应再关闭，修复 HTTPS 返回 401 后的 `unexpected EOF`。

## 2. 5173 托管沿革、换证与回滚

### 2.1 EXA-14 开始前的实际监听者

- [Task 1](2026-12-17-task1-figure72-deploy.md) 至 [Task 5](2026-12-17-task5-spatial3d-unfold.md) 记录了用户级 `examsystem-web.service` 托管 5173。[Task 2](2026-12-17-task2-spatial3d-threeview.md) 等记录的前端 PID 为 `45778`，与用户日志中的启动记录和服务 cgroup 一致。[Task 8 第 7 节](2026-12-17-task8-tuxing-kexue-4sets.md) 记录重启了 `node server/prod.js`，未注明启动方式。
- 12 月 18 日 01:08:42（UTC 12 月 17 日 17:08:42），`journalctl --user -u examsystem-web.service` 记录原实例结束。01:08:44 启动的 `343349` 抢先监听了 5173。01:08:45 单元发起首次自动重启，01:08:46 其新进程 `343359` 报 `EADDRINUSE`，此后单元按 `RestartSec=3` 反复重试。
- PID `343349` 已退出。本轮核对首轮留存的 `/tmp/exa14-codex.log`，其中 `ps`、`ss` 和 `/proc/343349/cgroup` 快照显示，监听者为 `node server/prod.js`，PPID 为 1，标准输出指向 `/tmp/examsystem-prod.log`，cgroup 为 `/user.slice/user-1001.slice/session-705.scope`。`journalctl -u session-705.scope` 显示 SSH 于 01:08:47 断开，作用域直到 17:46:20 才释放。**改动前的 343349 是 SSH 会话遗留进程，未受前端服务守护。** 端口冲突在 EXA-14 开始前已经存在。

### 2.2 首轮换证与 Neon 审计

1. 17:40 将旧证书、私钥和启动器备份到 `/tmp/exa14-https.bkAPartB/backup/`，目录权限 `0700`，文件 `0600`。用 `cmp` 核对证书与私钥副本。
2. 17:42:02 单元重试时执行新版换证逻辑，原进程仍提供旧证书。17:45:38 停止前端单元，保留 enabled 配置。首轮提交已将换证移到绑定成功后，隔离验证重复启动不再改写证书。
3. 17:46 停止 `343349`。首次 `nohup` 进程随执行会话退出，随后用 `setsid nohup` 启动的 PID `629642` 继续监听，PPID 为 1，位于 `session-888.scope`。

**Neon 首轮审计 `70057a2` 的结论为 `VERDICT: FAIL`**（`/tmp/exa14-neon-audit.log`）。唯一阻断项是 5173 仍由孤儿进程监听，前端单元为 `enabled`、`inactive (dead)`，`MainPID=0`，`NRestarts=18361`。孤儿进程退出后无人拉起，常规重启单元则会再次触发端口冲突。

### 2.3 第二轮接管与复测

12 月 18 日 18:20:26（10:20:26 UTC），核对 `ss`、命令行、工作目录和 cgroup 后，仅向 5173 的唯一监听者 `629642` 发送 SIGTERM。确认进程退出、端口释放后依次执行以下命令，未改动单元文件。

```bash
systemctl --user reset-failed examsystem-web.service
systemctl --user start examsystem-web.service
systemctl --user show examsystem-web.service -p ActiveState -p SubState -p MainPID -p ControlGroup -p NRestarts
ss -ltnp '( sport = :5173 or sport = :3001 )'
cat "/proc/$(systemctl --user show examsystem-web.service -p MainPID --value)/cgroup"
```

| 检查 | 第二轮结果 |
|---|---|
| 5173 托管 | `active (running)`，`enabled`，`Restart=always`，`Linger=yes`，`NODE_ENV=production`。唯一监听 PID 与 `MainPID` 均为 `643804`，`NRestarts=0`。启动后日志无端口冲突、重签或降级记录 |
| cgroup | `ControlGroup` 与 `/proc/643804/cgroup` 路径均为 `/user.slice/user-1001.slice/user@1001.service/app.slice/examsystem-web.service`，对应 `cgroup.procs` 包含 `643804` |
| 3001 | `examsystem.service` 始终 active，监听 PID `45777`、启动时间和 `InvocationID` 均未变化，`NRestarts=0` |
| 证书复用 | 切换前后公网与磁盘 SHA-256 指纹均与第 3 节一致。两份 PEM 的 inode 和修改时间不变，未重签。SAN 仍含 `IP:34.146.252.239`，有效期 365 天 |
| 公网 TLS | 按第 3 节的 `openssl s_client` 参数显式信任磁盘证书并校验 IP，TLS 1.2、1.3 均为 `Verification: OK`，返回码 0 |
| 公网 HTTP / HTTPS | `curl --noproxy '*'` 直连 `34.146.252.239:5173`，HTTPS 使用 `--cacert server/certs/cert.pem`。两个首页均为 200，正文均与 `dist/index.html` 逐字节一致（1091 字节）。HTTPS `/api/health` 返回 200，`ok=true`，`service=exam-system-backend` |

采纳非阻断建议 1，在 `proxyUpgrade()` 拒绝分支的 `clientSocket.end()` 前调用 `clientSocket.resume()`。隔离测试使用回环临时端口和模拟上游，待服务端暂停读取并积压 6 字节后再返回 401。基线 HTTP、HTTPS 均在客户端关闭 300 毫秒后仍有 6 字节未读，服务端 socket 未关闭。修复后每种协议各 5/5 返回完整 401、缓冲清空并触发关闭，最终前端连接数为 0。两种协议的普通 401 和 101 双向数据转发也均通过。`node --check server/prod.js` 和 `node_modules/.bin/eslint server/prod.js` 通过。

### 2.4 回滚

- 仅回退第二轮代码时，先确认 `server/prod.js` 没有其他待保留的修改。在仓库根执行 `git restore --source=70057a2 --worktree -- server/prod.js`，再执行 `systemctl --user restart examsystem-web.service`。保留现有证书和 systemd 托管，旧版会重新出现拒绝升级后连接滞留的问题。
- 如需完整回退到换证前，先确认第 2.2 节备份仍可用且证书和私钥配对。`/tmp` 可能已被清理。执行 `systemctl --user stop examsystem-web.service`，确认 5173 已释放，成套恢复备份中的 `prod.js` 到 `server/`、两个 PEM 到 `server/certs/`，私钥权限保持 `0600`。执行 `systemctl --user start examsystem-web.service`。只恢复旧 PEM 会触发新版重签，完整回退则会恢复旧证书的公网 IP 不匹配问题。
- 回滚后复核第 2.3 节的监听 PID、cgroup、日志和访问结果。始终通过用户级前端单元启停 5173，保持 3001 运行。

## 3. 首轮线上与隔离验收

从部署主机直连公网地址，绕过代理。线上两个 TLS 版本返回的 SHA-256 指纹均与磁盘一致。

```text
8E:B4:4A:48:8C:F3:FE:D6:88:9C:14:ED:26:4F:19:02:92:3F:03:84:C3:D8:83:71:90:C1:23:28:78:86:C5:26
```

| 检查 | 结果 |
|---|---|
| `openssl x509 -in server/certs/cert.pem -text -noout` | v3，RSA 2048，SHA-256。UTC 2026-12-18 09:42:02 至 2027-12-18 09:42:02，共 365 天 |
| 扩展 | Basic Constraints 为 critical `CA:FALSE`，KU 为 critical `Digital Signature, Key Encipherment`，EKU 为 `TLS Web Server Authentication` |
| SAN | `DNS:localhost`，IP 包含 `127.0.0.1`、`34.146.252.239`、`10.146.0.2`、`172.17.0.1`、`172.18.0.1` |
| `openssl s_client -connect 34.146.252.239:5173` | 分别用 `-tls1_2`、`-tls1_3` 均握手成功。加 `-CAfile server/certs/cert.pem -verify_ip 34.146.252.239 -verify_return_error` 均为 `Verification: OK` |
| ClientHello | Python `ssl.MemoryBIO` 配合 `TCP_NODELAY`，首字节单独发送，1.2 的 209 字节分 21 次写入，1.3 的 1478 字节分 96 次写入。每版另将 3 条 TLS 记录一次写入。4/4 握手并 GET 首页 200 |
| HTTP / HTTPS 首页 | `curl -sv` 与 `curl -skv` 均为 200，正文均与 `dist/index.html` 逐字节一致。HTTPS 改用 `--cacert server/certs/cert.pem` 仍为 200。两种协议各 6 条连接拆分请求并连续发送两次，合计 24/24 响应正确 |
| HTTPS API | `GET /api/health` 返回 200，`ok=true`，服务名 `exam-system-backend` |
| WebSocket | [3001 入口](../../server/index.js) 已无 Hermes 升级处理器。直连上游和经 HTTP / HTTPS 代理请求 `/api/hermes/ws` 均返回 401，curl 均正常退出。另用临时上游隔离验证，WS、WSS 各 5/5 返回 101，校验 `Sec-WebSocket-Accept`，未发送业务帧 |
| 隔离证书测试 | 23/23 通过，覆盖缺失、损坏、到期、398/399 天边界、错误扩展、密钥、SAN 配置与合规复用 |

默认信任库下 OpenSSL 仍报告 `self-signed certificate`。[Apple 对手动安装证书的说明](https://support.apple.com/en-us/102390) 涉及根证书信任。本次生成的是自签服务器叶证书。若 iPad 仍拒绝访问，需使用设备信任的 CA 签发匹配该入口的服务器证书，不能假定浏览器会提供「继续访问」。

## 4. 首轮全仓检查与提交范围

- `node --check server/prod.js`、`node_modules/.bin/eslint server/prod.js` 和 `git diff --cached --check` 通过。
- `npm run lint` 退出码 1，19 个错误，0 个警告。`src/aiPractice/WeaknessPanel.jsx:57` 的 `react-hooks/set-state-in-effect` 在 `git archive ee696fb` 副本中单独复现。另 18 个错误来自已忽略的 `tmp/figure-sandbox-*/src/studyLog/heatmap.js:51`。
- `npm test` 使用临时数据库，另用 Landlock 禁止测试写入正式数据。首次默认 Python 缺少 Pillow、CairoSVG，Vite 缓存也受写入限制，60/104 通过。加载 `tmp/figure-check-venv/activate.sh` 并允许缓存写入后，工作区 90/104 通过，含 `test-loading.mjs`。失败项中 5 项触及 inotify 上限，另有 Playwright 依赖、系统字体及其他模块的断言问题。
- 改动前 `ee696fb` 副本也是 90/104，与工作区有 13 个相同的失败脚本。工作区独有的 `test-math-text.mjs` 报监听上限，基线独有的 `test_figure_difficulty.py` 超时。工作区的写入限制还阻止了一项主题测试创建临时文件，该脚本在允许写入的基线副本中仍有计数断言失败。
- 将本次代码放入临时源码副本，缩小 Vite 监听范围并加载已有 Python Playwright，`npm test` **95/104**。5 项监听失败和申论浏览器测试均通过。仍有 9 个失败脚本，其中 8 个也在基线失败，涉及试卷排序、图形测试超时与 JSON 解析、出题规则、主题计数、资料题选项间距和缺少系统 CJK 字体。另 1 个 `test_shenlun.py` 缺少原文资料，接入只读资料后单独复测 66/66 通过。三次完整环境对照中的 `test-loading.mjs` 均通过，全仓检查仍未全绿。

本地提交仅包含 `server/prod.js` 与本文。未修改正式题库、学习数据或已导入题集。`.gitignore:17` 继续忽略 `server/certs/`，两份 PEM 均未被跟踪或暂存。未推送。
