// All atomic wallet mutations. Keep key order stable for in-flight jobs.
export const balanceSnapshotScript=`
-- account-balance-snapshot
local raw=redis.call('GET',KEYS[2])
if raw then
 local hold=cjson.decode(raw)
 if hold.expires<=tonumber(ARGV[1]) then
  redis.call('INCRBY',KEYS[1],hold.units);redis.call('DEL',KEYS[2]);raw=false
 end
end
return {tonumber(redis.call('GET',KEYS[1]) or '0'),raw and 1 or 0}
`;

// Initialization is deliberately restricted to accounts with no server history.
// An existing zero balance may be a spent balance and must never be reset.
export const initializeScript=`
-- account-credit-initialize
for i=1,#KEYS do
 if redis.call('EXISTS',KEYS[i])==1 then return 0 end
end
redis.call('SET',KEYS[1],ARGV[1])
redis.call('LPUSH',KEYS[#KEYS],ARGV[2])
return 1
`;
export const codeScript=`
-- account-credit-code
local raw=redis.call('GET',KEYS[1])
local op=ARGV[1]
if op=='create' then
 if raw then return {0} end
 if KEYS[5] then redis.call('LPUSH',KEYS[5],KEYS[1]) end
 redis.call('SET',KEYS[1],ARGV[2]);return {1}
end
if not raw then return {0} end
local code=cjson.decode(raw)
if op=='toggle' then
 if ARGV[6] and tonumber(ARGV[6])~=(code.version or 0) then return {-3} end
 if ARGV[2]=='true' and (code.expires<=tonumber(ARGV[3]) or redis.call('SCARD',KEYS[2])>=code.limit) then return {0} end
 code.enabled=ARGV[2]=='true';code.version=(code.version or 0)+1
 redis.call('SET',KEYS[1],cjson.encode(code));return {1}
end
if op=='receipt' then return {redis.call('SISMEMBER',KEYS[2],ARGV[2]),tostring(code.units)} end
if not code.enabled or code.expires<=tonumber(ARGV[3]) then return {0} end
if redis.call('SISMEMBER',KEYS[2],ARGV[2])==1 then return {-1} end
if redis.call('SCARD',KEYS[2])>=code.limit then return {0} end
if op=='lookup' then return {1,tostring(code.units)} end
local balance=tonumber(redis.call('GET',KEYS[3]) or '0')
if not balance or balance<0 or balance~=math.floor(balance) or balance+code.units>9007199254740991 then return {-2} end
local kind=redis.call('TYPE',KEYS[4]).ok
if kind~='none' and kind~='list' then return {-2} end
redis.call('INCRBY',KEYS[3],code.units)
redis.call('SADD',KEYS[2],ARGV[2])
redis.call('LPUSH',KEYS[4],cjson.encode({id=ARGV[5],accountId=ARGV[2],units=code.units,kind='redeem',time=ARGV[4]}))
return {1,tostring(code.units)}
`;

// The historical Redis key is the account's single balance. Keep it compatible
// with existing model, speech and payment settlements.
export const awardScript=`
-- account-credit-award
local old=redis.call('GET',KEYS[1])
if old then
 if old~=ARGV[1] then return -1 end
 return 2
end
local history
if #ARGV>2+(#KEYS-1)/2 then
 history=cjson.decode(ARGV[#ARGV])
 if redis.call('LLEN',history.key)~=history.previous then return -3 end
end
for i=2,#KEYS,2 do
 local balance=tonumber(redis.call('GET',KEYS[i]) or '0')
 if not balance or balance<0 or balance~=math.floor(balance) or balance+tonumber(ARGV[2])>9007199254740991 then return -2 end
 local kind=redis.call('TYPE',KEYS[i+1]).ok
 if kind~='none' and kind~='list' then return -2 end
end
for i=2,#KEYS,2 do
 redis.call('INCRBY',KEYS[i],ARGV[2])
 redis.call('LPUSH',KEYS[i+1],ARGV[i/2+2])
end
if history then redis.call('LPUSH',history.key,history.record) end
redis.call('SET',KEYS[1],ARGV[1])
return 1
`;
export const transferScript=`
-- account-credit-transfer
local old=redis.call('GET',KEYS[1])
if old then
 if old~=ARGV[1] then return -1 end
 return 2
end
-- A classroom plan still has one teacher wallet and one credit per student.
-- Check the last acknowledged revision and every child proof before writing.
local plan
if string.sub(KEYS[1],1,15)=='course:receipt:' then
 plan=cjson.decode(ARGV[4])
 local previous=redis.call('GET',plan.head) or ''
 local acknowledged=redis.call('GET',plan.ack) or ''
 if previous~=plan.previous or acknowledged~=previous then return -3 end
 for _,part in ipairs(plan.parts) do
  if redis.call('EXISTS',part.key)==1 then return -1 end
 end
end
local total=tonumber(ARGV[2])
local balance=tonumber(redis.call('GET',KEYS[2]) or '0')
if not balance or balance<0 or balance~=math.floor(balance) then return -2 end
if balance<total then return 0 end
for i=3,#KEYS,2 do
 local kind=redis.call('TYPE',KEYS[i]).ok
 if kind~='none' and kind~='list' then return -2 end
end
for i=4,#KEYS,2 do
 local n=tonumber(redis.call('GET',KEYS[i]) or '0')
 if not n or n<0 or n~=math.floor(n) or n+tonumber(ARGV[3])>9007199254740991 then return -2 end
end
redis.call('DECRBY',KEYS[2],total)
if plan then
 for _,part in ipairs(plan.parts) do
  redis.call('LPUSH',KEYS[3],part.debit)
  redis.call('SET',part.key,part.fingerprint)
 end
 redis.call('SET',plan.head,plan.revision)
else
 redis.call('LPUSH',KEYS[3],ARGV[4])
end
for i=4,#KEYS,2 do
 redis.call('INCRBY',KEYS[i],ARGV[3])
 redis.call('LPUSH',KEYS[i+1],ARGV[i/2+3])
end
redis.call('SET',KEYS[1],ARGV[1])
return 1
`;


export const recoverScript=`
-- skill-recover
local raw=redis.call('GET',KEYS[2])
if raw then
 local h=cjson.decode(raw)
 if h.expires<=tonumber(ARGV[1]) then
  redis.call('INCRBY',KEYS[1],h.units)
  redis.call('DEL',KEYS[2])
 end
end
return tonumber(redis.call('GET',KEYS[1]) or '0')
`;
export const reserveScript=`
-- skill-reserve
local raw=redis.call('GET',KEYS[2])
if raw then
 local h=cjson.decode(raw)
 if h.expires>tonumber(ARGV[1]) then return -1 end
 redis.call('INCRBY',KEYS[1],h.units)
 redis.call('DEL',KEYS[2])
end
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
if balance<tonumber(ARGV[2]) then return 0 end
redis.call('DECRBY',KEYS[1],ARGV[2])
redis.call('SET',KEYS[2],ARGV[3])
return 1
`;
export const extendHoldScript=`
-- skill-extend-hold
local raw=redis.call('GET',KEYS[2])
if not raw then return 0 end
local h=cjson.decode(raw)
if h.id~=ARGV[1] or h.expires<=tonumber(ARGV[3]) then return 0 end
local extra=tonumber(ARGV[2])
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
if balance<extra then return -1 end
-- Holds must survive until settlement or recovery can refund them.
redis.call('DECRBY',KEYS[1],extra)
h.units=h.units+extra
redis.call('SET',KEYS[2],cjson.encode(h))
return 1
`;
// Token-metered speech has no fixed output length. Hold up to the available
// balance and settle against the provider's actual token usage.
export const reserveSpeechScript=`
-- voice-token-reserve
local raw=redis.call('GET',KEYS[2])
if raw then
 local h=cjson.decode(raw)
 if h.expires>tonumber(ARGV[1]) then return -1 end
 redis.call('INCRBY',KEYS[1],h.units)
 redis.call('DEL',KEYS[2])
end
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
local units=math.min(balance,tonumber(ARGV[2]))
if units<=0 then return 0 end
local h=cjson.decode(ARGV[3]);h.units=units
redis.call('DECRBY',KEYS[1],units)
redis.call('SET',KEYS[2],cjson.encode(h))
return 1
`;
export const releaseScript=`
-- skill-release
local raw=redis.call('GET',KEYS[2])
if raw then
 local h=cjson.decode(raw)
 if h.id==ARGV[1] then
  redis.call('INCRBY',KEYS[1],h.units)
  redis.call('DEL',KEYS[2])
 end
end
return 1
`;
const proofArguments=`
local marker,proof
if string.sub(KEYS[#KEYS],1,9)=='ai:proof:' then
 marker=table.remove(KEYS)
 proof=table.remove(ARGV)
end
`;
// The short response may contain sensitive content. Retain only a permanent
// non-content tombstone once it expires. Validate list types before a debit.
const admission=key=>`
if redis.call('EXISTS','wallet:posted:'..KEYS[${key}])==1 then return redis.error_reply('wallet receipt expired') end
for i=${key+1},${key+2} do
 local t=redis.call('TYPE',KEYS[i]).ok
 if t~='none' and t~='list' then return redis.error_reply('wallet ledger invalid') end
end
`;
const saveProof="if marker then redis.call('SET',marker,proof,'EX',604800) end";
export const settleScript=`
-- skill-settle
${proofArguments}
local previous=redis.call('GET',KEYS[2])
if previous then return {2,previous} end
-- Vision rechecks the authoritative published model and grant at the same
-- Redis boundary as the debit. Remove these optional condition keys before
-- legacy outbox/cancellation processing; an original receipt remains replayable.
if ARGV[#ARGV-2]=='school-image-route-v1' then
 local credential=table.remove(ARGV)
 local publication=table.remove(ARGV)
 table.remove(ARGV)
 local provider=table.remove(KEYS)
 local catalog=table.remove(KEYS)
 if string.sub(provider or '',1,12)~='provider:v1:' or string.sub(catalog or '',1,19)~='platform-models:v1:' or
  redis.call('GET',catalog)~=publication or redis.call('GET',provider)~=credential then return {0,'route-changed'} end
end
if ARGV[#ARGV-2]=='vision-route-v1' then
 local catalogRaw=table.remove(ARGV)
 local slotRaw=table.remove(ARGV)
 table.remove(ARGV)
 local catalog=table.remove(KEYS)
 local slot=table.remove(KEYS)
 if string.sub(slot or '',1,17)~='course-ai:config:' or string.sub(catalog or '',1,19)~='platform-models:v1:' or
  redis.call('GET',slot)~=slotRaw or redis.call('GET',catalog)~=catalogRaw then return {0,'route-changed'} end
end
${admission(2)}
-- A stop and a final debit are ordered by Redis, even on different workers.
local cancel=string.sub(KEYS[#KEYS],1,12)=='chat:cancel:' and KEYS[#KEYS]
if cancel and redis.call('EXISTS',cancel)==1 then return {0,'cancelled'} end
local raw=redis.call('GET',KEYS[5])
if not raw then return {0,'0'} end
local hold=cjson.decode(raw)
if hold.id~=ARGV[4] then return {0,'0'} end
local balance=tonumber(redis.call('GET',KEYS[1]) or '0')
local charge=tonumber(ARGV[1])
if not charge or charge<0 or charge~=math.floor(charge) then return {0,'invalid'} end
local remaining=balance+hold.units-charge
if remaining<0 then return {0,tostring(balance)} end
-- Optional student course answer. Publish in the same Redis operation as
-- settlement so a crash before PostgreSQL delivery cannot lose a paid turn.
-- An opted-in Studio step writes its encrypted history with the receipt.
-- The extra version argument distinguishes this operation from the outbox.
if KEYS[6] and ARGV[5]=='private-voice-preview-v1' and string.sub(KEYS[6],1,22)=='voice:private-preview:' then
 -- Only the latest explicitly requested private clip; no raw samples or
 -- audio in the permanent usage ledger. Publish with the debit, never before.
 redis.call('SET',KEYS[6],ARGV[6],'EX',600)
elseif KEYS[6] and ARGV[5]=='studio-topics' and ARGV[7] then
 if (redis.call('GET',KEYS[6]) or '')~=ARGV[7] then return {0,'changed'} end
 redis.call('SET',KEYS[6],ARGV[6],'EX',604800)
elseif KEYS[6] and KEYS[6]~=cancel then redis.call('HSET',KEYS[6],ARGV[5],ARGV[6]) end
redis.call('SET',KEYS[1],string.format('%.0f',remaining))
redis.call('DEL',KEYS[5])
redis.call('SET',KEYS[2],ARGV[2],'EX',86400)
redis.call('LPUSH',KEYS[3],ARGV[3])
redis.call('LPUSH',KEYS[4],ARGV[3])
redis.call('SET','wallet:posted:'..KEYS[2],ARGV[1])
${saveProof}
return {1,tostring(remaining)}
`;
export const freeRecordScript=`
-- skill-free-record
${proofArguments}
local previous=redis.call('GET',KEYS[1])
if previous then return previous end
${admission(1)}
if KEYS[4] and redis.call('EXISTS',KEYS[4])==1 then return '' end
redis.call('SET',KEYS[1],ARGV[1],'EX',86400)
redis.call('LPUSH',KEYS[2],ARGV[2])
redis.call('LPUSH',KEYS[3],ARGV[2])
redis.call('SET','wallet:posted:'..KEYS[1],'free')
${saveProof}
return ARGV[1]
`;

// The marker has no expiry. If Redis committed but its response was lost,
// another process can acknowledge that same obligation without paying twice.
// Validate all key types and both balances before the first write: Redis
// scripts serialize execution but do not roll back a failed command.
export const rewardScript=`
-- experiment-reward
local prior=redis.call('GET',KEYS[1])
if prior then
 if prior==ARGV[1] then return 1 end
 return -1
end
local units=tonumber(ARGV[2])
for i=2,#KEYS,2 do
 local ledger=redis.call('TYPE',KEYS[i+1]).ok
 if ledger~='none' and ledger~='list' then return -1 end
 local raw=redis.call('GET',KEYS[i]) or '0'
 if raw~='0' and not string.match(raw,'^[1-9][0-9]*$') then return -1 end
 local balance=tonumber(raw)
 if not balance or balance>9007199254740991 then return -1 end
 if i==2 and balance>9007199254740991-units then return -1 end
 if i==4 and balance<units then return 0 end
end
if #KEYS==5 then
 redis.call('DECRBY',KEYS[4],ARGV[2])
 redis.call('LPUSH',KEYS[5],ARGV[4])
end
redis.call('INCRBY',KEYS[2],ARGV[2])
redis.call('LPUSH',KEYS[3],ARGV[3])
redis.call('SET',KEYS[1],ARGV[1])
return 1`;



// Read the receipt and take the execution lease atomically. A request that
// arrives just as the first worker settles must never call the model again.
export const acquireRequestScript=`
-- course-teaching-acquire
local receipt=redis.call('GET',KEYS[1])
if receipt then return {2,receipt} end
if redis.call('EXISTS','wallet:posted:'..KEYS[1])==1 then return {-1} end
if redis.call('SET',KEYS[2],ARGV[1],'NX','EX',180) then return {1} end
return {0}
`;
