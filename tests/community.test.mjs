import {saveSafetyRule} from '../src/content-safety.ts';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {guestPublicWorks} from '../src/community.ts';
import {saveCommunityWork,myCommunityWorks,publicCommunityWorks,changeCommunityWork,reviewCommunityWork,communityReviewQueue,interactCommunity,communityActivity,deleteCommunityDraft,removeCommunityComment} from '../src/community.ts';

test('legacy public map cards retain links without exposing private excerpts or changing the saved work',()=>{
 const store=seedStore(),prefix='STUDIO_ARTIFACT_V1\n';
 const cards=[null,0].map((parent,i)=>({heading:'主题'+i,text:'简介',source:'教材',label:'第一章',parent}));
 const content=prefix+JSON.stringify({kind:'思维导图',outline:['原始大纲'],cards:cards.map(c=>({...c,evidence:'未发布原文'}))});
 const s={...store,communityWorks:[{id:'map',status:'已公开',serverManaged:true,content}]};
 const expected=prefix+JSON.stringify({kind:'思维导图',cards});
 assert.equal(guestPublicWorks(s)[0].content,expected);
 assert.equal(publicCommunityWorks(s,activeUser(s,'S002'))[0].content,expected);
 assert.equal(s.communityWorks[0].content,content);
 for(const value of [prefix+'{',prefix+'{"evidence":"原文"}',prefix+'{"kind":"思维导图","cards":false}']){
  const broken={...s.communityWorks[0],kind:'思维导图',content:value};
  assert.equal(guestPublicWorks({...s,communityWorks:[broken]})[0].content,'');
 }
});

test('public review and community interactions remain independently scoped',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S003'),other=activeUser(s,'S002'),teacher=activeUser(s,'T001'),outsider=activeUser(s,'T002'),admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[{id:'source',kind:'学习笔记快照',sourceId:'note',title:'学习记录',content:'授权内容',courseId:1,materials:[],createdAt:'2026-12-18T00:00:00Z'}]}}};
 const input={sourceId:'source',title:'课程作品',description:'作品介绍'};
 assert.equal(saveCommunityWork(s,other,input),s);
 s=saveCommunityWork(s,a,input);const id=myCommunityWorks(s,a)[0].id;
 assert.equal(guestPublicWorks(s).length,0);
 assert.equal(publicCommunityWorks(s,b).length,0);assert.equal(communityReviewQueue(s,admin).length,0);
 assert.equal(changeCommunityWork(s,a,id,'submit'),s);
 s=changeCommunityWork(s,a,id,'submit',true);assert.equal(reviewCommunityWork(s,limited,id,true,'通过'),s);
 s=reviewCommunityWork(s,admin,id,false,'请移除个人信息');assert.equal(publicCommunityWorks(s,b).length,0);
 s=changeCommunityWork(s,a,id,'submit',true);s=reviewCommunityWork(s,admin,id,true,'复核通过');
 assert.equal(publicCommunityWorks(s,b).length,1);
 assert.equal(guestPublicWorks(s)[0].id,id);
 s=interactCommunity(s,b,id,'收藏');s=interactCommunity(s,b,id,'评论','案例清晰');
 assert.equal(communityActivity(s,b,id).saved,true);assert.equal(communityActivity(s,b,id).comments.length,1);
 s=changeCommunityWork(s,a,id,'withdraw');assert.equal(publicCommunityWorks(s,b).length,0);assert.equal(interactCommunity(s,b,id,'评论','继续'),s);
 assert.equal(guestPublicWorks(s).length,0);
});

test('draft deletion, comment ownership and revoked sources',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S003'),t=activeUser(s,'T001'),other=activeUser(s,'T002'),admin=activeUser(s,'A001');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[{id:'src',kind:'学习笔记快照',sourceId:'n',title:'记录',content:'内容',courseId:1,materials:[],createdAt:'2026-12-18T00:00:00Z'}]}}};
 const input={sourceId:'src',title:'作品',description:'介绍'};
 let draft=saveCommunityWork(s,a,input),id=myCommunityWorks(draft,a)[0].id;
 assert.equal(deleteCommunityDraft(draft,b,id),draft);assert.equal(myCommunityWorks(deleteCommunityDraft(draft,a,id),a).length,0);
 s=draft;
 s=changeCommunityWork(s,a,id,'submit',true);
 const revoked={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[]}}};
 assert.equal(reviewCommunityWork(revoked,admin,id,true,'通过'),revoked);
 s=reviewCommunityWork(s,admin,id,true,'通过');s=interactCommunity(s,b,id,'评论','案例清晰');
 const comment=s.communityInteractions[0].id;
 assert.equal(removeCommunityComment(s,a,comment),s);s=removeCommunityComment(s,b,comment);assert.equal(communityActivity(s,b,id).comments.length,0);
 const hidden={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[]}}};
 assert.equal(publicCommunityWorks(hidden,b).length,0);
});

test('private drafts stay hidden and new safety rules pause public visibility',()=>{
 let s=seedStore();const owner=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s={...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],learningArtifacts:[{id:'src',kind:'学习笔记快照',sourceId:'n',title:'记录',content:'私密测试内容',materials:[],createdAt:'2026-12-18T00:00:00Z'}]}}};
 const input={sourceId:'src',title:'作品',description:'介绍'};
 s=saveCommunityWork(s,owner,input);const id=myCommunityWorks(s,owner)[0].id;
 s=changeCommunityWork(s,owner,id,'submit',true);
 const version=myCommunityWorks(s,owner)[0].updatedAt;
 s=reviewCommunityWork(s,admin,id,false,'请修改',version);
 s=saveCommunityWork(s,owner,{...input,id,title:'私人草稿'});
 assert.equal(communityReviewQueue(s,admin).length,0);
 s=changeCommunityWork(s,owner,id,'submit',true);
 assert.equal(reviewCommunityWork(s,admin,id,true,'通过',version),s);
 s=reviewCommunityWork(s,admin,id,true,'通过');
 assert.equal(guestPublicWorks(s).length,1);
 const guarded=saveSafetyRule(s,admin,{term:'私密测试内容',scope:'公开发布',enabled:true});
 assert.equal(guestPublicWorks(guarded).length,0);
 assert.equal(publicCommunityWorks(guarded,owner).length,0);
});
