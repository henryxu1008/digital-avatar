
import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,officialExperiments} from '../src/experiments.ts';

test('clearing the official catalogue preserves course templates and published records',()=>{
 const store=seedStore();
 const courseTemplate={...officialExperiments[0],id:'course-template',courseId:1};
 const assignments=[{id:'published',templateId:'E01'}];
 const runs=[{id:'submission',assignmentId:'published'}];
 const original={...store,experimentTemplates:[...officialExperiments,courseTemplate],experimentAssignments:assignments,experimentRuns:runs};
 const cleared=clearLegacyOfficialExperiments(original);
 assert.deepEqual(cleared.experimentTemplates,[courseTemplate]);
 assert.equal(cleared.experimentAssignments,assignments);
 assert.equal(cleared.experimentRuns,runs);
 assert.equal(original.experimentTemplates.length,21);
 const added={...cleared,experimentTemplates:[...cleared.experimentTemplates,{...officialExperiments[0],id:'new-official'}]};
 assert.equal(clearLegacyOfficialExperiments(added),added);
});

test('a fresh catalogue is empty and stays empty',()=>{
 const cleared=clearLegacyOfficialExperiments(seedStore());
 assert.deepEqual(cleared.experimentTemplates,[]);
 assert.equal(clearLegacyOfficialExperiments(cleared),cleared);
});
