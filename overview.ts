import { byCategory, type Entry, formatCents } from "./ledger";

export type Period = "本月" | "今年" | "累计";
export const money = (cents: number) => (cents < 0 ? "−¥" : "¥") + formatCents(Math.abs(cents));
export const kindLabel = (e: Entry) => e.kind === "expense" ? "消费" : e.kind === "transfer" ? "转账"
  : e.tags.includes("退款") || e.category === "退款" ? "退款" : "收入";

const day = (date: string) => Date.parse(date + "T00:00:00Z") / 86400000;

export function overview(entries: Entry[], period: Period, today: string) {
  const posted = entries.filter(e => e.kind !== "transfer" && e.date <= today);
  const start = period === "本月" ? today.slice(0, 7) + "-01" : period === "今年" ? today.slice(0,4) + "-01-01"
    : posted.reduce((min,e) => e.date < min ? e.date : min, today);
  const elapsed = day(today) - day(start) + 1;
  const rows = posted.filter(e => e.date >= start);
  const days = new Map<string,number>();
  let income = 0, expense = 0, refund = 0;
  for (const e of rows) {
    if (e.kind === "expense") expense += e.cents;
    else if (kindLabel(e) === "退款") refund += e.cents;
    else income += e.cents;
    days.set(e.date, (days.get(e.date) ?? 0) + (e.kind === "expense" ? -e.cents : e.cents));
  }
  const net = expense - refund, balance = income - net;
  const trend = [{x:0, y:0}];
  let running = 0;
  for (const date of [...days.keys()].sort()) {
    running += days.get(date)!;
    trend.push({x:(day(date)-day(start)+1)/elapsed, y:running/100});
  }
  if (trend[trend.length-1].x < 1) trend.push({x:1,y:balance/100});
  return { start, today, income, expense, refund, net, balance, active:days.size, trend,
    savings: income ? (100*balance/income).toFixed(1)+"%" : "—",
    daily: Math.round(expense/elapsed), frequency:(rows.length/elapsed).toFixed(2),
    categories: byCategory(rows,"expense") };
}
