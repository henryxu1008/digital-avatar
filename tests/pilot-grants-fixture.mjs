import {schoolDuties} from '../server/teaching/school-grants.mjs';
export function grantFixture(site,now=Date.now()){
 const roles=Object.fromEntries(schoolDuties.map(duty=>[duty,'school_'+duty]));
 const reports=Object.entries(roles).map(([duty,login])=>({...site,duty,login,verified:true,checkedAt:new Date(now).toISOString()}));
 return {roles,reports};
}
