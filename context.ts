import { type Signal } from "nsh";
import { type NavStackState } from "nsh/base";
import { type Entry, type Filter, type TxKind } from "./ledger";
import { type MailController } from "./MailPage";
import { type Store } from "./store";

export type Tab = "home" | "stats" | "accounts" | "me";

export type Route =
  | { name: "tabs" }
  | { name: "wallet" }
  | { name: "reports" }
  | { name: "details" }
  | { name: "settings" }
  /** 记一笔 / 编辑。draft 预填（邮件识别结果），mailKey 保存后把那封邮件标为已处理。 */
  | { name: "edit"; id?: string; kind?: TxKind; accountId?: string; draft?: Partial<Entry>; mailKey?: string }
  | { name: "account"; id?: string }
  | { name: "accountTx"; id: string }
  | { name: "categories" }
  | { name: "budget" }
  | { name: "recurring" }
  | { name: "recurringEdit"; id?: string }
  | { name: "mail" }
  | { name: "data" };

export interface AppCtx {
  store: Store;
  nav: NavStackState<Route>;
  mail: MailController;
  tab: Signal<Tab>;
  /** 明细与统计共用的当前月份 YYYY-MM。 */
  month: Signal<string>;
  filter: Signal<Filter>;
}
