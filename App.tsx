import process from "process";
import { Phone } from "./pages/Phone";
import { type JSX, mount, Scroll, signal, Text, View } from "nsh";
import { Button, createNavStack, NavPage, NavStack } from "nsh/base";
import { type AppCtx, type Route, type Tab } from "./context";
import { EMPTY_FILTER, monthOf, todayString } from "./ledger";
import { createMailController, MailPage } from "./MailPage";
import { AccountEditPage, AccountsPage, AccountTxPage } from "./pages/Accounts";
import { DataPage } from "./pages/Data";
import { EditEntryPage } from "./pages/EditEntry";
import { HomePage } from "./pages/Home";
import { BudgetPage, CategoriesPage, MePage, RecurringEditPage, RecurringPage } from "./pages/Settings";
import { StatsPage } from "./pages/Stats";
import { createStore } from "./store";
import { PageHeader } from "./ui";

const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: "home", label: "明细", icon: "🧾" },
  { value: "stats", label: "统计", icon: "📊" },
  { value: "accounts", label: "账户", icon: "💳" },
  { value: "me", label: "我的", icon: "⚙️" },
];

const TITLES: Record<Route["name"], string> = {
  tabs: "记账本", details:"明细", wallet:"账户", reports:"统计", settings:"账本管理",
  edit: "记一笔",
  account: "账户",
  accountTx: "账户明细",
  categories: "分类管理",
  budget: "预算",
  recurring: "周期账单",
  recurringEdit: "周期账单",
  mail: "邮件导入",
  data: "导入 / 导出",
};

function routeTitle(app: AppCtx, r: Route): string {
  if (r.name === "edit") return r.id ? "编辑记录" : r.kind === "transfer" ? "转账" : "记一笔";
  if (r.name === "account") return r.id ? "编辑账户" : "添加账户";
  if (r.name === "accountTx") return app.store.accountName(r.id);
  if (r.name === "recurringEdit") return r.id ? "编辑周期账单" : "添加周期账单";
  return TITLES[r.name];
}

function SubPage(props: { app: AppCtx; route: Route; children?: JSX.Element }) {
  const title = routeTitle(props.app, props.route);
  return (
    <NavPage title={title} header={<PageHeader title={title} onBack={() => props.app.nav.pop()} />}>
      <View class="flex-1 bg-background pb-[env(safe-area-inset-bottom)]">
        <Scroll keyboardShouldPersistTaps="handled" class="flex-1" contentClass="gap-4 p-4">
          {props.children}
        </Scroll>
      </View>
    </NavPage>
  );
}

function TabsPage(props: { app: AppCtx }) {
  const { tab, nav } = props.app;
  return (
    <NavPage title="记账本" headerVisible={false}>
      <View class="flex-1 bg-background pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <Scroll keyboardShouldPersistTaps="handled" class="flex-1" contentClass="gap-4 p-4 pb-24">
          {() => {
            switch (tab()) {
              case "home":
                return <HomePage app={props.app} />;
              case "stats":
                return <StatsPage app={props.app} />;
              case "accounts":
                return <AccountsPage app={props.app} />;
              default:
                return <MePage app={props.app} />;
            }
          }}
        </Scroll>
        {() =>
          tab() === "home" ? (
            <Button
              testID="fab-add"
              accessibilityLabel="记一笔"
              onPress={() => nav.push({ name: "edit" })}
              class="absolute bottom-24 right-5 size-14 items-center justify-center rounded-full bg-primary shadow-lg active:bg-primary/90"
            >
              <Text class="text-3xl text-primary-foreground">＋</Text>
            </Button>
          ) : null
        }
        <View class="flex-row border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
          {TABS.map((t) => (
            <Button testID={`tab-${t.value}`} selected={tab() === t.value} onPress={() => tab.set(t.value)} class="group flex-1 items-center gap-0.5 py-2 active:bg-accent">
              <Text class="text-xl opacity-50 group-selected:opacity-100">{t.icon}</Text>
              <Text class="text-xs text-muted-foreground group-selected:font-semibold group-selected:text-foreground">
                {t.value === "me" && props.app.mail.pending().length ? `${t.label}·${props.app.mail.pending().length}` : t.label}
              </Text>
            </Button>
          ))}
        </View>
      </View>
    </NavPage>
  );
}

function App() {
  const store = createStore();
  const nav = createNavStack<Route>([{ name: "tabs" }]);
  const mail = createMailController({ ready: store.ready, categories: store.categories, entries: store.entries, accounts: store.accounts, addEntries: store.addEntries });
  const app: AppCtx = { store, nav, mail, tab: signal<Tab>("home"), month: signal(monthOf(todayString())), filter: signal(EMPTY_FILTER) };

  return (
    <View class="flex-1 bg-background">
    {() => store.error() ? <Text class="text-destructive">{store.error()}</Text> : null}
    {() => store.loaded() ? <NavStack state={nav} class="flex-1 bg-background">
      {(route) => {
        switch (route.name) {
          case "tabs":
            return process.platform === "ios" ? <Phone app={app}/> : <TabsPage app={app} />;
          case "details":
            return <SubPage app={app} route={route}><HomePage app={app}/></SubPage>;
          case "wallet":
            return <SubPage app={app} route={route}><AccountsPage app={app}/></SubPage>;
          case "reports":
            return <SubPage app={app} route={route}><StatsPage app={app}/></SubPage>;
          case "settings":
            return <SubPage app={app} route={route}><MePage app={app}/></SubPage>;
          case "edit":
            return (
              <SubPage app={app} route={route}>
                <EditEntryPage app={app} id={route.id} kind={route.kind} accountId={route.accountId} draft={route.draft} mailKey={route.mailKey} />
              </SubPage>
            );
          case "account":
            return (
              <SubPage app={app} route={route}>
                <AccountEditPage app={app} id={route.id} />
              </SubPage>
            );
          case "accountTx":
            return (
              <SubPage app={app} route={route}>
                <AccountTxPage app={app} id={route.id} />
              </SubPage>
            );
          case "categories":
            return (
              <SubPage app={app} route={route}>
                <CategoriesPage app={app} />
              </SubPage>
            );
          case "budget":
            return (
              <SubPage app={app} route={route}>
                <BudgetPage app={app} />
              </SubPage>
            );
          case "recurring":
            return (
              <SubPage app={app} route={route}>
                <RecurringPage app={app} />
              </SubPage>
            );
          case "recurringEdit":
            return (
              <SubPage app={app} route={route}>
                <RecurringEditPage app={app} id={route.id} />
              </SubPage>
            );
          case "mail":
            return (
              <SubPage app={app} route={route}>
                <MailPage
                  mail={mail}
                  onEdit={(c) =>
                    nav.push({
                      name: "edit",
                      mailKey: c.key,
                      draft: { source: c.key, kind: c.suggestedKind ?? c.kind, cents: c.cents, category: c.category, note: c.note, date: c.date, accountId: c.accountId },
                    })
                  }
                />
              </SubPage>
            );
          case "data":
            return (
              <SubPage app={app} route={route}>
                <DataPage app={app} />
              </SubPage>
            );
        }
      }}
    </NavStack> : <Text class="text-muted-foreground">正在打开账本…</Text>}
    </View>
  );
}

mount(App);
