import test from 'node:test';
import assert from 'node:assert/strict';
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

