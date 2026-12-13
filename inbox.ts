import { eligible, possibleDuplicate } from "./ai";
import type { Account, Category, Entry } from "./ledger";
import { candidateToEntry, type Candidate } from "./mail";

export function collectInbox(rows: {seq:number; items:Candidate[]}[], after:number,
  entries:Entry[], pending:Candidate[], handled:string[], accounts:Account[], categories:Category[],
  tombstones:Record<string,number>, now:number) {
  const seen=new Set([...handled, ...entries.map(e=>e.source), ...pending.map(c=>c.key)]);
  const incoming:Candidate[]=[];
  for (const row of rows) {
    if (!Number.isSafeInteger(row.seq) || row.seq<=after || !Array.isArray(row.items)) throw Error("后台账目顺序异常");
    after=row.seq;
    for(const item of row.items) {
      if (!item.key || !Number.isSafeInteger(item.cents)) throw Error("后台账目格式异常");
      if (seen.has(item.key) || tombstones["e:"+item.key]!==undefined) continue;
      seen.add(item.key);
      incoming.push(item);
    }
  }
  const ready:Entry[]=[], review:Candidate[]=[];
  for(const c of incoming) {
    const duplicate=possibleDuplicate(c, entries) || possibleDuplicate(c,pending)
      || possibleDuplicate(c,incoming.filter(other=>other!==c));
    if (!duplicate && eligible(c,accounts,categories)) {
      ready.push(candidateToEntry(c,c.key,now));
    } else {
      const issues=c.issues?.length ? c.issues : [duplicate?"同日同金额，请排除重复":"账户或分类已变更"];
      review.push({...c,issues});
    }
  }
  return {ready,review,after};
}
