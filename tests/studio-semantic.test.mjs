import assert from 'node:assert/strict';
import test from 'node:test';
import {documentCase} from './studio-document-cases.mjs';
import {courseSample} from './studio-course-cases.mjs';
import {groundedPairs} from '../shared/studio-semantic.mjs';
import {studioStep,documentOutput,studioPlanInput,documentPlanIssue} from '../shared/studio-batch.mjs';
import {chapterSources,readOutlineResult,publishOutline} from '../shared/studio-outline.mjs';
import {studioDocumentResponse} from '../server/studio-response.mjs';
import {courseSuggestions} from '../src/studio-course-markdown.ts';
import {reviewCoursePair} from '../src/studio-relation-review.ts';
import {textId} from '../src/learning-summary.ts';
import {displayFormula,lessonParagraphs} from '../src/studio-lesson-text.ts';

test('bilingual quotations keep the original spacing, editable math and complete unsupported TeX',()=>{
 const raw='Tikhonov regularization uses \\(\\|\\mathbf{w}\\|_2^2\\) and an \\(\\ell_2\\) penalty.';
 const chunks=['Tikhonov',raw.slice(9)];
 assert.deepEqual(lessonParagraphs(chunks,raw),['Tikhonov regularization uses ‖𝐰‖₂² and an ℓ₂ penalty.']);
 const complex='\\(\\frac{x^2}{y}\\)';
 assert.equal(displayFormula(complex),complex);
 assert.deepEqual(lessonParagraphs(['条件甲','条件乙'],'独立的来源'),['条件甲','条件乙']);
});
import {courseMarkdown} from '../src/studio-course-markdown.ts';

const book={goal:'比较测量方法',sampling:{course:true,semantic:true},sources:[
 {material:'教材甲',section:'测量误差',text:'误差平方和是每次测量偏差平方的总和。'},
 {material:'教材乙',section:'最小二乘估计',text:'最小二乘法通过最小化误差平方和来估计参数。'},
 {material:'教材乙',section:'统计指标',text:'把各次测量的偏差平方相加就能得到误差平方和。'}
]};
const context=()=>documentCase('demo','思维导图',undefined,book);
const decode=p=>studioDocumentResponse({STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'},9,studioStep(p,[]));
function materialize(p){
 const decoder=decode(p),payload=JSON.parse(decoder.input),checks={};
 for(const [id,{a,b}] of Object.entries(payload.compare)){
  const label=a==='C1'?(b==='C2'?'aBeforeB':'same'):'none';
  checks[id]={aRef:a+'.1',bRef:b+'.1',label,reason:'误差平方和的定义与应用'};
 }
 const chapters=Object.fromEntries(payload.chapters.map((c,i)=>[c.id,{ref:c.excerpts[0],theme:'A',heading:'误差案例'+i}]));
 const raw=decoder.normalize(JSON.stringify({root:{heading:'实验报告'},themes:{A:{heading:'误差计算'}},
  relations:{checks,extra:[]},chapters}));
 return {raw,output:documentOutput(p,raw)};
}

test('short sources have a private graph, paired evidence and no extra step, old samples retain the original contract',()=>{
 const p=context(),{output}=materialize(p);
 assert.equal(documentPlanIssue(p),null);
 assert.equal(output.coverage.selection,undefined);
 assert.equal(output.coverage.course.version,2);
 const edge=output.semantic.find(t=>t.kind==='infer');
 assert.equal(edge.from,1);assert.equal(edge.to,2);
 assert.ok(edge.right.includes(edge.uses));
 assert.ok(output.semantic.some(t=>t.kind==='same'&&t.from===1&&t.to===3));
 assert.doesNotMatch(publishOutline(output),/semantic|误差平方和的定义与应用|courseIndex/);
 const legacy=documentCase('demo','思维导图',undefined,{...book,sampling:{course:true}});
 assert.equal(legacy.document.coverage.course,undefined);
 assert.equal(studioStep(legacy,[]).course,undefined);
 assert.notEqual(studioPlanInput(legacy),studioPlanInput(p));
 const bad=structuredClone(p);bad.document.coverage.course.version=1;
 assert.ok(documentPlanIssue(bad));
});

test('reuse pins both graph and outline, rejects invented text and preserves canonical JSONB receipts',()=>{
 const p=context(),{raw,output}=materialize(p);
 const q=documentCase('demo','课件PPT',output.outline,book);
 q.document.semantic=output.semantic;
 assert.equal(documentPlanIssue(q),null);
 const reversed=structuredClone(q);
 reversed.document.semantic=reversed.document.semantic.map(r=>Object.fromEntries(Object.entries(r).reverse()));
 assert.equal(studioPlanInput(q),studioPlanInput(reversed));
 const decoder=decode(q),payload=JSON.parse(decoder.input);
 assert.ok(!('semantic' in payload)&&!('compare' in payload));
 const lessons=Object.fromEntries(payload.lessons.map(t=>[t.id,{type:'concept',focus:'平方'}]));
 const deck=documentOutput(q,decoder.normalize(JSON.stringify({lessons})));
 assert.deepEqual(deck.semantic,output.semantic);
 const bad=JSON.parse(raw);
 bad.semantic[0].left='原文没有提供的内容。';
 assert.ok(readOutlineResult(studioStep(p,[]),JSON.stringify(bad)).issue);
 for(const change of [x=>x.left='外部讲义原文',x=>x.term='编造术语',x=>x.reason='https://invalid.example',x=>x.to=42]){
  const next=structuredClone(q);change(next.document.semantic[0]);assert.ok(documentPlanIssue(next));
 }
 delete q.document.outline;
 assert.ok(documentPlanIssue(q));
});

function validate(left,right,kind='same',uses,links=[]){
 const p=context(),course={...p.document.coverage.course,links};
 const chapters=chapterSources(p.sources.map((s,i)=>({...s,text:[left,right,'无关章节内容。'][i]})));
 return groundedPairs(course,chapters,[{from:1,to:2,kind,left,right,term:chapters[0].section,
  other:chapters[1].section,reason:'比较两段的共同事实',uses}]);
}
test('real model errors: a broader family or a deictic sentence cannot silently equal a specific algorithm',()=>{
 assert.equal(validate('多项逻辑回归给出类别概率。','Despite its name, it is a linear classification method.').length,0);
 assert.equal(validate('对系数施加 L2 正则化。','对系数施加 L1 正则化。').length,0);
 assert.equal(validate('该指标在均衡条件下适用。','适用于所有数据集。').length,0);
 assert.equal(validate('经过三次测量可以判定结果。','经过三次测量不可以判定结果。').length,0);
 assert.equal(validate('需要测量 15 分钟。','需要测量 15 秒。').length,0);
 assert.equal(validate('测量方差时必须保存原始数据。','原始记录需保留以便计算方差。').length,1);
});
test('an implied prerequisite needs a shared operand, cannot rest on a list or close a transitive cycle',()=>{
 const a='残差平方和是全部测量误差的平方之和。',b='利用残差平方和估计回归系数。';
 assert.equal(validate(a,b,'infer','残差平方和').length,1);
 assert.equal(validate(a,b,'infer','回归系数').length,0);
 assert.equal(validate(a,'本节介绍残差平方和等指标。','infer','残差平方和').length,0);
 assert.equal(validate(a,b,'infer','残差平方和',[[2,3,'requires'],[3,1,'requires']]).length,0);
 assert.equal(validate(a,b,'infer','残差平方和',[[1,2,'requires']]).length,0);
});

test('a method can be used without a chapter reference, across books and part boundaries, with no inferred ordering',()=>{
 const sources=Array.from({length:14},(_,i)=>({material:i<12?'第一本':'第二本',section:'例题'+i,text:'示例'+i+'展示了采集记录时的注意事项。'}));
 sources[0]={...sources[0],section:'第一章 加权平均值',text:'加权平均值是各样本与相应权重乘积之和除以总权重。'};
 sources[12].text='结算时采用加权平均值计算每件商品的成本。';
 sources[13].text='这里不采用加权平均值计算成本。';
 const sample=rows=>courseSample({...book,sources:rows,sampling:{...book.sampling,part:2}});
 const {courseIndex:index,coverage}=sample(sources);
 assert.deepEqual(index.inferred.map(p=>[p.from,p.to,p.uses]),[[1,13,'加权平均值']]);
 assert.ok(sources[12].text.includes(index.inferred[0].right));
 assert.ok(sources[0].text.includes(index.inferred[0].left));
 assert.ok(!coverage.course.links.some(r=>r[2]==='requires'));
 assert.doesNotMatch(JSON.stringify(coverage),/加权平均值|第一章/);
 assert.match(courseMarkdown(index),/隐含先修/);
 assert.equal(courseSuggestions(index,[{...index.inferred[0],kind:'related'}]).length,1);
 const ambiguous=structuredClone(sources);
 ambiguous[1].section='第二章 加权平均值';
 assert.deepEqual(sample(ambiguous).courseIndex.inferred,[]);
});

test('cross-book recommendations respect glossary acronym case without rewriting the saved course or receipts',()=>{
 for(const uses of ['ai','Ai','AI']){
  const {courseIndex:index,coverage}=courseSample({...book,sources:[
   {material:'教材甲',section:'人工智能',text:'人工智能（AI）是模拟人类智能的方法。'},
   {material:'教材乙',section:'网络性能',text:'网络数据使用 '+uses+' 进行参数更新。'}
  ]});
  const sameCase=uses==='AI';
  assert.equal(index.terms[0].mentions.some(m=>m.chapter===2),sameCase);
  assert.equal(index.inferred[0].uses,uses);
  const saved=structuredClone(index);
  assert.deepEqual(courseSuggestions(index),sameCase?index.inferred:[]);
  // Imported and manually selected chapters have no extraction metadata.
  for(const pair of [index.inferred[0],{...index.inferred[0],uses:undefined}]){
   assert.equal(reviewCoursePair(index,pair).status,sameCase?'supported':'uncertain');
  }
  const reviewed={...index,reviewed:{points:[],prerequisites:[],declined:[[1,2,'infer']]}};
  assert.deepEqual(courseSuggestions(reviewed,[index.inferred[0]]),[]);
  assert.equal(courseMarkdown(index).includes('隐含先修'),sameCase);
  assert.deepEqual(index,saved);
  assert.equal(textId(JSON.stringify(index)),coverage.course.digest);
 }
 const {courseIndex:index}=courseSample(book);
 const claim={from:1,to:2,kind:'infer',term:'语言学',other:'应用',left:'自然语言处理（NLP）是一门交叉学科。',
  right:'本例使用 nlp 处理文档。',uses:'nlp',reason:'模型建议'};
 const receipt=structuredClone(claim);
 assert.deepEqual(courseSuggestions(index,[claim]),[]);
 assert.doesNotMatch(courseMarkdown(index,[claim]),/模型建议/);
 assert.deepEqual(claim,receipt);
 const title={...claim,term:'NLP',left:'自然语言处理是一门交叉学科。',uses:'NLP',right:'本例使用 NLP 处理文档。'};
 assert.deepEqual(courseSuggestions(index,[title]),[title]);
 assert.deepEqual(courseSuggestions(index,[{...title,term:'NLP_extra'}]),[]);
 const ordinary={...claim,left:'Precision measures the fraction of true positives.',uses:'precision',right:'Uses precision.'};
 assert.deepEqual(courseSuggestions(index,[ordinary]),[ordinary]);
});

test('Markdown keeps alias evidence and review status, escapes active text, and does not mutate the index',()=>{
 const {courseIndex:index}=courseSample(book),before=structuredClone(index);
 const {output}=materialize(context());
 const md=courseMarkdown(index,output.semantic);
 assert.match(md,/关系建议 · 待核实/);assert.match(md,/隐含先修/);
 assert.match(md,/后文使用的术语/);
 assert.ok(md.includes('教材甲')&&md.includes('教材乙'));
 assert.deepEqual(index,before);
 const dirty='[链接](https://example.org)\n# 伪章节';
 const escaped=courseMarkdown({...index,terms:[{name:dirty,aliases:[dirty],mentions:[]}]},[{...output.semantic[0],reason:dirty}]);
 assert.doesNotMatch(escaped,/\[链接\]\(|\n# 伪章节/);
});
