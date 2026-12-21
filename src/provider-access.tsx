import {useEffect,useState} from 'react'
import type {Provider} from './provider-catalog'
import {configureProvider,refreshProviders} from './provider-catalog'
import {unseal} from './provider-storage'

export function useProviderAccess(owner:string){
 const [,redraw]=useState(0)
 const refresh=()=>redraw(n=>n+1)
 useEffect(()=>{
  if(!owner)return
  const c=new AbortController()
  refreshProviders(owner,c.signal).then(()=>{if(!c.signal.aborted)refresh()})
  return ()=>c.abort()
 },[owner])
 return refresh
}

export function UnlockProvider({owner,p,done}:{owner:string;p:Provider;done:()=>void}){
 const [password,set]=useState(''),[error,report]=useState(''),[busy,wait]=useState(false)
 useEffect(()=>{set('');report('')},[owner,p])
 async function unlock(){
  wait(true)
  try{
   const data=await unseal(owner,p,password)
   configureProvider(owner,p,data.key,data.workspace)
   set('');done()
  }catch(e){report(e instanceof Error?e.message:'解锁失败')}finally{wait(false)}
 }
 return <div className="provider-unlock">
  <input type="password" autoComplete="off" aria-label="解锁口令" placeholder={'解锁 '+p.name} value={password} onChange={e=>set(e.target.value)}/>
  <button type="button" disabled={busy||!password} onClick={unlock}>解锁密钥</button>
  {error&&<small role="alert">{error}</small>}
 </div>
}
