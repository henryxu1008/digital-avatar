import type {ReactNode} from 'react';
import {VisitorGlobe} from './visitor-globe';
import type {PlatformBrand} from './platform-brand';
import {brandName,PlatformBrandMark} from './platform-brand-mark';
import {useLanguage} from './i18n';
import './visitor-auth-layout.css';

export function VisitorAuthLayout({children,brand}:{children:ReactNode;brand:PlatformBrand}){
 const language=useLanguage();
 return <div className="visitor-auth-layout">
  <section className="visitor-auth-intro">
   <div className="visitor-auth-intro-copy"><span className="visitor-auth-eyebrow"><PlatformBrandMark brand={brand}/>{brandName(brand)}</span>
    <h1>{language==='en'?'Explore AI learning partners':'探索 AI 学习伙伴'}</h1><p>{language==='en'?'Browse public resources, start conversations and view service records and learning works.':'浏览公开资源，开启对话，随时查看服务记录与学习作品。'}</p>
   </div>
   <div className="visitor-globe-scene"><VisitorGlobe/></div>
  </section>
  <div className="visitor-auth-form-side">{children}</div>
 </div>;
}
