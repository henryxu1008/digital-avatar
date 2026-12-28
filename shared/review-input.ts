import type {ZodType} from 'zod';

export function parseJson<T>(schema:ZodType<T>,raw:string):T|null{
 if(typeof raw!=='string')return null;
 let value;
 try{value=JSON.parse(raw)}catch{return null}
 const result=schema.safeParse(value);
 return result.success?result.data:null;
}

export const redaction='[已隐去]';
const identitySeparator='\\s*[:：=＝]?\\s*';
const explicitIdentitySeparator='\\s*[:：=＝]\\s*';
const englishIdentitySeparator='(?:'+explicitIdentitySeparator+'|\\s+)';
const identityLabelStart='(?<![A-Za-z0-9_-])';
const identityValueEnd='(?![A-Za-z0-9_-])';
const studentNumberLabels='学号|學號';
const englishStudentNumberLabels='student\\s*(?:id|number|no\\.?)';
export function maskStudentDetails(text:string,student?:{id:string;name:string;phone?:string;studentNumber?:string},minLength=2){
 if(!student)return text;
 const fields=[student.phone,student.studentNumber,student.id,student.name]
  .filter((v):v is string=>!!v&&v.trim().length>=minLength).sort((a,b)=>b.length-a.length);
 for(const value of fields)text=text.replaceAll(value,redaction);
 return text;
}

// Short identifiers can also be a legitimate operand, option or unit. Mask
// them in labelled identity fields, not in free-standing mathematical text.
export function maskTeachingText(value:string,student:{id:string;name:string}){
 const {id,name}=student;
 if(id&&name&&(value.trim()===name+id||value.trim()===id+name))return redaction+redaction;
 let text=maskStudentContacts(value);
 const esc=(s:string)=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
 for(const [field,labels,separator] of [[id,studentNumberLabels+'|账号|帳號|帐号|账户|用户名',identitySeparator],
  [id,englishStudentNumberLabels+'|account(?:\\s*id)?',englishIdentitySeparator],
  [name,'学生姓名|姓名|名字',identitySeparator],[name,'student\\s*name|name',englishIdentitySeparator]] as const){
  if(!field)continue;
  text=text.replace(new RegExp(identityLabelStart+'((?:'+labels+')'+separator+')'+esc(field)+identityValueEnd,'giu'),'$1'+redaction);
 }
 return maskStudentDetails(text,{id:/^\d{1,5}$/.test(id)?'':id,name});
}

export function maskStudentContacts(value:string){
 // Mask complete addresses first so an account ID in an email cannot leave its domain behind.
 return value
  .replace(/(?<![\w.+%'-])[\w.+%'-]+@[\w.-]+\.[a-z]{2,}/gi,redaction)
  .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,redaction)
  .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g,redaction)
  .replace(new RegExp(identityLabelStart+'((?:'+studentNumberLabels+')'+identitySeparator+')[A-Za-z0-9_-]+','giu'),'$1'+redaction)
  // English labels need a delimiter, or a numeric-looking ID after a space.
  // Unlabelled words (e.g. "student identification method") are course text.
  .replace(new RegExp(identityLabelStart+'((?:'+englishStudentNumberLabels+')'+explicitIdentitySeparator+')[A-Za-z0-9_-]+','giu'),'$1'+redaction)
  .replace(new RegExp(identityLabelStart+'((?:'+englishStudentNumberLabels+')\\s+)(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]+','giu'),'$1'+redaction);
}
