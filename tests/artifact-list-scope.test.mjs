import assert from 'node:assert/strict';
import test from 'node:test';
import {displayArtifactKind,displayArtifactTitle,isStudentStudioKind,legacyStudioSourceTurn} from '../src/artifact-list-scope.ts';

test('student Studio display aliases do not rewrite canonical kinds or classify unrelated records as new work',()=>{
 const stored={kind:'知识卡片与学习笔记',title:'第一章 · 知识卡片与学习笔记'};
 assert.equal(displayArtifactKind(stored.kind),'知识卡片');
 assert.equal(displayArtifactTitle(stored.title),'第一章 · 知识卡片');
 assert.equal(isStudentStudioKind(stored.kind),true);
 for(const k of ['学习笔记快照','自测报告','实验成果','音频播客','教学产物','沙盒文件'])assert.equal(isStudentStudioKind(k),false,k);
 assert.equal(stored.kind,'知识卡片与学习笔记');
 assert.equal(legacyStudioSourceTurn('reply:123'),123);
 for(const id of ['reply:','reply:1.2','reply:9007199254740992','teacher-studio:123','123'])assert.equal(legacyStudioSourceTurn(id),undefined);
});
