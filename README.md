# 记账本 (autoledger)

基于 [nsh (Native Shell)](https://nsh.dev/zh-CN) 的跨平台记账应用，TSX 编写。

## 功能

- 记一笔：支出 / 收入、金额（按分存储，最多两位小数）、分类、日期、备注
- 月度汇总：本月支出、收入、结余，按月切换
- 支出构成：按分类统计金额与占比
- 明细：按日期倒序，可删除
- 数据保存在本机存储中，重启不丢失

## 运行

```bash
nsh run .              # 本机原生窗口
nsh run . --target web # 浏览器
nsh test .             # 运行测试
```

## 结构

- `ledger.ts` — 数据模型与计算逻辑（纯函数）
- `App.tsx` — 界面
- `App.test.tsx` — 单元测试与 UI 测试
