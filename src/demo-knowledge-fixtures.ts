import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import type {KnowledgeEntry,PersonalKnowledge} from './personal-knowledge.ts';
import type {LearningNote} from './learning-notes.ts';
import type {LearningArtifact} from './learning-artifacts.ts';

// One-time, explicitly labeled fixtures for the built-in student demonstration account only.
// Never modify a real student's records, replace existing resources, or restore deleted samples.
export function addDemoKnowledgeFixtures(s:Store,u:User):Store{
 const actor=activeUser(s,u.id),p=s.personal[u.id];
 if(!actor||actor.id!=='S001'||actor.role!=='学生端'||actor.phone!=='19900000001'||actor.orgId!=='O01'||actor.name!=='学生甲'||!p||p.demoKnowledgeV1)return s;
 const prefix='demo-kb-v1-',date='2026-12-17T08:00:00.000Z';
 const note:LearningNote={id:prefix+'note',title:'【参考内容】检索与引用复习笔记',content:'检索增强生成先找相关资料，再根据证据回答。应核对来源与引用，检索不到时如实说明。',origin:'手工记录',createdAt:date,updatedAt:date};
 const artifact:LearningArtifact={id:prefix+'artifact',kind:'学习笔记快照',sourceId:note.id,title:'【参考内容】复习笔记快照',content:note.content,materials:[],createdAt:date};
 const entry=(id:string,title:string,content:string,extra:Partial<KnowledgeEntry>={}):KnowledgeEntry=>({id:prefix+id,title,content,sourceType:'手工文本',sourceMaterials:[],enabled:true,createdAt:date,updatedAt:date,createdBy:actor.id,updatedBy:actor.id,hitCount:0,...extra});
 const rows:KnowledgeEntry[]=[
 entry('note-entry',note.title,note.content,{sourceType:'学习笔记',sourceId:note.id,sourceVersion:note.updatedAt}),
 entry('artifact-entry',artifact.title,artifact.content,{sourceType:'学习产物',sourceId:artifact.id,sourceVersion:artifact.createdAt}),
 entry('upload','【参考内容】提示词检查清单.txt','目标：说明任务。上下文：提供必要资料。输出：规定格式与验收要求。',{sourceType:'上传文件',fileType:'TXT',size:new TextEncoder().encode('目标：说明任务。上下文：提供必要资料。输出：规定格式与验收要求。').length}),
 entry('paused','【参考内容】旧版复习方法（已停用）','旧版方法只背定义，不检查理解情况。',{enabled:false}),
 entry('concept','【参考内容】人工智能基础概念','人工智能系统可以感知、学习、推理与决策。'),
 entry('verify','【参考内容】回答核验原则','回答应核实原文和事实，不能凭空编造来源。'),
 entry('workflow','【参考内容】智能体执行流程','先明确任务目标，再规划步骤、调用工具和检查结果。'),
 entry('privacy','【参考内容】学习资料隐私规范','个人笔记默认私有；仅在明确授权后供分身检索。'),
 entry('review','【参考内容】课后复习计划','复习概念、完成练习、记录错题并复核掌握情况。'),
 entry('question','【参考内容】课堂提问方法','描述背景、提出具体问题，要求说明推理依据。'),
 entry('evaluation','【参考内容】答案质量评价','从正确性、相关性、证据完整性和可读性四个方面评价。'),
 entry('summary','【参考内容】学习总结模板','记录本周学习目标、完成情况、尚未解决的问题和下一步计划。')];
 const course=s.courses.find(c=>c.id===1&&courseIds(s,actor).includes(c.id));
 const ppt='第二章 大语言模型.pptx',pdf='第一章 人工智能概述.pdf';
 const pptAsset=course?.materialAssets?.[ppt],pdfAsset=course?.materialAssets?.[pdf];
 if(course&&course.materials.includes(ppt)&&pptAsset?.demo&&pptAsset.id==='demo-ai-pptx'){
  const sections=[{label:'第 1 张幻灯片',text:'第二章 大语言模型（预置课程资料）'},{label:'第 2 张幻灯片',text:'大语言模型能够理解与生成自然语言；其输出仍需核对来源。'},{label:'第 3 张幻灯片',text:'提示词应明确任务、上下文和输出要求。'}];
  rows.unshift(entry('course',ppt,sections.map(x=>x.text).join('\n'),{sourceType:'课程资料',sourceId:pptAsset.id,courseId:course.id,courseName:course.name,sourceMaterials:[ppt],sourceVersions:{[ppt]:pptAsset.id},asset:pptAsset,fileType:'PPTX',sections}));
  rows.push(entry('expired','【参考内容】已失效的旧版课件快照','历史课程资料；仅用于验证授权失效后不可读取和检索。',{sourceType:'课程资料',courseId:course.id,courseName:course.name,sourceMaterials:[ppt],sourceVersions:{[ppt]:prefix+'superseded'},fileType:'PPTX'}));
  rows.push(entry('unverified','【参考内容】历史课件快照（版本待核实）','历史记录；缺少版本信息时不得检索。',{sourceType:'课程资料',courseId:course.id,courseName:course.name,sourceMaterials:[ppt],fileType:'PPTX'}));
 }
 if(course&&course.materials.includes(pdf)&&pdfAsset?.demo&&pdfAsset.id==='demo-ai-pdf'){
  const excerpt='Artificial intelligence studies systems that perform tasks involving perception, reasoning, learning and decision making.';
  rows.push(entry('partial','【参考内容】人工智能概述（部分解析样本）',excerpt,{sourceType:'课程资料',sourceId:pdfAsset.id,courseId:course.id,courseName:course.name,sourceMaterials:[pdf],sourceVersions:{[pdf]:pdfAsset.id},asset:pdfAsset,fileType:'PDF',indexLimited:true,sections:[{label:'第 1 页 · 片段',text:excerpt}]}));
 }
 const mixed:PersonalKnowledge={id:prefix+'mixed',name:'【参考内容】人工智能学习资料库',intro:'综合验收：来源、启停、分页、检索与授权异常（参考内容）',entries:rows,createdAt:date,updatedAt:date};
 const spare:PersonalKnowledge={id:prefix+'spare',name:'【参考内容】个人复习资料库',intro:'未关联分身，可编辑、添加和删除。',entries:[entry('spare-one','【参考内容】复习目标','复习课程知识并记录疑问。'),entry('spare-two','【参考内容】练习计划','每天完成一组自测题。',{enabled:false})],createdAt:date,updatedAt:date};
 const empty:PersonalKnowledge={id:prefix+'empty',name:'【参考内容】待整理知识库',intro:'空知识库，用于体验首次添加资料。',entries:[],createdAt:date,updatedAt:date};
 const existing=p.knowledgeBases||[],additions=[mixed,spare,empty].filter(k=>!existing.some(x=>x.id===k.id));
 // Only attach to the original private fixture avatar. Preserve all pre-existing/legacy bindings.
 const avatars=p.avatars.map(a=>a.id===101&&a.name==='甲的学习伙伴'&&a.visibility==='仅自己'&&additions.some(k=>k.id===mixed.id)?{...a,knowledgeIds:[...new Set([...(a.knowledgeIds??existing.filter(k=>k.avatarId===a.id).map(k=>k.id)),mixed.id])]}:a);
 return {...s,personal:{...s.personal,[actor.id]:{...p,demoKnowledgeV1:true,avatars,knowledgeBases:[...existing,...additions],learningNotes:[...(p.learningNotes||[]),...((p.learningNotes||[]).some(n=>n.id===note.id)?[]:[note])],learningArtifacts:[...(p.learningArtifacts||[]),...((p.learningArtifacts||[]).some(a=>a.id===artifact.id)?[]:[artifact])]}}};
}
