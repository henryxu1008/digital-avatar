import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,saveExperimentTemplate,officialExperimentStatus,officialCatalogForManagement,templatesFor,assignExperiment,archiveExperimentTemplate,restoreOfficialExperiment} from '../src/experiments.ts';

test('official lifecycle preserves published snapshots and limits access',()=>{
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const fields={teacherOnly:true,title:'生命周期实验',references:'教材',guide:'操作步骤',acceptance:'提交结果',enabled:false};
 s=saveExperimentTemplate(s,admin,{...fields,references:'',guide:'',acceptance:'',lifecycle:'草稿'});
 let project=officialCatalogForManagement(s,admin).find(t=>t.title===fields.title);
 assert.equal(officialExperimentStatus(project),'草稿');
 assert.ok(!templatesFor(s,teacher).some(t=>t.id===project.id));
 assert.equal(saveExperimentTemplate(s,admin,{...project,lifecycle:'已发布'}),s);
 s=saveExperimentTemplate(s,admin,{...project,...fields,lifecycle:'已发布'});
 project=officialCatalogForManagement(s,admin).find(t=>t.id===project.id);
 assert.equal(project.versions.length,1);
 assert.equal(saveExperimentTemplate(s,admin,{...project,lifecycle:'草稿'}),s);
 assert.deepEqual(officialCatalogForManagement(s,teacher),[]);
 assert.equal(restoreOfficialExperiment(s,student,project.id),s);
 s=assignExperiment(s,teacher,1,project.id,'2099-01-31');
 const assignment=s.experimentAssignments.find(a=>a.templateId===project.id);
 assert.equal(assignment.templateVersion,1);
 s=saveExperimentTemplate(s,admin,{...project,guide:'修订步骤',lifecycle:'已发布'});
 project=officialCatalogForManagement(s,admin).find(t=>t.id===project.id);
 assert.equal(project.versions.length,2);
 assert.equal(assignment.guide,'操作步骤');
 s=saveExperimentTemplate(s,admin,{...project,lifecycle:'已下架'});
 assert.ok(!templatesFor(s,teacher).some(t=>t.id===project.id));
 s=archiveExperimentTemplate(s,admin,project.id);
 assert.equal(officialExperimentStatus(officialCatalogForManagement(s,admin).find(t=>t.id===project.id)),'已归档');
 s=restoreOfficialExperiment(s,admin,project.id);
 assert.equal(officialExperimentStatus(officialCatalogForManagement(s,admin).find(t=>t.id===project.id)),'已下架');
 assert.ok(s.experimentAssignments.some(a=>a.id===assignment.id));
});

test('only unreferenced unpublished official drafts may be deleted',async()=>{
 const {deleteOfficialExperimentDraft}=await import('../src/experiments.ts');
 let s=clearLegacyOfficialExperiments(seedStore());
 const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 s=saveExperimentTemplate(s,admin,{title:'草稿删除测试',references:'',guide:'',acceptance:'',enabled:false,lifecycle:'草稿'});
 const draft=officialCatalogForManagement(s,admin).find(t=>t.title==='草稿删除测试');
 assert.equal(deleteOfficialExperimentDraft(s,teacher,draft.id),s);
 const deleted=deleteOfficialExperimentDraft(s,admin,draft.id);
 assert.ok(!officialCatalogForManagement(deleted,admin).some(t=>t.id===draft.id));
 const published=saveExperimentTemplate(s,admin,{...draft,references:'教材',guide:'步骤',acceptance:'结果',lifecycle:'已发布'});
 assert.equal(deleteOfficialExperimentDraft(published,admin,draft.id),published);
});
