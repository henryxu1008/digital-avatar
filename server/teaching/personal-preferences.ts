import type {Pool} from 'pg';
import type {Actor} from './context.ts';
import {fail} from './context.ts';
import {inTransaction,lockOwnPreferences} from './db.ts';
import type {PreferenceInput} from '../../shared/school-preferences.ts';
export function ownLanguage(pool:Pool,a:Actor,write?:{id:string;input:PreferenceInput}){
 return inTransaction(pool,async c=>{
  await lockOwnPreferences(c,a);
  if(write)await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['personal-language',a.iss,a.sub])]);
  const {rows:[old]}=await c.query<{revision:number;language:'zh'|'en';request_id:string}>(
   'SELECT revision,language,request_id FROM teaching.personal_language WHERE iss=$1 AND account_id=$2',[a.iss,a.sub]);
  const previous={revision:old?.revision??0,language:old?.language??null};
  if(!write)return previous;
  if(old?.request_id===write.id&&old.language===write.input.language&&old.revision===write.input.expectedRevision+1)return previous;
  if(old?.request_id===write.id||previous.revision!==write.input.expectedRevision)fail(409,'语言偏好已在其他设备更新，请刷新后重新选择。');
  const next={revision:previous.revision+1,language:write.input.language};
  if(old)await c.query('UPDATE teaching.personal_language SET revision=$3,language=$4,request_id=$5 WHERE iss=$1 AND account_id=$2',
   [a.iss,a.sub,next.revision,next.language,write.id]);
  else await c.query('INSERT INTO teaching.personal_language(iss,account_id,revision,language,request_id) VALUES($1,$2,$3,$4,$5)',
   [a.iss,a.sub,next.revision,next.language,write.id]);
  return next;
 });
}
