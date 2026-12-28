import {upstreamPracticeEnabled} from '../shared/upstream-questions.ts';
import {parseModel,sameQuizBinding,type KnowledgeEntity,type KnowledgeModel} from '../shared/knowledge-model.ts';
export type {KnowledgeEntity,KnowledgeModel,KnowledgeRelation} from '../shared/knowledge-model.ts';
export {validateKnowledgeModel} from '../shared/knowledge-model.ts';
import type {Course,Store,User} from './identity.ts';
import {activeUser,audit,courseIds} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {contentBlocked} from './content-safety.ts';
import {quizQuestionsForCourse} from './course-quiz.ts';
import type {OfficialKnowledge} from './official-knowledge.ts';
import {publicOfficialKnowledge} from './official-knowledge-browse.ts';
import {knowledgeFor,type PersonalKnowledge} from './personal-knowledge.ts';

export type KnowledgeScope=
 |{scope:'course';courseId:number;user:User}
 |{scope:'personal'|'management';baseId:string;user:User}
 |{scope:'public';baseId:string};
const empty=():KnowledgeModel=>({revision:0,entities:[],relations:[]});
type Owner=Course|PersonalKnowledge|OfficialKnowledge;
type Access={owner:Owner;actor?:User;writable:boolean};
function access(store:Store,scope:KnowledgeScope):Access|undefined{
 if(scope.scope==='public'){
  if(!publicOfficialKnowledge(store).some(k=>k.id===scope.baseId))return;
  const owner=store.officialKnowledge?.find(k=>k.id===scope.baseId&&k.enabled&&k.visibility==='公开使用');
  return owner&&{owner,writable:false};
 }
 const actor=activeUser(store,scope.user.id);
 if(!actor)return;
 if(scope.scope==='course'){
  if(!['教师端','学生端'].includes(actor.role)||!courseIds(store,actor).includes(scope.courseId))return;
  const owner=store.courses.find(c=>c.id===scope.courseId);
  return owner&&{owner,actor,writable:actor.role==='教师端'};
 }
 if(scope.scope==='personal'){
  const owner=knowledgeFor(store,actor).find(k=>k.id===scope.baseId);
  return owner&&{owner,actor,writable:true};
 }
 if(scope.scope==='management'&&canManageAdminPage(store,actor,'知识库治理')){
  const owner=store.officialKnowledge?.find(k=>k.id===scope.baseId&&k.enabled);
  return owner&&{owner,actor,writable:true};
 }
}

function checkBindings(model:KnowledgeModel,scope:KnowledgeScope){
 if(scope.scope==='course'){
  if(model.entities.some(e=>e.keyword))throw Error('仅知识库图谱可以绑定关键词。');
 }else if(model.entities.some(e=>e.quiz))throw Error('仅课程知识图谱可以绑定自测题。');
}
function storedModel(owner:Owner,scope:KnowledgeScope){
 if(owner.knowledgeModel===undefined)return empty();
 try{
  const model=parseModel(owner.knowledgeModel,scope.scope==='public');
  checkBindings(model,scope);
  return model;
 }catch{return undefined}
}
function blocked(store:Store,entity:KnowledgeEntity){
 return contentBlocked(store,[entity.name,entity.description,entity.keyword].join(' '),'公开发布');
}
function activePoints(store:Store,courseId:number){
 return new Map(quizQuestionsForCourse(store,courseId).filter(upstreamPracticeEnabled).map(q=>[q.id,q.point]));
}
export function readKnowledgeModel(store:Store,scope:KnowledgeScope):KnowledgeModel{
 const target=access(store,scope);
 if(!target)return empty();
 const model=storedModel(target.owner,scope);
 if(!model)return empty();
 if(scope.scope==='public'){
  model.entities=model.entities.filter(e=>!blocked(store,e));
  const visible=new Set(model.entities.map(e=>e.id));
  model.relations=model.relations.filter(e=>visible.has(e.source)&&visible.has(e.target));
 }
 if(scope.scope==='course'&&!target.writable&&model.entities.some(e=>e.quiz)){
  const points=activePoints(store,scope.courseId);
  for(const entity of model.entities){
   const quiz=entity.quiz;
   if(!quiz)continue;
   quiz.questionIds=quiz.questionIds.filter(id=>points.get(id)===quiz.point);
   if(!quiz.questionIds.length)delete entity.quiz;
  }
 }
 return model;
}

export function canManageKnowledgeModel(store:Store,scope:KnowledgeScope):boolean{
 const target=access(store,scope);
 return !!target?.writable&&!!storedModel(target.owner,scope);
}

function checkQuizUpdates(store:Store,courseId:number,previous:KnowledgeModel,next:KnowledgeModel){
 if(!next.entities.some(e=>e.quiz))return;
 const points=activePoints(store,courseId);
 const saved=new Map(previous.entities.map(e=>[e.id,e.quiz]));
 for(const {id,quiz} of next.entities){
  if(!quiz)continue;
  // Retired questions must not lock unrelated edits. A new or changed binding
  // must match the current published question bank for this class.
  if(sameQuizBinding(quiz,saved.get(id)))continue;
  if(quiz.questionIds.some(q=>points.get(q)!==quiz.point))throw Error('自测题已失效或知识点不匹配，请重新选择。');
 }
}

export function saveKnowledgeModel(store:Store,scope:KnowledgeScope,draft:KnowledgeModel):Store{
 const target=access(store,scope);
 if(!target?.writable||!target.actor)throw Error('当前无权管理此知识图谱。');
 const {actor,owner}=target,previous=storedModel(owner,scope);
 if(!previous||previous.revision===Number.MAX_SAFE_INTEGER)throw Error('已保存的知识图谱数据异常，请先备份原始数据。');
 if(previous.revision!==draft?.revision)throw Error('知识图谱已更新，请重新打开后编辑。');
 const knowledgeModel=parseModel(draft);
 checkBindings(knowledgeModel,scope);
 if(scope.scope==='course')checkQuizUpdates(store,scope.courseId,previous,knowledgeModel);
 if('visibility' in owner&&owner.visibility==='公开使用'){
  const old=new Map(previous.entities.map(e=>[e.id,e]));
  for(const e of knowledgeModel.entities){
   const prior=old.get(e.id);
   if(prior?.name===e.name&&prior.description===e.description&&prior.keyword===e.keyword)continue;
   if(blocked(store,e))throw Error('实体名称、说明或关键词包含不允许公开发布的内容。');
  }
 }
 knowledgeModel.revision++;
 const updatedAt=new Date().toISOString();
 let next:Store;
 if(scope.scope==='course'){
  next={...store,courses:store.courses.map(c=>c===owner?{...c,knowledgeModel}:c)};
 }else if(scope.scope==='personal'){
  const personal=store.personal[actor.id];
  const knowledgeBases=personal.knowledgeBases!.map(k=>k===owner?{...k,knowledgeModel,updatedAt}:k);
  next={...store,personal:{...store.personal,[actor.id]:{...personal,knowledgeBases}}};
 }else{
  next={...store,officialKnowledge:store.officialKnowledge!.map(k=>k===owner?{...k,knowledgeModel,updatedAt,updatedBy:actor.id}:k)};
 }
 return audit(next,actor,'更新知识图谱 '+scope.scope+' / '+owner.id+' / '+knowledgeModel.revision);
}
