import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {uiLanguagePlugin} from '../ui-language-plugin.mjs';
import {formatLocalized} from '../src/localized-messages.ts';

test('presentation strings translate while option values and application identifiers stay stable',()=>{
 const source='<select value="启用" aria-label="选择模型"><option>启用</option><option value="停用">停用</option></select>';
 const result=uiLanguagePlugin().transform(source,'/src/example.tsx').code;
 assert.match(result,/value="启用"/);
 assert.match(result,/value=\{"启用"\}/);
 assert.match(result,/value="停用"/);
 assert.match(result,/aria-label=\{__uiTranslate\("选择模型"\)\}/);
 assert.match(result,/__uiTranslate\("停用"\)/);
});

test('conditional labels and confirmation messages are localized without changing conditions',()=>{
 const source='<button onClick={()=>window.confirm("确认删除")} title={ready?"已启用":"已停用"}>{ready?"已启用":"已停用"}</button>';
 const result=uiLanguagePlugin().transform(source,'/src/example.tsx').code;
 assert.match(result,/window\.confirm\(__uiTranslate\("确认删除"\)\)/);
 assert.match(result,/ready\?__uiTranslate\("已启用"\):__uiTranslate\("已停用"\)/);
});

test('code samples and non-UI values are preserved',()=>{
 const source='const status="启用"; const view=<pre>示例代码</pre>;';
 assert.equal(uiLanguagePlugin().transform(source,'/src/example.tsx'),undefined);
});

test('localized messages substitute values in both languages',()=>{
 assert.equal(formatLocalized('en','routingAdded',{count:3}),'Added 3 users. Save the configuration to apply.');
 assert.equal(formatLocalized('zh','routingAdded',{count:3}),'已添加 3 人，保存配置后生效。');
 assert.throws(()=>formatLocalized('en','missing',{}));
});


test('upstream 149 selected official avatar and model headers, duplicate notices and server conflict labels translate in the real runtime',async()=>{
 const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});
 try{
  const {setLanguage,translate,formatMessage}=await server.ssrLoadModule('/src/i18n.ts');
  const {KnowledgeFileError}=await server.ssrLoadModule('/src/knowledge-visuals.tsx');
  const reason='当前知识库已有此原件，无需重复添加。';
  const row=()=>renderToStaticMarkup(createElement('span',null,'同名原件.pdf',createElement(KnowledgeFileError,{reason})));
  const entries=[
   ['当前选中的官方分身。','The currently selected official avatar.'],
   ['此官方分身的正式访客互动记忆尚未开放，不展示全校或其他分身的记忆数据。','Formal visitor interaction memory is not yet available for this official avatar. School-wide or other avatar memory data is not displayed.'],
   ['返回商品管理','Back to product management'],
   ['当前知识库已有此原件，无需重复添加。','This knowledge base already contains the original file. There is no need to add it again.'],
   ['管理模型接入、服务配置与模型目录。','Manage model integrations, service configuration, and the model catalog.'],
   ['配置模型分配、备用切换、调用限制与服务并发。','Configure model assignments, failover, call limits, and service concurrency.']
  ];
  setLanguage('en');
  for(const [zh,en] of entries)assert.equal(translate(zh),en);
  assert.equal(formatMessage('knowledgeDuplicateFiles',{count:3}),'Skipped 3 files with identical original contents');
  assert.match(row(),/同名原件\.pdf<small role="alert"[^>]*>This knowledge base already contains the original file\. There is no need to add it again\.<\/small>/);
  setLanguage('zh');
  for(const [zh] of entries)assert.equal(translate(zh),zh);
  assert.equal(formatMessage('knowledgeDuplicateFiles',{count:3}),'已跳过 3 份原件相同的文件');
  assert.match(row(),/同名原件\.pdf<small role="alert"[^>]*>当前知识库已有此原件，无需重复添加。<\/small>/);
 }finally{await server.close()}
});
