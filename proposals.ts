import { isRefund, type Entry, type Book } from "./ledger";
import { canonical, type SyncMeta } from "./sync";

export interface Proposal {
  id: string; entryId: string; base: number; category: string; tags: string[]; note?: string;
}
const system = (t:string) => t === "旧账本" || t === "退款";
export const editable = (e:Entry) => e.kind !== "transfer" && e.category === "其他" && !isRefund(e);
export const userTags = (e:Entry) => e.tags.filter(t=>!system(t));
export function allowed(book:Book,e:Entry,category:string) {
  return category !== "退款" && (category === "其他" ||
    book.categories.some(c=>!c.archived && c.kind===e.kind && c.name===category));
}
export function validProposal(p:Proposal) {
  return p && typeof p.id==="string" && /^[a-zA-Z0-9_-]{1,100}$/.test(p.id)
    && typeof p.entryId==="string" && p.entryId.length>0 && typeof p.category==="string"
    && (p.note===undefined || (typeof p.note==="string" && p.note.length<=500))
    && Number.isSafeInteger(p.base) && p.base>=0 && Array.isArray(p.tags) && p.tags.length<=10
    && p.tags.every(t=>typeof t==="string" && !!t.trim() && t.length<=40 && !system(t));
}
export function decide(book:Book,meta:SyncMeta,p:Proposal,override=false): Entry | "conflict" | "accepted" {
  if (!validProposal(p)) return "conflict";
  const e=book.entries.find(e=>e.id===p.entryId);
  if (!e || !editable(e) || !allowed(book,e,p.category)) return "conflict";
  if (!override && (meta.stamps["e:"+e.id]??0)!==p.base) return "conflict";
  const tags=[...new Set([...e.tags.filter(system),...p.tags])];
  if (tags.length>10) return "conflict";
  const note=p.note===undefined ? e.note : p.note.trim();
  if (e.note===note && e.category===p.category && canonical(e.tags)===canonical(tags)) return "accepted";
  return requestCategory(e,{...e,category:p.category,tags,note});
}

export function requestCategory(before:Entry,next:Entry):Entry {
  const copy={...next};
  if(editable(before) && editable(next) && next.note.trim() && !userTags(next).length &&
      (next.note!==before.note || userTags(before).length || before.needsCategory)) {
    copy.needsCategory=true;
  } else delete copy.needsCategory;
  return copy;
}

export type Suggestion={id:string;stamp:number;category:string};
export function applySuggestion(book:Book,meta:SyncMeta,s:Suggestion):Entry|undefined {
  const e=book.entries.find(e=>e.id===s.id);
  if(!e?.needsCategory || !editable(e) || userTags(e).length ||
      meta.stamps["e:"+e.id]!==s.stamp || !allowed(book,e,s.category))return;
  const next={...e,category:s.category};
  delete next.needsCategory;
  return next;
}
