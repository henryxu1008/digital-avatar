import type {Store} from './identity.ts';
import {currentProject,flushLearningWrites,isCurrentStore,prepareLocalAutomation} from './local-persistence.ts';
import {withCreditAutomationLock} from './credit-automation-lock.ts';
import {remoteAccountCredits} from './account-credits-client.ts';

// Both the timer and the operator use the same durable, bounded turns.
// Stop between transactions on logout or if a new rule takes effect.
export async function runScheduledAwards(store:Store,publish:(s:Store)=>void,blocked:()=>boolean){
 if(remoteAccountCredits)return false;
 let current=store,applied=false;
 const version=store.creditAutomationRule?.version,actorId=store.creditAutomationActorId;
 if(!actorId)return false;
 while(!blocked()&&current.creditAutomationRule?.enabled&&current.creditAutomationRule.version===version&&current.creditAutomationActorId===actorId){
  const plan=await prepareLocalAutomation(current);
  if(!plan||blocked())return applied;
  const {next}=plan;
  let committed=false;
  await withCreditAutomationLock(()=>{
   if(blocked()||!isCurrentStore(current))return;
   plan.commit();committed=true;publish(next);
  });
  if(!committed)return applied;
  applied=true;
  await flushLearningWrites();
  if(!plan.more)break;
  current=currentProject();
 }
 return applied;
}
