import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceLabel} from '../src/service-terminology.ts';
import {canonicalPage,routeHash,parseRoute} from '../src/navigation.ts';

test('service names preserve stable routes and historical links',()=>{
 assert.equal(serviceLabel('技能商品'),'智能服务');
 assert.equal(serviceLabel('商品管理'),'服务管理');
 assert.equal(serviceLabel('资源商品'),'智能服务');
 assert.equal(serviceLabel('用户自定义商品名称'),'用户自定义商品名称');
 assert.equal(canonicalPage('教师端','智能服务'),'技能商品');
 assert.equal(canonicalPage('管理端','服务管理'),'商品管理');
 assert.equal(parseRoute(routeHash('教师端','智能服务')).page,'技能商品');
 assert.equal(parseRoute('#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理')).page,'商品管理');
});
