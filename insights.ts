import { isRefund, shiftMonth, type Entry, type Kind, type MonthTotal } from "./ledger";

export function insights(entries: Entry[], trend: MonthTotal[], kind: Kind, annual: boolean, today: string) {
  const last = trend[trend.length - 1].month;
  const period = annual ? last.slice(0,4) : last;
  const previous = annual ? String(Number(period)-1) : shiftMonth(period,-1);
  const current = today.startsWith(period);
  const rows = entries.filter(e => e.kind === kind && !isRefund(e));
  const selected = rows.filter(e => e.date.startsWith(period));
  const total = (prefix: string) => rows.reduce((sum,e) =>
    e.date.startsWith(prefix) && (!current || e.date.slice(prefix.length) <= today.slice(prefix.length))
      ? sum + e.cents : sum, 0);
  const base = total(previous);
  const change = base && period <= today ? Math.round((total(period)-base)*1000/base)/10 : null;
  const months = trend.filter(t => t.month <= today.slice(0,7));
  const sorted = [...months].sort((a,b) => a[kind]-b[kind]);
  return {
    comparison: annual ? "较上年同期" : current ? "较上月同期" : "较上月",
    change,
    average: months.length ? Math.round(months.reduce((n,t)=>n+t[kind],0)/months.length) : null,
    low: sorted[0], high: sorted[sorted.length-1],
    top: selected.sort((a,b)=>b.cents-a.cents || b.date.localeCompare(a.date)).slice(0,5),
  };
}
