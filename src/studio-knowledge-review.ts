import {sameQuizBinding} from '../shared/knowledge-model.ts';
import type {Store,User} from './identity.ts';
import {canManageKnowledgeModel,saveKnowledgeModel} from './knowledge-model.ts';
import {checked,disposable,authoredEdge,type ReviewDraft} from './studio-review-draft.ts';
export {reviewDraft,reviewPoint,isReviewDeclined,applyReview,type StudioReview,type ReviewSource,type ReviewDraft} from './studio-review-draft.ts';

export function saveStudioReview(store:Store,user:User,courseId:number,draft:ReviewDraft):Store{
 const scope={scope:'course' as const,courseId,user};
 const course=store.courses.find(c=>c.id===courseId);
 if(!course||!canManageKnowledgeModel(store,scope))throw Error('当前无权管理此知识图谱。');
 const {model,review}=checked(course,draft);
 const saved=course.knowledgeModel;
 const entities=new Map(model.entities.map(e=>[e.id,e]));
 const relations=new Map(model.relations.map(r=>[r.id,r]));
 for(const prior of saved?.entities??[]){
  const entity=entities.get(prior.id);
  if(!entity&&disposable(prior,model)&&course.studioReview?.points.some(p=>p.id===prior.id))continue;
  if(!entity||prior.quiz&&!sameQuizBinding(prior.quiz,entity.quiz))throw Error('审核不能移除已有知识点或自测题绑定。');
 }
 for(const e of saved?.relations??[]){
  if(authoredEdge(e.id)&&e.relation==='先修')continue;
  const r=relations.get(e.id);
  if(!r||r.source!==e.source||r.target!==e.target||r.relation!==e.relation)
   throw Error('审核不能移除已有人工关系。');
 }
 const next=saveKnowledgeModel(store,scope,model);
 return {...next,courses:next.courses.map(c=>c.id===courseId?
  {...c,studioReview:{...review,revision:c.knowledgeModel!.revision}}:c)};
}
