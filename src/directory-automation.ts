import {promisifyRequest} from 'idb-keyval';
import {useTable,StoreConflict} from './history-storage.ts';
import {directoryPage,directoryEntry,dirKey} from './directory-index.ts';
import {planCreditAutomation,type AutomationSnapshot,campusDate} from './credit-automation-engine.ts';
import {applyAutomationAwards,automationSnapshot,runLocalAutomation} from './credit-automation-store.ts';
import {accountChanges} from './account-records.ts';
import {directoryState} from './directory-state.ts';
import {ledgerView,type LedgerIndex} from './ledger-index.ts';
import {emptyPersonal,type Store,type User,type Classroom,type Course} from './identity.ts';
import type {Cell} from './learning-database.ts';

// The scheduler is a separate reader. Opening a login screen must not
// require mounting every profile, course resource or wallet in the UI.
export async function automationTurn(store:Store,space:string,sequence:number){
 const rule=store.creditAutomationRule,actorId=store.creditAutomationActorId;
 if(!rule?.enabled||!actorId||store.creditAutomationRemote?.enabled||campusDate(new Date())<rule.effectiveDate)return;
 const extra=new Map<string,Cell>();
 if(!directoryState(store)?.partial){
  const actor=store.users.find(u=>u.id===actorId);
  if(!actor)return;
  const next=runLocalAutomation(store,actor);
  if(next!==store)return {next,extra,changes:[]};
  return;
 }
 return useTable('readonly',async table=>{
  const head=await promisifyRequest<{sequence:number}>(table.get([space]));
  if(head?.sequence!==sequence)throw new StoreConflict();
  const read=(key:string)=>promisifyRequest<Cell|undefined>(table.get([space,key]));
  const admin=await read(dirKey('users',actorId));
  if(!admin)return;
  const actor=directoryEntry(admin).row as User;
  // Reuse the same planner and the exact same field projection as the
  // preview. Retain only scheduling fields from each page.
  const empty={...store,classes:[],courses:[],users:[]};
  const input:AutomationSnapshot=automationSnapshot(empty);
  for(const lane of ['users','classes','courses'] as const){
   let after:IDBValidKey|undefined;
   do{
    const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(table,space,lane,{limit:63,after});
    const rows=page.cells.map(c=>directoryEntry(c).row);
    if(lane==='users')input.users.push(...automationSnapshot({...empty,users:rows as User[]}).users);
    if(lane==='classes')input.classes.push(...automationSnapshot({...empty,classes:rows as Classroom[]}).classes);
    if(lane==='courses')input.courses.push(...automationSnapshot({...empty,courses:rows as Course[]}).courses);
    after=page.after;
   }while(after);
  }
  const plan=planCreditAutomation(input,rule,store.creditAutomationAwards??[]);
  if(plan.issues.length||!plan.awards.length)return;
  const users=[actor,...store.users],personal={...store.personal};
  const ids=[...new Set(plan.awards.filter(a=>a.role!=='访客端'&&!Object.hasOwn(personal,a.accountId)).map(a=>a.accountId))];
  const hidden:Store['personal']={};
  for(let i=0;i<ids.length;i+=16)await Promise.all(ids.slice(i,i+16).map(async id=>{
   const suffix=JSON.stringify([id]);
   const [u,wallet,bank]=await Promise.all([read(dirKey('users',id)),read('wallet:'+suffix),read('bank:'+suffix)]);
   if(!u||!bank||!wallet||typeof wallet.value!=='number')throw new StoreConflict();
   users.push(directoryEntry(u).row as User);
   extra.set(wallet.key,wallet);extra.set(bank.key,bank);
   hidden[id]=personal[id]={...emptyPersonal(),points:wallet.value,ledger:ledgerView(bank.value as LedgerIndex)};
  }));
  const applied=applyAutomationAwards({...store,users,personal},actor,plan.awards);
  const updated=Object.fromEntries(ids.map(id=>[id,applied.personal[id]]));
  const changes=accountChanges({...store,personal:hidden},{...store,personal:updated},extra,true);
  const visible=Object.fromEntries(Object.keys(store.personal).map(id=>[id,applied.personal[id]]));
  const next={...applied,users:store.users,personal:visible};
  return {next,extra,changes};
 });
}
