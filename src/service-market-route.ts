import {relativePath} from './app-paths.ts';

export const marketEnabled=typeof document!=='undefined'&&!!document.querySelector?.('meta[name="service-market"][content="enabled"]');
export type Share={id:string;version:number};

// Never hand a versioned link to the local demo even during a rollback.
// Conversely, unversioned legacy snapshots cannot authorize a new service.
export function marketRoute({pathname,hash,search}:Location):{enabled:boolean;expired?:boolean;share?:Share}{
 const query=new URLSearchParams(search);
 if(query.has('service')){
  const id=query.get('service')!,version=Number(query.get('version'));
  if(/^[a-z0-9-]{1,48}$/.test(id)&&Number.isSafeInteger(version)&&version>0)return {enabled:true,share:{id,version}};
  return {enabled:true,expired:true};
 }
 const path=hash.startsWith('#/')?hash.slice(1):relativePath(pathname)??'';
 if(marketEnabled&&/^\/(?:service|avatar)\//.test(path))return {enabled:true,expired:true};
 return {enabled:marketEnabled&&(/^\/visitor(?:\/|$)/.test(path)||query.has('market'))};
}
