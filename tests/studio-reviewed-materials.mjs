import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {check} from './studio-semantic-materials.mjs';
import {courseSample} from './studio-course-cases.mjs';
import {applyReview,reviewDraft} from '../src/studio-knowledge-review.ts';
import {applyReviewedCourse} from '../src/studio-reviewed-course.ts';
import {courseOrder} from '../shared/studio-course.mjs';

// These are fixed test decisions, not an endorsement by a course teacher.
// Deliberately place the foundation in the second book so document order
// alone cannot satisfy the check.
export function reviewedMaterials(){
 const book=JSON.parse(readFileSync('local-data/studio-semantic-books/paired.json','utf8'));
 check(book);
 book.sampling={course:true,semantic:true};
 const sample=courseSample(book),index=sample.courseIndex;
 const materials=[...new Set(book.sources.map(s=>s.material))];
 const course={id:1,materials,materialAssets:Object.fromEntries(materials.map(id=>[id,{id}])),
  knowledgeModel:{revision:1,entities:[{id:'ols',name:'普通最小二乘法',description:''},{id:'ridge',name:'岭回归',description:''}],relations:[]}};
 let draft=reviewDraft(course);
 for(const row of [
  {action:'merge',from:3,to:7,kind:'same',name:'岭回归',aliases:['Ridge regression','Tikhonov 正则化'],
   description:'在最小二乘目标中加入 L2 惩罚。',conditions:'线性回归与平方损失',counterexample:'Lasso 采用 L1 惩罚。'},
  {action:'require',from:6,to:7,kind:'infer',name:'普通最小二乘法'},
  {action:'reject',from:4,to:9,kind:'same'}
 ])draft=applyReview(course,draft,index,row);
 const saved={...course,knowledgeModel:draft.model,studioReview:draft.review};
 book.projectCourse=sample=>applyReviewedCourse(saved,sample);
 const projected=book.projectCourse(sample);
 const scope=projected.coverage.course,order=courseOrder(scope);
 assert.deepEqual(scope.revisit,[7]);
 assert.ok(order.indexOf(3)<order.indexOf(7));
 assert.ok(order.indexOf(6)<order.indexOf(3)&&order.indexOf(6)<order.indexOf(7));
 return {book,projected};
}

export function checkReviewedOutput(results){
 assert.equal(results.length,2);
 const [map,deck]=results.map(r=>r.output);
 assert.deepEqual(deck.outline,map.outline);
 const lessons=map.outline.filter(t=>t.parent&&t.parent!=='K1');
 assert.equal(lessons.length,12);
 const ids=lessons.map(t=>Number(t.source.slice(1)));
 assert.equal(new Set(ids).size,12);
 assert.ok(ids.indexOf(3)<ids.indexOf(7));
 assert.ok(ids.indexOf(6)<ids.indexOf(3)&&ids.indexOf(6)<ids.indexOf(7));
 assert.match(lessons.find(t=>t.source==='D7').heading,/^回顾 · /u);
 assert.deepEqual(deck.slides.slice(1,-1).map(s=>s.topic),deck.outline.map(t=>t.id));
 console.log('Reviewed chapters',ids.join(','),'recap 7','map',map.nodes.length,'slides',deck.slides.length);
}
