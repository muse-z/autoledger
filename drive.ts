// Only the Mac writes a book. The phone is allowed to propose classification
// changes to one existing entry, never a replacement entry or a deletion.
import { signal, Storage } from "nsh";
import process from "process";
import { CloudKit } from "cloudkit-native";
import { decodeBook, newId, type Entry } from "./ledger";

import { legacyPreview } from "./legacy";
import type { Store } from "./store";

import { Mail } from "mail-native";
import { decide, validProposal, type Proposal } from "./proposals";
export * from "./proposals";

type Ack = "accepted" | "kept";
type State = { ledger: string; revision: number; queue: Proposal[]; replies: Record<string,Ack> };
const KEY = "ledger.drive.v1";
export function createDrive(store:Store) {
  const phone=process.platform==="ios";
  const active=signal(phone), linked=signal(false), conflicts=signal<Proposal[]>([]);
  const pending=signal<Proposal[]>([]), notice=signal("");
  let state:State={ledger:"",revision:0,queue:[],replies:{}};
  const file=(action:string,body="")=>CloudKit.drive(action,body);
  const save=async (next:State)=>{
    await Storage.setItem(KEY,JSON.stringify(next));
    state=next; pending.set(next.queue);
  };
  const init=async()=>{
    if(!phone && (process.platform!=="macos" || !process.dataDir))return;
    const raw=await Storage.getItem(KEY);
    if(raw){state=JSON.parse(raw);pending.set(state.queue)}
    try {linked.set(!!await file("status"))} catch { linked.set(false) }
    active.set(phone || linked());
  };
  const choose=async()=>{linked.set(!!await file("choose"))};
  const submit=async(e:Entry,category:string,tags:string[],note?:string)=>{
    if(!phone || !state.ledger) throw Error("请先在「我的」同步 Mac 账本");
    if(store.realEntries().find(x=>x.id===e.id)!==e) throw Error("账目已更新，请重新打开");
    const p={id:newId(),entryId:e.id,category,tags,note,base:store.meta().stamps["e:"+e.id]??0};
    if(decide(store.realBook(),store.meta(),p)==="conflict") throw Error("仅可修改其他分类，标签不超过 10 个，不能使用系统标签");
    if(state.queue.some(x=>x.entryId===e.id))throw Error("这笔修改正在等待 Mac 处理");
    await save({...state,queue:[...state.queue,p]});
  };
  const receive=async()=>{
    const raw=await file("read");
    if(!raw) throw Error("请先在 Mac 发布账本，再选择同一个文件夹");
    const x=JSON.parse(raw);
    if(x.format!=="ledger-master-v1" || !x.ledger || !Number.isSafeInteger(x.revision)
      || x.book?.version!==2 || !x.meta?.stamps || !x.meta?.tombstones || !x.replies
      || (state.ledger && state.ledger!==x.ledger))throw Error("所选文件夹的账本不匹配");
    if(x.revision<state.revision)throw Error("等待 iCloud Drive 下载新版账本");
    if(x.revision>state.revision){
      const book=decodeBook(JSON.stringify(x.book),null);
      if(book.entries.length!==x.book.entries.length)throw Error("账本校验失败");
      if(!state.ledger && store.realEntries().length){
        const ids=new Set(book.entries.map(e=>e.id));
        if(store.realEntries().some(e=>!ids.has(e.id) && !x.meta.tombstones["e:"+e.id]))
          throw Error("手机有 Mac 未收录的账目，已保留本机账本");
      }
      await store.applySynced(book,x.meta);
      const kept=state.queue.filter(p=>x.replies[p.id]==="kept").length;
      const queue=state.queue.filter(p=>!["accepted","kept"].includes(x.replies[p.id]));
      if(kept)notice.set(`${kept} 笔冲突已保留 Mac 版本`);
      await save({...state,ledger:x.ledger,revision:x.revision,queue});
    }
    if(state.queue.length)await file("write",JSON.stringify({format:"ledger-labels-v1",ledger:state.ledger,queue:state.queue}));
  };
  const merge=async(p:Proposal,action:"auto"|"apply"|"keep")=>{
    if(state.replies[p.id])return true;
    if(action!=="keep"){
      const result=decide(store.realBook(),store.meta(),p,action==="apply");
      if(result==="conflict")return false;
      if(result!=="accepted")await store.replaceRealEntry(result);
    }
    await save({...state,replies:{...state.replies,[p.id]:action==="keep"?"kept":"accepted"}});
    return true;
  };
  const resolve=async(p:Proposal,apply:boolean)=>{
    if(phone || !conflicts().includes(p))return;
    if(!await merge(p,apply?"apply":"keep"))throw Error("订单已删除或不再属于其他，请保留 Mac 版本");
    conflicts.set(conflicts().filter(q=>q.id!==p.id));
  };
  let published="", checkedWorker=false;
  const send=async()=>{
    // Called after store.ready, while the app owns the writer lock.
    if(!checkedWorker && process.platform==="macos" && process.dataDir) {
      const raw=await Mail.background();
      if(raw) {
        const handoff=JSON.parse(raw);
        if(handoff.ledger===state.ledger && handoff.revision>state.revision) {
          await save({...state,revision:handoff.revision,replies:{...state.replies,...handoff.replies}});
        }
      }
      checkedWorker=true;
    }
    // A reset Mac, or one pointed at another book, must not replace its snapshot.
    const master=await file("master");
    if(master){
      const previous=JSON.parse(master);
      if(previous.format!=="ledger-master-v1" || !state.ledger ||
        previous.ledger!==state.ledger || !Number.isSafeInteger(previous.revision) ||
        previous.revision>state.revision)throw Error("目录中已有其他或更新的主账本，已停止覆盖");
    }else published="";
    if(!state.ledger)await save({...state,ledger:newId()});
    const legacy=await file("legacy");
    if(legacy){
      const batch=legacyPreview(legacy,store.realBook());
      batch.entries=batch.entries.filter(e=>store.meta().tombstones["e:"+e.id]===undefined);
      if(batch.entries.length)await store.importReal(batch);
    }
    const raw=await file("read");
    if(raw){
      const x=JSON.parse(raw);
      if(x.format!=="ledger-labels-v1" || x.ledger!==state.ledger || !Array.isArray(x.queue)
         || !x.queue.every(validProposal))throw Error("手机修改文件不匹配，未合并");
      const held:Proposal[]=[];
      for(const p of x.queue)if(!await merge(p,"auto"))held.push(p);
      conflicts.set(held);
    }
    await store.flush();
    const payload={format:"ledger-master-v1",ledger:state.ledger,book:store.realBook(),meta:store.meta(),replies:state.replies};
    const data=JSON.stringify(payload);
    if(published===data)return;
    await save({...state,revision:Math.max(Date.now(),state.revision+1)});
    await file("write",JSON.stringify({...payload,revision:state.revision}));
    published=data;
  };
  let tail=Promise.resolve();
  function serial(fn:()=>Promise<void>){
    const job=tail.then(fn);
    tail=job.catch(()=>{});
    return job;
  }
  return {active,phone,linked,conflicts,pending,notice,init,choose,
    submit:(e:Entry,c:string,t:string[],note?:string)=>serial(()=>submit(e,c,t,note)),
    resolve:(p:Proposal,a:boolean)=>serial(()=>resolve(p,a)),
    sync:()=>serial(phone?receive:send)};
}
