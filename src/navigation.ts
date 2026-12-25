export type Role='学生端'|'教师端'|'管理端';
export type PageSpec={title:string;clause:string;scope:string;ready?:boolean};
export type MenuItem={title:string;icon:string;pages:PageSpec[]};
const p=(title:string,clause:string,scope:string,ready=false):PageSpec=>({title,clause,scope,ready});
const g=(title:string,icon:string,...pages:PageSpec[]):MenuItem=>({title,icon,pages});
export const resourcePages=[p('资源广场','3.10.1 / 3.10.4','搜索并使用已发布的智能服务',true)];
const navigationShared=()=>[
g('资源广场','◈',...resourcePages),
g('我的分身','◉',p('我的分身','3.6','个人分身管理',true),p('群聊','3.6.5','授权成员与分身讨论',true)),
g('我的资源','▧',p('知识库','3.7','个人知识库',true),p('我的声音库','声音能力','本人私人音色管理与复用',true),p('技能库','3.9','个人技能',true),p('记忆管理','3.8','个人记忆',true),p('学习笔记','3.2.4','备课笔记',true),p('学习产物','3.3','教学产物',true),p('沙盒工作区','3.9','脚本与任务',true)),
g('我的账户','◎',p('个人积分','3.12','个人钱包与流水',true),p('我的反馈与申诉','5.5','提交反馈申诉及查看处理结果',true),p('个人设置','3.4','个人信息及偏好',true))
];
export const teacherWorkspace=()=>[g('AI学习工作台','✧',p('AI学习工作台','3.1 / 3.2 / 3.3 / 3.4','课程与个人工作空间',true)),...navigationShared(),g('运营实训','▥',p('经营看板','3.10.6','资源广场商品访问、使用与收益',true),p('线索管理','3.10.6','本人授权咨询与跟进',true),p('技能商品','3.10.6','本人技能服务的配置、发布与审核',true),p('服务结算','3.10.6','本人相关服务订单',true))];
export const navigation:Record<Role,MenuItem[]>={
'学生端':[
g('学习驾驶仓','⌂',p('学习驾驶仓','3.1.3 / 3.5.5','课程、学习建议、通知、待办与积分',true)),
g('我的课程','▤',p('我的课程','3.1.1','课程、书籍章节与课程专属服务',true),p('作业与测验','3.3.3 / 3.5.3','在线作答、提交、成绩及反馈',true),p('我的学情','3.1.3','学习推荐及作业成绩反馈；错题、知识点掌握率与干预待实现',true)),
g('AI学习工作台','✧',p('AI学习工作台','3.1 / 3.2 / 3.3 / 3.4','来源、对话、Studio 三栏学习',true)),
g('资源广场','◈',...resourcePages),
g('我的分身','◉',p('我的分身','3.6.1–3.6.4','个人分身、人格、主页、分享、协作及音色；当前基本配置',true),p('群聊','3.6.5','多用户、多分身讨论与角色协作')),
g('我的资源','▧',p('知识库','3.7.1–3.7.5','知识库、文件、解析索引、引用与授权'),p('我的声音库','声音能力','本人私人音色管理与复用',true),p('技能库','3.9.1–3.9.4','个人技能配置、挂载与输入校验'),p('记忆管理','3.8.1 / 3.8.3','用户级、分身级、会话级记忆及开关'),p('学习笔记','3.2.4 / 3.7.5','个人笔记与主动授权入库',true),p('学习产物','3.3 / 3.9.4','生成任务、资源、预览、下载和复用')),
g('实验实训','▣',p('实验项目','3.11.1 / 3.11.2 / 3.11.3','本人已安排实验、指导、执行、成果及反馈'),p('沙盒工作区','3.9.2–3.9.4','四类执行后端、任务回执与产物')),
g('运营实训','▥',p('经营看板','3.10.6','资源广场商品访问、使用与收益',true),p('线索管理','3.10.6','访客咨询、线索查询、详情及跟进状态',true),p('技能商品','3.10.6','智能服务配置、计费及发布',true),p('服务结算','3.10.6','本人相关服务订单',true)),
g('社区与作品','◇',p('社区动态','3.10.5','公开作品、收藏、互动',true),p('我的作品','3.10.5','作品发布、审核与管理',true)),
g('我的账户','◎',p('实验积分','3.12.1–3.12.3','积分余额、流水及计量',true),p('我的反馈与申诉','5.5','提交反馈申诉及查看处理结果',true),p('个人设置','3.4.3 / 3.8.3 / 3.10.7','身份、组织及语言偏好；音色、隐私、全站双语待开放',true) )
],
'教师端':[
g('教学驾驶舱','⌂',p('教学驾驶舱','3.5.4 / 3.5.5','课程、学生学情、待办与通知；当前基础概览',true)),
g('课程管理','▤',p('课程管理','3.1.1 / 3.5.1','课程、教材与资料；当前课程及文件名记录',true),p('教材与资料','3.5.1 / 3.2.3','书籍章节、500MB拖拽上传、解析、索引及发布'),p('问答库','3.5.2','QA增删改、搜索、标签与版本')),
g('作业与测验','▣',p('AI出题','3.5.3','按课程资料、题型生成试题及参考答案'),p('作业与测验','3.5.3','发布、提交、批阅、复核及发布成绩',true)),
g('学情管理','▥',p('学情分析','3.5.4','学生、班级、课程聚合、掌握趋势及导出'),p('教学干预','3.5.5','定向复习、答疑、助教策略与效果反馈')),
g('班级管理','◎',p('班级与学生','3.11.3','所授班级及学生名单；批量导入与错误记录待完善',true),p('分组管理','3.6.5','会话工作区创建的讨论分组')),
g('实验教学','▧',p('实验项目库','3.11.1','20项项目、指导书、参考数据及验收标准'),p('实验安排','3.11.2','课程实训安排、并发资源及在线答疑'),p('实验成果','3.11.1 / 3.11.2','提交产物、验收、上机记录与反馈')),
g('积分管理','◇',p('课程积分发放','3.11.3 / 3.12.2','按授课课程和班级发放积分、查看记录',true))
,g('社区与作品','◇',p('社区动态','3.10.5','浏览公开作品、收藏与交流',true),p('我的作品','3.10.5','从本人学习资料创建、发布和管理作品',true))
],
'管理端':[
g('运营驾驶舱','⌂',p('运营驾驶舱','3.13.4','平台业务指标、待办及运行概况；当前基础概览',true)),
g('用户与权限','◎',p('管理员账号','3.13.3 / 5.1','管理员账号、权限范围、启停及密码管理',true),p('用户管理','3.13.3','身份目录、详情、新增、编辑、启停及管理范围；批量操作待完善',true),p('组织管理','2.8 / 2.3','组织、用户及班级关联；正式同步待接入',true),p('用户与权限','1.3 / 5.1','三端角色、权限及资源范围；当前角色说明',true)),
g('教学管理','▤',p('课程与班级','2.8 / 3.11.3','课程班级及师生关联、授权调整；教务同步待开放',true),p('官方实验项目','3.11.1','20项实验模板、指导书及验收'),p('实训统计','3.11.2','上机人数、次数与资源使用')),
g('资源运营管理','◈',p('商品管理','3.10.1 / 3.10.6','平台服务、师生服务审核及分类设置',true)),
g('模型管理','✧',p('模型管理','2.3 / 3.13.1 / 2.4','外部及本地模型目录、接入配置、测试与启停',true),p('场景路由','3.13.1 / 2.4','默认模型、路由、用户白名单及敏感课程策略')),
g('资源与能力','▧',p('知识库治理','3.7 / 3.13.3','官方知识库、检索状态及异常修复',true),p('记忆治理','3.8.2 / 3.8.3','记忆引擎、向量模型与授权治理'),p('技能管理','3.9.1','平台内置技能目录与开放范围',true),p('MCP工具管理','3.9.1 / 3.9.5','MCP 服务与工具授权',true),p('声音库管理','声音能力','声音渠道、官方音色与积分费率',true),p('沙盒与产物','3.9.2–3.9.4','自托管后端、任务回执、授权产物',true)),
g('积分与账务','◇',p('积分与账务','3.12.1–3.12.3','钱包与积分流水',true),p('额度与兑换码','3.12.2 / 3.12.3','积分发放、兑换码与记录',true),p('服务结算','3.10.6','服务调用、收益分账与模型用量',true),p('对账管理','3.12.4','账本差异与人工核查',true),p('支付与充值','扩展','收款渠道、充值套餐与订单',true)),
g('内容安全','▣',p('内容审核','5.3 / 3.10.5','人工公开作品审核',true),p('敏感词与策略','5.3','分级敏感词、输入输出及发布策略'),p('申诉管理','5.3','用户申诉、人工处理与结果')),
g('开放平台','⌘',p('开放平台概览','3.9.5','开放平台',true),p('应用管理','3.9.5','开放平台',true),p('API 中心','3.9.5','开放平台',true),p('智能体与通道','3.9.5','开放平台',true),p('校园系统集成','3.9.5','开放平台',true),p('调用与审计','3.9.5','开放平台',true)),
g('系统运维','⚙',p('运维概览','3.13.4','服务、资源与任务概览',true),p('服务监控','3.13.4 / 4.1–4.6','服务健康、性能、资源与告警',true),p('任务与事件','2.5 / 2.6 / 2.11','异步任务、重试、检查点与TraceID',true),p('日志与审计','3.13.3 / 3.13.4','登录、API、管理员聚合读取及操作记录',true),p('备份与恢复','4.6 / 5.8','备份、导出、快照恢复与审计',true),p('测试数据重置','测试工具','清理本浏览器课程测试数据',true),p('人工受理台','3.13.3 / S08','咨询、报修与处理进度',true)),
g('平台设置','☷',p('品牌与语言','3.10.1 / 3.10.7','平台名称、标志和默认语言',true),p('全局配置','3.13.2','运行参数目录、版本发布及回滚',true),p('版本公告','3.13.5','编辑、发布、停用及推送公告',true))
]};
export function sidebarFor(role:Role):MenuItem[]{
 const compact=(groups:MenuItem[])=>groups.map(g=>g.title==='我的分身'?{...g,pages:g.pages.filter(p=>p.title!=='群聊')}:g);
 if(role==='学生端')return compact(['学习驾驶仓','我的课程','AI学习工作台','实验实训','资源广场','我的分身','我的资源','社区与作品','运营实训','我的账户'].map(title=>navigation[role].find(g=>g.title===title)!).filter(Boolean));
 if(role==='管理端')return ['运营驾驶舱','教学管理','资源运营管理','模型管理','资源与能力','内容安全','积分与账务','开放平台','系统运维','平台设置','用户与权限'].map(title=>navigation[role].find(g=>g.title===title)!).filter(Boolean).map(g=>({...g,pages:g.pages.filter(p=>p.title!=='对账管理')}));
 const groups=[...navigation[role],...teacherWorkspace()],order=['教学驾驶舱','课程管理','AI学习工作台','作业与测验','学情管理','班级管理','实验教学','积分管理','社区与作品','资源广场','我的分身','我的资源','运营实训','我的账户'];
 return compact(order.map(title=>groups.find(g=>g.title===title)!).filter(Boolean));
}
export const roles=Object.keys(navigation) as Role[];
export const studentSupport=p('服务支持','S08 / 2.13','在线咨询、预约报修及处理记录');
export const canonicalPage=(role:Role,title:string)=>{title=({'经营周报':'经营看板','订单管理':'服务结算','工单中心':'人工受理台','智能服务':'技能商品','服务管理':'商品管理','资源广场管理':'商品管理','知识库管理':'知识库治理','智能服务与订单':'技能商品与订单'} as Record<string,string>)[title]||title;if(role==='教师端'&&title==='作品互评')return '我的作品';if(role==='教师端'&&title==='实验积分')return '课程积分发放';if(role==='管理端')return ({'积分账户':'积分与账务','积分发放':'额度与兑换码','API与令牌':'API 中心','外部智能体与通道':'智能体与通道','技能与MCP':'技能管理','本地模型':'模型管理','技能商品与订单':'商品管理','门户与分类':'商品管理','评价与反馈':'商品管理','调用管控':'商品管理','经营实训统计':'运营驾驶舱','Token计量':'服务结算'} as Record<string,string>)[title]||title;const aliases:Record<string,string>={'教师资源':'资源广场','学生资源':'资源广场','智能体广场':'资源广场','教师分身':'资源广场','学生分身':'资源广场','智能体':'资源广场','资源广场':'资源广场'};return aliases[title]||(role==='学生端'?({'学习首页':'学习驾驶仓','我的笔记':'学习笔记','我的账户':'实验积分','我的实验':'实验项目'} as Record<string,string>)[title]:undefined)||title};
export const teacherShared=resourcePages[0];
export function pagesFor(role:Role){return [...navigation[role].flatMap(g=>g.pages),...(role==='教师端'?[...teacherWorkspace().flatMap(g=>g.pages),p('会话工作区','3.6','独立的服务会话与小组讨论',true)]:[]),...(role!=='管理端'?[studentSupport]:[])]}
export function firstPage(role:Role){return navigation[role][0].pages[0].title}
export function getPage(role:Role,title:string){return pagesFor(role).find(p=>p.title===canonicalPage(role,title))}
export function getGroup(role:Role,title:string){return sidebarFor(role).find(g=>g.pages.some(p=>p.title===canonicalPage(role,title)))}
export function routeHash(role:Role,page:string){return '#/'+encodeURIComponent(role)+'/'+encodeURIComponent(canonicalPage(role,page))}
export function parseRoute(hash:string):{role:Role;page:string}|null{try{const parts=hash.replace(/^#\//,'').split('/').map(decodeURIComponent);const role=parts[0] as Role;const page=role==='教师端'&&parts[1]==='媒体生成'?'AI学习工作台':canonicalPage(role,parts[1]||'');return parts.length===2&&roles.includes(role)&&getPage(role,page)?{role,page}:null}catch{return null}}
export function isLegacyLocalModelRoute(hash:string){
 try{const parts=hash.replace(/^#\//,'').split('/').map(decodeURIComponent);return parts.length===2&&parts[0]==='管理端'&&parts[1]==='本地模型'}catch{return false}
}
