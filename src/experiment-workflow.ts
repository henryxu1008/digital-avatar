import type {ExperimentRun} from './experiments.ts';

const destinations:Record<string,string>={
 E01:'AI学习工作台',E02:'AI学习工作台',E03:'知识库',E05:'AI学习工作台',E06:'AI学习工作台',
 E07:'AI学习工作台',E08:'AI学习工作台',E09:'AI学习工作台',E11:'AI学习工作台',E12:'我的分身',
 E13:'知识库',E16:'技能库',E17:'沙盒工作区',E18:'群聊',E19:'AI学习工作台',
};
// E15 and E20 use their own isolated exercises within the experiment detail.
export function experimentWorkspace(templateId:string):string|undefined{
 return Object.hasOwn(destinations,templateId)?destinations[templateId]:undefined;
}
const priorities:Record<ExperimentRun['status'],number>={
 '需补充':0,'进行中':1,'待开始':2,'待验收':3,'待平台终验':4,'已验收':5,
};
export const studentExperimentPriority=(status:string)=>Object.hasOwn(priorities,status)?priorities[status as ExperimentRun['status']]:6;
export function studentExperimentOrder(r:Pick<ExperimentRun,'status'|'id'>,dueDate?:string){
 return [studentExperimentPriority(r.status),dueDate||'9999-12-31',r.id] as const;
}
export function experimentRunOrder(a:ExperimentRun,b:ExperimentRun,dueDate:(run:ExperimentRun)=>string|undefined){
 const left=studentExperimentOrder(a,dueDate(a)),right=studentExperimentOrder(b,dueDate(b));
 for(const i of [0,1,2] as const){
  if(left[i]!==right[i])return left[i]<right[i]?-1:1;
 }
 return 0;
}
