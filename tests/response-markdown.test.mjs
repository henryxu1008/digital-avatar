import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

test('assistant Markdown renders readable blocks and escapes unsafe content',async()=>{
 const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true},appType:'custom'});
 try{
  const {ModelTestResponse}=await server.ssrLoadModule('/src/model-test-response.tsx');
  const html=renderToStaticMarkup(createElement(ModelTestResponse,{text:
   '你好！ **管理学** 是一门学科。\n\n### 1. 核心定义\n\n* **计划**：设定目标\n* **组织**：分配资源\n\n1. 分析\n2. 执行\n\n<script>alert(1)</script> [危险](javascript:alert)\n\n| 项目 | 数量 |\n| --- | --- |\n| 课程 | 3 |'}));
  assert.match(html,/<strong>管理学<\/strong>/);
  assert.match(html,/<h4[^>]*>1. 核心定义<\/h4>/);
  assert.match(html,/<ul><li>/);assert.match(html,/<ol[^>]*><li>/);
  assert.match(html,/<table>/);assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/href="javascript:/);
 }finally{await server.close()}
});
