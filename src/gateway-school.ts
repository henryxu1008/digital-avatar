import {useCallback,useEffect,useRef,useState} from 'react'
import {z} from 'zod'
import type {Me} from '../shared/teaching-api.ts'
import type {Snapshot} from './gateway-applications.tsx'
import {marketRequest,MarketError} from './service-market-client.ts'

// Only allow non-secret grant metadata into the existing management controls.
// One application is one payer's grant for a single reviewed product version.
const receipt=z.object({
 ref:z.uuid(),requestId:z.uuid(),name:z.string(),id:z.string(),version:z.int().positive(),
 used:z.int().nonnegative(),limit:z.int().positive(),expires:z.number(),revoked:z.number().nullable(),suffix:z.string().max(4)
})
const listing=z.object({grants:z.array(receipt.extend({buyer:z.string()}))})
const empty=():Snapshot=>({school:true,applications:[],tokens:[],logs:[],agents:[]})
export function grantSnapshot(data:unknown):Snapshot{
 const {grants}=listing.parse(data)
 return {...empty(),applications:grants.map(g=>({
  id:g.ref,name:g.name+' · '+g.id+' v'+g.version,owner:g.buyer,orgId:'',daily:g.limit,limit:g.limit,
  scopes:['products:invoke'],skills:[],agentIds:[],enabled:g.revoked===null&&g.expires>Date.now(),used:g.used
 })),tokens:grants.map(g=>({id:g.ref,appId:g.ref,name:g.name,suffix:g.suffix,revoked:g.revoked!==null,expiresAt:g.expires}))}
}

export async function manageSchoolGrant(actorId:string,path:string,method?:string,data?:unknown,credential?:string){
 if(method!=='POST'||credential)throw Error('不支持该授权操作。')
 const revoke=path.match(/^\/admin\/tokens\/([\da-f-]+)\/revoke$/i)
 const ref=revoke?z.uuid().parse(revoke[1]):z.object({ref:z.uuid()}).parse(data).ref
 if(!revoke&&path!=='/api/market')throw Error('不支持该授权操作。')
 const lookup=async()=>{
  const result=await marketRequest({actorId,action:'open-admin-usage',ref})
  return z.object({grant:receipt.extend({ref:z.literal(ref)})}).parse(result)
 }
 if(!revoke){
  const body=await lookup()
  return {body,trace:body.grant.requestId,code:200}
 }
 try{
  const result=await marketRequest({actorId,action:'open-admin-revoke',ref})
  z.object({ref:z.literal(ref),revoked:z.literal(true)}).parse(result)
 }catch(error){
  if(error instanceof MarketError&&error.status<500)throw error
  // A lost ACK is not permission to retry the write or reissue the key.
  if((await lookup()).grant.revoked===null)throw error
 }
 return {body:{ref,revoked:true},trace:ref,code:200}
}

export function useSchoolGrants(me?:Me){
 const actorId=me?.role==='管理端'&&me.permissions?.includes('open:manage')?me.userId:''
 const [state,setState]=useState(empty)
 const current=useRef<AbortController|null>(null)
 const refresh=useCallback(async()=>{
  current.current?.abort()
  if(!actorId)return
  const controller=new AbortController()
  current.current=controller
  try{
   const result=await marketRequest({actorId,action:'open-admin-list'},'/api/market',controller.signal)
   if(!controller.signal.aborted)setState(grantSnapshot(result))
  }catch(error){
   if(controller.signal.aborted)return
   setState({...empty(),notice:'无法核对授权，请联网后刷新。'})
   if(error instanceof MarketError&&error.status===403)window.dispatchEvent(new Event('school-refresh'))
  }
 },[actorId,me?.school])
 useEffect(()=>{
  setState(empty())
  if(!actorId)return
  void refresh()
  const events=['online','focus','pageshow']
  for(const event of events)window.addEventListener(event,refresh)
  const timer=setInterval(()=>{if(!document.hidden)void refresh()},30000)
  return ()=>{
   current.current?.abort()
   clearInterval(timer)
   for(const event of events)window.removeEventListener(event,refresh)
  }
 },[actorId,refresh])
 async function request(path:string,method?:string,data?:unknown,credential?:string){
  if(!actorId)throw Error('缺少开放平台管理权限。')
  try{return await manageSchoolGrant(actorId,path,method,data,credential)}
  catch(error){
   // A lost response may already have committed. Read back this grant, never issue a replacement.
   await refresh()
   if(error instanceof MarketError&&error.status<500)throw error
   throw Error('请求结果待核对，请联网后查看原授权状态。')
  }
 }
 return {state,refresh,request,allowed:!!actorId}
}
