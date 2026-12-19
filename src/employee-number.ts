export const normalizeEmployeeNumber=(value?:string)=>(value||'').trim().toUpperCase();

export function employeeNumberIssue(users:{id:string;role:string;employeeNumber?:string}[],id:string,value?:string):string|undefined{
 const number=normalizeEmployeeNumber(value);
 if(!number)return;
 if(!/^[A-Z0-9_-]{1,40}$/.test(number))return '工号须为 1 至 40 位字母、数字、下划线或连字符。';
 if(users.some(u=>u.id!==id&&u.role==='教师端'&&normalizeEmployeeNumber(u.employeeNumber)===number))return '该工号已被其他教师使用。';
}
