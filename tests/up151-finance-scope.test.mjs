import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {migrateVisitorAccounts,pruneRetiredDemoAccounts} from '../src/demo-account-cleanup.ts';
import {demoVisitorCredential} from '../src/visitor-auth.ts';

test('demo migrations do not seed, remove or rewrite identities or balances from a school projection',()=>{
 const visitors=[{id:'V001',credential:undefined,points:15,ledger:[{orderId:'opening:V001',amount:15,time:'2026-10-01T00:00:00Z'}]},{id:'V002',points:9,ledger:[]}];
 const school=Object.freeze({school:{school:'campus-x'},users:[{id:'S002'}],visitorAccounts:visitors});
 assert.equal(migrateVisitorAccounts(school),visitors);
 assert.equal(pruneRetiredDemoAccounts(school),school);
 assert.deepEqual(migrateVisitorAccounts({school:school.school}),[]);
 assert.equal(visitors[0].credential,undefined);
});

test('production visitor migration never creates the development credential; keep other local accounts and receipts',async()=>{
 // Build the actual module with production Vite flags rather than changing the migration's public API for this test.
 const {build}=await import('vite');
 const result=await build({configFile:false,mode:'production',logLevel:'silent',
  build:{lib:{entry:'src/demo-account-cleanup.ts',formats:['es']},write:false,minify:false}});
 const chunk=[result].flat().flatMap(x=>x.output).find(x=>x.type==='chunk'&&x.isEntry);
 const {migrateVisitorAccounts:migrate}=await import('data:text/javascript;base64,'+Buffer.from(chunk.code).toString('base64'));
 assert.deepEqual(migrate({visitorAccounts:[]}),[]);
 const customer={id:'V001',name:'注册访客',credential:{...demoVisitorCredential,email:'visitor@example.com'},points:9,ledger:[]};
 assert.deepEqual(migrate({visitorAccounts:[customer]}),[customer]);
 const noCredential={...customer,credential:undefined};
 assert.deepEqual(migrate({visitorAccounts:[noCredential]}),[noCredential]);
 assert.deepEqual(migrate({visitorAccounts:[{...customer,credential:demoVisitorCredential}]}),[]);
});

test('unbundled verification uses a real verification endpoint unless Vite explicitly marked development',async()=>{
 const {verificationIsDemo,sendVisitorCode,checkVisitorCode}=await import('../src/visitor-verification.ts');
 assert.equal(verificationIsDemo,false);
 const requests=[],original=globalThis.fetch;globalThis.fetch=async(path,init)=>{
  requests.push([path,JSON.parse(init.body).action]);return Response.json({verified:false});
 };
 try{
  const challenge=await sendVisitorCode('student@example.com');
  assert.equal(challenge.demoCode,undefined);
  await assert.rejects(()=>checkVisitorCode(challenge,challenge.contact,'123456'));
  assert.deepEqual(requests,[['/api/verification','send'],['/api/verification','check']]);
 }finally{globalThis.fetch=original;}
});

test('an ordinary Node/server import cannot provision the demo visitor',()=>{
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const run=mode=>execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
  "import {migrateVisitorAccounts as migrate} from './src/demo-account-cleanup.ts';process.stdout.write(JSON.stringify(migrate({visitorAccounts:[]})));"],
  {env:{...env,NODE_ENV:mode},encoding:'utf8'});
 for(const mode of ['production',''])assert.equal(run(mode),'[]');
});
