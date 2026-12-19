export function normalizeStudentNumber(value?:string){return (value||'').trim().toUpperCase()}
export function studentIdentifierIssue(users:{id:string;role:string;phone?:string;studentNumber?:string}[],id:string,phone:string):string|undefined{
 const identifiers=new Set([normalizeStudentNumber(id),normalizeStudentNumber(phone)].filter(Boolean));
 if(users.some(u=>u.id!==id&&u.role==='学生端'&&[u.id,u.phone,u.studentNumber].some(v=>!!v&&identifiers.has(normalizeStudentNumber(v)))))return '账号或手机号与其他学生的账号或学号冲突。';
}
export function studentNumberIssue(users:{id:string;role:string;phone?:string;studentNumber?:string}[],id:string,value?:string):string|undefined{
 const number=normalizeStudentNumber(value);
 if(!number)return;
 if(!/^[A-Z0-9_-]{1,40}$/.test(number))return '学号须为 1 至 40 位字母、数字、下划线或连字符。';
 if(users.some(u=>u.id!==id&&u.role==='学生端'&&normalizeStudentNumber(u.studentNumber)===number))return '该学号已被其他学生使用。';
 if(users.some(u=>u.id!==id&&u.role==='学生端'&&[u.id,u.phone].some(v=>normalizeStudentNumber(v)===number)))return '该学号与其他学生的账号或手机号冲突。';
}
export function matchStudentIdentifiers<T extends {id:string;phone:string;studentNumber?:string}>(users:T[],value:string):T[]{
 const number=normalizeStudentNumber(value);
 if(!number)return [];
 return users.filter(u=>normalizeStudentNumber(u.id)===number||u.phone===value||!!u.studentNumber&&normalizeStudentNumber(u.studentNumber)===number);
}
