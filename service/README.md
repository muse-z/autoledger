# macOS 邮件后台任务

服务由当前用户的 LaunchAgent `com.muse-z.autoledger.mail` 管理。登录时运行，之后每 5 分钟运行一次。每次最多处理五页，每页 20 封。成功后退出，等待下一次唤醒。睡眠或退出登录期间无法收信，下一次从 SQLite 进度续收。

## 配置与部署

在 `~/Library/Application Support/com.muse-z.autoledger/worker/config.json` 本机配置以下字段。目录权限 700，文件权限 600。不要把个人配置提交到仓库。

- `user` 为邮箱地址，`host` 限定 QQ IMAP 服务器，`service` 为已有通用密码钥匙串条目的服务名，账户名与 user 一致。授权码只从钥匙串读取。
- `sender` 和 `subject` 为发件邮箱和完整主题。匹配发件地址不能验证邮件真实性。
- `accountId` 为 Mac 现有账本账户 ID，`provider` 可选 pi、codex 或 claude。订阅 CLI 可能在云端处理脱敏后的邮件正文。
- `validity` 和 `uid` 为已迁移邮箱的 UIDVALIDITY 和最后一个已处理 UID，必须为正整数。首次成功运行后以 SQLite 的 mail_progress 为准。邮箱重编 UID 时会停止推进，须先核对历史摘要。

先初始化 Mac 账本，确认已安装 Bun 和 Rust、本机 CLI 已登录。从仓库根目录运行 `zsh service/install.zsh` 编译并安装。不要同时在客户端启用同一邮箱的内置拉取。

## 运行与验收

```zsh
worker="$HOME/Library/Application Support/com.muse-z.autoledger/worker"
job="gui/$(id -u)/com.muse-z.autoledger.mail"
launchctl print "$job"
tail -20 "$worker/worker.log"
"$worker/autoledger-mail" --check
"$worker/autoledger-mail" --test-cli
launchctl kickstart "$job"
```

只读抽查要求最近的样本能关联到现有流水。CLI 测试只用模拟交易，结果可能命中缓存。后台写入同一 SQLite 文件的 mail_events 表，每封邮件的结果与进度一起提交。邮件摘要唯一。失败则下次重试，日志不记录正文。Mac 客户端启动时和每 30 秒读取结果，确认无歧义的记录合入主账本，其他进入「待确认」。客户端退出后，Rust 服务在收信结束时自动合并，另一个 LaunchAgent `com.muse-z.autoledger.sync` 每 5 分钟检查手机打标和未完成的发布。服务仅在用户登录且 Mac 唤醒时可运行。iPhone 在前台读取 iCloud Drive，文件传输时间由系统决定。

## 关闭客户端时的合并

安装脚本将共用的 TypeScript 规则编译为本地可执行文件 `worker/merge`。Rust 负责进程调度、数据库事务、写入锁和 iCloud 文件协调。后台读取当前 Mac 开发宿主 `com.example.app` 的同步开关、账本标识、已处理进度和待确认队列，不直接改写客户端设置。切换 Mac 宿主标识时要同时迁移设置和更新读取路径。

客户端持有 `writer.lock` 时，后台只收信。客户端退出后后台接管，自动入账通过校验的交易，并按版本合并手机提交的「其他」订单分类、标签和备注。分类歧义回落到「其他」，涉及金额、方向、日期或重复的疑问留待客户端确认，手机冲突保留在请求文件中。主账本、版本和回执在一个 SQLite 事务内提交。文件发布失败时下一轮重试。关闭设备同步后，仍可在 Mac 本地入账，暂停读写云盘。重新打开客户端时优先读取后台已提交的版本和回执。

在仓库根目录运行 `bun scripts/check-background.mjs` 可以用临时 HOME 和独立账本检查合并与发布。

停止并取消登录启动时，分别对 `com.muse-z.autoledger.mail` 和 `com.muse-z.autoledger.sync` 执行 `launchctl bootout "gui/$(id -u)/任务名"`，然后移走 `~/Library/LaunchAgents/` 下对应的两个 plist。保留数据库、配置和钥匙串以便恢复。

## 每日对账

现有收信任务在本地时间 23:30 后第一次运行时生成当晚核对结果，次日 08:00 后重查前一天并发送日报。Mac 睡眠或离线时会延后，失败时下轮重试。按日期记录已发送进度，首次启动从当天开始。日报按交易日期统计主账本，按邮件日期核对指定发件人、主题和来源标识，检查与解析结果之间的金额、方向和日期差异。已忽略、删除或手动修改的交易也可能出现在差异中。核对本身不会改账或推进收信进度。

本机预览今日汇总可运行 `"$HOME/Library/Application Support/com.muse-z.autoledger/worker/autoledger-mail" --report-preview`。预览不会发送或标记已发送。日报保存在服务的 `worker/reports/` 下。

本地配置 `dailyDelivery` 默认为 `mac`（macOS 通知摘要），设置为 `qq` 后通过 QQ SMTP 加密连接发送到同一邮箱，使用钥匙串中的邮箱授权码。邮件方式需要邮箱已开启 SMTP。通知是否显示取决于 macOS 的通知权限和专注模式。发送失败后保留日报并在下个收信周期重试。
