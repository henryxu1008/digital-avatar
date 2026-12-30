import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {alignChapters} from '../shared/chapter-alignment.ts';
import {textId} from '../shared/text-id.ts';
import {chapterHints} from '../src/studio-chapter-alignment.ts';
import {anchor,applyReview,edgeId,reviewDraft} from '../src/studio-review-draft.ts';
import {prepareCatalogue} from '../src/studio-publication.ts';

const original=[
 {label:'拟合',text:'训练集用于学习模型的参数。需要检查抽样偏差。'},
 {label:'检验',text:'验证集用于比较模型的表现。需要隔离留出的样本。'}
];
const replacement=[original[1],{...original[0],label:'训练数据'}];
const material='课程.pdf',book=sections=>({material,sections});
const row=(section,focus,book=material)=>({material:book,section,focus,digest:textId(JSON.stringify([focus]))});
const source={courseId:3,materials:[material],model:{revision:1,entities:[],relations:[]}};
function reviewed(sections=original){
 const {course,index,data}=prepareCatalogue(source,[book(sections)]);
 const draft=applyReview(course,reviewDraft(course),index,{
  from:1,to:2,action:'require',kind:'infer',name:'训练集',other:'验证集',aliases:['训练样本'],description:'用于训练。'
 });
 const {model,review}=applyReview(course,draft,index,{from:1,to:2,action:'reject',kind:'same'});
 return {...source,model,studio:{...data,review}};
}

test('unique bodies carry edited points, negative decisions and prerequisite anchors through renames and reorders',()=>{
 const before=reviewed();
 const {course,data,changes}=prepareCatalogue(before,[book(replacement)]);
 assert.deepEqual(changes.renamed,['课程.pdf · 拟合 → 训练数据']);
 assert.equal(changes.moved.length,2);
 assert.deepEqual(changes.affected,[]);
 assert.deepEqual(changes.kept,['课程.pdf · 检验','课程.pdf · 训练数据']);
 assert.equal(data.review.declined[0].from.section,'训练数据');
 const [first,second]=data.review.points;
 assert.deepEqual(first.aliases,['训练样本']);
 assert.equal(first.sources[0].section,'训练数据');
 assert.equal(first.sources[0].assetId,second.sources[0].assetId);
 const {model}=reviewDraft(course);
 assert.equal(model.entities.find(e=>e.id===first.id).description,'用于训练。');
 assert.equal(model.relations.length,1);
 assert.notEqual(model.relations[0].id,before.model.relations[0].id);
 assert.equal(model.relations[0].id,edgeId(anchor(3,first.id,first.sources[0]),anchor(3,second.id,second.sources[0])));
 assert.equal(before.studio.review.points[0].sources[0].section,'拟合');
});

test('the same title cannot steal a surviving body, and a new insertion does not mark later chapters as moved',()=>{
 const a=row('甲','文本甲'),b=row('乙','文本乙');
 const next=[row('甲','全新内容'),{...a,section:'丙'},b];
 const alignment=alignChapters([a,b],next);
 assert.deepEqual([...alignment.kept],[[1,2],[2,3]]);
 assert.deepEqual(alignment.added,[1]);
 assert.equal(alignment.changed.size,0);
 assert.equal(alignment.moved.size,0);
 const swapped=alignChapters([a,b],[{...b,section:'甲'},{...a,section:'乙'}]);
 assert.deepEqual([...swapped.kept],[[1,2],[2,1]]);
 assert.deepEqual([...swapped.renamed],[1,2]);
 const conflict=alignChapters([a,b],[{...a,focus:'不一致的引用'},b]);
 assert.deepEqual([...conflict.changed],[[1,1]]);
 assert.deepEqual([...conflict.kept],[[2,2]]);
});

test('duplicates are counted in both entire editions and never across textbooks',()=>{
 const a=row('甲',original[0].text),b={...a,section:'乙'},c={...a,section:'丙'};
 for(const [from,to] of [[[a,b],[b,c]],[[a],[b,c]],[[a,b],[c]]]){
  const alignment=alignChapters(from,to);
  assert.equal(alignment.kept.has(1),false);
  assert.deepEqual(chapterHints(from,to,alignment).map(h=>h.kind),['ambiguous']);
 }
 const other={...a,material:'别册.pdf'};
 assert.deepEqual([...alignChapters([a,other],[b,other]).kept],[[1,1],[2,2]]);
 assert.deepEqual(alignChapters([a],[other]).removed,[1]);
 assert.deepEqual(chapterHints([a],[other]),[]);
});

test('boundary changes retire old anchors even when the first PDF page and joined body stay identical',()=>{
 const pdf=parts=>[...parts.map((text,i)=>({text,label:'第 '+(i+1)+' 页',chapter:'拟合',chapterId:1})),original[1]];
 const edited=pdf([original[0].text,'是否需要','标准化？']);
 const before=reviewed(pdf([original[0].text,'是否','需要标准化？']));
 const {course,data,changes}=prepareCatalogue(before,[book(edited)]);
 assert.equal(data.catalogue[0].focus,before.studio.catalogue[0].focus);
 assert.notEqual(data.catalogue[0].digest,before.studio.catalogue[0].digest);
 assert.deepEqual(changes.affected,['训练集']);
 assert.deepEqual(changes.changed,['课程.pdf · 拟合']);
 assert.equal(course.knowledgeModel.relations.length,0);
 assert.equal(data.review.declined.length,0);
 assert.equal(data.review.points.length,1);
 assert.equal(data.review.points[0].sources[0].section,'检验');
 assert.deepEqual(chapterHints(before.studio.catalogue,data.catalogue),[{kind:'similar',before:[1],after:[1]}]);
});

test('a changed negation or embedded title is never an automatic match',()=>{
 const old=row('拟合',original[0].text);
 for(const updated of [original[0].text.replace('需要','不需要'),'新版标题\n'+original[0].text]){
  const next=row('拟合方法',updated);
  assert.equal(alignChapters([old],[next]).kept.size,0);
  assert.deepEqual(chapterHints([old],[next]),[{kind:'similar',before:[1],after:[1]}]);
 }
});

test('contiguous split and merge suggestions are evidence for manual review only',()=>{
 const a=row('甲',original[0].text),b=row('乙',original[1].text),both=row('综合',a.focus+b.focus);
 for(const [from,to,kind] of [[[both],[a,b],'split'],[[a,b],[both],'merge'],[[both],[b,a],'ambiguous']]){
  assert.equal(alignChapters(from,to).kept.size,0);
  assert.deepEqual(chapterHints(from,to),[{kind,before:from.map((_,i)=>i+1),after:to.map((_,i)=>i+1)}]);
 }
 const {data,course}=prepareCatalogue(reviewed(),[book([{label:both.section,text:both.focus}])]);
 assert.equal(data.review.points.length,0);
 assert.equal(course.knowledgeModel.relations.length,0);
});

test('a thousand chapters of boilerplate do not expand to pairwise suggestions',()=>{
 const before=Array.from({length:1000},(_,i)=>row('旧'+i,original[0].text.repeat(20)));
 const after=before.map((c,i)=>({...c,section:'新'+i}));
 assert.equal(alignChapters(before,after).kept.size,0);
 const hints=chapterHints(before,after);
 assert.equal(hints.length,1);
 assert.equal(hints[0].kind,'ambiguous');
 assert.equal(hints[0].before.length,1000);
 assert.equal(hints[0].after.length,1000);
 const changed=after.map((c,i)=>row(c.section,c.focus+'修订'+i));
 assert.deepEqual(chapterHints(before,changed),[]);
});

test('the teacher sees renames and clues separately from affected points and actual relation changes',async t=>{
 const vite=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {ReviewComparison}=await vite.ssrLoadModule('/src/remote-teaching/ReviewComparison.tsx');
 const source=reviewed();
 const render=sections=>{
  const {data,course}=prepareCatalogue(source,[book(sections)]);
  return renderToStaticMarkup(createElement(ReviewComparison,{source,data,model:course.knowledgeModel}));
 };
 const shifted=render(replacement);
 assert.match(shifted,/章节改名 · 1/);
 assert.match(shifted,/顺序调整 · 2/);
 assert.match(shifted,/保留关系 · 1/);
 assert.doesNotMatch(shifted,/受影响的知识点|之前的知识点|复核线索/);
 const merged=render([{label:'综合',text:original.map(s=>s.text).join('')}]);
 assert.match(merged,/受影响的知识点 · 2/);
 assert.match(merged,/移除关系 · 1/);
 assert.match(merged,/可能合并/);
 assert.match(merged,/旧版章节 · 2/);
 assert.match(merged,/新版章节 · 1/);
});
