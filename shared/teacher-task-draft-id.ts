// Name-based ID in the existing teacher-UUID namespace; never use question text in a draft key.
export async function teacherTaskDraftId(issuer:string,teacher:string,operation:string,index:number){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([issuer,teacher,operation,index])));
 const h=Array.from(new Uint8Array(digest).slice(0,16),n=>n.toString(16).padStart(2,'0')).join('');
 return 'teacher-'+[h.slice(0,8),h.slice(8,12),'8'+h.slice(13,16),'8'+h.slice(17,20),h.slice(20)].join('-');
}
