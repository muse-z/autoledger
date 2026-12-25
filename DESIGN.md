# 记账本设计规范

## 视觉语言

- **基调**：温暖橙色。主色 `primary`（亮色 #ea580c，暗色 #fb923c）只用于主操作、选中态和每屏一个焦点（手机端的橙色汇总卡）。
- **令牌**：全部颜色在 `theme.json`（亮 / 暗两套）。页面里不写十六进制或调色板类。新增角色：`primary-soft`（图标底色）、`income` / `income-soft`（收入）、`destructive-soft`、`warning`（预算 80% 以上）、`surface-raised`（分段控件选中块）、`chart-1..8`。
- **圆角**：`--radius` 12pt（卡片、大按钮）> `--radius-inner` 8pt（按钮、输入框、列表项）> `--radius-sm` 6pt（分段控件内块）。胶囊只用于 Chip 和圆形图标底。
- **字号**：xs 12 / sm 14 / base 16 / xl 20 / 3xl–4xl（金额焦点）。金额一律 `tabular-nums`。
- **图标**：只用 Lucide 线性图标（`ui/icons/*.svg`），通过 `ui` 的 `Icon` / `IconBadge` 着色。数据里的旧 emoji 由 `resolveIcon` 映射成图标名。

## 两端布局

| | 电脑端（`platform.desktop`） | 手机端 |
|---|---|---|
| 导航 | 左侧目录栏 224pt：账本（概览 / 明细 / 统计 / 账户）、智能记账（待确认 / 邮箱管理 / 解析规则 / AI 模型）、管理（分类 / 预算 / 周期账单）、数据（设备同步 / 导入导出）；「记一笔」在目录栏顶部 | 底部标签：概览 / 流水 / 统计 / 我的；iPhone 仅允许在「其他」收支详情提交分类、标签和备注，冲突由 Mac 处理 |
| 窗口 | 自绘标题栏（隐藏系统标题栏，标题行可拖动），默认 1320×820，最小 960×620 | 系统导航栏、安全区 |
| 明细 | 工具栏（月份、搜索、筛选、转账）+ 四个指标卡 + 账目表格（日期 / 分类 / 账户 / 备注 / 金额）+ 支出排行侧栏（窗口 ≥1280pt） | 橙色汇总卡 + 搜索 + 按天分组的卡片列表 |
| 统计 | 饼图与排行并排，月趋势与每日支出并排 | 纵向堆叠，不含每日支出 |
| 功能 | 全部 | 账户和手动导入放在「我的」，本地 CLI 在 Mac 运行 |

## ui 层（`ui/`，页面只从 `ui.tsx` 取）

`Button`（primary / secondary / outline / ghost / danger / link × sm / md / lg）、`IconButton`、`Pressable`、`TextInput`、`Field`、`Chip`、`Segmented`（ToggleGroup）、`Card`、`SectionTitle`、`ListRow`、`Stat`、`Empty`、`ProgressBar`、`Badge`、`PageHeader`、`Icon`、`IconBadge`。

## 动效令牌（`ui/motion.ts`）

instant 120ms（悬停）· fast 180ms（按压）· base 240ms（切换）· slow 360ms（进入）；进入 easeOut，切换 ease-in-out；按钮按压 0.97、图标按钮 0.95；距离 4 / 8 / 16pt。

## 动效清单

| 变化 | 动效 | 减少动效时 |
|---|---|---|
| 按钮、Chip 悬停 / 按下 | 底色淡入（150ms ease-out），按下缩放 0.97 | 缩放不变，颜色瞬变 |
| 图标按钮按下 | 缩放 0.95 | 同上 |
| 列表行、目录项悬停 / 按下 | 只加深底色，不缩放（100ms） | 颜色瞬变 |
| 分段控件、Chip、目录项选中 | 底色在两态间过渡（200ms ease-in-out） | 瞬变 |
| 切换标签 / 目录栏目 | 新内容淡入（base 240ms） | 直接显示 |
| 账目列表出现 | 每天一组上浮 8pt 淡入，按组错开 40ms，最多 8 组 | 直接显示 |
| 进入子页面 | NavStack 系统转场 | 系统处理 |
| 输入框聚焦 | 边框过渡到 ring 色 | 瞬变 |
| 演示数据开关（电脑端） | 轨道底色过渡到 primary（200ms），滑块右移 16pt（200ms ease-out），按住时缩到 0.95 | 瞬变 |
| 演示数据开关（手机端） | 轨道变色和滑块平移（200ms） | 瞬变 |
| 演示提示条出现 | 上浮 8pt 淡入（slow 360ms） | 直接显示 |

已在 macOS 主机上按亮 / 暗两种外观截图核对：按压、选中过渡、栏目淡入、列表进入。
