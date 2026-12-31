// Shared by the browser preview and the optional server scheduler. No wallet mutations here.
export type CreditRole='教师端'|'学生端'|'访客端';
export type AutomationSnapshot={
 users:{id:string;name:string;role:string;status:string;major?:string;createdAt?:string}[];
 visitors:{id:string;name:string;status?:string;createdAt?:string}[];
 classes:{id:string;teacherId:string;teacherIds?:string[];studentIds:string[]}[];
 courses:{id:number;courseGroupId?:string;name:string;classId:string;teacherIds?:string[];teachingStatus?:string;teachingStartDate?:string;teachingEndDate?:string}[];
};
export type CreditAutomationRule={
 enabled:boolean;effectiveDate:string;day:number;prorateNewAccounts:boolean;includeExistingRegistration:boolean;
 registration:Record<CreditRole,number>;monthly:Record<CreditRole,number>;
 teacherCourse:number;teacherClass:number;teacherStudent:number;studentCourse:number;
 courseRates:Record<string,number>;majorRates:Record<string,number>;
 specials:{id:string;name:string;role:CreditRole;amount:number;start:string;end:string;repeat:'once'|'monthly'}[];
 monthlyBudget?:number;roleBudgets:Partial<Record<CreditRole,number>>;courseBudgets:Record<string,number>;
 version:string;
};
export type AutomationLine={label:string;amount:number;courseKey?:string};
export type AutomationAward={id:string;accountId:string;role:CreditRole;period:string;kind:'registration'|'monthly'|'special';amount:number;lines:AutomationLine[];createdAt:string;ruleVersion:string};
export type AutomationPlan={awards:AutomationAward[];issues:string[];period:string;total:number;roleTotals:Partial<Record<CreditRole,number>>};
export const creditRoles:CreditRole[]=['教师端','学生端','访客端'];
export const automationAwardId=(kind:AutomationAward['kind'],bucket:string,role:CreditRole,accountId:string)=>
 'auto:'+kind+':'+encodeURIComponent(bucket)+':'+role+':'+encodeURIComponent(accountId);
const rounded=(n:number)=>Math.round((n+Number.EPSILON)*10000)/10000;
export function campusDate(now:Date){return new Date(now.getTime()+8*3600000).toISOString().slice(0,10)}
function validDate(v:string){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v}
function validAmount(n:number){return Number.isFinite(n)&&n>=0&&n<=100000000&&rounded(n)===n}
export function defaultCreditAutomation():CreditAutomationRule{
 return {enabled:false,effectiveDate:campusDate(new Date()),day:1,prorateNewAccounts:false,includeExistingRegistration:false,
  registration:{教师端:0,学生端:0,访客端:0},monthly:{教师端:0,学生端:0,访客端:0},
  teacherCourse:0,teacherClass:0,teacherStudent:0,studentCourse:0,courseRates:{},majorRates:{},specials:[],roleBudgets:{},courseBudgets:{},version:'initial'};
}
// Keep the old fields readable for migration and historical receipts only.
export function hasRetiredCreditSettings(r:CreditAutomationRule){
 return !!(r.specials?.length||Object.keys(r.roleBudgets||{}).length||Object.keys(r.courseBudgets||{}).length||r.monthlyBudget!==undefined||Object.keys(r.courseRates||{}).length||Object.keys(r.majorRates||{}).length);
}
export function withoutRetiredCreditSettings(r:CreditAutomationRule):CreditAutomationRule{
 const {monthlyBudget:_,...rest}=r;
 return {...rest,specials:[],roleBudgets:{},courseBudgets:{},courseRates:{},majorRates:{},...(hasRetiredCreditSettings(r)?{enabled:false}:{})};
}
export function automationRuleIssues(r:CreditAutomationRule):string[]{
 if(!r||typeof r.enabled!=='boolean'||typeof r.prorateNewAccounts!=='boolean'||typeof r.includeExistingRegistration!=='boolean'||
  typeof r.version!=='string'||!r.version||r.version.length>100||!r.registration||!r.monthly||!r.courseRates||!r.majorRates||!r.roleBudgets||!r.courseBudgets||
  !Array.isArray(r.specials)||r.specials.length>1000||r.specials.some(x=>!x||typeof x.id!=='string'||typeof x.name!=='string'))return ['规则格式无效，请重新载入规则。'];
 if(hasRetiredCreditSettings(r))return ['旧版特殊规则、专项补贴和预算限制已停用，请核对基础及教学积分后保存规则。'];
 if(!validDate(r.effectiveDate)||!Number.isInteger(r.day)||r.day<1||r.day>28)return ['请填写有效的生效日期和每月发放日（1 至 28 日）。'];
 const amounts=[...creditRoles.flatMap(role=>[r.registration?.[role],r.monthly?.[role]]),r.teacherCourse,r.teacherClass,r.teacherStudent,r.studentCourse,
  ...Object.values(r.courseRates||{}),...Object.values(r.majorRates||{})];
 if(amounts.some(n=>!validAmount(n)))return ['积分须为 0 至 100000000 的数值，最多四位小数。'];
 return [];
}
export function planCreditAutomation(s:AutomationSnapshot,r:CreditAutomationRule,existing:AutomationAward[],now=new Date()):AutomationPlan{
 const today=campusDate(now),period=today.slice(0,7),issues=automationRuleIssues(r);
 const empty=():AutomationPlan=>({awards:[],issues,period,total:0,roleTotals:{}});
 if(issues.length||today<r.effectiveDate)return empty();
 const prior=new Set(existing.map(a=>a.id)),awards:AutomationAward[]=[];
 const users=[...s.users.filter(u=>u.status==='启用'&&(u.role==='教师端'||u.role==='学生端')).map(u=>({...u,role:u.role as CreditRole})),
  ...s.visitors.filter(v=>v.status!=='停用').map(v=>({...v,major:undefined,role:'访客端' as CreditRole}))];
 const classes=new Map(s.classes.map(c=>[c.id,c]));
 const studentIds=new Set(users.filter(u=>u.role==='学生端').map(u=>u.id));
 const courses=s.courses.filter(c=>c.teachingStatus!=='未开始'&&c.teachingStatus!=='已结束'&&
  (!c.teachingStartDate||c.teachingStartDate<=today)&&(!c.teachingEndDate||c.teachingEndDate>=today)&&classes.has(c.classId));
 const key=(c:AutomationSnapshot['courses'][number])=>c.courseGroupId||String(c.id);
 const taughtBy=new Map<string,typeof courses>(),enrolledBy=new Map<string,typeof courses>();
 for(const c of courses){
  const cl=classes.get(c.classId)!;
  for(const id of new Set(c.teacherIds??cl.teacherIds??(cl.teacherId?[cl.teacherId]:[]))){const list=taughtBy.get(id)||[];list.push(c);taughtBy.set(id,list)}
  for(const id of new Set(cl.studentIds)){if(!studentIds.has(id))continue;const list=enrolledBy.get(id)||[];list.push(c);enrolledBy.set(id,list)}
 }
 function add(accountId:string,role:CreditRole,kind:AutomationAward['kind'],bucket:string,lines:AutomationLine[]){
  const id=automationAwardId(kind,bucket,role,accountId);
  const amount=rounded(lines.reduce((n,l)=>n+l.amount,0));
  if(!Number.isSafeInteger(Math.round(amount*10000))||amount<0){
   if(!issues.includes('发放金额超出安全范围，请调整费率。'))issues.push('发放金额超出安全范围，请调整费率。');
   return;
  }
  if(amount<=0||prior.has(id))return;
  prior.add(id);awards.push({id,accountId,role,kind,period,amount,lines:lines.filter(l=>l.amount>0),createdAt:now.toISOString(),ruleVersion:r.version});
 }
 for(const u of users){
  const created=u.createdAt&&Number.isFinite(Date.parse(u.createdAt))?campusDate(new Date(u.createdAt)):undefined;
  if(r.registration[u.role]>0&&(r.includeExistingRegistration||!!created&&created>=r.effectiveDate&&created<=today))
   add(u.id,u.role,'registration','once',[{label:'注册赠送',amount:r.registration[u.role]}]);
  if(Number(today.slice(-2))>=r.day){
   let base=r.monthly[u.role];
   if(r.prorateNewAccounts&&created&&created.slice(0,7)===period){
    const days=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),0)).getUTCDate();
    base=rounded(base*(days-Number(created.slice(-2))+1)/days);
   }
   const lines:AutomationLine[]=[{label:'每月基础赠送',amount:base}];
   if(u.role==='教师端'){
    const taught=taughtBy.get(u.id)||[];
    const groups=new Map<string,{share:number;course:typeof courses[number]}>(),classShares=new Map<string,{share:number;courses:Map<string,typeof courses[number]>}>(),studentShares=new Map<string,{share:number;course:typeof courses[number]}>();
    for(const c of taught){
     const cl=classes.get(c.classId)!,teachers=new Set(c.teacherIds??cl.teacherIds??(cl.teacherId?[cl.teacherId]:[])),share=1/Math.max(1,teachers.size);
     if(!groups.has(key(c))||groups.get(key(c))!.share<share)groups.set(key(c),{share,course:c});
     const classShare=classShares.get(cl.id)||{share,courses:new Map<string,typeof c>()};
     classShare.share=Math.max(classShare.share,share);
     classShare.courses.set(key(c),c);classShares.set(cl.id,classShare);
     for(const id of new Set(cl.studentIds))if(studentIds.has(id)){
      const relation=JSON.stringify([key(c),id]);
      if(!studentShares.has(relation)||studentShares.get(relation)!.share<share)studentShares.set(relation,{share,course:c});
     }
    }
    for(const [group,{share,course}] of groups)lines.push({label:'授课课程 '+course.name,amount:rounded(r.teacherCourse*share),courseKey:group});
    for(const [id,{share,courses:classCourses}] of classShares){
     const keys=[...classCourses.keys()].sort(),ticks=Math.round(r.teacherClass*share*10000);
     for(let i=0;i<keys.length;i++){
      const part=Math.floor(ticks/keys.length)+(i<ticks%keys.length?1:0),course=classCourses.get(keys[i])!;
      lines.push({label:'授课班级 '+id+' · '+course.name,amount:part/10000,courseKey:keys[i]});
     }
    }
    const studentGroups=new Map<string,{count:number;share:number;course:typeof courses[number]}>();
    for(const {share,course} of studentShares.values()){
     const group=key(course),entry=studentGroups.get(group)||{count:0,share:0,course};
     entry.count++;entry.share+=share;studentGroups.set(group,entry);
    }
    for(const [group,{count,share,course}] of studentGroups)lines.push({label:'课程学生 '+course.name+' · '+count+' 人',amount:rounded(r.teacherStudent*share),courseKey:group});
   }
   if(u.role==='学生端'){
    const enrolled=new Map<string,typeof courses[number]>();
    for(const c of enrolledBy.get(u.id)||[])enrolled.set(key(c),c);
    for(const [group,c] of enrolled)lines.push({label:'修读 '+c.name,amount:r.studentCourse,courseKey:group});
   }
   add(u.id,u.role,'monthly',period,lines);
  }
 }
 const total=rounded(awards.reduce((n,a)=>n+a.amount,0)),roleTotals:AutomationPlan['roleTotals']={};
 if(!Number.isSafeInteger(Math.round(total*10000)))issues.push('本次发放总额超出安全范围，请调整费率或缩小范围。');
 for(const a of awards)roleTotals[a.role]=rounded((roleTotals[a.role]||0)+a.amount);
 return {awards,issues,period,total,roleTotals};
}
