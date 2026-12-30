import {submissionIssue} from './course-lifecycle.ts';
import type {Store,User,Work,Course} from './identity.ts';
import {activeUser,scopedState,audit} from './identity.ts';
export type AssignmentType='单选题'|'多选题'|'判断题'|'填空题'|'简答题'|'论述题'|'案例分析题'|'材料分析题'|'排序题'|'连线题'|'计算题'|'其他';
export type AssignmentQuestionInput={question:string;max:number;referenceAnswer?:string;explanation?:string;material?:string;sourceQuestion?:{id:string;version:number};type?:AssignmentType;options?:string[];matchingLeft?:string[];matchingRight?:string[];blankAnswers?:string[][];tolerance?:number};
export type AssignmentItem={id:string;question:string;max:number;type:AssignmentType;options?:string[];matchingLeft?:string[];matchingRight?:string[];blankAnswers?:string[][];blankCount?:number;tolerance?:number;referenceAnswer?:string;explanation?:string;material?:string;point?:string;sourceQuestion?:{id:string;version:number};answer?:string;awarded?:number;comment?:string;releaseAnswer?:boolean};
export function formatBlankReferenceAnswers(answers?:string[][]){return (answers||[]).map((row,index)=>`第 ${index+1} 空：${row.join(' / ')}`).join('\n')}
export function snapshotQuestionsIssue(s:Store,c:Course,input:AssignmentQuestionInput[]):string{
 if(!Array.isArray(input)||!input.length)return '请至少选择一道题目。';
 if(input.reduce((n,q)=>n+Math.round(q.max*100),0)!==10000)return '每题分值合计须为 100 分。';
 for(let i=0;i<input.length;i++){
  const x=input[i],label=`第 ${i+1} 题`;
  if(!Number.isFinite(x.max)||Math.abs(x.max*100-Math.round(x.max*100))>1e-7||x.max<0.01||x.max>100)return `${label}的分值无效，请设置为 0.01 至 100 分。`;
  if(x.material&&!c.materials.includes(x.material))return `${label}关联的资料不属于当前课程，请重新选择题目或资料。`;
  if((x.referenceAnswer?.length||0)>6000||(x.explanation?.length||0)>2000)return `${label}的参考答案或解析过长，请编辑题库内容后重试。`;
  const q=x.sourceQuestion?(s.quizQuestions||[]).find(q=>q.id===x.sourceQuestion!.id&&q.version===x.sourceQuestion!.version&&q.enabled&&(q.assignmentEnabled??true)&&(q.courseId===c.id||!!c.courseGroupId&&(q.courseGroupId===c.courseGroupId||s.courses.some(source=>source.id===q.courseId&&source.courseGroupId===c.courseGroupId)))):undefined;
  if(!q&&(!x.question.trim()||x.question.length>6000))return `${label}题干为空或超过长度限制，请返回检查。`;
  const type:AssignmentType=q?(q.type||'单选题'):x.type||'简答题';
  if(!['单选题','多选题','判断题','填空题','简答题','论述题','案例分析题','材料分析题','排序题','连线题','计算题','其他'].includes(type))return `${label}的题型暂不支持布置，请编辑题库题目后重试。`;
  const sourceOptions=q?(q.options||[]):(x.options||[]).map(o=>o.trim()).filter(Boolean),options=type==='判断题'&&!q?['正确','错误']:['单选题','多选题','判断题','排序题'].includes(type)?q&&type==='排序题'?[...sourceOptions].reverse():sourceOptions:undefined;
  if(options&&(options.length<2||options.length>20||new Set(options).size!==options.length||options.some(o=>o.length>200)))return `${label}的选项无效，请检查题库选项是否重复或为空。`;
 }
 return '';
}
export function snapshotQuestions(s:Store,c:Course,input:AssignmentQuestionInput[]):AssignmentItem[]|undefined{
 if(snapshotQuestionsIssue(s,c,input))return;
 const items:AssignmentItem[]=[];
 for(const x of input){
 if(!Number.isFinite(x.max)||Math.abs(x.max*100-Math.round(x.max*100))>1e-7||x.max<0.01||x.max>100||x.material&&!c.materials.includes(x.material)|| (x.referenceAnswer?.length||0)>6000||(x.explanation?.length||0)>2000)return;
 const q=x.sourceQuestion?(s.quizQuestions||[]).find(q=>q.id===x.sourceQuestion!.id&&q.version===x.sourceQuestion!.version&&q.enabled&&(q.assignmentEnabled??true)&&(q.courseId===c.id||!!c.courseGroupId&&(q.courseGroupId===c.courseGroupId||s.courses.some(source=>source.id===q.courseId&&source.courseGroupId===c.courseGroupId)))):undefined;
 // 题目在选择时已经完整复制到作业草稿。若教师随后更新题库，仍按所选版本内容发布，避免题库版本变化让填空题、简答题卡在发布校验。
 if(!q&&(!x.question.trim()||x.question.length>6000))return;
 const type:AssignmentType=q?(q.type||'单选题'):x.type||'简答题';if(!['单选题','多选题','判断题','填空题','简答题','论述题','案例分析题','材料分析题','排序题','连线题','计算题','其他'].includes(type))return;
 const sourceOptions=q?(q.options||[]):(x.options||[]).map(o=>o.trim()).filter(Boolean),options=type==='判断题'&&!q?['正确','错误']:['单选题','多选题','判断题','排序题'].includes(type)?q&&type==='排序题'?[...sourceOptions].reverse():sourceOptions:undefined;if(options&&(options.length<2||options.length>20||new Set(options).size!==options.length||options.some(o=>o.length>200)))return;
 const matchingLeft=q?(q.matchingLeft||[]):(x.matchingLeft||[]),sourceMatchingRight=q?(q.matchingRight||[]):(x.matchingRight||[]),matchingRight=q&&type==='连线题'?[...sourceMatchingRight].reverse():sourceMatchingRight;
 const bankAnswer=q?type==='多选题'?(q.correctAnswers||[q.correct]).map(i=>sourceOptions[i]).filter(Boolean).join('、'):type==='排序题'?(q.correctAnswers||[]).map(i=>sourceOptions[i]).join(' → '):type==='连线题'?(q.correctAnswers||[]).map((j,i)=>(matchingLeft||[])[i]+' → '+(sourceMatchingRight||[])[j]).join('；'):['单选题','判断题'].includes(type)?sourceOptions[q.correct]:type==='填空题'?formatBlankReferenceAnswers(q.blankAnswers)||q.answer:q.answer:x.referenceAnswer?.trim();
 items.push({id:crypto.randomUUID(),question:q?.question||x.question.trim(),type,max:x.max,options,matchingLeft,matchingRight,blankAnswers:q?.blankAnswers||x.blankAnswers,tolerance:q?.tolerance??x.tolerance,referenceAnswer:bankAnswer,explanation:q?.explanation||x.explanation?.trim(),material:q?.material||x.material,point:q?.point,sourceQuestion:q?{id:q.id,version:q.version}:undefined});
 }return items;
}
export function studentWork(w:Work):Work{
 const published=w.status==='已发布';
 return {...w,referenceAnswer:undefined,score:published?w.score:0,comment:published?w.comment:'',gradedAt:published?w.gradedAt:undefined,items:w.items?.map(({referenceAnswer,explanation,awarded,comment,releaseAnswer,blankAnswers,...q})=>({...q,blankCount:blankAnswers?.length||q.blankCount,...(published?{awarded,comment,...(releaseAnswer?{referenceAnswer,explanation,releaseAnswer:true}:{})}:{})}))};
}
function target(s:Store,u:User,id:number,role:User['role'],status:Work['status']){
 const actor=activeUser(s,u.id);if(actor?.role!==role||!scopedState(s,actor).works.some(w=>w.id===id&&w.status===status))return;
 const w=s.works.find(w=>w.id===id);return w?.items?.length?w:undefined;
}
export function submitAssignmentItems(s:Store,u:User,id:number,answers:Record<string,string>):Store{
 const w=target(s,u,id,'学生端','待提交');if(!w||submissionIssue(s.courses.find(c=>c.id===w.courseId),w.dueAt)||!w.items||w.items.some(q=>typeof answers[q.id]!=='string'||!answers[q.id].trim()||answers[q.id].length>6000||!validItemAnswer(q,answers[q.id])))return s;
 const items=w.items.map(q=>({...q,answer:answers[q.id].trim()}));return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,answer:items.map(q=>formatItemAnswer(q,q.answer)).join('\n'),submittedAt:new Date().toISOString(),status:'待批阅'}:x)},u,'提交逐题答卷 '+w.title);
}
export type ItemGrade={awarded:number;comment:string;releaseAnswer:boolean};
export function gradeAssignmentItems(s:Store,u:User,id:number,grades:Record<string,ItemGrade>,comment:string):Store{
 const w=target(s,u,id,'教师端','待批阅');if(!w||!w.items||comment.length>3000||w.items.some(q=>{const g=grades[q.id];return !g||!Number.isFinite(g.awarded)||g.awarded<0||g.awarded>q.max||typeof g.comment!=='string'||g.comment.length>2000||g.awarded<q.max&&!g.comment.trim()}))return s;
 const items=w.items.map(q=>({...q,awarded:grades[q.id].awarded,comment:grades[q.id].comment.trim(),releaseAnswer:!!grades[q.id].releaseAnswer}));
 const score=Math.round(items.reduce((sum,q)=>sum+q.awarded,0)*100)/100;return audit({...s,works:s.works.map(x=>x.id===id?{...x,items,score,comment:comment.trim(),gradedAt:new Date().toISOString(),status:'待发布'}:x)},u,'教师逐题批阅 '+w.title);
}
export function assignmentMistakes(works:Work[]){
 return works.filter(w=>w.status==='已发布').flatMap(w=>(w.items||[]).filter(q=>typeof q.awarded==='number'&&q.awarded<q.max).map(q=>({id:w.id+':'+q.id,workId:w.id,title:w.title,courseId:w.courseId,course:w.course,item:q})));
}

export function multiAnswer(value?:string):string[]{try{const v=JSON.parse(value||'[]');return Array.isArray(v)&&v.every(x=>typeof x==='string')?v:[]}catch{return []}}
export function validItemAnswer(q:AssignmentItem,value?:string){if(typeof value!=='string'||!value.trim()||value.length>6000)return false;if(q.type==='多选题'){const chosen=multiAnswer(value);return !!q.options&&chosen.length>0&&new Set(chosen).size===chosen.length&&chosen.every(x=>q.options!.includes(x))}if(['单选题','判断题'].includes(q.type))return !!q.options?.length&&q.options.includes(value);if(q.type==='填空题'&&(q.blankAnswers?.length||q.blankCount))return value.split(/\r?\n/).filter(x=>x.trim()).length===(q.blankAnswers?.length||q.blankCount);if(q.type==='排序题'||q.type==='连线题'){try{const picked=JSON.parse(value) as unknown;if(Array.isArray(picked)){const count=q.type==='排序题'?(q.options||[]).length:(q.matchingLeft||[]).length,choices=q.type==='排序题'?(q.options||[]):(q.matchingRight||[]);return picked.length===count&&picked.every((x,i)=>q.type==='排序题'?typeof x==='string'&&(q.options||[]).includes(x):Number.isInteger(x)&&Number(x)>=0&&Number(x)<choices.length)&&(q.type!=='排序题'||new Set(picked).size===picked.length)}}catch{}return true}return true}
export function formatItemAnswer(q:AssignmentItem,value?:string){if(q.type==='多选题')return multiAnswer(value).join('、');if(q.type==='填空题'&&(q.blankAnswers?.length||q.blankCount))return value?.split(/\r?\n/).join('；')||'';if(q.type==='排序题'||q.type==='连线题'){try{const picked=JSON.parse(value||'[]') as unknown;if(Array.isArray(picked)&&q.type==='排序题'&&picked.every(x=>typeof x==='string'))return picked.join(' → ');if(Array.isArray(picked)&&q.type==='连线题'&&picked.every(x=>Number.isInteger(x))&&picked.length===(q.matchingLeft||[]).length)return picked.map((j,i)=>(q.matchingLeft||[])[i]+' → '+(q.matchingRight||[])[Number(j)]).join('；')}catch{}}return value||''}
