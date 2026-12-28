import {gradePaper} from '../../shared/assignment-rules.ts';
import {gradeSchema,type WorkDetail} from '../../shared/teaching-api.ts';

// The journal uses numbered fields. Only the immutable paper supplies item IDs.
// Publication must use the saved review, even if another draft is still open.
export function checkedGrade(work:WorkDetail,fields:Record<string,string>){
 const saved=work.status==='待发布';
 if(!saved&&work.status!=='待批阅')return;
 const grades=Object.fromEntries(work.items.map(({id,awarded,comment,releaseAnswer},index)=>{
  if(saved)return [id,{awarded,comment,releaseAnswer}];
  const i=index+1,raw=fields['得分'+i]?.trim();
  return [id,{awarded:raw?Number(raw):undefined,comment:fields['评语'+i]?.trim()??'',releaseAnswer:fields['公开'+i]==='是'}];
 }));
 const parsed=gradeSchema.safeParse({expectedRevision:work.revision,grades,comment:saved?work.comment??'':fields.总评?.trim()??''});
 if(!parsed.success)return;
 const result=gradePaper(work.items,parsed.data.grades,parsed.data.comment);
 if(!result)return;
 const score=result.scoreUnits/100;
 if(saved&&score!==work.score)return;
 return {body:parsed.data,score};
}
