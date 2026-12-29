import assert from 'node:assert/strict';
import test from 'node:test';
import {studioOutputFromPublication} from '../src/learning-artifacts.ts';
import {outlineText,slideCitations} from '../src/studio-outline.ts';
import {publicOutlineContent} from '../shared/studio-outline.mjs';
import {deck,locations,publish} from './studio-citation-fixture.mjs';

test('citations follow the bullets and deduplicate by file and location, including repeated topics',()=>{
 const output=deck();
 assert.deepEqual(slideCitations(output,0),[locations[0],locations[1],locations[2],locations[4]]);
 assert.deepEqual(slideCitations(output,2),[locations[1]]);
 assert.deepEqual(slideCitations(output,6),[locations[4],locations[1]]);
 const pages=outlineText(output).split('\n\n');
 assert.ok(pages[0].endsWith('来源：查询讲义.pdf · 连接；查询讲义.pdf · 排序；统计讲义.pdf · 统计；事务讲义.pdf · 回滚'));
 assert.ok(pages.at(-1).endsWith('来源：事务讲义.pdf · 回滚；查询讲义.pdf · 排序'));
 assert.doesNotMatch(outlineText(output,true),/来源：/);
});

test('public V1 snapshots retain the locations without quoting or publishing private structure',()=>{
 const output=deck(),before=structuredClone(output);
 const raw=publish(output),view=studioOutputFromPublication(raw);
 assert.equal(publicOutlineContent(raw,output.kind),raw);
 assert.doesNotMatch(raw,/教师核对原文|K[1-5]|D[1-5]|evidence|bulletTopics|outline|slides/);
 assert.deepEqual(output,before);
 assert.equal(view.cards[1].source,locations[0].source);
 assert.equal(view.cards[1].label,locations[0].label);
 assert.equal(outlineText(view),outlineText(output));
});

test('legacy or stale projections fall back to the current location',()=>{
 const output=deck(),legacy={kind:output.kind,cards:[output.cards[0]]};
 assert.deepEqual(slideCitations(legacy,0),[locations[0]]);
 assert.deepEqual(slideCitations(legacy,8),[]);
 assert.equal(studioOutputFromPublication(publish(legacy)).cards[0].label,locations[0].label);
 for(const edit of [
  o=>{delete o.slides[0].bulletTopics},o=>{o.slides[0].bulletTopics.pop()},
  o=>{o.slides[0].bulletTopics[1]='K9'},o=>{o.cards[2].text='已修改的内容'},
  o=>{o.slides[0].bulletTopics.reverse()}
 ]){
  const changed=structuredClone(output);
  edit(changed);
  assert.deepEqual(slideCitations(changed,0),[locations[0]]);
 }
});
