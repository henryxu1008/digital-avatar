import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {makeSkillPackage,readSkillMain,packageIssue,exportSkillPackage,importSkillPackage,packageRuntimeText,syncSkillMain,versionPackage,packageLimits} from '../src/skill-package.ts';
import {seedStore,activeUser} from '../src/identity.ts';
import {saveSkill,skillsFor} from '../src/student-skills.ts';
import {snapshotProductSkill,productSkillInstruction,validProductSkillSnapshot} from '../src/product-skill-snapshot.ts';
import {savePlatformSkill,platformSkills} from '../src/platform-skills.ts';
import {parseInstructionDraft,instructionSkillInput} from '../src/skill-creation.ts';

const reference={path:'references/guide.md',encoding:'utf8',content:'公共产品具有非排他性。'};
const make=()=>makeSkillPackage('public-economics','解释公共经济学','阅读 references/guide.md 后回答。',[reference,{path:'assets/template.bin',encoding:'base64',content:'AAEC'}]);

test('expanded package limits enforce file count, individual and total size',()=>{
 assert.deepEqual(packageLimits,{files:100,bytes:30*1024*1024,fileBytes:10*1024*1024,zipBytes:10*1024*1024});
 const p=makeSkillPackage('large','用途','执行说明');
 const files=Array.from({length:100},(_,i)=>({path:'assets/'+i+'.txt',encoding:'utf8',content:'x'}));
 assert.equal(packageIssue({...p,files:[...p.files,...files.slice(0,99)]}),'');
 assert.ok(packageIssue({...p,files:[...p.files,...files]}));
 const large='x'.repeat(packageLimits.fileBytes+1);
 assert.ok(packageIssue({...p,files:[...p.files,{path:'assets/large.txt',encoding:'utf8',content:large}]}));
 const chunk=large.slice(0,8*1024*1024);
 assert.ok(packageIssue({...p,files:[...p.files,...files.slice(0,4).map(f=>({...f,content:chunk}))]}));
 assert.throws(()=>importSkillPackage(new Uint8Array(packageLimits.zipBytes+1)),/10 MB/);
});

test('skill packages round trip with binary assets and bounded text references',()=>{
 const p=make();assert.equal(packageIssue(p),'');
 const imported=importSkillPackage(exportSkillPackage(p));
 assert.deepEqual(imported.files,p.files);assert.ok(packageRuntimeText(imported).includes(reference.content));
 assert.ok(!packageRuntimeText(imported).includes('AAEC'));
});
test('invalid paths, conflicting directories, mismatched roots and oversize files are rejected',()=>{
 const p=make();
 for(const path of ['../secret','/absolute','a\\b','a/../b','a/.hidden','references']){
  const bad={...p,files:[...p.files,{path,encoding:'utf8',content:'x'}]};assert.ok(packageIssue(bad),path);
 }
 assert.ok(packageIssue({...p,files:[...p.files,{path:'skill.md',encoding:'utf8',content:'x'}]}));
 assert.throws(()=>importSkillPackage(zipSync({'wrong/SKILL.md':strToU8(p.files[0].content)})));
 assert.throws(()=>importSkillPackage(zipSync({'../SKILL.md':strToU8(p.files[0].content)})));
 assert.throws(()=>importSkillPackage(zipSync({'SKILL.md':strToU8('x'.repeat(140000))})));
});
test('front matter survives edits and versions retain previous files',()=>{
 const p=make();p.files[0].content='---\nname: public-economics\ndescription: >-\n  解释公共\n  经济学\nlicense: MIT\nmetadata:\n  author: teacher\n---\n\n原指令\n';
 assert.equal(readSkillMain(p).description,'解释公共 经济学');
 const changed=syncSkillMain(p,'新用途','新指令');assert.match(changed.files[0].content,/license: MIT/);assert.match(changed.files[0].content,/author: teacher/);
 const versioned=versionPackage(changed,p);assert.equal(versioned.versions.length,1);assert.equal(versioned.versions[0].files[0].content,p.files[0].content);
 assert.equal(versionPackage(versioned,versioned).versions.length,1);
});
test('personal and platform skills use package references and preserve published snapshots',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),admin=activeUser(s,'A001');
 const draft=parseInstructionDraft(JSON.stringify({name:'公共经济讲解',description:'解释概念',instruction:'阅读参考资料。',files:[{path:reference.path,content:reference.content}]}));
 s=saveSkill(s,teacher,instructionSkillInput(draft));
 const skill=skillsFor(s,teacher).find(k=>k.name===draft.name);assert.ok(skill?.skillPackage);
 const snap=snapshotProductSkill(skill);assert.ok(snap.instruction.includes(reference.content));
 const next=saveSkill(s,teacher,{...skill,config:'更新后的指令。'});
 assert.ok(skillsFor(next,teacher).find(k=>k.id===skill.id).skillPackage.versions.length);
 assert.equal(productSkillInstruction({skillId:skill.id,skillSnapshot:snap},skillsFor(next,teacher).find(k=>k.id===skill.id)),snap.instruction);
 const builtin=platformSkills(s)[0],pkg=makeSkillPackage(builtin.name,builtin.description,'参考资料。',[reference]);
 const saved=savePlatformSkill(s,admin,{...builtin,instruction:'参考资料。',skillPackage:pkg});
 assert.ok(platformSkills(saved).find(k=>k.id===builtin.id).skillPackage);
});
test('AI drafts reject unsafe auxiliary files',()=>{
 assert.throws(()=>parseInstructionDraft(JSON.stringify({name:'x',description:'x',instruction:'x',files:[{path:'../secret',content:'x'}]})));
});
test('published packages load relevant references without consulting the mutable source',()=>{
 const p=makeSkillPackage('economics','经济学','回答经济学问题。',[
  {path:'references/tax.md',encoding:'utf8',content:'税收归宿由供需弹性决定。'},
  {path:'references/games.md',encoding:'utf8',content:'博弈均衡包括纳什均衡。'}]);
 const skill={id:'s',name:'经济学',description:'经济学',kind:'prompt',config:'回答经济学问题。',skillPackage:p};
 const snap=snapshotProductSkill(skill);
 assert.ok(validProductSkillSnapshot(snap,'s'));
 const text=productSkillInstruction({skillId:'s',skillSnapshot:snap},undefined,'税收归宿');
 assert.match(text,/供需弹性/);assert.doesNotMatch(text,/纳什均衡/);
 assert.equal(validProductSkillSnapshot({...snap,packageText:{...snap.packageText,instruction:'篡改'}},'s'),false);
});
