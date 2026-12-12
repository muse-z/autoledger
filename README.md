# 记账本 (autoledger)

基于 [nsh (Native Shell)](https://nsh.dev/zh-CN) 的跨平台记账应用，TSX 编写。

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
- 旧版数据首次启动时自动迁移

## 使用与数据边界

1. 在 Mac 终端登录选用的 CLI。扩展在 ~/.local/bin、/opt/homebrew/bin、/usr/local/bin、/usr/bin 和 /bin 查找程序。登录和订阅由 CLI 管理，模型使用其默认选择。
2. 在「我的 → 邮件导入」检查规则、选择 CLI。选择前不会自动调用。模型服务可能收到标题、正文、发件域、账户名称和分类。邮件地址、连续长号码和部分验证码会遮盖，无法保证完全脱敏。请先用测试邮箱验证。新输入的授权码只用于本次运行。Mac 上点击「测试连接并在 Mac 存入钥匙串」，验证成功后可在后续运行复用。旧版用户请先测试连接再修改设置，设置重新保存时会去掉旧授权码。
3. 先用虚构交易测试主 CLI。此测试不访问邮箱，不写入流水。关闭直接入账，拉取并检查原文和金额依据。若调用失败，可修改 CLI 再拉取。模型不可用不会回退到关键词猜金额。
4. 在「导入」选择 iCloud Drive 的「我的账本/账本.json」，预览后确认。只追加带金额的新记录。历史账户默认不计入净资产。退款暂列收入下的退款分类，原始快照不会被修改。重复导入按旧记录 ID 跳过，已导入记录的后续改动不会同步。

Mac 原生环境（macos 且有 dataDir）通过 Rust 调用系统 sqlite3，存储在 ~/Library/Application Support/com.muse-z.autoledger/ledger.sqlite3。保留最近三版账本 JSON 和七天 AI 解析缓存。没有快照时从原 Storage 读取。其他平台使用 nsh Storage。待确认邮件原文在本机 Storage 中。请定期导出备份，快照与缓存均未加密。

当前实现尚无独立后台守护进程或 iCloud 双向同步。iPhone 不执行本地 CLI。真机联调仍待验证。

## 开发检查

```sh
node scripts/check-headless.mjs
bun scripts/check-ai.mjs
bun scripts/check-sqlite.mjs
bun scripts/check-legacy.mjs /path/to/ledger.sqlite3 "/path/to/账本.json"
```

离线测试在临时副本中通过 nsh/test 的替身替代原生邮件接口。其余脚本分别使用模拟 CLI、内存 SQLite、只读旧库。旧库检查按 notices 的最终类型核对已入账流水。快照中的收入如无对应数据库金额，需另行复核。

nsh 0.9.0 不导出 Share。导出时优先写到应用数据目录并显示路径，无法使用文件系统时复制到剪贴板。

## 环境

邮件收取用 Rust 扩展（`ext/mail-native`，IMAP + TLS），需要安装 Rust 工具链：

```bash
brew install longbridge/tap/nsh
# 仅 Mac 可使用 Homebrew Rust。构建 iOS 需先安装 rustup。
export PATH="$HOME/.cargo/bin:$PATH"
rustup target add aarch64-apple-ios-sim aarch64-apple-ios
nsh component add ios
```

QQ、163、126 邮箱需先在网页版设置中开启 IMAP 并生成**授权码**，应用里填授权码而不是登录密码。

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
- `pages/` — 明细、统计、账户、我的、记一笔、分类、预算、周期账单、导入导出
- `MailPage.tsx` — 邮件导入页与拉取逻辑
- `mail.ts` — 过滤规则、邮件标识与设置
- `ai.ts` — CLI 提示词、结构化结果校验和审核条件
- `legacy.ts` — 旧版快照预览与去重
- `ui.tsx` — 通用组件
- `ext/mail-native/` — Rust 扩展：IMAP over TLS 收信、MIME 解码（含 GBK 等中文编码）
- `*.test.tsx` — 单元测试与 UI 测试（`nsh test .` 同时运行 Rust 测试）

## 可选的本机集成测试

在项目根目录执行。钥匙串测试创建临时测试项，读取后删除。CLI 测试会使用已登录服务的额度，只发送虚构交易。

```sh
cargo test --manifest-path ext/mail-native/Cargo.toml --locked keychain_roundtrip -- --ignored
LEDGER_TEST_CLI=pi cargo test --manifest-path ext/mail-native/Cargo.toml --locked live_synthetic_transaction -- --ignored
LEDGER_TEST_CLI=codex cargo test --manifest-path ext/mail-native/Cargo.toml --locked live_synthetic_transaction -- --ignored
```
