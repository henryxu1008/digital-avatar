import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveCommunityWork,myCommunityWorks,publicCommunityWorks,changeCommunityWork,reviewCommunityWork,communityReviewQueue,interactCommunity,communityActivity,teacherPeerWorks,assignPeerReview,visiblePeerReviews,submitPeerReview,revokeClassSharing,setClassSharing,deleteCommunityDraft,cancelPeerReview,removeCommunityComment} from '../src/community.ts';

test('public review, private class sharing and peer feedback remain independently scoped',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S003'),other=activeUser(s,'S002'),teacher=activeUser(s,'T001'),outsider=activeUser(s,'T002'),admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[{id:'source',kind:'学习笔记快照',sourceId:'note',title:'学习记录',content:'授权内容',courseId:1,materials:[],createdAt:'2026-12-18T00:00:00Z'}]}}};
 const input={sourceId:'source',title:'课程作品',description:'作品介绍',classShared:true};
 assert.equal(saveCommunityWork(s,other,input),s);
 s=saveCommunityWork(s,a,input);const id=myCommunityWorks(s,a)[0].id;
 assert.equal(publicCommunityWorks(s,b).length,0);assert.equal(communityReviewQueue(s,admin).length,0);
 assert.equal(teacherPeerWorks(s,teacher).length,1);assert.equal(teacherPeerWorks(s,outsider).length,0);
 s=assignPeerReview(s,teacher,id,b.id,'检查设计依据');const rid=visiblePeerReviews(s,b)[0].id;
 assert.equal(visiblePeerReviews(s,other).length,0);assert.equal(submitPeerReview(s,other,rid,90,'建议'),s);
 s=submitPeerReview(s,b,rid,90,'建议补充案例');assert.equal(visiblePeerReviews(s,a)[0].score,90);
 assert.equal(changeCommunityWork(s,a,id,'submit'),s);
 s=changeCommunityWork(s,a,id,'submit',true);assert.equal(reviewCommunityWork(s,limited,id,true,'通过'),s);
 s=reviewCommunityWork(s,admin,id,false,'请移除个人信息');assert.equal(publicCommunityWorks(s,b).length,0);
 s=changeCommunityWork(s,a,id,'submit',true);s=reviewCommunityWork(s,admin,id,true,'复核通过');
 assert.equal(publicCommunityWorks(s,b).length,1);
 s=interactCommunity(s,b,id,'收藏');s=interactCommunity(s,b,id,'评论','案例清晰');
 assert.equal(communityActivity(s,b,id).saved,true);assert.equal(communityActivity(s,b,id).comments.length,1);
 s=changeCommunityWork(s,a,id,'withdraw');assert.equal(publicCommunityWorks(s,b).length,0);assert.equal(interactCommunity(s,b,id,'评论','继续'),s);
 assert.equal(visiblePeerReviews(s,b).length,1);
 s=revokeClassSharing(s,a,id);assert.equal(visiblePeerReviews(s,b).length,0);assert.equal(teacherPeerWorks(s,teacher).length,0);
});

test('draft deletion, task cancellation, comment ownership and revoked sources',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S003'),t=activeUser(s,'T001'),other=activeUser(s,'T002'),admin=activeUser(s,'A001');
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[{id:'src',kind:'学习笔记快照',sourceId:'n',title:'记录',content:'内容',courseId:1,materials:[],createdAt:'2026-12-18T00:00:00Z'}]}}};
 const input={sourceId:'src',title:'作品',description:'介绍',classShared:true};
 let draft=saveCommunityWork(s,a,input),id=myCommunityWorks(draft,a)[0].id;
 assert.equal(deleteCommunityDraft(draft,b,id),draft);assert.equal(myCommunityWorks(deleteCommunityDraft(draft,a,id),a).length,0);
 s=assignPeerReview(draft,t,id,b.id,'检查案例');let task=visiblePeerReviews(s,b)[0].id;
 assert.equal(deleteCommunityDraft(s,a,id),s);assert.equal(cancelPeerReview(s,other,task),s);
 s=cancelPeerReview(s,t,task);assert.equal(visiblePeerReviews(s,b).length,0);
 s=assignPeerReview(s,t,id,b.id,'重新安排');assert.equal(visiblePeerReviews(s,b).length,1);
 s=changeCommunityWork(s,a,id,'submit',true);
 const revoked={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[]}}};
 assert.equal(reviewCommunityWork(revoked,admin,id,true,'通过'),revoked);
 s=reviewCommunityWork(s,admin,id,true,'通过');s=interactCommunity(s,b,id,'评论','建议');
 const comment=s.communityInteractions[0].id;
 assert.equal(removeCommunityComment(s,a,comment),s);s=removeCommunityComment(s,b,comment);assert.equal(communityActivity(s,b,id).comments.length,0);
 const hidden={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],learningArtifacts:[]}}};
 assert.equal(publicCommunityWorks(hidden,b).length,0);assert.equal(teacherPeerWorks(hidden,t).length,0);
 s=setClassSharing(s,a,id,false);assert.equal(visiblePeerReviews(s,b).length,0);s=setClassSharing(s,a,id,true);assert.equal(visiblePeerReviews(s,b).length,1);
});
