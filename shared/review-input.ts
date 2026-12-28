import type {ZodType} from 'zod';

export function parseJson<T>(schema:ZodType<T>,raw:string):T|null{
 if(typeof raw!=='string')return null;
 let value;
 try{value=JSON.parse(raw)}catch{return null}
 const result=schema.safeParse(value);
 return result.success?result.data:null;
}

export const redaction='[已隐去]';
export function maskStudentDetails(text:string,student?:{id:string;name:string;phone?:string;studentNumber?:string},minLength=2){
 if(!student)return text;
 const fields=[student.phone,student.studentNumber,student.id,student.name]
  .filter((v):v is string=>!!v&&v.trim().length>=minLength).sort((a,b)=>b.length-a.length);
 for(const value of fields)text=text.replaceAll(value,redaction);
 return text;
}

export function maskStudentContacts(value:string){
 // Mask complete addresses first so an account ID in an email cannot leave its domain behind.
 return value
  .replace(/(?<![\w.+%'-])[\w.+%'-]+@[\w.-]+\.[a-z]{2,}/gi,redaction)
  .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g,redaction)
  .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g,redaction)
  .replace(/(学号\s*[:：]?\s*)[A-Za-z0-9_-]+/g,'$1'+redaction);
}
