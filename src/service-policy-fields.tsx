import type {Store,User} from './identity';
import {courseIds} from './identity';
import {enabledServiceCategories,serviceCategories,validTokenRate} from './service-policy';
import type {ServicePolicy} from './service-policy';
export const blankPolicy=(store?:Store):ServicePolicy=>({category:store?enabledServiceCategories(store)[0]||'':serviceCategories[0],inputRate:'',outputRate:'',freeCourseIds:[]});
export function ServicePolicyFields({store,user,value,onChange,lockedCourseId}:{store:Store;user:User;value:ServicePolicy;onChange:(p:ServicePolicy)=>void;lockedCourseId?:number}){
 const courses=user.role==='教师端'?store.courses.filter(c=>courseIds(store,user).includes(c.id)):[];
 const categories=enabledServiceCategories(store);
 return <><label className="field">业务分类<select required value={categories.includes(value.category)?value.category:''} onChange={e=>onChange({...value,category:e.target.value})}>{!categories.includes(value.category)&&<option value="">请选择启用分类</option>}{categories.map(c=><option key={c}>{c}</option>)}</select></label>
 {courses.length>0&&<>{lockedCourseId!==undefined?<p className="muted">发布范围 · 课程专属 · {courses.find(c=>c.id===lockedCourseId)?.name||'授权已失效'}</p>:<label className="field">发布范围<select value={value.courseId??''} onChange={e=>onChange({...value,courseId:e.target.value?Number(e.target.value):undefined,freeCourseIds:[]})}><option value="">公开商品（需审核）</option>{courses.map(c=><option key={c.id} value={c.id}>课程专属 · {c.name}</option>)}</select></label>}
 </>}
 <label className="field">输入费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.inputRate&&!validTokenRate(value.inputRate)} value={value.inputRate} onChange={e=>onChange({...value,inputRate:e.target.value})}/></label>
 <label className="field">输出费率（积分 / 1000 Token）<input required inputMode="decimal" aria-invalid={!!value.outputRate&&!validTokenRate(value.outputRate)} value={value.outputRate} onChange={e=>onChange({...value,outputRate:e.target.value})}/></label>
 {(value.inputRate&&!validTokenRate(value.inputRate)||value.outputRate&&!validTokenRate(value.outputRate))&&<p role="alert">费率须大于 0，最多 4 位整数和 4 位小数。</p>}
 <p className="muted">所有会话按 Token 计费。课程专用积分可用于对应课程，公开商品使用共享积分。</p></>
}
