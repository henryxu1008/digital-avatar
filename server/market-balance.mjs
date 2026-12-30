import {balanceSnapshotScript} from './wallet-scripts.mjs';
import {fail} from './teaching/context.ts';

// The caller verifies the live market visitor session. Use its durable ID,
// never an account from the request or the old visitor: token namespace.
export async function marketBalance(redis,actor){
 if(actor?.role!=='访客端'||!/^visitor-[0-9a-f-]{36}$/.test(actor.sub))fail(403,'请先登录访客账号。');
 if(typeof redis!=='function')fail(503,'访客积分服务尚未配置。');
 // The regular P4 snapshot releases holds expired before its cutoff. This
 // read must leave even expired holds for the wallet recovery transaction.
 const result=await redis(['EVAL',balanceSnapshotScript,2,'wallet:units:'+actor.sub,'skill:hold:'+actor.sub,0]);
 if(!Array.isArray(result)||result.length!==2||!/^\d+$/.test(String(result[0]))||
    !Number.isSafeInteger(Number(result[0]))||![1,0,'1','0'].includes(result[1]))
  fail(503,'访客积分余额异常，请联系管理员。');
 return {points:Number(result[0])/10000,held:Number(result[1])===1};
}
