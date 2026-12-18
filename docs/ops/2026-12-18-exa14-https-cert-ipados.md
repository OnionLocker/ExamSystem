# EXA-14 · 5173 HTTPS 换证与 iPadOS 兼容性排查

2026-12-18（Asia/Shanghai） · `/home/russellyuan/ExamSystem` · `main` · 归档前 HEAD `ee696fb`

**[公网 HTTPS 首页](https://34.146.252.239:5173/)与 `/api/health` 均返回 200。** TLS 1.2 和 1.3 在显式信任新证书后通过公网 IP 校验。未接入报错的 iPad，Safari / Edge 真机结果待确认。

## 0. 已复现的故障

旧版 `ensureTls()` 仅在文件缺失时生成证书。`hostname -I` 看不到公网入口，旧 SAN 还保留了先前的内网 IP `10.1.0.8`。把旧证书指定为信任锚后，`openssl verify -verify_ip 34.146.252.239` 仍报 `error 64: IP address mismatch`。[RFC 9525 §6.4](https://www.rfc-editor.org/rfc/rfc9525.html#section-6.4) 要求 IP 与 SAN 中的 iPAddress 精确匹配。

旧证书有效期 3650 天，标记为 `CA:TRUE`，缺少 KU 和 EKU。[Apple HT210176](https://support.apple.com/en-us/103769) 要求服务器证书具有 `serverAuth` 等属性。[HT211025](https://support.apple.com/en-us/102028) 的 398 天限制适用于预装根 CA 签发的证书。本部署也采用 398 天上限，新签 365 天。

旧版只看首字节 `0x16`，暂停后将收到的整块数据退回。Node 22.24.0 的 TLS 初始化先读取已有缓冲，旧代码随后才在下一轮回调中恢复原始 socket。旧版分片、合并写入测试均通过，未观察到 ClientHello 丢字节。没有真机握手记录，无法把 `ERR_SSL_PROTOCOL_ERROR` 唯一归因于某项证书缺陷。

## 1. 服务端修改

- [server/prod.js](../../server/prod.js) 绑定端口成功后才检查证书。文件缺失、过期、未生效、有效期超限、密钥不匹配、自签名损坏、算法或扩展不符、必要 SAN 缺失时，在私有临时目录生成并复核新证书，再替换文件。合规证书复用。检查在进程启动时执行。
- SAN 固定包含 `34.146.252.239`、`127.0.0.1` 和 `localhost`，合并本机 IP 与进程环境变量 `PUBLIC_IP`、`CERT_SANS`。追加值按逗号或空白分隔，可写裸 IP、主机名或带 `IP:` / `DNS:` 前缀的名称。
- TCP 以 `pauseOnConnect` 接入，首次 `readable` 时读出并原样退回全部缓冲。HTTP 交给解析器后恢复读取，HTTPS 由 `TLSSocket` 接管，不再额外恢复底层 socket。等待升级时暂停客户端，保留双方握手后的缓冲。上游拒绝升级时写完响应再关闭，修复 HTTPS 返回 401 后的 `unexpected EOF`。

## 2. 换证、重启与回滚

1. 17:40 将旧证书、私钥和启动器备份到 `/tmp/exa14-https.bkAPartB/backup/`，目录权限 `0700`，文件 `0600`。用 `cmp` 核对证书与私钥副本。
2. 发现用户级 `examsystem-web.service` 每 3 秒重试，因原进程 PID `343349` 占用端口持续报 `EADDRINUSE`。用户日志显示 17:42:02 该单元执行了新版换证逻辑，原进程仍提供旧证书。停止重复的前端单元，保留其 enabled 配置。最终版已将换证移到绑定成功后，隔离验证重复启动不再改写证书。
3. 17:46 从仓库根重启 5173。首次 `nohup` 进程随执行会话退出，改用 `setsid nohup node server/prod.js >> /tmp/examsystem-prod.log 2>&1 </dev/null &`，验证会话结束后 PID `629642` 仍监听。3001 的 `examsystem.service` 始终为 PID `45777`，重启次数为 0。

如需回滚，先确认 5173 的实际监听进程并停止该进程，成套恢复备份的启动器和两个 PEM，再从仓库根启动。仅恢复旧证书会触发新版重新签发。`/tmp` 备份可能随系统清理失效。

## 3. 线上与隔离验收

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

## 4. 全仓检查与提交范围

- `node --check server/prod.js`、`node_modules/.bin/eslint server/prod.js` 和 `git diff --cached --check` 通过。
- `npm run lint` 退出码 1，19 个错误，0 个警告。`src/aiPractice/WeaknessPanel.jsx:57` 的 `react-hooks/set-state-in-effect` 在 `git archive ee696fb` 副本中单独复现。另 18 个错误来自已忽略的 `tmp/figure-sandbox-*/src/studyLog/heatmap.js:51`。
- `npm test` 使用临时数据库，另用 Landlock 禁止测试写入正式数据。首次默认 Python 缺少 Pillow、CairoSVG，Vite 缓存也受写入限制，60/104 通过。加载 `tmp/figure-check-venv/activate.sh` 并允许缓存写入后，工作区 90/104 通过，含 `test-loading.mjs`。失败项中 5 项触及 inotify 上限，另有 Playwright 依赖、系统字体及其他模块的断言问题。
- 改动前 `ee696fb` 副本也是 90/104，与工作区有 13 个相同的失败脚本。工作区独有的 `test-math-text.mjs` 报监听上限，基线独有的 `test_figure_difficulty.py` 超时。工作区的写入限制还阻止了一项主题测试创建临时文件，该脚本在允许写入的基线副本中仍有计数断言失败。
- 将本次代码放入临时源码副本，缩小 Vite 监听范围并加载已有 Python Playwright，`npm test` **95/104**。5 项监听失败和申论浏览器测试均通过。仍有 9 个失败脚本，其中 8 个也在基线失败，涉及试卷排序、图形测试超时与 JSON 解析、出题规则、主题计数、资料题选项间距和缺少系统 CJK 字体。另 1 个 `test_shenlun.py` 缺少原文资料，接入只读资料后单独复测 66/66 通过。三次完整环境对照中的 `test-loading.mjs` 均通过，全仓检查仍未全绿。

本地提交仅包含 `server/prod.js` 与本文。未修改正式题库、学习数据或已导入题集。`.gitignore:17` 继续忽略 `server/certs/`，两份 PEM 均未被跟踪或暂存。未推送。
