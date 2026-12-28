import type {Store} from './identity.ts';
import type {Cell} from './learning-database.ts';
import type {Totals} from './experiment-projection.ts';
type Claim={used:number;claimed:boolean;open:number};
export type ExperimentContext={
 roster?:string;base:Store;cells:Map<string,Cell>;sequence:number;claims:Map<string,Claim>;totals:Map<string,Totals>;
 visible:Set<string>;locked:Set<string>;full:Set<string>;courseTotals:Map<number,Totals>;
};
export const experimentScope=Symbol('experiment selection');
export function experimentContext(store:Store){
 return (store as Store&{[experimentScope]?:ExperimentContext})[experimentScope];
}
