export async function teacherQAIdentity(ids:string[]){
 if(!ids.length||new Set(ids).size!==ids.length)throw Error('学生疑问已变化。');
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([...ids].sort())));
 const h=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
 // Keep the old economic operation number, including 24h legacy receipt
 // collisions, while using the normal school task UUID in PostgreSQL.
 return {legacyId:'qa-'+h,id:[h.slice(0,8),h.slice(8,12),'4'+h.slice(13,16),'8'+h.slice(17,20),h.slice(20,32)].join('-')};
}
export const teacherQAPrompt=(question:string)=>
 '请根据本轮已选课程资料，为学生问题起草一条可复用的课程标准答案。先用课程资料回答；如果资料没有覆盖到回答所必需的定义或解释，请自动用可靠的通用知识补充，不要停下来要求教师再次点击。把资料明确支持的内容与“补充说明（通用知识，非课程资料）”分开写，不得把补充内容说成教材原文；对不确定或有争议的内容说明需要教师核对。语言准确、简洁、适合学生阅读，必要时用分点说明。只输出答案正文，不要重复问题，不要寒暄。学生问题：'+question;
