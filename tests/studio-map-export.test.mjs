import test from 'node:test';
import assert from 'node:assert/strict';
import {mapMarkdown} from '../src/studio-map-export.ts';

const card=(heading,parent)=>({heading,parent,text:heading+'的正文',source:'教材.pdf',label:'第一节'});
const map=cards=>({kind:'思维导图',cards});

test('map Markdown exports full titles, body and citations in tree order without mutating saved cards',()=>{
 const long='完整的叶子标题'.repeat(15);
 const output=map([card('课程',null),card('理论',0),card('实践',0),{
  ...card(long,1),text:'第一行\r\n第二行',source:'补充资料',label:'第二节'
 }]);
 const saved=structuredClone(output);
 const md=mapMarkdown(output,'课程导图');
 assert.equal(md,[
  '# 课程导图','',
  '- 课程  ','  课程的正文  ','  来源：教材.pdf · 第一节',
  '  - 理论  ','    理论的正文  ','    来源：教材.pdf · 第一节',
  '    - '+long+'  ','      第一行  ','      第二行  ','      来源：补充资料 · 第二节',
  '  - 实践  ','    实践的正文  ','    来源：教材.pdf · 第一节',''
 ].join('\n'));
 assert.deepEqual(output,saved);
});

test('legacy flat cards and invalid parents remain independent items in their original order',()=>{
 for(const parents of [[undefined,undefined,undefined],[null,0,2],[null,2,0]]){
  const md=mapMarkdown(map(parents.map((parent,i)=>card('小节'+i,parent))),'历史导图');
  assert.deepEqual(md.split('\n').filter(line=>/^\s*- /u.test(line)),['- 小节0  ','- 小节1  ','- 小节2  ']);
 }
});

test('source text cannot add Markdown nodes, HTML, headings or fenced blocks',()=>{
 const output=map([{
  ...card('主题\r\n- 伪节点',null),
  text:'  - 嵌套\r\n# 新标题\r1. 例子\u2028+ 附加项\n![图片](file.png)\n<script>示例</script>\n\x60\x60\x60\n**重点**',
  source:'资料 & <目录>\n- 伪来源',label:'\t[章节](url)\u2029## 伪标题'
 }]);
 const md=mapMarkdown(output,'我的导图\n# 其他标题');
 assert.deepEqual(md.split('\n').map(s=>s.trimEnd()),[
  '# 我的导图 \\# 其他标题','',
  '- 主题 - 伪节点','  \\- 嵌套','  \\# 新标题','  1\\. 例子','  \\+ 附加项',
  '  \\!\\[图片\\](file.png)','  &lt;script&gt;示例&lt;/script&gt;','  \\\x60\\\x60\\\x60','  \\*\\*重点\\*\\*',
  '  来源：资料 &amp; &lt;目录&gt; - 伪来源 · \\[章节\\](url) \\#\\# 伪标题',''
 ]);
});
