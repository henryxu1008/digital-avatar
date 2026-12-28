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
