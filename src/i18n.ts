import {formatLocalized} from './localized-messages';
import {mode} from './teaching-mode.ts';
import {marketEnabled} from './service-market-route';
import {useSyncExternalStore} from 'react';
import {extraTranslations} from './ui-translations';
import {routingTranslations} from './routing-translations';
import {serviceLabel} from './service-terminology';

export type Language='zh'|'en';
const storageKey='digital-avatar-ui-language';
let language:Language='zh';
try{
 if(typeof localStorage!=='undefined'){
  const preference=localStorage.getItem(storageKey);
  const brand=mode==='demo'&&!marketEnabled?JSON.parse(localStorage.getItem('digital-avatar-demo-v2')||'{}').platformBrand:undefined;
  language=preference==='en'||preference!=='zh'&&brand?.defaultLanguage==='en'?'en':'zh';
 }
}catch{}
const listeners=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}};
export const getLanguage=()=>language;
export function setLanguage(next:Language){
 try{localStorage.setItem(storageKey,next)}catch{}
 applyDefaultLanguage(next,true);
}
export function applyDefaultLanguage(next:Language,explicit=false){
 if(!explicit){try{if(localStorage.getItem(storageKey))return}catch{}}
 if(next===language)return;
 language=next;
 if(typeof document!=='undefined')document.documentElement.lang=next==='zh'?'zh-CN':'en';
 listeners.forEach(fn=>fn());
}
export function joinLabel(...parts:string[]){return parts.join(language==='en'?' ':'')}
export function formatMessage(key:string,values:Record<string,string|number>){return formatLocalized(language,key,values)}
export function useLanguage(){return useSyncExternalStore(subscribe,getLanguage,getLanguage)}

const entries=`选择智能服务|Select AI Services
搜索智能服务|Search AI Services
智能服务分类|AI Service Categories
可选智能服务|Available AI Services
暂无匹配的智能服务|No matching AI services
从资源广场选择已发布的服务，支持多选。|Select one or more published services from the Resource Plaza.
可直接输入问题，也可选择智能服务。聊天记录自动保留在最近会话，点击记录即可继续，星标可收藏。对话按规则扣除积分。|Enter a question directly or select an AI service. Recent conversations are saved automatically. Open a record to continue or use the star to favorite it. Usage is charged in credits.
发送消息后会显示在这里|Conversations appear here after you send a message
数字分身|Digital Avatars
AI 教学实训|AI Teaching & Practice
学生端|Student Portal
教师端|Teacher Portal
管理端|Admin Portal
工作空间|Workspace
学习驾驶仓|Learning Dashboard
教学驾驶舱|Teaching Dashboard
我的课程|My Courses
课程列表|Course List
课程管理|Course Management
AI学习工作台|AI Learning Workspace
AI工作台|AI Workspace
实验实训|Experiments & Practice
实验项目|Experiments
我的实验|My Experiments
实验教学|Experimental Teaching
实验项目库|Experiment Library
实验安排|Experiment Assignments
实验成果|Experiment Results
资源广场|Resource Plaza
教师分身|Teacher Avatars
学生分身|Student Avatars
智能体|Agents
我的分身|My Avatars
分身列表|Avatar List
群聊|Group Chats
我的资源|My Resources
知识库|Knowledge Base
技能库|Skill Library
记忆管理|Memory Management
学习笔记|Learning Notes
备课笔记|Teaching Notes
学习产物|Learning Artifacts
教学产物|Teaching Artifacts
沙盒工作区|Sandbox Workspace
社区与作品|Community & Works
社区动态|Community Feed
我的作品|My Works
运营实训|Business Practice
经营看板|Business Dashboard
线索管理|Lead Management
技能商品|Skill Products
订单管理|Order Management
经营周报|Weekly Business Report
我的账户|My Account
实验积分|Practice Credits
教学积分|Teaching Credits
个人积分|Personal Credits
个人设置|Personal Settings
我的反馈与申诉|Feedback & Appeals
作业与测验|Assignments & Quizzes
作业管理|Assignment Management
题库管理|Question Bank
我的学情|Learning Progress
学情分析|Learning Analytics
教学干预|Teaching Interventions
班级管理|Class Management
班级与学生|Classes & Students
分组管理|Group Management
教材与资料|Materials
问答库|Q&A Library
AI出题|AI Question Builder
运营驾驶舱|Operations Dashboard
用户与权限|Users & Permissions
角色与权限|Roles & Permissions
教学管理|Teaching Management
有待发布修改|Unpublished changes
请输入测试材料，或载入默认测试输入。|Enter test material or load the default test input.
保存修改会保留草稿，发布后更新师生使用的版本。|Saving changes keeps the draft; publishing updates the version used by teachers and students.
保存草稿可稍后继续编辑。|Save a draft to continue editing later.
保存并返回|Save and Return
保存草稿并返回|Save Draft and Return
载入默认测试输入|Restore Test Sample
已提供可编辑的测试材料。运行调试会调用模型，可能产生积分费用。|Editable test material is provided. Running a test calls the model and may use credits.
删除已发布技能|Delete Published Skill
删除草稿|Delete Draft
仅丢弃「|Discard only “
」尚未发布的修改。已发布版本和师生使用权限会保留。|” unpublished changes. The published version and teacher and student access will remain.
删除已发布技能「|Delete published skill “
」后将停止提供此技能，已有服务历史记录将保留。|” to stop offering it. Existing service history will remain.
删除草稿「|Delete draft “
」后无法恢复。|”. This cannot be undone.
智能体管理|Agent Management
模型管理|Model Management
模型目录|Model Catalog
资源与能力|Resources & Capabilities
内容安全|Content Safety
积分与账务|Credits & Accounting
钱包与流水|Wallet & Transactions
运营实训管理|Business Practice Management
开放平台|Open Platform
系统运维|System Operations
平台设置|Platform Settings
用户管理|User Management
组织管理|Organization Management
门户与分类|Portal & Categories
模型管理|Model Management
本地模型|Local Models
场景路由|Scenario Routing
敏感词与策略|Content Policies
额度与兑换码|Credit Codes
对账管理|Reconciliation
日志与审计|Logs & Audit
申诉管理|Appeal Management
评价与反馈|Reviews & Feedback
服务支持|Support
消息|Messages
消息通知|Notifications
退出登录|Sign Out
登录|Sign In
注册|Register
学生|Student
教师|Teacher
管理员|Administrator
姓名|Name
身份|Role
组织|Organization
授权班级|Authorized Classes
入学年份及年级|Admission Year & Grade
专业方向|Major
未配置|Not configured
无|None
个人信息|Personal Information
账号信息|Account Information
查看个人身份及授权信息。|View your identity and access information.
会话工作区|Conversation Workspace
创建新会话|New Conversation
收藏会话|Favorite Conversations
取消收藏|Remove Favorite
选择聊天对象|Choose Chat Targets
选择会话对象|Choose Conversation Targets
创建会话|Create Conversation
确认选择|Confirm Selection
最近会话|Recent Conversations
查看全部|View All
收起|Collapse
全部|All
课程教学|Course Teaching
编程开发|Programming
学术科研|Academic Research
学习辅导|Learning Support
实验实训|Practical Training
行业应用|Industry Applications
未分类|Uncategorized
搜索聊天对象|Search Chat Targets
取消|Cancel
关闭|Close
保存|Save
编辑|Edit
删除|Delete
新增|Add
搜索|Search
发送|Send
打开|Open
开始对话|Start Chat
资源商品|Resource Products
课程商品|Course Products
历史会话|Conversation History
群聊记录|Group Chat History
会话消息|Message
选择会话开始交流|Select a conversation to start
请先选择聊天对象|Choose a chat target first
资源广场|Resource Plaza
我的会话|My Conversations
我的订单|My Orders
服务记录|Service Records
我的账户|My Account
公开作品|Public Works
查看主页|View Profile
新建群聊|New Group Chat
群聊设置|Group Settings
待学习事项|Upcoming Tasks
学习建议|Study Suggestions
教学通知与干预|Teaching Notices & Interventions
实验积分总余额|Total Practice Credits
进入学习|Start Learning
全部课程|All Courses
去作答|Start Assignment
去实验|Open Experiment
去复习|Review
暂无消息|No messages yet
暂无会话|No conversations yet
暂无匹配的公开资源|No matching public resources
清除筛选|Clear Filters
清除搜索|Clear Search
搜索公开资源|Search Public Resources
提供者类型|Provider Type
消息已发送|Message sent
个人信息及语言偏好|Personal Information
当前日期|Current Date
返回|Back
确认|Confirm
工作空间|Workspace
创建|Create
操作|Actions
状态|Status
名称|Name
简介|Description
分类|Category
业务分类|Business Category
提供者|Provider
积分|Credits
消息通知|Notifications
退出|Exit
组织名称 / 层级|Organization / Level
组织编号|Organization ID
上级组织编号|Parent organization ID
课程组编号|Course group ID
班级编号|Class ID
学生账号|Student account
教师账号|Teacher account
筛选条件|Filter by
显示更多学生|Show more students
查询值|Search value
编号|ID
载入完整目录进行管理|Load the full directory to manage records
正在读取目录…|Loading directory…
目录已更新，请刷新后重新确认。|The directory has changed. Refresh and review the updated records.
直属用户|Direct Users
直属班级|Direct Classes
组织总数|Total Organizations
匹配组织数|Matching Organizations
用户数和班级数均为直属统计|User and class counts are direct counts
展开全部|Expand All
收起全部|Collapse All
展开组织|Expand Organization
收起组织|Collapse Organization
左右滑动查看完整表格|Scroll horizontally to view the full table
组织架构表，可横向滚动|Organization hierarchy table, horizontally scrollable
根组织|Root Organization
组织层级|Organization Level
上级路径|Parent Path
历史账号缺少可核实的注册时间|No verifiable registration time for this historical account
学号|Student Number
组织变更不会自动调整班级授权，班级名单由教师维护。|Changing organization does not change class access. Teachers maintain class rosters.
建立班级并设置授课教师|Create a class and assign its teachers
授课教师可管理本班学生，并在课程管理中选择本班实际授课课程。|Assigned teachers can manage the class roster and select the courses they teach.
已移除的教师将失去本班管理权限。|Removed teachers will lose management access to this class.
新增教师可管理班级名单。|Newly assigned teachers can manage this class roster.
未分配教师期间，本班课程将无人维护。|Courses in this class will be unmanaged while no teacher is assigned.
组织变更不会自动调整班级授权，授课关系由管理员维护。|Changing organization does not change class access. Administrators manage teaching assignments.
工号|Employee Number
个人信息已保存|Personal information saved.
工号须为 1 至 40 位字母、数字、下划线或连字符。|Employee numbers must contain 1–40 letters, digits, underscores or hyphens.
该工号已被其他教师使用。|This employee number is already in use.
用户信息已被其他操作更新，请重新加载后编辑。|User information was updated elsewhere. Reload before editing.
账号编号已存在，请关闭后重新新增。|This account ID already exists. Close and create a new account.
重新加载用户信息|Reload User Information
账号或手机号与其他学生的账号或学号冲突。|The account or phone conflicts with another student’s account or student number.
编辑个人信息|Edit Personal Information
账号、组织和班级授权由管理员或教师维护。|Account, organization and class access are maintained by administrators or teachers.
个人信息已被其他操作更新，请重新加载后编辑。|Your profile was updated elsewhere. Reload before editing.
重新加载将放弃当前修改，确定继续？|Reloading discards your current changes. Continue?
重新加载个人信息|Reload Personal Information
放弃尚未保存的个人信息？|Discard unsaved personal information?
请填写姓名。|Enter your name.
学号须为 1 至 40 位字母、数字、下划线或连字符。|Student numbers must contain 1–40 letters, digits, underscores or hyphens.
该学号已被其他学生使用。|This student number is already in use.
该学号与其他学生的账号或手机号冲突。|This student number conflicts with another student’s account or phone.
入学年份须为 2000 至 2100 之间的整数。|Enter a whole admission year between 2000 and 2100.
未保存，请检查个人信息是否有效或已发生变化。|Unable to save. Check your information for changes or invalid values.`;
const dictionary=new Map((entries+'\n'+extraTranslations+'\n'+routingTranslations).split('\n').map(line=>{const i=line.indexOf('|');return [line.slice(0,i),line.slice(i+1)]}));

const missingTranslations=new Set<string>();
export const getMissingTranslations=()=>[...missingTranslations];
export function translate(value:string):string{
 const label=serviceLabel(value);
 if(language==='zh')return label;
 const serviceNames:Record<string,string>={'智能服务':'Intelligent Services','服务管理':'Service Management','平台服务':'Platform Services','师生服务':'Teacher and Student Services','课程专属服务':'Course-exclusive Service','智能服务与订单':'Intelligent Services and Orders','服务对话':'Service Conversation','服务会话':'Service Conversation','服务收益':'Service Revenue','服务对话轮次':'Service Conversation Turns','前往智能服务':'Go to Intelligent Services','暂无已发布服务':'No published services yet','服务详情':'Service Details','服务名称':'Service Name','课程服务':'Course Services','课程与服务':'Courses and Services'};
 const adminNames:Record<string,string>={'资源广场管理':'Resource Marketplace Management','知识库管理':'Knowledge Base Management'};
 const exact=adminNames[label]||serviceNames[label]||dictionary.get(label)||dictionary.get(value);if(exact)return exact;
 const trimmed=value.trim();
 if(trimmed!==value){const translated=dictionary.get(trimmed);if(translated)return value.slice(0,value.indexOf(trimmed))+translated+value.slice(value.indexOf(trimmed)+trimmed.length)}
 // Translate UI labels around dynamic values without translating user data.
 for(const [zh,en] of [['你好，','Hello, '],['搜索','Search '],['取消收藏 ','Remove favorite ']] as const){if(value.startsWith(zh))return en+value.slice(zh.length)}
 const suffixes: [string,string][]=[[' 的模型已失效',' model is unavailable'],['的模型已失效、重复或不适用',' has an unavailable, duplicate or ineligible model']];
 for(const [suffix,translated] of suffixes){
  if(value.endsWith(suffix)){const prefix=value.slice(0,-suffix.length).trim();const label=dictionary.get(prefix);if(label)return label+translated}
 }
 try{
  if(typeof localStorage!=='undefined'&&localStorage.getItem('digital-avatar-i18n-audit')==='1'&&/[\u3400-\u9fff]/.test(value)&&!missingTranslations.has(value)){
   missingTranslations.add(value);console.warn('[i18n] Missing English translation:',value);
  }
 }catch{}
 return value;
}
