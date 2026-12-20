import type {Store} from './identity';

// New installations use automatic routing. Preserve existing manual policies.
export function automaticRoutingEnabled(s:Store){
 return s.modelRouting?!!s.modelRouting.automaticRouting:true;
}
