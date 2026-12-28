import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
import {uiLanguagePlugin} from '../ui-language-plugin.mjs';

const read=f=>fs.readFileSync(f,'utf8');
const keys=new Set();
for(const [file,name] of [['src/i18n.ts','entries'],['src/ui-translations.ts','extraTranslations'],['src/routing-translations.ts','routingTranslations']]){
 const match=read(file).match(new RegExp(name+'=\x60([\\s\\S]*?)\x60'));
 if(!match)throw Error('Missing dictionary '+name);
 for(const line of match[1].split(/\r?\n/)){const split=line.indexOf('|');if(split>=0)keys.add(line.slice(0,split).trim())}
}
for(const key of ['资源广场管理','知识库管理','工单中心','智能服务','服务管理','平台服务','师生服务','课程专属服务','智能服务与订单','服务对话','服务会话','服务收益','服务对话轮次','前往智能服务','暂无已发布服务','服务详情','服务名称','课程服务','课程与服务'])keys.add(key);
const plugin=uiLanguagePlugin(),missing={};
for(const file of fs.readdirSync('src').filter(f=>f.endsWith('.tsx')).sort()){
 const source=read('src/'+file),result=plugin.transform(source,'/src/'+file);
 const code=result?.code||source,tree=ts.createSourceFile(file,code,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),values=new Set();
 function walk(n){
  if(ts.isCallExpression(n)&&['__uiTranslate','tr','translate'].includes(n.expression.getText(tree))&&n.arguments.length&&ts.isStringLiteral(n.arguments[0])){
   const value=n.arguments[0].text;if(/[\u3400-\u9fff]/.test(value)&&!keys.has(value.trim()))values.add(value.trim());
  }
  ts.forEachChild(n,walk);
 }
 walk(tree);if(values.size)missing[file]=[...values].sort();
}
const baselineFile=path.join('tests','localization-baseline.json');
const fingerprint=value=>createHash('sha256').update(value).digest('hex').slice(0,16);
if(process.argv.includes('--report')){console.log(JSON.stringify(missing,null,2));process.exit(0)}
if(process.argv.includes('--initialize-baseline')){
 const hashes=Object.fromEntries(Object.entries(missing).map(([file,values])=>[file,values.map(fingerprint)]));
 fs.writeFileSync(baselineFile,JSON.stringify(hashes,null,2)+'\n');process.exit(0);
}
const baseline=JSON.parse(read(baselineFile)),regressions=[];
const changed=process.argv.includes('--changed')?new Set(execFileSync('git',['diff','--name-only','HEAD^1','HEAD'],{encoding:'utf8'}).split('\n').map(x=>x.trim())):null;
const strictFiles=new Set(['personality-sync-ui.tsx','model-routing-panel.tsx','routing-tabs.tsx','smart-routing-editor.tsx','capability-route-editor.tsx','routing-user-editor.tsx']);
for(const [file,values] of Object.entries(missing))for(const value of values){
 if(changed&&!changed.has('src/'+file)&&!strictFiles.has(file))continue;
 if(strictFiles.has(file)||!baseline[file]?.includes(fingerprint(value)))regressions.push(file+': '+value);
}
if(regressions.length){console.error('New untranslated interface strings:\n'+regressions.join('\n'));process.exitCode=1}
else console.log('Localization audit passed. Existing translation debt: '+Object.values(missing).reduce((n,a)=>n+a.length,0)+' strings across '+Object.keys(missing).length+' files.');
