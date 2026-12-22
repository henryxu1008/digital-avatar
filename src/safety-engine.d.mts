import type {SafetyRule,SafetyPolicies,SafetyScope} from './content-safety.ts';
export function matchSafety(rules:SafetyRule[],policies:SafetyPolicies,text:string,scope:SafetyScope):{blocked:boolean;matches:SafetyRule[];policy:SafetyPolicies[SafetyScope]};
