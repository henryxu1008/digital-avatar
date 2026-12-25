import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveUser,canPage,saveClass,scopedState} from '../src/identity.ts';
import {saveAdminRole,canManageGroup,configurableGroups,accountRoleEnabled,migrateAdminRolePages} from '../src/admin-roles.ts';
import {saveRouting,emptyRouting,routingFor} from '../src/model-routing.ts';
import {savePlatformService} from '../src/platform-services.ts';
import {createCreditCode} from '../src/credit-governance.ts';

test('custom roles grant only selected menus and cannot manage accounts or other groups',()=>{
 let s=seedStore();const root=activeUser(s,'A001');
 const role={id:'R-TEST1234',name:'运营专员',groups:['资源运营管理'],enabled:true};
 assert.ok(!configurableGroups().includes('用户与权限'));
 assert.equal(saveAdminRole(s,activeUser(s,'T001'),role),s);
 s=saveAdminRole(s,root,role);
 assert.equal(saveAdminRole(s,root,{...role,id:'R-OTHER1234'}),s);
 s=saveUser(s,root,{id:'A-TEST1234',name:'运营账号',phone:'19900008888',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:role.id});
 const operator=activeUser(s,'A-TEST1234');
 assert.ok(canPage(operator,'管理端','商品管理',s));
 assert.ok(!canPage(operator,'管理端','用户管理',s));
 assert.ok(!canPage(operator,'管理端','场景路由',s));
 assert.ok(!canManageGroup(s,operator,'教学管理'));
 assert.equal(saveClass(s,operator,{id:'C-TEST1234',name:'越权班级',orgId:'O00',teacherId:'',studentIds:[]}),s);
 assert.equal(saveRouting(s,operator,emptyRouting()),s);
 assert.equal(saveAdminRole(s,operator,{...role,groups:['模型管理']}),s);
 s=saveAdminRole(s,root,{...role,enabled:false});
 assert.ok(!canPage(operator,'管理端','商品管理',s));
 assert.ok(!canPage(operator,'管理端','运营驾驶舱',s));
 assert.equal(accountRoleEnabled(s,operator),false);
});

test('finance roles see accounting records without gaining teaching or account management',()=>{
 let s=seedStore();const root=activeUser(s,'A001');
 s=saveAdminRole(s,root,{id:'R-FINANCE01',name:'财务专员',groups:['积分与账务'],enabled:true});
 s=saveUser(s,root,{id:'A-FINANCE',name:'财务账号',phone:'19900008889',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:'R-FINANCE01'});
 const finance=activeUser(s,'A-FINANCE'),state=scopedState(s,finance);
 assert.ok(canPage(finance,'管理端','积分与账务',s));
 assert.ok(!canPage(finance,'管理端','课程与班级',s));
 assert.ok(state.ledger.some(l=>l.ownerId==='T001'));
 assert.ok(state.ledger.some(l=>l.ownerId==='S001'));
 assert.equal(saveUser(s,finance,{...root,name:'越权修改'}),s);
});

test('new submenus do not inherit an existing group grant',()=>{
 let s=seedStore();const root=activeUser(s,'A001');
 s=saveAdminRole(s,root,{id:'R-PARTIAL1',name:'商品专员',groups:['资源运营管理'],pages:['商品管理'],enabled:true});
 s=saveUser(s,root,{id:'A-PARTIAL',name:'商品账号',phone:'19900008887',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:'R-PARTIAL1'});
 const user=activeUser(s,'A-PARTIAL');
 assert.ok(canPage(user,'管理端','商品管理',s));
 assert.ok(!canPage(user,'管理端','订单管理',s));
 assert.equal(createCreditCode(s,user,{code:'TEST-CODE',amount:10,kind:'赠送',limit:1,expiresAt:'2099-01-01T00:00:00Z'}),s);
 s=saveAdminRole(s,root,{id:'R-PARTIAL1',name:'商品专员新版',groups:['资源运营管理'],enabled:true});
 assert.ok(!canPage(user,'管理端','订单管理',s));
 assert.equal(saveAdminRole(s,root,{id:'R-PARTIAL1',name:'越权',groups:['资源运营管理'],pages:['用户管理'],enabled:true}),s);
});

test('an order-only role cannot create platform products',()=>{
 let s=seedStore();const root=activeUser(s,'A001');
 s=saveAdminRole(s,root,{id:'R-ORDER001',name:'订单专员',groups:['积分与账务'],pages:['服务结算'],enabled:true});
 s=saveUser(s,root,{id:'A-ORDER01',name:'订单账号',phone:'19900008886',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:'R-ORDER001'});
 const user=activeUser(s,'A-ORDER01');
 assert.ok(canPage(user,'管理端','服务结算',s));
 assert.ok(canPage(user,'管理端','订单管理',s));
 assert.ok(!canPage(user,'管理端','商品管理',s));
 assert.equal(savePlatformService(s,user,[],{agentId:'',name:'越权草稿',description:'',category:'',inputRate:'',outputRate:''},false),s);
});

test('moving service settlement preserves old grants without granting account access',()=>{
 let s=seedStore();
 s=migrateAdminRolePages({...s,adminRoles:[{id:'R-LEGACY01',name:'旧结算员',groups:['资源运营管理'],pages:['服务结算'],enabled:true}]});
 const role=s.adminRoles[0];
 assert.deepEqual(role.groups,['积分与账务']);assert.deepEqual(role.pages,['服务结算']);
 s=saveUser(s,activeUser(s,'A001'),{id:'A-LEGACY01',name:'结算账号',phone:'19900008884',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:role.id});
 const user=activeUser(s,'A-LEGACY01');
 assert.ok(canPage(user,'管理端','服务结算',s));
 assert.ok(!canPage(user,'管理端','积分与账务',s));
 assert.ok(!canPage(user,'管理端','商品管理',s));
});

test('reconciliation-only users can open the account workspace without wallet access',()=>{
 let s=seedStore(),root=activeUser(s,'A001');
 s=saveAdminRole(s,root,{id:'R-RECON001',name:'核查员',groups:['积分与账务'],pages:['对账管理'],enabled:true});
 s=saveUser(s,root,{id:'A-RECON01',name:'核查账号',phone:'19900008883',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:'R-RECON001'});
 const user=activeUser(s,'A-RECON01');
 assert.ok(canPage(user,'管理端','积分与账务',s));
 assert.ok(!canPage(user,'管理端','服务结算',s));
});

test('retired local model page is removed without granting broader permissions',()=>{
 let s=seedStore();const root=activeUser(s,'A001'),model=s.models.find(m=>m.enabled);
 model.name='local-test';model.connection={kind:'ollama',endpoint:'http://localhost:8080'};
 assert.equal(saveAdminRole(s,root,{id:'R-LOCAL001',name:'本地配置员',groups:['模型管理'],pages:['本地模型'],enabled:true}),s);
 s=migrateAdminRolePages({...s,adminRoles:[...(s.adminRoles||[]),{id:'R-LOCAL001',name:'本地配置员',groups:['模型管理'],pages:['本地模型'],enabled:true}]});
 assert.deepEqual(s.adminRoles.find(r=>r.id==='R-LOCAL001').pages,[]);
 assert.deepEqual(s.adminRoles.find(r=>r.id==='R-LOCAL001').groups,[]);
 s=saveUser(s,root,{id:'A-LOCAL001',name:'本地账号',phone:'19900008885',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:'R-LOCAL001'});
 const local=activeUser(s,'A-LOCAL001'),config={...emptyRouting(),defaultModelId:model.id,localEndpoints:{[model.id]:'http://localhost:8080'}};
 assert.ok(!canPage(local,'管理端','模型管理',s));
 assert.equal(saveRouting(s,local,config),s);
 assert.equal(saveRouting(s,local,config,'本地模型'),s);
 assert.equal(saveRouting(s,root,config,'本地模型'),s);
 assert.equal(routingFor(s).defaultModelId,undefined);
 s=saveRouting(s,root,{...config,localEndpoints:{}});
 assert.equal(routingFor(s).defaultModelId,model.id);
 assert.equal(routingFor(s).localEndpoints[model.id],undefined);
});
