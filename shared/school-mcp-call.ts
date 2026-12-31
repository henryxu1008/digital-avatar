import {z} from '@hono/zod-openapi';
import {toolPin} from './school-tools.ts';
export const schoolMcpPath='/school-tools/call';
export const mcpCallInput=z.strictObject({ref:toolPin,avatarId:z.uuid().optional(),
 arguments:z.record(z.string(),z.unknown()).refine(v=>JSON.stringify(v).length<=20000)});
export const mcpCallReceipt=z.strictObject({requestId:z.uuid(),state:z.enum(['pending','succeeded','failed']),
 providerReceipt:z.string().regex(/^[a-zA-Z0-9_.:-]{1,160}$/).optional(),charged:z.literal(false),
 output:z.string().max(16000).optional()});
export type SchoolMcpCall=z.infer<typeof mcpCallInput>;
export type SchoolMcpReceipt=z.infer<typeof mcpCallReceipt>;
