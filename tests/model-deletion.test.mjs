import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {emptyRouting} from '../src/model-routing.ts';
import {modelReferences,removeModel} from '../src/model-deletion.ts';

test('引用模型不可删除，包含草稿智能体和所有路由',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),id=s.models[0].id;
 s.platformAgents=[{id:'a',name:'测试智能体',modelId:id,intro:'',prompt:'',knowledge:'',skillIds:[],welcome:''}];
 s.modelRouting={...emptyRouting(),defaultModelId:id,scenes:{'课堂答疑':id}};
 assert.deepEqual(modelReferences(s,id),['平台智能体 · 测试智能体','场景路由 · 默认模型','场景路由 · 课堂答疑']);
 assert.equal(removeModel(s,admin,id),s);
});
test('仅授权管理员可删除无引用模型并清理连接，保留编号上界',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001'),id=s.models.at(-1).id;
 s.modelRouting={...emptyRouting(),localEndpoints:{[id]:'http://localhost:8000'}};
 assert.equal(removeModel(s,student,id),s);
 const next=removeModel(s,admin,id);
 assert.ok(!next.models.some(m=>m.id===id));assert.equal(next.modelRouting.localEndpoints[id],undefined);
 assert.ok(next.nextModelId>id);assert.equal(next.audits.at(-1).action.includes('删除模型'),true);
});
