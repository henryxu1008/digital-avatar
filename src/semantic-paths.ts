import {canonicalPage,pagesFor,roles,type Role} from './navigation.ts';

export const roleSlug:Readonly<Record<Role,string>>={
 '学生端':'student','教师端':'teacher','管理端':'admin'
};
export function parseRoleSlug(value:string):Role|null{
 return roles.find(role=>roleSlug[role]===value)??null;
}

// Bookmark components stay stable across translations and navigation changes.
// pagesFor, including its non-sidebar pages, determines which pairs exist.
const slug:Readonly<Record<string,string>>={
 '学习驾驶仓':'dashboard','教学驾驶舱':'dashboard','运营驾驶舱':'dashboard',
 '我的课程':'courses','课程管理':'courses','课程与班级':'courses',
 '作业与测验':'assignments','我的学情':'progress','AI学习工作台':'studio',
 '资源广场':'resources','我的分身':'avatar','群聊':'group-chat',
 '知识库':'knowledge','我的声音库':'voices','技能库':'skills','记忆管理':'memory',
 '学习笔记':'notes','学习产物':'artifacts','实验项目':'experiments','沙盒工作区':'sandbox',
 '经营看板':'business','线索管理':'leads','技能商品':'products','服务结算':'settlements',
 '社区动态':'community','我的作品':'portfolio','实验积分':'credits','个人积分':'credits',
 '我的反馈与申诉':'feedback','个人设置':'settings','服务支持':'support',

 '教材与资料':'materials','问答库':'qa-library','AI出题':'question-generator',
 '学情分析':'analytics','教学干预':'interventions','班级与学生':'classes','分组管理':'groups',
 '实验项目库':'experiments','实验安排':'experiment-schedule','实验成果':'experiment-results',
 '课程积分发放':'course-credits','会话工作区':'conversations',

 '管理员账号':'administrators','用户管理':'users','组织管理':'organizations','用户与权限':'permissions',
 '官方实验项目':'experiments','实训统计':'training-statistics','商品管理':'products',
 '模型管理':'models','场景路由':'model-routing','知识库治理':'knowledge','记忆治理':'memory',
 '技能管理':'skills','MCP工具管理':'mcp-tools','声音库管理':'voices','沙盒与产物':'sandbox',
 '积分与账务':'credits','额度与兑换码':'quotas','对账管理':'reconciliation','支付与充值':'payments',
 '内容审核':'moderation','敏感词与策略':'content-policies','申诉管理':'appeals',
 '开放平台概览':'open-platform','应用管理':'applications','API 中心':'api',
 '智能体与通道':'agents','校园系统集成':'integrations','调用与审计':'api-audit',
 '运维概览':'operations','服务监控':'monitoring','任务与事件':'tasks','日志与审计':'logs',
 '备份与恢复':'backups','测试数据重置':'test-data','人工受理台':'support',
 '品牌与语言':'branding','全局配置':'settings','版本公告':'announcements'
};

type PageRoute=Readonly<{role:Role;page:string}>;
const routes=new Map<string,PageRoute>();
for(const role of roles)for(const {title:page} of pagesFor(role)){
 const path='/'+roleSlug[role]+'/'+slug[page];
 if(!slug[page]||routes.has(path))throw Error('Missing or duplicate page path for '+role+'/'+page);
 routes.set(path,{role,page});
}
export const pagePaths:readonly string[]=[...routes.keys()];

export function pagePath(role:Role,page:string):string{
 const title=canonicalPage(role,page);
 const path='/'+roleSlug[role]+'/'+slug[title];
 if(routes.get(path)?.page!==title)throw Error('Unknown page for '+role+': '+page);
 return path;
}

export function parsePagePath(pathname:string):PageRoute|null{
 return routes.get(pathname.endsWith('/')?pathname.slice(0,-1):pathname)??null;
}
