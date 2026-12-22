export function matchSafety(rules,policies,text,scope){
 const policy=policies[scope],normalize=v=>v.normalize('NFKC').toLowerCase().trim(),value=normalize(text),levels=['低','中','高'];
 const matches=rules.filter(r=>r.enabled&&r.scope===scope&&normalize(r.term)&&value.includes(normalize(r.term)));
 return {blocked:policy.enabled&&matches.some(r=>levels.indexOf(r.level||'高')>=levels.indexOf(policy.minLevel)),matches,policy};
}
