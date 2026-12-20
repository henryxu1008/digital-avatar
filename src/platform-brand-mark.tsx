import type {PlatformBrand} from './platform-brand';
import {getLanguage} from './i18n';

export function brandName(brand:PlatformBrand){return getLanguage()==='en'?brand.nameEn:brand.nameZh}
export function PlatformBrandMark({brand,className=''}:{brand:PlatformBrand;className?:string}){
 return <span className={'platform-brand-mark '+className} aria-hidden="true">
  {brand.logo?<img src={brand.logo} alt=""/>:<svg viewBox="0 0 32 32" fill="none"><path d="M16 4 28 16 16 28 4 16Z" stroke="currentColor" strokeWidth="2.2"/><path d="m16 10 6 6-6 6-6-6Z" fill="currentColor"/></svg>}
 </span>;
}
