import type {ReactNode,KeyboardEvent} from 'react';
import './model-config-layout.css';

export const configSections=[
 {id:'basic',label:'基本信息',description:'填写便于识别的供应商和模型标识。'},
 {id:'connection',label:'接口接入',description:'选择服务所在位置，填写对应的接口协议和地址。'},
 {id:'capabilities',label:'模型能力',description:'按服务实际支持的用途和输入输出类型选择。'},
 {id:'pricing',label:'积分与成本',description:'设置商品使用的积分费率，或填写供应商成本。'},
 {id:'calculator',label:'积分计算器',description:'根据外部报价或本地运行成本计算建议费率。'}
] as const;
export type ConfigSection=typeof configSections[number]['id'];

export function ModelConfigTabs({active,onChange,managed=false}:{managed?:boolean;active:ConfigSection;onChange:(id:ConfigSection)=>void}){
 const tabs=managed?configSections.filter(s=>s.id!=='connection'&&s.id!=='calculator'):configSections;
 function navigate(e:KeyboardEvent<HTMLButtonElement>,index:number){
  let next=index;
  if(e.key==='ArrowDown'||e.key==='ArrowRight')next=(index+1)%tabs.length;
  else if(e.key==='ArrowUp'||e.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;
  else if(e.key==='Home')next=0;
  else if(e.key==='End')next=tabs.length-1;
  else return;
  e.preventDefault();onChange(tabs[next].id);
  document.getElementById('model-tab-'+tabs[next].id)?.focus();
 }
 return <nav className="model-config-nav" aria-label="模型配置分区">
  <span className="model-config-nav-caption">配置分区</span>
  <div role="tablist" aria-label="模型配置分区" aria-orientation={managed?"horizontal":"vertical"}>
   {tabs.map((section,index)=><button key={section.id} id={'model-tab-'+section.id} type="button" role="tab"
    aria-selected={active===section.id} aria-controls={'model-panel-'+section.id} tabIndex={active===section.id?0:-1}
    onKeyDown={e=>navigate(e,index)} onClick={()=>onChange(section.id)}>
    <span className="model-config-tab-number" aria-hidden="true">{String(index+1).padStart(2,'0')}</span>{managed&&section.id==='pricing'?'计费设置':section.label}
   </button>)}
  </div>
  <p>保存后可在模型目录点击「测试」。外部调用可能产生费用。</p>
 </nav>;
}
export function ModelConfigPanel({id,active,children}:{id:ConfigSection;active:ConfigSection;children:ReactNode}){
 const section=configSections.find(s=>s.id===id)!;
 return <div className="model-config-panel" id={'model-panel-'+id} role="tabpanel" aria-labelledby={'model-tab-'+id} hidden={active!==id} tabIndex={0}>
  <div className="model-config-panel-heading"><h3>{section.label}</h3><p>{section.description}</p></div>
  <div className="model-config-fields">{children}</div>
 </div>;
}
export function ConfigHelp({children}:{children:ReactNode}){
 return <p className="model-config-help">{children}</p>;
}
