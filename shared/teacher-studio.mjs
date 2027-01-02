// One course teaching conversation per school teacher/course. Free conversations are a separate domain.
export const teacherStudioKinds=['记忆闪卡','思维导图','课件PPT','知识信息图','知识卡片与学习笔记'];
// Six is the historical default: selecting it must recover the same paid task.
export function teacherCardCountParts(plan){
 const count=plan.teacherConversation?.cardCount;
 if(count===undefined)return [];
 if(plan.kind!=='记忆闪卡'||!Number.isInteger(count)||count<1||count>20)throw Error('教师闪卡数量必须是 1–20 的整数。');
 return count===6?[]:[['flashcard-count/v1',count]];
}
export function teacherStudioIntent(actor,plan){
 return JSON.stringify(['teacher-course-studio/v1',actor.iss,actor.sub,actor.role,plan.courseId,plan.modelId,plan.revision,plan.deckMode,plan.kind,plan.teacherConversation.instructions,...teacherCardCountParts(plan),
  plan.sourceRefs.map(r=>[r.material,r.edition,r.revision,r.fileId]).sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0),...(plan.teacherConversation.continuation?[[plan.teacherConversation.continuation.id,plan.teacherConversation.continuation.digest]]:[])]);
}
export async function teacherStudioId(actor,plan){
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(teacherStudioIntent(actor,plan))));
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
 const s=Array.from(bytes.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
 return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}

// All teacher edits are text-only. Preserve the model's source refs,
// topology, evidence and receipt. A teacher edit is not a model citation.
export function teacherDraftFields(title,output){
 return {title,cards:output.cards.map(({heading,text})=>({heading,text}))};
}
export function teacherDraftPayload(draft){
 return JSON.stringify([draft.title,draft.cards.map(c=>[c.heading,c.text])]);
}
export function validTeacherDraft(draft,output){
 return !!draft&&typeof draft.title==='string'&&!!draft.title.trim()&&draft.title.length<=120&&
  Array.isArray(draft.cards)&&draft.cards.length===output.cards.length&&
  draft.cards.every(c=>!!c&&typeof c.heading==='string'&&!!c.heading.trim()&&c.heading.length<=160&&
   typeof c.text==='string'&&!!c.text.trim()&&c.text.length<=6000);
}
export function teacherDraftOutput(draft,output){
 return {...output,cards:output.cards.map((c,i)=>({...c,heading:draft.cards[i].heading,text:draft.cards[i].text}))};
}
// Immutable model output, never the editable archive or client chat history.
export function teacherStudioContinuation(plan,digest,output){
 return {id:plan.id,digest,instructions:plan.teacherConversation.instructions,cards:output.cards.map(({heading,text,source,label,evidence,parent})=>({heading,text,source,label,...(evidence!==undefined?{evidence}:{}),...(parent!==undefined?{parent}:{})}))};
}
export function teacherContinuationPayload(c){
 return JSON.stringify([c.id,c.digest,c.instructions,c.cards.map(row=>[row.heading,row.text,row.source,row.label,row.evidence??null,row.parent===undefined?'absent':row.parent])]);
}
