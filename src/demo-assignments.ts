import type {Store,Work} from './identity.ts';
import type {AssignmentItem} from './assignment-items.ts';
import {draftKey} from './assignment-drafts.ts';

const legacyQuestion='请结合课程资料说明一个人工智能应用场景。';
const fixtures=[
 {id:1,studentId:'S001',courseId:1,title:'第一章课后作业',status:'待提交',score:0},
 {id:2,studentId:'S003',courseId:1,title:'第一章课后作业',status:'待提交',score:0},
 {id:3,studentId:'S002',courseId:2,title:'智能体基础作业',status:'待批阅',score:0},
 {id:4,studentId:'S001',courseId:1,title:'课程概念练习',status:'已发布',score:55}
] as const;
const demoQuestions: Omit<AssignmentItem,'id'>[]=[
 {type:'单选题',question:'下列哪项属于人工智能的典型应用？',options:['普通机械计时','图像识别','手动纸质记录','固定电阻电路'],max:15,referenceAnswer:'图像识别',explanation:'图像识别利用模型从图像中提取特征并识别目标。',point:'人工智能应用'},
 {type:'单选题',question:'机器学习的核心特征是什么？',options:['从数据中学习规律','只依赖固定机械结构','不需要验证结果','只能进行加减运算'],max:15,referenceAnswer:'从数据中学习规律',explanation:'机器学习通过数据学习规律，利用验证数据评估泛化能力。',point:'机器学习'},
 {type:'多选题',question:'哪些措施有助于提高AI应用的可靠性？',options:['核验输出','使用代表性数据','忽略隐私权限','进行人工复核'],max:20,referenceAnswer:'核验输出、使用代表性数据、进行人工复核',explanation:'数据质量、输出验证和人工复核可以减少错误。',point:'可靠性'},
 {type:'判断题',question:'AI模型的所有输出都可以直接视为事实。',options:['正确','错误'],max:10,referenceAnswer:'错误',explanation:'模型可能产生错误内容，关键事实仍需验证。',point:'模型局限'},
 {type:'填空题',question:'用于评估模型对未见数据表现的数据集合称为什么？',max:10,referenceAnswer:'测试集',explanation:'测试集用于评估模型泛化性能。',point:'模型评估'},
 {type:'简答题',question:'请结合课程资料说明一个人工智能应用场景，并说明如何验证应用效果。',max:30,referenceAnswer:'以图像质检为例，收集标注图像、训练模型识别缺陷，在独立测试集评估准确率和漏检率，并安排人工复核。',explanation:'应包含场景、输入输出、验证指标及人工复核措施。',point:'应用实践'}
];
const agentQuestions: Omit<AssignmentItem,'id'>[]=[
 {type:'单选题',question:'设计智能体前应首先明确什么？',options:['任务目标','页面颜色','文件名','动画效果'],max:15,referenceAnswer:'任务目标',point:'任务定义'},
 {type:'单选题',question:'调用工具前需要确认什么？',options:['权限和输入参数','头像','字体','窗口大小'],max:15,referenceAnswer:'权限和输入参数',point:'工具调用'},
 {type:'多选题',question:'智能体执行流程应包含哪些环节？',options:['任务规划','工具结果验证','忽略失败','异常处理'],max:20,referenceAnswer:'任务规划、工具结果验证、异常处理',point:'执行流程'},
 {type:'判断题',question:'智能体的所有工具调用都无需授权。',options:['正确','错误'],max:10,referenceAnswer:'错误',point:'权限'},
 {type:'填空题',question:'执行过程中遇到失败时，应保存执行日志并进行____处理。',max:10,referenceAnswer:'异常',point:'异常处理'},
 {type:'简答题',question:'设计一个课程学习助手的任务流程及结果验收方法。',max:30,referenceAnswer:'明确学习目标，检索已授权资料，分解任务并生成结果，核验依据，记录异常。',point:'智能体设计'}
];
function originalFixture(w:Work,s:Store){
 const f=fixtures.find(x=>x.id===w.id);if(!f)return false;
 const c=s.courses.find(x=>x.id===f.courseId);
 if(!c||c.name!==(f.courseId===1?'人工智能导论':'智能体工程实践')||!s.users.some(u=>u.id===f.studentId&&u.role==='学生端'))return false;
 const expected:Work={...f,course:c.name,question:legacyQuestion,answer:f.status==='待提交'?'':'使用课程知识完成分析。',comment:f.status==='已发布'?'请结合具体案例继续复习。':''};
 // Only exact untouched built-in examples are replaceable; never alter a real or edited submission.
 const keys=Object.keys(expected) as (keyof Work)[];
 return keys.every(k=>k==='answer'?(w.answer===expected.answer||f.status!=='待提交'&&w.answer.replace(/^(?:【演示】|\[演示\])\s*/,'')===expected.answer):w[k]===expected[k])&&Object.keys(w).every(k=>keys.includes(k as keyof Work));
}
export function migrateDemoAssignments(s:Store,storage?:Pick<Storage,'getItem'>):Store{
 let changed=false;const works=s.works.map(w=>{
 if(!originalFixture(w,s))return w;
 // Keep existing answers and markers under the legacy draft key, even for an untouched fixture.
 try{if(storage?.getItem(draftKey(w.studentId,w)))return w}catch{return w}
 const course=s.courses.find(c=>c.id===w.courseId)!;
 const questions=w.courseId===2?agentQuestions:demoQuestions;
 const published=w.status==='已发布',submitted=w.status!=='待提交';
 const sampleAnswers=w.courseId===2?['任务目标','权限和输入参数',JSON.stringify(['任务规划','工具结果验证','异常处理']),'错误','异常','先确定目标，查阅资料，再核验结果。']:['图像识别','从数据中学习规律',JSON.stringify(['核验输出','使用代表性数据']),'正确','测试集','用图像识别检测缺陷。'];
 const awards=[15,15,10,0,10,5],comments=['选择正确。','选择正确。','漏选人工复核，扣10分。','模型可能出错，判断错误，扣10分。','填写正确。','仅说明场景，缺少验证指标与人工复核，扣25分。'];
 const items:AssignmentItem[]=questions.map((q,i)=>({...q,id:'demo-work-'+w.id+'-q'+(i+1),material:course.materials[0],...(submitted?{answer:sampleAnswers[i]}:{}),...(published?{awarded:awards[i],comment:comments[i],releaseAnswer:true}:{})}));
 changed=true;return {...w,kind:'作业' as const,assignmentId:'demo-assignment-v2-'+w.id,items,question:items.map(q=>q.question).join('\n'),answer:submitted?items.map(q=>q.answer).join('\n'):'',publishedAt:'2026-12-01T01:00:00.000Z',dueAt:'2026-12-31T15:59:00.000Z',...(submitted?{submittedAt:'2026-12-04T07:00:00.000Z'}:{}),...(published?{gradedAt:'2026-12-05T02:00:00.000Z',resultPublishedAt:'2026-12-05T03:00:00.000Z'}:{})};
 });return changed?{...s,works}:s;
}
