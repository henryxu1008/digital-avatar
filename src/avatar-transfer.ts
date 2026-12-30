import {z} from 'zod';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {avatarFieldsSchema,avatarSourceSchema} from '../shared/avatar-fields.ts';

// A portability file carries only private text, a source alias and category labels.
// It never grants ownership, publishes a service or reconnects an external resource.
export const avatarTransferMaxBytes=2*1024*1024;
export const omittedKinds=['头像','知识库','官方知识库','知识图谱','技能包','子分身','MCP 工具','音色绑定','记忆','分享授权','公开服务','缺失的关联','授权待核实'] as const;
export type OmittedKind=typeof omittedKinds[number];
const itemSchema=z.strictObject({
 source:avatarSourceSchema,
 fields:avatarFieldsSchema,
 omitted:z.array(z.enum(omittedKinds)).max(omittedKinds.length).refine(v=>new Set(v).size===v.length),
});
export const avatarTransferSchema=z.strictObject({
 format:z.literal('digital-avatar-private-v1'),
 items:z.array(itemSchema).min(1).max(100),
}).refine(({items})=>items.every(item=>item.source.space===items[0].source.space)&&
 new Set(items.map(item=>item.source.legacyId)).size===items.length);
export type AvatarTransfer=z.infer<typeof avatarTransferSchema>;
const encoder=new TextEncoder();
export function avatarSourceSpace(origin:string,project:string,installation:string,owner:string,role:string){
 return bytesToHex(sha256(encoder.encode(JSON.stringify(['avatar-v1',origin,project,installation,owner,role]))));
}
export function makeAvatarTransfer(items:AvatarTransfer['items']):AvatarTransfer{
 return avatarTransferSchema.parse({format:'digital-avatar-private-v1',items});
}
export function parseAvatarTransfer(text:string):AvatarTransfer{
 if(text.length>avatarTransferMaxBytes||encoder.encode(text).length>avatarTransferMaxBytes)throw Error('分身迁移文件过大。');
 try{return avatarTransferSchema.parse(JSON.parse(text))}
 catch{throw Error('分身迁移文件格式无效。')}
}
