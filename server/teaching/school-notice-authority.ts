import type {PoolClient} from 'pg';
import {lockOwnPreferences} from './db.ts';
import {marketActor} from './market-actor.ts';
import {type Actor,fail} from './context.ts';
export async function noticeAuthority(c:PoolClient,a:Actor,admin=false){
 await lockOwnPreferences(c,a);
 if(admin||a.role==='管理端')await marketActor(c,a,'products:operate');
 else if(a.role==='教师端'||a.role==='学生端')await marketActor(c,a);
 else fail(403,'仅授权校园账号可读取公告。');
}
