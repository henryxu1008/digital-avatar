import {useId} from 'react';
import {translate} from './i18n';
import type {contactKind} from './visitor-verification';

export type VisitorContactKind=NonNullable<ReturnType<typeof contactKind>>;
export function VisitorContactChoice({kind,value,onKindChange,onChange,disabled=false}:{kind:VisitorContactKind;value:string;onKindChange:(kind:VisitorContactKind)=>void;onChange:(value:string)=>void;disabled?:boolean}){
 const group=useId();
 function select(next:VisitorContactKind){if(next!==kind){onKindChange(next);onChange('')}}
 return <fieldset className="visitor-contact-choice" disabled={disabled}>
  <legend>{translate('联系方式')} <small>{translate('任选一种')}</small></legend>
  {(['sms','email'] as const).map(option=><div className={'visitor-contact-row '+(kind===option?'active':'')} key={option}>
   <label><input type="radio" name={group} checked={kind===option} onChange={()=>select(option)}/>{translate(option==='sms'?'手机号':'邮箱')}</label>
   <input type={option==='sms'?'tel':'email'} inputMode={option==='sms'?'tel':'email'} autoComplete={option==='sms'?'tel':'email'}
    aria-label={translate(option==='sms'?'输入手机号':'输入邮箱')} placeholder={translate(option==='sms'?'输入手机号':'输入邮箱')}
    disabled={kind!==option} required={kind===option} value={kind===option?value:''} onChange={e=>onChange(e.target.value)}/>
  </div>)}
 </fieldset>;
}
