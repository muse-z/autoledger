import { type Signal } from "nsh";
import { type NavStackState } from "nsh/base";
import { type Entry, type Filter, type TxKind } from "./ledger";
import { type CloudSync } from "./cloud";
import { type MailController } from "./MailPage";
import { type Store } from "./store";

/**
 * 顶层栏目。手机端底部标签为概览、流水、统计、我的（me 汇总其余设置）；
 * 电脑端左侧目录栏直接列出除 me 以外的全部栏目。
 */
export type Tab = "overview" | "review" | "rules" | "models" | "home" | "stats" | "accounts" | "me" | "categories" | "budget" | "recurring" | "mail" | "sync" | "data";

export type Route =
  | { name: "tabs" }
  | { name: "accounts" }
  /** 记一笔 / 编辑。draft 预填（邮件识别结果），mailKey 保存后把那封邮件标为已处理。 */
  | { name: "edit"; id?: string; kind?: TxKind; accountId?: string; draft?: Partial<Entry>; mailKey?: string }
  | { name: "account"; id?: string }
  | { name: "accountTx"; id: string }
  | { name: "categories" }
  | { name: "budget" }
  | { name: "recurring" }
  | { name: "recurringEdit"; id?: string }
  | { name: "mail" }
  | { name: "sync" }
  | { name: "data" };

export interface AppCtx {
  store: Store;
  nav: NavStackState<Route>;
  mail: MailController;
  cloud: CloudSync;
  tab: Signal<Tab>;
  /** 明细与统计共用的当前月份 YYYY-MM。 */
  month: Signal<string>;
  filter: Signal<Filter>;
  /** 电脑端布局（左侧目录栏、表格、多栏）。手机端为 false。 */
  desktop: boolean;
  /** 打开一个栏目：电脑端切换目录，手机端设置页压栈。 */
  open: (tab: Tab) => void;
}
