import {useState} from 'react'
import type {ComponentProps} from 'react'
import {FlaskConical,Server} from 'lucide-react'
import {Sandbox,pages} from './open-sandbox'
import {OpenPlatformPanel} from './open-platform-panel'
import {useSchoolGrants} from './gateway-school'
import {GatewayApplications} from './gateway-applications'
import {GatewayClientPanel} from './gateway-client-panel'
import {canManageAdminPage} from './admin-roles'
import {platformSkills} from './platform-skills'
import {isFull} from './identity'
import {SchoolOpenEvidence} from './school-open-evidence'

type Props=Omit<ComponentProps<typeof OpenPlatformPanel>,'page'>&{page:string;go:(page:string)=>void}
export function OpenConsole({store,user,setStore,page,go}:Props){
 const [mode,set]=useState('本地验证环境')
 const legacy=page===pages[3]?'外部智能体与通道':page===pages[4]?'校园系统集成':'API与令牌'
 const allowed=canManageAdminPage(store,user,legacy)
 const school=store.school,evidence=[pages[0],pages[5]].includes(page),grants=useSchoolGrants(evidence?undefined:school)
 const schoolAllowed=school?.role==='管理端'&&school.permissions?.includes('open:manage')
 const env=school?'服务端网关':mode==='原有工具'&&!allowed?'本地验证环境':mode
 const controls=<label className="oenv">{env==='服务端网关'?<Server/>:<FlaskConical/>}
  <select aria-label="切换环境" value={env} disabled={!!school} onChange={e=>set(e.target.value)}>
   <option>本地验证环境</option><option>服务端网关</option>{allowed&&<option>原有工具</option>}
  </select>
 </label>
 if(env==='本地验证环境')return <Sandbox page={page} go={go} owner={user.id} controls={controls}/>
 return <div className="odev">
  <div className="obar"><h1>{page}</h1>{controls}</div>
  {school?schoolAllowed&&(evidence?<SchoolOpenEvidence key={JSON.stringify([school.school,school.userId])} me={school} page={page} go={go}/>: [pages[1],pages[2]].includes(page)&&
   <GatewayApplications key={JSON.stringify([school.school,school.userId])} section={page} state={grants.state} request={grants.request}
    refresh={grants.refresh} base={location.origin} go={go} published={[]}/>):env==='原有工具'?<OpenPlatformPanel key={legacy} page={legacy} store={store} user={user} setStore={setStore}/>:
   !isFull(user)?<section>网关管理需完整管理员账号。请联系平台管理员。</section>:
   <GatewayClientPanel page={legacy} section={page} published={platformSkills(store).filter(k=>k.enabled)} go={go}/>}
 </div>
}
