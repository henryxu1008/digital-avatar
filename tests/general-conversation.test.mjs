import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {generalRoute,generalChats,completeGeneralTurn,updateGeneralChat,generalContext} from '../src/general-conversation.ts';
import {authorizeToken} from '../src/token-accounting.ts';
import {conversationReviewModels,requestsIndependentReview} from '../src/conversation-review.ts';

function fixture(){
 const s=seedStore();
 s.models=[{id:901,provider:'local',name:'text',enabled:true,connection:{kind:'ollama',endpoint:'http://localhost:11434'},inputs:['text'],outputs:['text'],tasks:['chat'],pointRates:{inputRate:'1',outputRate:'2'}},
  {id:902,provider:'local',name:'vision',enabled:true,connection:{kind:'ollama',endpoint:'http://localhost:11435'},inputs:['text','image'],outputs:['text'],tasks:['chat'],features:['reasoning'],pointRates:{inputRate:'2',outputRate:'3'}}];
 s.modelRouting={...emptyRouting(),automaticRouting:true};
 return {s,u:activeUser(s,'S001')};
}
test('通用对话自动选择具备图片能力的模型并遵守白名单',()=>{
 const {s,u}=fixture();
 assert.equal(generalRoute(s,u,'你好',false).model.id,901);
 assert.equal(generalRoute(s,u,'看图',true).model.id,902);
 s.modelRouting.restrictUsers=true;
 assert.equal(generalRoute(s,u,'你好',false),undefined);
});
test('归档恢复、重命名及附件上下文',()=>{
 const {s,u}=fixture(),result={text:'总结',inputTokens:100,outputTokens:50};
 const completed=completeGeneralTurn(s,u,undefined,901,'总结文档',result,{id:'f',name:'notes.txt',size:4,type:'text/plain'},undefined,undefined,'文档正文');
 let next=updateGeneralChat(completed.store,u,completed.id,{title:'学习总结',archived:true});
 const chat=generalChats(next,u)[0];
 assert.equal(chat.title,'学习总结');assert.ok(chat.archivedAt);
 assert.equal(completeGeneralTurn(next,u,chat.id,901,'继续',result),undefined);
 assert.match(generalContext(chat,'继续')[0].content,/文档正文/);
 next=updateGeneralChat(next,u,chat.id,{archived:false});
 assert.equal(generalChats(next,u)[0].archivedAt,undefined);
});
test('完成对话后保存记录、扣除积分并拒绝费率变更',()=>{
 const {s,u}=fixture(),auth=authorizeToken(s,u,901,'通用对话','个人');
 const result={text:'你好！',inputTokens:100,outputTokens:50};
 const completed=completeGeneralTurn(s,u,undefined,901,'你好',result,undefined,undefined,auth);
 assert.ok(completed);
 assert.equal(generalChats(completed.store,u)[0].messages.length,2);
 assert.ok(completed.store.personal[u.id].points<s.personal[u.id].points);
 const changed=structuredClone(s);changed.models[0].pointRates.outputRate='9';
 assert.equal(completeGeneralTurn(changed,u,undefined,901,'你好',result,undefined,undefined,auth),undefined);
});

test('按需选择独立复核模型并分别结算',()=>{
 const {s,u}=fixture(),text='请交叉验证这个结论';
 assert.equal(requestsIndependentReview('你好'),false);
 assert.equal(requestsIndependentReview(text),true);
 assert.equal(conversationReviewModels(s,s.models[0])[0].id,902);
 const first=authorizeToken(s,u,901,'通用对话','个人');
 const second=authorizeToken(s,u,902,'通用对话复核','个人');
 const result={text:'首次回答',inputTokens:100,outputTokens:50};
 const review={authorization:second,result:{text:'复核后的回答',inputTokens:120,outputTokens:60}};
 const completed=completeGeneralTurn(s,u,undefined,901,text,result,undefined,undefined,first,undefined,review);
 assert.equal(completed.store.tokenUsage.length,2);
 const answer=generalChats(completed.store,u)[0].messages[1];
 assert.equal(answer.text,'复核后的回答');
 assert.equal(answer.reviewUsageId,second.id);
 assert.equal(completed.store.personal[u.id].ledger.length,s.personal[u.id].ledger.length+2);
});

test('网关已扣费的主答与复核保留两条回执和最终回答，余额缓存为零也不重复写本地账',()=>{
 const {s,u}=fixture(),text='请交叉验证这个结论';
 const local=s.personal[u.id];
 local.points=0;
 assert.equal(authorizeToken(s,u,901,'通用对话','个人'),undefined);
 const opts={remoteAccountCredits:true};
 const first=authorizeToken(s,u,901,'通用对话','个人','模型管理',opts);
 const second=authorizeToken(s,u,902,'通用对话复核','个人','模型管理',opts);
 const result={text:'首次回答',inputTokens:100,outputTokens:50,points:0.2,inputRate:'1',outputRate:'2'};
 const review={authorization:second,result:{text:'复核回答',inputTokens:120,outputTokens:60,points:0.42,inputRate:'2',outputRate:'3'}};
 const complete=(store,r,secondTurn)=>completeGeneralTurn(store,u,undefined,901,text,r,undefined,undefined,first,undefined,secondTurn);
 const {store}=complete(s,result,review);
 assert.deepEqual(store.tokenUsage.map(r=>[r.id,r.points]),[[second.id,0.42],[first.id,0.2]]);
 const answer=generalChats(store,u)[0].messages[1];
 assert.equal(answer.text,review.result.text);
 assert.equal(answer.usageId,first.id);
 assert.equal(answer.reviewUsageId,second.id);
 assert.equal(store.personal[u.id].points,0);
 assert.equal(store.personal[u.id].ledger,local.ledger);
 assert.equal(complete(store,result,review),undefined);
 assert.equal(complete(s,{...result,points:undefined},review),undefined);
 assert.equal(complete(s,{...result,points:0.3},review),undefined);
 assert.equal(complete(s,{...result,inputRate:'9'},review),undefined);
 const fallback=complete(s,result,{...review,result:{...review.result,points:0.2}}).store;
 assert.equal(fallback.tokenUsage.length,1);
 assert.equal(generalChats(fallback,u)[0].messages[1].text,'首次回答');
 assert.equal(fallback.personal[u.id].ledger,local.ledger);
});

test('自带连接不会因为返回了 points 字段而跳过本地计费',()=>{
 const {s,u}=fixture(),result={text:'回答',inputTokens:100,outputTokens:50,points:0.2};
 const turn=completeGeneralTurn(s,u,undefined,901,'你好',result);
 assert.equal(turn.store.personal[u.id].ledger.length,s.personal[u.id].ledger.length+1);
 assert.equal(turn.store.personal[u.id].points,s.personal[u.id].points-0.2);
});
