import type {ReactNode,RefObject} from 'react';
import {useEffect,useRef} from 'react';
import {translate as tr} from './i18n';
import {personalityFields} from './personality-fields';
import {AvatarImageField} from './avatar-image-field';
import type {AvatarPersonality} from './avatar-personality';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './official-management.css';
import './avatar-editor-fields.css';

/** Shared frame for platform and personal avatar creation. */
export function AvatarEditorFrame({title,subtitle,label,steps,active,onStep,onClose,locked,bodyRef,children,footer}:{
 title:string;subtitle:string;label:string;steps:readonly {name:string;description:string}[];
 active:number;onStep:(index:number)=>void;onClose:()=>void;locked?:boolean;
 bodyRef?:RefObject<HTMLDivElement|null>;children:ReactNode;footer:ReactNode;
}){
 const dialog=useDialogKeyboard(true,onClose);
 const navigation=useRef<HTMLElement>(null),body=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const nav=navigation.current,selected=nav?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if(nav&&selected){
   const n=nav.getBoundingClientRect(),s=selected.getBoundingClientRect();
   if(s.left<n.left)nav.scrollLeft-=n.left-s.left;
   else if(s.right>n.right)nav.scrollLeft+=s.right-n.right;
  }
  if(body.current)body.current.scrollTop=0;
 },[active]);
 return <div className="overlay" onClick={onClose}><div ref={dialog} className="modal official-dialog avatar-editor-dialog" role="dialog" aria-modal="true" aria-label={label} onClick={e=>e.stopPropagation()}>
  <div className="official-dialog-head"><div><h2>{title}</h2><p>{subtitle}</p></div><button className="official-close" type="button" aria-label="关闭" disabled={locked} onClick={onClose}>×</button></div>
  <div className="official-dialog-layout">
   <nav ref={navigation} className="official-tabs" aria-label="分身配置分区">{steps.map((step,i)=><button key={step.name} type="button" aria-label={step.name} disabled={locked} aria-pressed={active===i} className={active===i?'active':''} onClick={()=>onStep(i)}><span className="official-step" aria-hidden="true">{String(i+1).padStart(2,'0')}</span><span><b>{step.name}</b><small>{step.description}</small></span></button>)}</nav>
   <div className="official-dialog-body" ref={node=>{body.current=node;if(bodyRef)bodyRef.current=node}}><div className="official-section-head"><h3>{steps[active].name}</h3><p>{steps[active].description}</p></div>{children}</div>
  </div>
  <div className="official-dialog-foot">{footer}</div>
 </div></div>;
}

export function AvatarIdentityFields({name,intro,image,introLabel='分身简介',introRequired=false,nameLimit=60,introLimit=300,onChange,onImage,onBusy}:{
 name:string;intro:string;image?:string;introLabel?:string;introRequired?:boolean;nameLimit?:number;introLimit?:number;
 onChange:(value:{name:string;intro:string})=>void;onImage:(image?:string)=>void;onBusy:(busy:boolean)=>void;
}){
 return <div className="official-basic-grid"><div>
  <label className="field">分身名称<input data-dialog-initial-focus aria-required="true" maxLength={nameLimit} value={name} placeholder="例如：公共经济学学习助手" onChange={e=>onChange({name:e.target.value,intro})}/></label>
  <label className="field">{introLabel}<textarea aria-required={introRequired} maxLength={introLimit} value={intro} placeholder="简要说明分身的用途和特点" onChange={e=>onChange({name,intro:e.target.value})}/></label>
 </div><div className="official-image-field"><AvatarImageField image={image} name={name} onImage={onImage} onBusy={onBusy}/></div></div>;
}

export function AvatarPersonalityFields({value,onChange}:{value:AvatarPersonality;onChange:(value:AvatarPersonality)=>void}){
 return <div className="official-personality-grid">{personalityFields.map(f=><label className="field avatar-soul-field" key={f.key}>
  <strong>{tr(f.label)}</strong><small className="muted">{tr(f.desc)}</small>
  <textarea aria-label={tr(f.label)} aria-required="true" placeholder={tr(f.placeholder)} maxLength={1000} value={value[f.key]} onChange={e=>onChange({...value,[f.key]:e.target.value})}/>
  <small className="avatar-count">{value[f.key].length}/1000</small>
 </label>)}</div>;
}
