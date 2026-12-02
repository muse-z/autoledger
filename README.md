# 记账本 (autoledger)

基于 [nsh (Native Shell)](https://nsh.dev/zh-CN) 的跨平台记账应用，TSX 编写。

## 功能

- 记一笔：支出 / 收入、金额（按分存储，最多两位小数）、分类、日期、备注
- 月度汇总：本月支出、收入、结余，按月切换
- 支出构成：按分类统计金额与占比
- 明细：按日期倒序，可删除
- 数据保存在本机存储中，重启不丢失
- **邮件导入**：通过 IMAP 连接 QQ / 163 / 126 / Gmail / Outlook / iCloud 邮箱，自动识别银行信用卡消费提醒、电商/App 收据、支付宝/微信账单
  - 过滤规则可配置：发件人包含 + 主题/正文包含，指定收支方向和默认分类
  - 识别金额（跳过额度、余额等干扰数字）、商户、收入/支出（退款、入账算收入），按商户关键词猜分类
  - 识别结果进入「待确认」，逐条入账或忽略；也可开启「识别后直接入账」
  - 可开启自动拉取（启动时及每 30 分钟），增量拉取，只读方式不会把邮件标成已读，已处理的邮件不会重复导入

## 环境

邮件收取用 Rust 扩展（`ext/mail-native`，IMAP + TLS），需要安装 Rust 工具链：

```bash
brew install rustup && rustup default stable
```

QQ、163、126 邮箱需先在网页版设置中开启 IMAP 并生成**授权码**，应用里填授权码而不是登录密码。

## 运行

```bash
nsh run .              # 本机原生窗口
nsh run . --target web # 浏览器
nsh test .             # 运行测试
```

## 结构

- `ledger.ts` — 数据模型与计算逻辑（纯函数）
- `App.tsx` — 界面
- `MailPage.tsx` — 邮件导入页与拉取逻辑
- `mail.ts` — 过滤规则、金额/商户/分类识别（纯函数）
- `ui.tsx` — 通用组件
- `ext/mail-native/` — Rust 扩展：IMAP over TLS 收信、MIME 解码（含 GBK 等中文编码）
- `*.test.tsx` — 单元测试与 UI 测试（`nsh test .` 同时运行 Rust 测试）
