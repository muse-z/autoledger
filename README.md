# 记账本 (autoledger)

基于 [nsh (Native Shell)](https://nsh.dev/zh-CN) 的跨平台记账应用，TSX 编写。

介绍页：<https://muse-z.github.io/autoledger/>（源码在 `docs/`）

## 功能

参照 ezBookkeeping、Ivy Wallet、Cashew、Actual Budget、Firefly III 等开源记账软件的基础功能：

- **明细**：按天分组、每日小计，月份切换，月度收支汇总与预算进度；点击任一笔即可编辑或删除
- **记一笔**：支出 / 收入 / 转账，分类图标网格，选择账户，日期（今天 / 昨天快捷），备注，标签；「再记一笔」连续录入
- **搜索与筛选**：按备注、分类、标签、账户名或金额搜索全部记录，按类型、账户、分类、标签筛选
- **统计**：按月 / 按年，支出或收入的分类环形图（点分类直达明细）、月度趋势柱状图、每日支出、日均
- **账户**：现金、储蓄卡、信用卡、支付宝、微信、投资等；初始余额（信用卡欠款为负）、实时余额、净资产 / 资产 / 负债，账户流水，归档
- **转账**：账户间转账（如还信用卡、充值），不计入收支
- **分类管理**：新增、改名（同步更新历史记录与预算）、图标、排序、隐藏
- **预算**：每月总预算 + 分类预算，进度条，超支提醒
- **周期账单**：每天 / 每周 / 每月 / 每年自动记账（房租、订阅、工资），打开应用时补记错过的
- **导入 / 导出**：CSV 导出与导入（预览后确认，自动新建缺少的账户和分类），完整 JSON 备份与恢复
- **邮件导入**：通过 IMAP 连接 QQ / 163 / 126 / Gmail / Outlook / iCloud 邮箱，自动识别银行信用卡消费提醒、电商/App 收据、支付宝/微信账单
  - 本地固定规则按发件人及关键词筛选。可用自然语言生成候选规则，确认后才启用。域名匹配检查实际地址，不能替代邮件身份验证。
  - Mac 上选择 Codex、Claude Code 或 Pi 处理交易。应用只启动本地命令行程序，不需要填写模型 API Key。备用 CLI 默认关闭。
  - 金额、商户、账户、日期和分类由模型提取。金额原文依据不足、退款、转账、多笔交易或疑似重复均需人工核对。自动、批量入账共用校验。
  - 每页按 UID 升序读取最多 20 封，结果先进入本地待确认列表再更新进度。自动拉取依赖应用运行，启动及每 30 分钟处理一页。
- **iCloud 同步（CloudKit）**：在登录同一 Apple ID 的 iPhone、iPad、Mac 之间同步账本（设置 → iCloud 同步）
  - 用 CKSyncEngine 同步到用户自己的 iCloud 私有数据库，每一笔记录是一条 CKRecord，只传变化的记录
  - 同一笔两边都改了以最后修改的为准；删除会同步（软删除，离线设备晚些上线也不会把删掉的记录带回来）
  - 冲突（服务器上的版本更新）自动合并：本机更新就重传，服务器更新就采用
  - 被另一台设备删掉但仍在使用的账户 / 分类会自动恢复；同一封邮件在两台设备上各导入一次只保留一笔；周期账单不会重复补记
  - 退出或切换 iCloud 账号、在系统设置里删除了 iCloud 中的数据时，同步自动关闭，本机数据保留
- **概览**按本月、今年或累计展示结余、趋势和月度热力图。点击分类或月份可筛选流水。支出按消费原额展示，净支出扣除退款，结余为收入减净支出。转账不计入收支。

## 使用与数据边界

1. 在 Mac 终端登录选用的 CLI。扩展在 ~/.local/bin、/opt/homebrew/bin、/usr/local/bin、/usr/bin 和 /bin 查找程序。登录和订阅由 CLI 管理，模型使用其默认选择。
2. 在「智能记账」检查规则、选择 CLI。选择前不会自动调用。模型服务可能收到标题、正文、发件域、账户名称和分类。邮件地址、连续长号码和部分验证码会遮盖，无法保证完全脱敏。请先用测试邮箱验证。新输入的授权码只用于本次运行。Mac 上点击「测试连接并在 Mac 存入钥匙串」，验证成功后可在后续运行复用。旧版用户请先测试连接再修改设置，设置重新保存时会去掉旧授权码。
3. 先用虚构交易测试主 CLI。此测试不访问邮箱，不写入流水。关闭直接入账，拉取并检查原文和金额依据。若调用失败，可修改 CLI 再拉取。模型不可用不会回退到关键词猜金额。
4. 在「导入」选择 iCloud Drive 的「我的账本/账本.json」，预览后确认。只追加带金额的新记录。历史账户默认不计入净资产。退款保存为带退款标记的入账，统计时单列，原始快照不会被修改。重复导入按旧记录 ID 跳过，已导入记录的后续改动不会同步。

Mac 原生环境（macos 且有 dataDir）通过 Rust 调用系统 sqlite3，存储在 ~/Library/Application Support/com.muse-z.autoledger/ledger.sqlite3。保留最近三版账本 JSON 和七天 AI 解析缓存。没有快照时从原 Storage 读取。其他平台使用 nsh Storage。待确认邮件原文在本机 Storage 中。请定期导出备份，快照与缓存均未加密。

SQLite 快照包含同步时间戳和删除标记。iPhone 使用本机 Storage。「我的」提供账户、旧账导入和同步入口。邮件原文、授权码、待确认队列和 CLI 设置只保留在本机。请在 Mac 复核后同步已入账的流水。自动拉取只在 Mac 客户端运行时生效。

用 `nsh test .` 检查合并、邮件和界面，使用 `nsh test phone.test.tsx --target ios` 检查模拟器。独立核对可运行 `bun scripts/check-ai.mjs`、`bun scripts/check-store.mjs`、`bun scripts/check-sqlite.mjs` 和 `bun scripts/check-legacy.mjs /path/to/ledger.sqlite3 /path/to/账本.json`。

## 环境

邮件收取用 Rust 扩展（`ext/mail-native`，IMAP + TLS），需要安装 Rust 工具链：

```bash
brew install rustup && rustup default stable
```

QQ、163、126 邮箱需先在网页版设置中开启 IMAP 并生成**授权码**，应用里填授权码而不是登录密码。

## iCloud 同步（CloudKit）的配置

CloudKit 只在**签名的正式包**里可用。`nsh run` 的开发宿主和未签名的包没有 CloudKit 权限，同步页会显示「这个版本没有 iCloud 权限」，应用其他功能照常使用。需要 macOS 14 / iOS 17 及以上（更早的系统上同步页提示不可用，记账不受影响）。

1. **Bundle ID 和容器**：把 `nsh.json` 的 `id` 从 `com.example.app` 改成你自己的 Bundle ID，并把容器 ID 一起改成 `iCloud.<你的 Bundle ID>`，共三处：
   `nsh.json` 的 `ios.entitlements`、`macos.entitlements`，以及 `cloud.ts` 的 `CLOUD_CONTAINER`。
2. **Apple Developer 后台**：Identifiers 里为这个 App ID 打开 **iCloud**，选 **CloudKit**，新建并关联上面的容器；
   下载包含 iCloud 能力的 provisioning profile（macOS `.provisionprofile`，iOS `.mobileprovision`）。
3. **打包签名**：

   ```bash
   nsh package --target macos --sign "Developer ID Application: …" --profile 记账本.provisionprofile
   nsh package --target ios --sign "Apple Development: …" --profile 记账本.mobileprovision
   ```

   `nsh.json` 里有 `com.apple.developer.*` 权限后，macOS 不带 profile 的 ad hoc 包会无法启动；只调界面时用 `nsh run .`。
4. **数据结构（schema）**：在开发环境（Development）第一次同步时，CloudKit 会自动创建记录类型：
   `Entry`、`Account`、`Category`、`Recurring`、`Setting`，字段都是 `key`（String）、`payload`（String，记录 JSON）、
   `stamp`（Int64）、`deleted`（Int64）、`schema`（Int64）。同步只按记录区（zone `Ledger`）增量拉取，不需要建索引。
   正式发布前，在 [CloudKit Console](https://icloud.developer.apple.com) 里把 schema **Deploy to Production**，
   并把 `nsh.json` 的 `macos.entitlements` 中 `com.apple.developer.icloud-container-environment` 从 `Development` 改为 `Production`
   （iOS 的 App Store / TestFlight 包自动使用 Production）。
5. **测试清单**（两台登录同一 Apple ID 的设备）：
   - 一台记一笔 / 改金额 / 删除，另一台点「立即同步」或切回前台后看到变化；
   - 两台都离线各改同一笔，联网后两台都变成后改的那一笔；
   - 一台退出 iCloud 或切换账号：同步自动关闭，本机账本还在；
   - 系统设置 → Apple ID → iCloud → 管理储存空间 → 删除本应用数据：同步自动关闭，本机账本还在，重新开启后会重新上传；
   - CloudKit Console 的 Logs / Telemetry 里可以看到请求和错误。

同步状态（CKSyncEngine 的状态和每条记录的服务器版本）保存在应用数据目录的 `cloudkit/` 下。
合并规则在 `sync.ts`（纯函数，`sync.test.tsx` 覆盖，含模拟 CloudKit 服务器的多设备端到端测试），
同步流程在 `cloud.ts`，CloudKit 调用在 `ext/cloudkit-native`。

## 运行

```bash
nsh run .              # 本机原生窗口
nsh run . --target web # 浏览器
nsh test .             # 运行测试
```

## 结构

- `ledger.ts` — 数据模型与计算逻辑（纯函数）：账目、账户、分类、预算、周期账单、统计、搜索、CSV
- `App.tsx` — 导航（底部标签 + 页面栈）
- `store.ts` — 账本状态与修改动作，持久化到本机存储
- `pages/` — 明细、统计、账户、我的、记一笔、分类、预算、周期账单、导入导出、iCloud 同步
- `MailPage.tsx` — 邮件导入页与拉取逻辑
- `mail.ts` — 固定过滤规则和邮件设置
- `ai.ts` — CLI 提示、结果校验和复核判定
- `ui.tsx` — 通用组件
- `ext/mail-native/` — Rust 扩展：IMAP over TLS 收信、MIME 解码（含 GBK 等中文编码）
- `sync.ts` — 同步的记录拆分、时间戳、合并、冲突处理与修复（纯函数）
- `cloud.ts` — 同步时机与流程；`pages/Sync.tsx` 同步设置页
- `ext/cloudkit-native/` — Rust 扩展：CKSyncEngine（私有数据库、记录区、状态保存、冲突时的服务器版本）
- `ui/`、`theme.json`、`DESIGN.md` — 组件层、主题令牌与设计规范
- `*.test.tsx` — 单元测试与 UI 测试（`nsh test .` 同时运行 Rust 测试）
