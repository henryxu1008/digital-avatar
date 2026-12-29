type Rates={inputRate:string;outputRate:string};
export function tokenUsageUnits(rates:Rates,inputTokens:number,outputTokens:number,minimum?:0|1):number;
export function quoteTokenPoints(rates:Rates,inputTokens:number,outputTokens:number):number|undefined;
export function matchesTokenReceipt(rates:Rates,inputTokens:number,outputTokens:number,points:number):boolean;
