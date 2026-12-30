import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPracticeGroups,countPractice} from '../src/practice-statistics-data.ts';

const course=(id,group,year='2026–2027')=>({id,courseGroupId:group,academicYear:year,name:'公共经济学',classId:'C'+id});
const assignment=(id,courseId,demo=false)=>({id,courseId,demo});
const run=(id,assignmentId,courseId,studentId,status,extra={})=>({id,assignmentId,courseId,studentId,status,...extra});
test('counts distinct students and accepted tasks, excluding demos and duplicate submissions',()=>{
 const a=[assignment('a',1),assignment('b',1),assignment('demo',1,true)];
 const r=[run('1','a',1,'s1','已验收'),run('duplicate','a',1,'s1','已验收'),run('2','b',1,'s1','已验收'),run('3','a',1,'s2','待开始'),run('4','b',1,'s3','待平台终验',{evidence:[{id:'e'}],questions:[{}]}),run('5','demo',1,'s4','已验收')];
 assert.deepEqual(countPractice(a,r),{assignments:2,assigned:3,participants:2,submitted:3,accepted:2,twice:1,pending:1,attachments:1,questions:1});
});
test('groups by explicit course identity and academic year, never by name',()=>{
 const courses=[course(1,'g'),course(2,'g','2026-2027'),course(3,undefined),course(4,undefined),course(5,'g','2027–2028')];
 const a=[assignment('a',1),assignment('b',2),assignment('c',5)];
 const r=[run('1','a',1,'s','已验收'),run('2','b',2,'s','已验收'),run('3','c',5,'s','已验收')];
 const g=buildPracticeGroups(courses,[],a,r);
 assert.equal(g.length,4);
 const shared=g.find(x=>x.classes.length===2);
 assert.equal(shared.counts.participants,1);assert.equal(shared.counts.twice,1);
 assert.equal(g.find(x=>x.year==='2027–2028').counts.twice,0);
});
test('unstarted assignments do not count as participation and legacy year stays unknown',()=>{
 const g=buildPracticeGroups([course(1,undefined,'')],[],[assignment('a',1)],[run('1','a',1,'s','待开始')]);
 assert.equal(g[0].year,'');assert.equal(g[0].counts.assigned,1);assert.equal(g[0].counts.participants,0);
});


test('counts uploaded and linked evidence once per run, including older submissions',()=>{
 const a=[assignment('a',1)];
 const rows=[{attachments:[{id:'upload'}]},{submissions:[{attachments:[{id:'old'}]}]},{evidence:[{id:'link'}]},
  {attachments:[{id:'upload'}],evidence:[{id:'link'}],submissions:[{attachments:[{id:'old'}]}]},{}];
 assert.deepEqual(rows.map((extra,i)=>countPractice(a,[run(String(i),'a',1,'s'+i,'已验收',extra)]).attachments),[1,1,1,1,0]);
 assert.equal(countPractice(a,rows.map((extra,i)=>run(String(i),'a',1,'s'+i,'已验收',extra))).attachments,4);
});

test('学校实训只有在名册明确学年后才跨学期合计，同组其他学年保持独立',()=>{
 const sections=['秋','春'].map((semester,i)=>({...course(i+1,'group'),academicYear:undefined,semester}));
 const tasks=[assignment('a',1),assignment('b',2)];
 const runs=[run('1','a',1,'s','已验收'),run('2','b',2,'s','已验收')];
 const groups=rows=>buildPracticeGroups(rows,[],tasks,runs,true);
 assert.deepEqual(groups(sections).map(g=>g.counts.twice),[0,0]);
 const linked=sections.map(c=>({...c,academicYear:'2026–2027'}));
 assert.equal(groups(linked)[0].counts.twice,1);
 linked[1].academicYear='2027–2028';
 assert.equal(groups(linked).length,2);
});
