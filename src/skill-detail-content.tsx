import {useState} from 'react';
import type {StudentSkill} from './student-skills';
import {makeSkillPackage,packageFileContent} from './skill-package';
import {FileCode2,Info} from 'lucide-react';

const types={string:'文本',number:'数字',boolean:'布尔值'};
export function SkillDetailConfig({skill,availability,legacyLabel,targetName}:{skill:StudentSkill;availability:string;legacyLabel:string;targetName?:string}){
 const legacy=!['prompt','builtin'].includes(skill.kind);
 return <div className="skill-detail-config">
  <div className="skill-detail-meta"><span>{legacyLabel}</span><span>{skill.kind==='builtin'?'平台提供':'本人创建'}</span><span>{availability}</span></div>
  <section><h3>用途说明</h3><p>{skill.description||'尚未填写用途说明'}</p></section>
  {legacy&&<p className="skill-detail-note"><Info size={16}/>历史类型仅支持保存配置和输入校验，暂不能用于服务会话。</p>}
  {<section><h3>{skill.kind==='prompt'||skill.kind==='builtin'?'执行指令':'执行配置'}</h3>
   {skill.kind==='script'&&<p>执行环境 · {skill.backend||'Python（默认）'}</p>}
   <div className="skill-detail-instruction">{skill.kind==='agent'?targetName||'目标分身已失效':skill.config||'尚未配置'}</div>
  </section>}
  <details className="skill-detail-advanced"><summary>输入与输出配置 <small>可选设置</small></summary>
   <h4>输入参数</h4>{skill.fields.length?<div className="skill-detail-fields">{skill.fields.map((f,i)=><div key={i}><strong>{f.name}</strong><span>{types[f.type]} · {f.required?'必填':'选填'}</span></div>)}</div>:<p>无预定义输入参数</p>}
   <h4>输出结构</h4><pre>{skill.outputSchema||'未配置'}</pre><small>结构仅作说明，不强制约束模型回复。</small>
  </details>
  {skill.kind==='prompt'&&<p className="skill-detail-note"><Info size={16}/>服务会话使用送审时的指令版本，修改后需重新提交服务审核。</p>}
 </div>;
}
export function SkillDetailPackage({skill}:{skill:StudentSkill}){
 const pkg=skill.skillPackage||makeSkillPackage(skill.name,skill.description,skill.config);
 const [path,setPath]=useState('SKILL.md');
 const file=pkg.files.find(f=>f.path===path)||pkg.files[0];
 return <div className="skill-detail-package"><p className="muted">查看技能包文件。SKILL.md 与技能配置同步。</p>
  <div className="skill-detail-package-grid"><nav aria-label="技能包文件">{pkg.files.map(f=><button key={f.path} aria-pressed={file?.path===f.path} onClick={()=>setPath(f.path)}><FileCode2 size={15}/>{f.path}</button>)}</nav>
  <div className="skill-detail-file"><strong>{file?.path}</strong>{file?.encoding==='utf8'?<pre>{packageFileContent(file)}</pre>:<p>二进制附件已保留，无法在此预览。</p>}</div></div>
 </div>;
}
