// Rates are points per 1,000 tokens, with at most four decimal places.
// Scale each published rate into wallet units before multiplying and round
// the combined charge once. Redis accepts safe integer wallet units.
function scaledRate(value){
 if(typeof value!=='string'||!/^\d{1,4}(?:\.\d{1,4})?$/.test(value))throw RangeError('Invalid model point rate');
 const [whole,fraction='']=value.split('.');
 return BigInt(whole+fraction.padEnd(4,'0'));
}
export function tokenUsageUnits(rates,inputTokens,outputTokens,minimum=1){
 if(!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(outputTokens)||outputTokens<0)
  throw RangeError('Invalid token count');
 const total=BigInt(inputTokens)*scaledRate(rates.inputRate)+BigInt(outputTokens)*scaledRate(rates.outputRate);
 const units=Number((total+500n)/1000n);
 if(!Number.isSafeInteger(units))throw RangeError('Model charge exceeds safe wallet units');
 return total===0n?0:Math.max(minimum,units);
}

// Editable quote forms can temporarily exceed the wallet's safe range.
export function quoteTokenPoints(rates,inputTokens,outputTokens){
 try{return tokenUsageUnits(rates,inputTokens,outputTokens)/10000}
 catch(error){if(error instanceof RangeError)return undefined;throw error}
}

// Existing receipts have no rounding-version field. Preserve their exact
// amount only if the former gateway really produced it for this same usage.
export function matchesTokenReceipt(rates,inputTokens,outputTokens,points){
 const exact=tokenUsageUnits(rates,inputTokens,outputTokens);
 if(points===exact/10000)return true;
 const previous=Math.max(1,Math.round((inputTokens*Number(rates.inputRate)+outputTokens*Number(rates.outputRate))*10));
 return previous===exact-1&&points===previous/10000;
}
