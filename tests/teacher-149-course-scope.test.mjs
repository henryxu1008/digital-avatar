import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,courseIds} from '../src/identity.ts';
import {teachingImageTopicMatches,commitCourseImageTurn} from '../src/teaching-intelligence.ts';

test('demo classroom image consumes only its own settled source/attachment; a campus session never adopts it',()=>{
 const s=seedStore(),user=activeUser(s,'T001'),course=s.courses.find(c=>courseIds(s,user).includes(c.id)&&Object.keys(c.materialAssets??{}).length);
 const material=Object.keys(course.materialAssets)[0],assetId=course.materialAssets[material].id;
 const attachment={id:'local-image-149',name:'学习图.png',type:'image/png',size:120};
 const input={courseId:course.id,mode:'备课',question:'生成一张公共产品的示意图',hits:[{material,assetId,label:'第一章',excerpt:'公共产品的性质'}],attachment};
 assert.equal(teachingImageTopicMatches(input.question,input.hits),true);
 assert.equal(teachingImageTopicMatches('生成一张火星地形示意图',input.hits),false);
 assert.equal(commitCourseImageTurn(s,user,input),s);
 s.mediaUsage=[{id:'settled-149',userId:user.id,courseId:course.id,task:'image-generation',attachment}];
 assert.equal(commitCourseImageTurn(s,user,{...input,hits:[{...input.hits[0],assetId:assetId+'-stale'}]}),s);
 const school={...s,school:{school:'test',courses:[course]}};
 assert.equal(commitCourseImageTurn(school,user,input),school);
 const linked=commitCourseImageTurn(s,user,{...input,attachment:{...attachment,name:'override.png'}});
 assert.notEqual(linked,s);assert.deepEqual(linked.personal[user.id].courseChats.at(-1).imageAttachment,attachment);
 assert.equal(commitCourseImageTurn(linked,user,input),linked);
 assert.equal(linked.mediaUsage,s.mediaUsage);
});
