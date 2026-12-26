import type {Pool} from 'pg';
import {replaceRoster,type RosterSnapshot} from '../server/teaching/roster.ts';

// No works, answers, scores or browser state are preloaded.
export function teachingSnapshot(revision=1):RosterSnapshot{
 const classes=[
  {id:'C01',name:'人工智能一班',teacherIds:['T001','T002'],studentIds:['S001','S002']},
  {id:'C02',name:'人工智能二班',teacherIds:['T001'],studentIds:['S003']}
 ];
 return {
  iss:'https://school.test',timeZone:'Asia/Shanghai',revision,
  accounts:[
   {id:'T001',name:'教师甲',enabled:true,role:'教师端'},
   {id:'T002',name:'教师乙',enabled:true,role:'教师端'},
   {id:'S001',name:'学生甲',enabled:true,role:'学生端'},
   {id:'S002',name:'学生乙',enabled:true,role:'学生端'},
   {id:'S003',name:'学生丙',enabled:true,role:'学生端'}
  ],
  classes,
  courses:classes.map(c=>({
   externalId:'AI101-'+c.id,classId:c.id,courseCode:'AI101',term:'2026-1',groupId:'AI101-2026-1',
   name:'人工智能导论',linked:true,phase:'进行中',teacherIds:[...c.teacherIds],materials:['第一章.pdf'],
   resources:[{id:'r1',version:1,title:'第一章.pdf',enabled:true,content:'第一章  模型评估\n比较训练误差与验证误差，记录评估指标。'}],
   faqs:[{id:'faq1',version:1,enabled:true,question:'什么是泛化能力？',answer:'模型对新数据保持预测能力的表现。'}],
   questions:[{id:'q1',version:1,enabled:true,question:'判断模型泛化能力应优先使用哪类数据？',
    options:['独立测试集','训练集'],correct:0,point:'泛化能力',material:'第一章.pdf',explanation:'独立测试集未用于模型训练。'},
   {id:'p1',practice:true,version:1,enabled:true,question:'训练误差降低而验证误差持续升高，通常提示什么问题？',
    options:['过拟合','欠拟合'],correct:0,point:'过拟合',material:'第一章.pdf',explanation:'模型逐渐适应了训练集中的偶然特征，在验证集上的表现变差。'}]
  }))
 };
}

export async function seedTeaching(pool:Pool){
 const snapshot=teachingSnapshot();
 const ids=await replaceRoster(pool,snapshot);
 return {courseId:ids.get(snapshot.courses[0].externalId)!,otherCourseId:ids.get(snapshot.courses[1].externalId)!};
}
