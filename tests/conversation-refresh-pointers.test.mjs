import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readPointer,recoveryScope,rememberPointer,forgetPointer,dismissPointer} from '../src/recovery-pointer.ts';

test('a tab remembers only an opaque request ID within the exact actor, role, issuer, room and service',()=>{
 const cache=new Map();Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
  setItem:(k,v)=>cache.set(k,v),getItem:k=>cache.get(k)??null,removeItem:k=>cache.delete(k)}});
 const parts=['market','school-A','学生端','a','p:1','room'],key=recoveryScope(...parts),id=randomUUID(),next=randomUUID();
 rememberPointer(key,id);assert.equal(readPointer(key),id);
 assert.deepEqual(Object.keys(JSON.parse(cache.get(key))).sort(),['id','time']);
 for(const i of [0,1,2,3,4,5]){
  const changed=[...parts];changed[i]='different';
  assert.equal(readPointer(recoveryScope(...changed)),undefined);
 }
 rememberPointer(key,next);forgetPointer(key,id);assert.equal(readPointer(key),next);
 rememberPointer(key,'untrusted text');assert.equal(readPointer(key),next);
 assert.equal(readPointer(key,Date.now()+25*60*60*1000),undefined);
 cache.set(key,'{}');assert.equal(readPointer(key),undefined);
 cache.set(key,'invalid');assert.equal(readPointer(key),undefined);
 rememberPointer(key,id);forgetPointer(key,id);assert.equal(readPointer(key),undefined);
 rememberPointer(key,id);dismissPointer(key);assert.equal(readPointer(key),undefined);
 delete globalThis.sessionStorage;assert.doesNotThrow(()=>rememberPointer(key,id));assert.equal(readPointer(key),undefined);
});
