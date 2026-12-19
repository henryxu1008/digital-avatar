import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {STORE_KEY} from '../src/identity.ts';
import {validStoredData,inspectLocalStorage,persistStore} from '../src/local-persistence.ts';

test('invalid or inaccessible storage is detected and write failures are contained',()=>{
 const store=seedStore();assert.equal(validStoredData(JSON.stringify(store)),true);
 assert.equal(validStoredData('{broken'),false);assert.equal(validStoredData('{"users":[],"classes":[],"personal":{}}'),false);
 assert.equal(inspectLocalStorage({getItem:()=>'{broken'}),'invalid');
 assert.equal(inspectLocalStorage({getItem:()=>{throw Error('blocked')}}),'unavailable');
 let key;assert.equal(persistStore({setItem:(k)=>{key=k}},store),true);assert.equal(key,STORE_KEY);
 assert.equal(persistStore({setItem:()=>{throw Error('quota')}},store),false);
});
