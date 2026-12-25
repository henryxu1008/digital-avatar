import type {LearningMode,Course} from './identity.ts';
import {defaultSceneGuidance} from './identity.ts';
export type SceneAction={label:string;prompt?:string;kind?:'quiz'|'wrong'|'assignment'};
export const learningScenes:Record<LearningMode,{placeholder:string;actions:SceneAction[]}>={
 '课前预习':{placeholder:'输入你的课前预习问题……',actions:[{label:'生成预习提纲',prompt:'请根据已选课程资料整理预习提纲，列出学习目标、核心概念及预习问题。'},{label:'梳理核心概念',prompt:'请梳理已选资料中的核心概念，并说明各概念之间的关系。'},{label:'了解学习重点',prompt:'请根据已选资料说明本次学习重点及需要提前了解的内容。'}]},
 '课堂答疑':{placeholder:'输入你的课堂答疑问题……',actions:[{label:'解释知识点',prompt:'请结合已选资料解释以下知识点：'},{label:'举例说明',prompt:'请结合已选资料举例说明以下概念：'},{label:'分析知识难点',prompt:'请根据已选资料分步骤讲解以下难点：'}]},
 '课后复习':{placeholder:'输入你的课后复习问题……',actions:[{label:'总结本章内容',prompt:'请根据已选课程资料总结本章内容，列出核心知识及复习问题。'},{label:'查看错题与薄弱点',kind:'wrong'},{label:'开始课程自测',kind:'quiz'}]},
 '作业辅导':{placeholder:'输入你的作业辅导问题……',actions:[{label:'分析作业题目',kind:'assignment'},{label:'梳理解题步骤',prompt:'请根据课程资料引导我梳理解题条件和步骤，不直接代写答案。题目：'},{label:'检查我的答案',prompt:'请结合课程资料检查我的作答思路，指出遗漏并给出改进建议。题目及我的答案：'}]},
 '考前冲刺':{placeholder:'输入你的考前冲刺问题……',actions:[{label:'梳理复习重点',prompt:'请依据已选课程资料梳理复习重点，说明需要掌握的知识及常见易错点，不预测未发布的考试内容。'},{label:'复习历史错题',kind:'wrong'},{label:'开展模拟测验',kind:'quiz'}]}
};
export function sceneFor(course:Pick<Course,'sceneGuidance'>,mode:string){
 const key=Object.prototype.hasOwnProperty.call(learningScenes,mode)?mode as LearningMode:'课堂答疑';
 return {...learningScenes[key],guidance:course.sceneGuidance?.[key]?.trim()||defaultSceneGuidance[key]};
}
