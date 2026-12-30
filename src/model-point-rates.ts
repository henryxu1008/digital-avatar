export type ModelPointRates={inputRate:string;outputRate:string};
export const validPointRate=(v:string)=>/^\d{1,4}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
export function validModelPointRates(r?:ModelPointRates){return !!r&&validPointRate(r.inputRate)&&validPointRate(r.outputRate)}
