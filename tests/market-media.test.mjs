import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {openVisitorAccount,marketSessions} from '../src/market-conversations.ts';
import {marketMediaIntent,marketMediaInput,marketMediaQuote,settleMarketMedia} from '../src/market-media.ts';

function fixture(){
 let s=seedStore();const seller=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=saveAvatarProfile(s,seller,{name:'服务分身',intro:'协助学习',visibility:'仅自己'});
 const avatarId=s.personal[seller.id].avatars.at(-1).id;
 s=bindSkill(s,seller,'builtin-outline',avatarId,true);
 s=saveTrainingProduct(s,seller,{name:'学习服务',description:'学习辅导',avatarId,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]}});
 const id=productsFor(s,seller)[0].id;
 s=changeTrainingProduct(s,seller,id,'submit');s=reviewTrainingProduct(s,admin,seller.id,id,true,'通过');s=openVisitorAccount(s,'V001');
 s.models[0]={...s.models[0],enabled:true,inputs:['text'],outputs:['image'],tasks:['image-generation'],mediaBilling:{scope:'external',protocol:'openai-image',endpoint:'https://example.com/v1',roles:['教师端','学生端','访客端'],rates:{'image-generation':'2'}}};
 return {s,key:'service:S001:'+id,p:{visitorId:'V001'},seller};
}
test('平台语音只采纳原收费回执，不回扣买家缓存或把分成支付给作者',()=>{
 const {s,key,seller}=fixture(),text='请朗读：你好',p={userId:'T001'},task='speech-synthesis';
 s.models=[{id:98765,provider:'阿里云百炼（北京）',name:'qwen-audio-3.1-tts-flash',enabled:true,
  inputs:['text'],outputs:['audio'],tasks:[task],features:[],
  mediaBilling:{scope:'external',protocol:'qwen-audio-tts',endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1',
   voice:'longanhuan_v3.1',tokenRates:{inputRate:'1',outputRate:'2'},rates:{}}}];
 s.personal.T001.points=0;
 const quote=marketMediaQuote(s,p,[],key,task,1,text,undefined,true);
 assert.ok(quote.signature,quote.error);
 const receipt={points:2,inputTokens:1000,outputTokens:500};
 const apply=(view,usage)=>settleMarketMedia(view,p,[],key,task,1,1,text,undefined,quote.signature,
  {id:'file',name:'result.wav',size:12,type:'audio/wav'},'paid-speech',usage,true);
 assert.equal(apply(s,{...receipt,points:3}),s);
 const result=apply(s,receipt);
 assert.equal(result.mediaUsage[0].id,'paid-speech');
 assert.equal(result.mediaUsage[0].points,2);
 assert.equal(result.mediaUsage[0].authorShare,undefined);
 assert.equal(result.personal.T001,s.personal.T001);
 assert.equal(result.personal[seller.id],s.personal[seller.id]);
 assert.equal(apply(result,receipt),result);
});
test('仅明确生成请求触发媒体，知识问答保持文本',()=>{
 assert.equal(marketMediaIntent('请生成一张图片：经济学图示'),'image-generation');
 assert.equal(marketMediaIntent('请生成一张供需曲线图：展示均衡价格'),'image-generation');
 assert.equal(marketMediaInput('请朗读：你好，欢迎学习'),'你好，欢迎学习');
 assert.equal(marketMediaIntent('帮我合成一段语音：你好'),'speech-synthesis');
 assert.equal(marketMediaIntent('请制作一个视频：课堂介绍'),'video-generation');
 assert.equal(marketMediaIntent('如何生成图片？'),undefined);
 assert.equal(marketMediaIntent('请解释视频生成的原理'),undefined);
});
test('商品会话自动路由、按实际用量结算并分账',()=>{
 const {s,key,p,seller}=fixture(),text='请生成一张图片：经济学图示';
 const q=marketMediaQuote(s,p,[],key,'image-generation',1,text);
 assert.equal(q.points,2);assert.equal(q.model.id,s.models[0].id);
 const attachment={id:'file',name:'result.png',size:12,type:'image/png'};
 const next=settleMarketMedia(s,p,[],key,'image-generation',1,1,text,undefined,q.signature,attachment,'job');
 assert.equal(next.visitorAccounts[0].points,98);assert.equal(next.mediaUsage[0].points,2);
 assert.equal(marketSessions(next,p)[0].messages[1].attachment.id,'file');
 assert.ok(next.personal[seller.id].points>s.personal[seller.id].points);
 assert.equal(settleMarketMedia(next,p,[],key,'image-generation',1,1,text,undefined,q.signature,attachment,'job'),next);
 const changed={...s,models:s.models.map(m=>m.id===q.model.id?{...m,enabled:false}:m)};
 assert.equal(settleMarketMedia(changed,p,[],key,'image-generation',1,1,text,undefined,q.signature,attachment,'other'),changed);
 // Model roles are platform-wide; the account whitelist controls access.
 const denied={...s,modelRouting:{...s.modelRouting,restrictUsers:true,allowedUserIds:[]}};
 assert.ok(marketMediaQuote(denied,p,[],key,'image-generation',1,text).error);
});


test('school users never run an ordinary market media quote against browser-local credentials or balance',()=>{
 const {s,key,p}=fixture(),text='请生成一张图片：课堂图示',q=marketMediaQuote(s,p,[],key,'image-generation',1,text);
 assert.ok(q.signature);
 const school={...s,school:{userId:'S001'}};
 assert.ok(marketMediaQuote(school,p,[],key,'image-generation',1,text).error);
 assert.equal(settleMarketMedia(school,p,[],key,'image-generation',1,1,text,undefined,q.signature,{id:'f'},'old'),school);
});
