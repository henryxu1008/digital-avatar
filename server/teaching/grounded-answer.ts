import {digest} from './digest.ts';

// The model selects an excerpt. Never forward a paraphrase or an alleged
// citation at face value: every displayed character must be present together
// in the single authorized original. Hashes bind receipt recovery to dispatch.
export function verifiedExcerpt(raw:unknown,hashes:string[]|undefined){
 if(!raw||typeof raw!=='object'||!hashes?.length)return false;
 const {answer,citations,basis,insufficient}=raw as Record<string,unknown>;
 if(basis!=='materials'||insufficient!==false||typeof answer!=='string'||!answer.trim()||
  !Array.isArray(citations)||citations.length!==1||typeof citations[0]!=='string'||!/^D[1-4]$/.test(citations[0]))return false;
 return digest(answer)===hashes[Number(citations[0].slice(1))-1];
}
