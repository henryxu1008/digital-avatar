import {relativePath} from './app-paths.ts';
import {schoolSession} from './school-session.ts';

// Resolve once, before loading either application's storage or translations.
export function teachingMode(configured:string|undefined,path:string|null,search:string,school=false){
 const requested=new URLSearchParams(search).get('teaching');
 if(configured==='remote'||requested==='remote'||path==='/teaching'||path?.startsWith('/teaching/'))return 'remote';
 if(school||configured==='campus'||requested==='campus')return 'campus';
 return 'demo';
}

export const mode=typeof window==='undefined'?'demo':
 teachingMode(import.meta.env?.VITE_TEACHING_MODE,relativePath(window.location.pathname),window.location.search,!!schoolSession);
