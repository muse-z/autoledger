import process from "process";
import { OverviewPage } from "./pages/Phone";
import { appInfo, type JSX, Keyboard, mount, platform, Scroll, signal, Text, View } from "nsh";
import { createNavStack, NavPage, NavStack } from "nsh/base";
import { titleBar, Window } from "nsh/desktop";
import { promptForUpdate } from "nsh/updater";
import { type AppCtx, type Route, type Tab } from "./context";
import { EMPTY_FILTER, monthOf, todayString } from "./ledger";
import { createCloudSync } from "./cloud";
import { createMailController, MailPage } from "./MailPage";
import { AccountEditPage, AccountsPage, AccountTxPage } from "./pages/Accounts";
import { DataPage } from "./pages/Data";
import { EditEntryPage } from "./pages/EditEntry";
import { HomePage } from "./pages/Home";
import { BudgetPage, CategoriesPage, MePage, RecurringEditPage, RecurringPage } from "./pages/Settings";
import { StatsPage } from "./pages/Stats";
import { CloudStatusLine, SyncPage } from "./pages/Sync";
import { createStore } from "./store";
import { Badge, Button, Icon, IconButton, type IconName, PageHeader, Pressable, SELECT, Switch, enterFade, enterUp } from "./ui";

// ---------- 标题 ----------

const TAB_INFO: Record<Tab, { label: string; icon: IconName; hint?: string }> = {
  overview: { label: "概览", icon: "trending-up", hint: "结余与消费分布" },
  review: { label: "待确认", icon: "inbox", hint: "核对有歧义的账目" },
  models: { label: "AI 模型", icon: "sparkles", hint: "本地 CLI 订阅" },
  rules: { label: "解析规则", icon: "sliders-horizontal", hint: "选择需要解析的邮件" },
  home: { label: "明细", icon: "receipt", hint: "按天查看每一笔收支" },
  stats: { label: "统计", icon: "chart-pie", hint: "分类构成与收支趋势" },
  accounts: { label: "账户", icon: "wallet", hint: "余额、净资产与账户流水" },
  me: { label: "我的", icon: "user" },
  categories: { label: "分类", icon: "layout-grid", hint: "添加、改名、排序、隐藏分类" },
  budget: { label: "预算", icon: "target", hint: "每月总预算与分类预算" },
  recurring: { label: "周期账单", icon: "repeat", hint: "房租、订阅、工资等自动记账" },
  mail: { label: "邮箱管理", icon: "mail", hint: "从邮箱自动识别账单" },
  sync: { label: "设备同步", icon: "cloud", hint: "在你的设备之间同步账本" },
  data: { label: "导入导出", icon: "hard-drive-download", hint: "CSV、备份与恢复" },
};

const MOBILE_TABS: Tab[] = ["overview", "home", "stats", "me"];
const DESKTOP_GROUPS: { title: string; tabs: Tab[] }[] = [
  { title: "账本", tabs: ["overview", "home", "stats", "accounts"] },
  { title: "智能记账", tabs: ["review", "mail", "rules", "models"] },
  { title: "管理", tabs: ["categories", "budget", "recurring"] },
  { title: "数据", tabs: ["sync", "data"] },
];

const SUB_TITLES: Partial<Record<Route["name"], string>> = {
  accounts: "账户",
  categories: "分类管理",
  budget: "预算",
  recurring: "周期账单",
  mail: "邮件导入",
  sync: "设备同步",
  data: "导入 / 导出",
};

function routeTitle(app: AppCtx, r: Route): string {
  if (r.name === "edit" && app.cloud.drive.phone && !app.store.demo()) return "订单详情";
  if (r.name === "edit") return r.id ? "编辑记录" : r.kind === "transfer" ? "转账" : "记一笔";
  if (r.name === "account") return r.id ? "编辑账户" : "添加账户";
  if (r.name === "accountTx") return app.store.accountName(r.id);
  if (r.name === "recurringEdit") return r.id ? "编辑周期账单" : "添加周期账单";
  return SUB_TITLES[r.name] ?? "记账本";
}

// ---------- 页面内容（两端共用） ----------

function tabContent(app: AppCtx, tab: Tab): JSX.Element {
  switch (tab) {
    case "overview":
      return <OverviewPage app={app} />;
    case "home":
      return <HomePage app={app} />;
    case "stats":
      return <StatsPage app={app} />;
    case "accounts":
      return <AccountsPage app={app} />;
    case "categories":
      return <CategoriesPage app={app} />;
    case "budget":
      return <BudgetPage app={app} />;
    case "recurring":
      return <RecurringPage app={app} />;
    case "models":
    case "rules":
    case "review":
    case "mail":
      if (app.store.demo()) return <Text class="text-muted-foreground">退出演示后可管理真实邮件。</Text>;
      return <MailPage section={app.desktop ? tab : undefined} mail={app.mail} onEdit={(c) => app.nav.push(mailDraftRoute(c))} />;
    case "data":
      return <DataPage app={app} />;
    case "sync":
      if (app.store.demo()) return <Text class="text-muted-foreground">退出演示后可管理真实账本同步。</Text>;
      return <SyncPage app={app} />;
    default:
      return <MePage app={app} />;
  }
}

function mailDraftRoute(c: Parameters<NonNullable<Parameters<typeof MailPage>[0]["onEdit"]>>[0]): Route {
  return {
    name: "edit",
    mailKey: c.key,
    draft: { source: c.key, kind: c.suggestedKind ?? c.kind, cents: c.cents, category: c.category, note: c.note, date: c.date, time: c.time, channel: c.channel, accountId: c.accountId },
  };
}

function routeContent(app: AppCtx, route: Route): JSX.Element {
  switch (route.name) {
    case "edit":
      return <EditEntryPage app={app} id={route.id} kind={route.kind} accountId={route.accountId} draft={route.draft} mailKey={route.mailKey} />;
    case "account":
      return <AccountEditPage app={app} id={route.id} />;
    case "accountTx":
      return <AccountTxPage app={app} id={route.id} />;
    case "recurringEdit":
      return <RecurringEditPage app={app} id={route.id} />;
    case "tabs":
      return null;
    default:
      return tabContent(app, route.name);
  }
}

// ---------- 演示数据 ----------

/** 演示模式下页面顶部的提示条，提醒看到的不是真实账本，并能一键关掉。 */
function DemoBanner(props: { app: AppCtx }) {
  const { store } = props.app;
  return () => {
    if (!store.demo()) return null;
    const motion = enterUp();
    return (
      <View testID="demo-banner" style={motion.style} class="flex-row items-center gap-3 rounded-(--radius) border border-primary/30 bg-primary-soft px-4 py-2.5">
        <Icon name="sparkles" size="sm" tone="primary" />
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-medium text-primary-soft-foreground">正在显示演示数据</Text>
          <Text class="text-xs text-muted-foreground">这是一本虚构的账本，在这里的改动不会保存；真实账本和同步不受影响。</Text>
        </View>
        <Button variant="outline" size="sm" testID="demo-off" label="退出演示" onPress={() => store.setDemo(false)} />
      </View>
    );
  };
}

// ---------- 自动更新（电脑端） ----------

/** 多久自动检查一次新版本。 */
const UPDATE_CHECK_MS = 6 * 60 * 60_000;

/**
 * 检查新版本，用系统自带的更新窗口（新版本号、更新说明、跳过 / 稍后 / 安装，可勾选以后自动安装）。
 * quiet：自动检查，没有新版本或检查失败时什么都不显示；用户点「检查更新」时不带 quiet，会告诉结果。
 * 只有打包安装的应用能更新；用 nsh run 开发运行时检查不到新版本。
 */
function checkForUpdates(quiet: boolean) {
  try {
    void promptForUpdate({ quiet, locale: "zh" }).catch(() => {});
  } catch {
    // 这个平台没有更新功能
  }
}

// ---------- 电脑端 ----------

function SidebarItem(props: { app: AppCtx; tab: Tab }) {
  const info = TAB_INFO[props.tab];
  const selected = () => props.app.tab() === props.tab;
  const count = () => (props.tab === "review" ? props.app.mail.pending().length : 0);
  return (
    <Pressable
      testID={`nav-${props.tab}`}
      accessibilityLabel={info.label}
      selected={selected()}
      onPress={() => props.app.open(props.tab)}
      class="h-9 flex-row items-center gap-2.5 rounded-(--radius-inner) px-2.5"
    >
      <Icon name={info.icon} size="sm" tone={selected() ? "primary" : "sidebar-foreground"} />
      <Text class="flex-1 text-sm text-sidebar-foreground group-selected:font-semibold group-selected:text-sidebar-accent-foreground">{info.label}</Text>
      {count() ? <Badge label={String(count())} tone="primary" /> : null}
    </Pressable>
  );
}

function Sidebar(props: { app: AppCtx }) {
  const { app } = props;
  return (
    <View class="w-56 gap-4 border-r border-sidebar-border bg-sidebar px-3 pb-3">
      {/* 标题栏区域：系统窗口按钮在左上角，这一行可拖动窗口 */}
      <View desktop={{ windowDrag: true }} class="h-14 flex-row items-center gap-2.5 px-1.5" style={{ paddingLeft: Math.max(6, titleBar().left) }}>
        <View class="size-8 items-center justify-center rounded-(--radius-inner) bg-primary">
          <Icon name="wallet" size="sm" tone="primary-foreground" />
        </View>
        <View>
          <Text class="text-sm font-semibold text-foreground">记账本</Text>
          <Text class="text-xs text-muted-foreground">autoledger</Text>
        </View>
      </View>
      <Button testID="fab-add" variant="primary" icon="plus" label="记一笔" onPress={() => app.nav.push({ name: "edit" })} />
      <Scroll class="flex-1" contentClass="gap-4">
        {DESKTOP_GROUPS.map((g) => (
          <View class="gap-0.5">
            <Text class="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{g.title}</Text>
            {g.tabs.map((t) => (
              <SidebarItem app={app} tab={t} />
            ))}
          </View>
        ))}
      </Scroll>
      <View class="gap-1 px-1.5">
        <View class="h-9 flex-row items-center gap-2.5">
          <Icon name="sparkles" size="sm" tone={app.store.demo() ? "primary" : "sidebar-foreground"} />
          <Text class="flex-1 text-sm text-sidebar-foreground">演示数据</Text>
          <Switch testID="demo-switch" accessibilityLabel="演示数据" checked={app.store.demo()} onChange={(on) => app.store.setDemo(on)} />
        </View>
        {() => (app.cloud.enabled() ? <CloudStatusLine app={app} size="sm" /> : null)}
        <Text class="text-xs text-muted-foreground">{`${app.store.entries().length} 笔记录 · ${app.store.accounts().length} 个账户`}</Text>
        <View class="flex-row items-center justify-between">
          <Text testID="app-version" class="text-xs tabular-nums text-muted-foreground">{`版本 ${appInfo().version ?? "开发版"}`}</Text>
          <Button testID="check-update" variant="link" size="sm" label="检查更新" onPress={() => checkForUpdates(false)} />
        </View>
      </View>
    </View>
  );
}

/** 电脑端栏目页：标题栏 + 滚动内容。 */
function DesktopSection(props: { app: AppCtx }) {
  return (
    <NavPage title="记账本" headerVisible={false}>
      <View class="flex-1 bg-background">
        {() => {
          const tab = props.app.tab();
          const info = TAB_INFO[tab];
          const fade = enterFade();
          return (
            <View class="flex-1" style={fade.style}>
              <View desktop={{ windowDrag: true }} class="h-14 flex-row items-center gap-3 border-b border-border px-6">
                <Text role="header" class="text-lg font-semibold text-foreground">{info.label}</Text>
                {info.hint ? <Text class="text-sm text-muted-foreground">{info.hint}</Text> : null}
              </View>
              <Scroll class="flex-1" contentClass="gap-5 p-6">
                <DemoBanner app={props.app} />
                {() => props.app.store.error() ? <Text class="text-destructive">{props.app.store.error()}</Text> : null}
                {tabContent(props.app, tab)}
              </Scroll>
            </View>
          );
        }}
      </View>
    </NavPage>
  );
}

/** 电脑端二级页：返回 + 标题，内容限宽居中。 */
function DesktopSubPage(props: { app: AppCtx; route: Route }) {
  const title = routeTitle(props.app, props.route);
  return (
    <NavPage title={title} headerVisible={false}>
      <View class="flex-1 bg-background">
        <View desktop={{ windowDrag: true }} class="h-14 flex-row items-center gap-2 border-b border-border px-4">
          <IconButton testID="back" icon="chevron-left" accessibilityLabel="返回" size="sm" onPress={() => props.app.nav.pop()} />
          <Text role="header" class="text-lg font-semibold text-foreground">{title}</Text>
        </View>
        <Scroll class="flex-1" contentClass="items-center p-6">
          <View class="w-full max-w-2xl gap-5">{routeContent(props.app, props.route)}</View>
        </Scroll>
      </View>
    </NavPage>
  );
}

function DesktopShell(props: { app: AppCtx }) {
  return (
    <View class="flex-1 flex-row bg-background">
      <Sidebar app={props.app} />
      <NavStack state={props.app.nav} class="flex-1 bg-background">
        {(route) => (route.name === "tabs" ? <DesktopSection app={props.app} /> : <DesktopSubPage app={props.app} route={route} />)}
      </NavStack>
    </View>
  );
}

// ---------- 手机端 ----------

function MobileTabBar(props: { app: AppCtx }) {
  const { app } = props;
  return (
    <View class="flex-row border-t border-border bg-card mb-[env(keyboard-inset-height)] pb-[env(safe-area-inset-bottom)]">
      {MOBILE_TABS.map((t) => {
        const info = t === "home" ? {...TAB_INFO.home, label:"流水"} : TAB_INFO[t];
        const selected = () => app.tab() === t;
        return (
          <Pressable
            testID={`tab-${t}`}
            accessibilityLabel={info.label}
            selected={selected()}
            onPress={() => { Keyboard.dismiss(); app.tab.set(t); }}
            selectedLook="none"
            class="flex-1 items-center gap-1 pt-2 pb-1.5"
          >
            <Icon name={info.icon} size="md" tone={selected() ? "primary" : "muted-foreground"} />
            <View class="flex-row items-center gap-1">
              <Text class={`text-xs ${SELECT} text-muted-foreground group-selected:font-semibold group-selected:text-primary`}>{info.label}</Text>
              {t === "me" && app.mail.pending().length ? <Badge tone="primary" label={String(app.mail.pending().length)} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function MobileTabs(props: { app: AppCtx }) {
  const { app } = props;
  return (
    <NavPage title="记账本" headerVisible={false}>
      <View class="flex-1 bg-background pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <Scroll testID="phone-scroll" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" class="flex-1" contentClass={app.tab()==="stats" ? "gap-4 px-4 pt-3 pb-5" : "gap-4 px-4 pt-3 pb-28"}>
          {() => {
            const tab = app.tab();
            const fade = enterFade();
            return (
              <View class="gap-4" style={fade.style}>
                <DemoBanner app={app} />
                {() => app.store.error() ? <Text class="text-destructive">{app.store.error()}</Text> : null}
                {tab !== "home" ? <Text role="header" class="px-1 pt-1 text-2xl font-bold text-foreground">{TAB_INFO[tab].label}</Text> : null}
                {tabContent(app, tab)}
              </View>
            );
          }}
        </Scroll>
        {() =>
          (!app.cloud.drive.phone || app.store.demo()) && (app.tab() === "home" || app.tab() === "overview") ? (
            <View class="absolute bottom-24 right-5 rounded-full shadow-lg">
              <IconButton testID="fab-add" icon="plus" variant="primary" size="xl" round accessibilityLabel="记一笔" onPress={() => app.nav.push({ name: "edit" })} />
            </View>
          ) : null
        }
        <MobileTabBar app={app} />
      </View>
    </NavPage>
  );
}

function MobileSubPage(props: { app: AppCtx; route: Route }) {
  const title = routeTitle(props.app, props.route);
  return (
    <NavPage title={title} header={<PageHeader title={title} onBack={() => props.app.nav.pop()} />}>
      <View class="flex-1 bg-background pb-[env(safe-area-inset-bottom)]">
        <Scroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" class="flex-1" contentClass="gap-4 p-4">
          {routeContent(props.app, props.route)}
        </Scroll>
      </View>
    </NavPage>
  );
}

function MobileShell(props: { app: AppCtx }) {
  return (
    <NavStack state={props.app.nav} class="flex-1 bg-background">
      {(route) => (route.name === "tabs" ? <MobileTabs app={props.app} /> : <MobileSubPage app={props.app} route={route} />)}
    </NavStack>
  );
}

// ---------- 根 ----------

function App() {
  // 周期账单的补记等 iCloud 先同步一次再做（见 cloud.start）。
  const store = createStore({ manualCatchUp: true });
  const cloud = createCloudSync(store);
  void cloud.start().then(() => { if (!cloud.drive.phone) store.catchUpRecurring(); }).catch(() => store.error.set("初始化失败，请检查本机存储"));
  const nav = createNavStack<Route>([{ name: "tabs" }]);
  // 后台邮件和删除记录始终取自真实账本。
  const mail = createMailController({
    ready: store.ready, tombstones: () => store.meta().tombstones,
    categories: store.realCategories, entries: store.realEntries,
    accounts: store.realAccounts, addEntries: store.addRealEntries,
  });
  const desktop = platform.desktop;
  const tab = signal<Tab>(process.platform === "ios" ? "overview" : "home");
  const app: AppCtx = {
    store,
    nav,
    mail,
    cloud,
    tab,
    month: signal(monthOf(todayString())),
    filter: signal(EMPTY_FILTER),
    desktop,
    open: (t) => {
      if (desktop) {
        nav.popToRoot();
        tab.set(t);
      } else if (t === "home" || t === "stats" || t === "overview" || t === "models" || t === "rules" || t === "review" || t === "me") {
        tab.set(t);
      } else {
        nav.push({ name: t });
      }
    },
  };
  if (desktop) {
    // 启动后安静地查一次新版本，之后每 6 小时查一次。
    setTimeout(() => checkForUpdates(true), 5000);
    setInterval(() => checkForUpdates(true), UPDATE_CHECK_MS);
  }
  return desktop ? <DesktopShell app={app} /> : <MobileShell app={app} />;
}

mount(() =>
  platform.desktop ? (
    <Window
      id="main"
      title="记账本"
      defaultSize={{ width: 1320, height: 820 }}
      minSize={{ width: 960, height: 620 }}
      restoreBounds
      titleBar={{ style: "hidden", height: 56 }}
    >
      <App />
    </Window>
  ) : (
    <App />
  ),
);

