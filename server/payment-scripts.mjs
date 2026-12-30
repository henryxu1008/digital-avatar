// KEYS are wallet, permanent operation proof, per-account ledger and
// (for refunds) original credit. ARGV always carries positive integer units.
const common = `
local units=tonumber(ARGV[1])
local entry=cjson.decode(ARGV[2])
if not units or units<=0 or units~=math.floor(units)
 or KEYS[1]~='wallet:units:'..entry.owner or KEYS[3]~='payment:ledger:'..entry.owner then return -2 end
local function matches(raw,amount,kind)
 if not raw then return false end
 local ok,p=pcall(cjson.decode,raw)
 return ok and type(p)=='table' and p.orderId==entry.orderId and p.owner==entry.owner
  and p.channel==entry.channel and p.amount==amount and p.kind==kind
  and (not kind or p.id==entry.id)
end
local lt=redis.call('TYPE',KEYS[3]).ok
if lt~='none' and lt~='list' then return -2 end
local proof=redis.call('GET',KEYS[2])
`;
const finish = `
redis.call('SET',KEYS[2],ARGV[2])
redis.call('LPUSH',KEYS[3],ARGV[2])
return 1`;

export const creditScript = '-- payment-credit\n'+common+`
if KEYS[2]~='payment:credited:'..entry.orderId or entry.amount~=units/10000 or entry.kind then return -2 end
if proof then return matches(proof,entry.amount,nil) and 0 or -2 end
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
if not balance or balance<0 or balance+units>9007199254740991 then return -2 end
redis.call('INCRBY',KEYS[1],ARGV[1])
`+finish;

export const reverseScript = '-- payment-reverse\n'+common+`
if KEYS[2]~='payment:reversed:'..entry.orderId or KEYS[4]~='payment:credited:'..entry.orderId
 or entry.amount~=-units/10000 or entry.kind~='refund' or entry.id~='refund:'..entry.orderId
 or not matches(redis.call('GET',KEYS[4]),units/10000,nil) then return -2 end
if proof then return matches(proof,entry.amount,'refund') and 0 or -2 end
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
if not balance or balance<units then return -1 end
redis.call('DECRBY',KEYS[1],ARGV[1])
`+finish;
