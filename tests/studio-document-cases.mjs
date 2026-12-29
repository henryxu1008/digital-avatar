import pg from './fixtures/studio-postgres.json' with {type:'json'};
import py from './fixtures/studio-python.json' with {type:'json'};
import {createOutlineSampler} from '../src/studio-outline-sources.ts';

export const documentCourses={
 postgres:{...pg,goal:'能解释连接和筛选对结果行数的影响，算出带空值的统计结果，并判断事务应在哪一步提交或回滚。'},
 python:{...py,goal:'能预测列表和字典操作的返回值、对象变化以及异常，区分原地排序和排序副本。'}
};

export function documentCase(course,kind,outline,book=documentCourses[course]){
 const sampler=createOutlineSampler(book.sampling);
 const {sources:files,goal}=book;
 for(const [name,rows] of Map.groupBy(files,row=>row.material))
  sampler.add({name,assetId:name,sections:rows.map(({section,text})=>({label:section,text}))});
 const sample=sampler.result();
 const {sources,coverage}=book.projectCourse?book.projectCourse(sample):sample;
 return {kind,goal,count:1,avoidQuestion:'',sources,document:{version:2,mode:'课后复习',difficulty:'综合',coverage,
  ...(outline?{outline}:{})}};
}
