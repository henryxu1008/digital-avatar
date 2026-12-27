export function maskStudentDetails(text:string,student?:{id:string;name:string;phone?:string;studentNumber?:string}){
 if(!student)return text;
 const fields=[student.phone,student.studentNumber,student.id,student.name]
  .filter((v):v is string=>!!v&&v.trim().length>=2).sort((a,b)=>b.length-a.length);
 for(const value of fields)text=text.replaceAll(value,'[已隐去]');
 return text;
}
