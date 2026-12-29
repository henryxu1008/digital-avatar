import assert from 'node:assert/strict';
import test from 'node:test';
import {screenStudioDocument} from '../shared/studio-quality.mjs';

// Each excerpt can come from the same source. A file match alone is insufficient.
const outline=[
 {id:'K1',source:'D1',evidence:'连接后用 WHERE 限制状态，右表为空值的行会被排除。'},
 {id:'K2',source:'D1',evidence:'WHERE 在分组之前筛选输入行，HAVING 在分组之后筛选整个组。'},
 {id:'K3',source:'D1',evidence:'显式事务用 BEGIN 开始，确认修改用 COMMIT，放弃尚未提交的事务用 ROLLBACK。'},
 {id:'K4',source:'D1',evidence:'先用 SAVEPOINT 设置保存点，再用 ROLLBACK TO 回到该保存点。'}
];
const deck=slides=>({kind:'课件PPT',outline,slides});
const practice=(topic,heading,...bullets)=>({type:'practice',topic,heading,bullets});

test('a module can ask about a descendant identifier, never a sibling module or the wrong leaf',()=>{
 const topics=[
  {id:'K1',parent:null,source:'D1',heading:'训练与泛化',text:'MLP 和 SGD 属于哪个模块？',evidence:'训练集与验证集。'},
  {id:'K2',parent:'K1',source:'D1',heading:'训练',text:'MLP 指什么？',evidence:'训练集与验证集。'},
  {id:'K3',parent:'K2',source:'D1',heading:'划分数据',text:'训练集与验证集。',evidence:'训练集与验证集。'},
  {id:'K4',parent:'K2',source:'D2',heading:'模型',text:'MLP 含有隐藏层。',evidence:'MLP 含有隐藏层。'},
  {id:'K5',parent:'K1',source:'D3',heading:'优化',text:'SGD 更新参数。',evidence:'SGD 更新参数。'}
 ];
 const screen=()=>screenStudioDocument({kind:'思维导图',outline:topics,nodes:topics.map(({id:topic,heading,text})=>({topic,heading,text}))});
 assert.deepEqual(screen(),[]);
 topics[1].text='SGD 指什么？';
 topics[2].text='MLP 划分数据。';
 assert.deepEqual(screen(),[1,2].map(index=>({issue:'identifier-evidence-mismatch',index})));
});

test('chapter fill-ins have an explicit task even without a question mark, and still need an answer',()=>{
 const item=practice('K3','显式事务','填空：显式事务用 ____ 开始。','答案：BEGIN');
 assert.deepEqual(screenStudioDocument(deck([item])),[]);
 assert.deepEqual(screenStudioDocument(deck([{...item,bullets:item.bullets.slice(0,1)}])),[
  {issue:'practice-missing-check',index:0}
 ]);
});

test('questions without a way to check the result are distinguished from an answer with no question',()=>{
 const output=deck([
  practice('K1','连接后筛选对结果的影响','在连接条件中限制右表状态，左外连接保留哪些课程',
   '连接后再用 WHERE 限制右表状态，会排除哪些行','为什么空值行会被 WHERE 条件筛掉'),
  practice('K2','分组筛选判断题','哪一步会先于分组执行：WHERE 还是 HAVING',
   '要只保留平均分及格的课程，应使用哪个条件','普通分组聚合会把多行合并成几条结果'),
  practice('K3','事务边界','同一显式事务先BEGIN','确认全部修改用COMMIT','放弃尚未提交用ROLLBACK','答案：确认后提交，出错前回滚')
 ]);
 assert.deepEqual(screenStudioDocument(output),[
  {issue:'practice-missing-check',index:0},
  {issue:'practice-missing-check',index:1},
  {issue:'practice-missing-question',index:2}
 ]);
});

test('a title, an imperative, or a question without punctuation can introduce a practice task',()=>{
 const output=deck([
  practice('K1','筛选位置','左外连接后，若WHERE要求右表状态=已确认；问右表为空值行是否保留','答案：不保留，因为WHERE会排除空值行'),
  practice('K2','何时使用 HAVING？','筛选整个组时使用。'),
  practice('K2','筛选时机','请比较两种筛选时机','核对依据：WHERE 在分组前，HAVING 在分组后。'),
  practice('K3','事务','如何放弃事务？答案：使用 ROLLBACK。'),
  practice('K3','事务','操作失败后可以撤销吗？可以。'),
  {type:'concept',topic:'K1',heading:'怎样筛选？',bullets:['说明筛选的影响']}
 ]);
 assert.deepEqual(screenStudioDocument(output),[]);
 // A question word in the answer cannot stand in for the task itself.
 assert.deepEqual(screenStudioDocument(deck([practice('K3','事务','参考答案：说明如何提交或回滚')])),
  [{issue:'practice-missing-question',index:0}]);
 assert.deepEqual(screenStudioDocument(deck([practice('K3','事务','如何放弃事务？','参考答案：____')])),
  [{issue:'practice-missing-check',index:0}]);
});

test('a summary checks each bullet against its own topic, even if another bullet quotes the term',()=>{
 const summary={type:'summary',topic:'K4',heading:'保存点与事务边界',bulletTopics:['K4','K3','K3'],
  bullets:['SAVEPOINT 用于设置保存点','事务先BEGIN，全部正确再COMMIT；未完成或出错时用ROLLBACK，局部撤销用SAVEPOINT。','用 SAVEPOINT 撤销局部操作']};
 const output=deck([summary]),snapshot=structuredClone(output);
 assert.deepEqual(screenStudioDocument(output),[{issue:'identifier-evidence-mismatch',index:0}]);
 assert.deepEqual(output,snapshot);
 const corrected={...summary,bulletTopics:['K4','K3','K4'],
  bullets:[summary.bullets[0],'事务先 BEGIN，全部正确再 COMMIT。','用 ROLLBACK TO 返回保存点。']};
 assert.deepEqual(screenStudioDocument(deck([corrected])),[]);
});

test('method, function and keyword mismatches work outside SQL without matching substrings or ordinary words',()=>{
 const output={kind:'思维导图',outline:[
  {id:'K1',evidence:'Choose a method. 调用 items.append() 或使用 loadFile 函数。'},
  {id:'K2',evidence:'列出 MODES，使用 appendAll 方法，完成后发出 READY 信号。'},
  {id:'K3',evidence:'设置 MODE，再使用 send_event 接口。'}
 ],nodes:[
  {topic:'K1',heading:'读取文件',text:'loadFile() 读取数据，items.append() 追加一项。'},
  {topic:'K2',heading:'局部操作',text:'使用 append 方法。'},
  {topic:'K2',heading:'MODE',text:'改用 send_event()。'},
  {topic:'K3',heading:'对照示意',text:'Choose a method. 新缩写 UNKNOWN 无法从其他主题确认。'},
  {topic:'K3',heading:'调用函数',text:'选择 loadFile 读取文件。'}
 ]};
 assert.deepEqual(screenStudioDocument(output),[1,2,4].map(index=>({issue:'identifier-evidence-mismatch',index})));
 const concept={type:'concept',topic:'K2',heading:'标志',bullets:['选择 MODE']};
 assert.deepEqual(screenStudioDocument({...output,kind:'课件PPT',slides:[concept]}),[{issue:'identifier-evidence-mismatch',index:0}]);
 assert.deepEqual(screenStudioDocument({...output,kind:'课件PPT',slides:[{...concept,topic:'K3',bullets:['选择 ＭＯＤＥ']}]}),[]);
});

test('old cards, other formats and missing references do not invent quality findings',()=>{
 for(const output of [undefined,{kind:'课件PPT',cards:[{heading:'练习',text:'答案：提交'}]},
  {kind:'记忆闪卡',outline,slides:[practice('K1','练习','答案：提交')]},
  deck([practice('K99','练习','答案：提交'),null,{topic:'K1',heading:'练习',bullets:[null]}])]){
  assert.deepEqual(screenStudioDocument(output),[]);
 }
});
test('a translated title can share text with the other book, but a swapped API identifier is still flagged',()=>{
 const outline=[
  {id:'K1',parent:null,heading:'指标',text:'比较指标。',evidence:'检查准确率时核对输入。'},
  {id:'K2',parent:'K1',heading:'准确率适用条件',text:'类别均衡时检查准确率。',evidence:'类别均衡时检查准确率。调用 balanced_accuracy_score。'},
  {id:'K3',parent:'K1',heading:'准确率计算方式',text:'Use accuracy_score.',evidence:'Use accuracy_score.'}
 ];
 const output={kind:'思维导图',outline,nodes:outline.map(({id:topic,heading,text})=>({topic,heading,text}))};
 assert.deepEqual(screenStudioDocument(output),[]);
 output.nodes[2].text='Use balanced_accuracy_score.';
 assert.deepEqual(screenStudioDocument(output),[{issue:'identifier-evidence-mismatch',index:2}]);
});
