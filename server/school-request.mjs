import {AsyncLocalStorage} from 'node:async_hooks';

// Hono, the teaching gateway and its streaming handlers wrap the incoming
// message differently. Carry only the database principal through that call
// chain, never a client-controlled header or a second browser credential.
const context=new AsyncLocalStorage();
export const inSchoolRequest=(env,actor,work)=>context.run({env,actor},work);
export function schoolActor(env){
 const bound=context.getStore();
 if(bound?.env!==env||bound.actor.exp<=Date.now()/1000)
  throw Object.assign(Error('请重新登录学校账号。'),{status:401});
 return bound.actor;
}
