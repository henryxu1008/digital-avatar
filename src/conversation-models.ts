import type {Store} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import type {MarketEntry,MarketPrincipal} from './market-conversations.ts';
import {routingFor} from './model-routing.ts';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection.ts';
import {supportsText} from './model-capabilities.ts';
import {supportsVision} from './smart-model-routing.ts';
import {validModelPointRates} from './model-point-pricing.ts';

// Manual choices must satisfy the same access and privacy constraints as routing.
export function conversationModels(store:Store,principal:MarketPrincipal,entry?:MarketEntry,hasImage=false){
 const routing=routingFor(store),user='userId' in principal?activeUser(store,principal.userId):undefined;
 if('userId' in principal&&(!user||!['教师端','学生端'].includes(user.role)))return [];
 if(routing.restrictUsers&&(!user||!routing.allowedUserIds.includes(user.id)))return [];
 const courseId=entry?.products[0]?.policy?.courseId;
 if(courseId!==undefined&&(!user||!courseIds(store,user).includes(courseId)))return [];
 const local=courseId!==undefined&&routing.sensitiveCourseIds.includes(courseId);
 const pinned=courseId!==undefined?routing.courseModels?.[courseId]:
  entry?.key.startsWith('service:platform:')?routing.productModels?.[entry.products[0]?.id]:undefined;
 return store.models.filter(m=>m.enabled&&configuredModel(m)&&supportsText(m)&&validModelPointRates(m.pointRates)&&
  (!hasImage||supportsVision(m))&&(!local||isLocalConnection(modelConnection(m)))&&(pinned===undefined||m.id===pinned));
}
