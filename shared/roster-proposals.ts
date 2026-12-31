import {z} from 'zod';
const revision=z.number().int().positive().max(2147483647);
const subject=z.string().min(1).max(128).regex(/^[-\w.:]+$/);
const students=z.array(subject).min(1).max(500).refine(ids=>new Set(ids).size===ids.length);
export const rosterProposalInput=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('propose'),expectedRevision:revision,studentIds:students}),
 z.strictObject({kind:z.literal('review'),expectedRevision:revision,id:z.uuid(),approve:z.boolean(),
  reason:z.string().trim().min(1).max(500).refine(s=>!/[\u0000-\u001f\u007f]/.test(s))})
]);
export const rosterProposalReceipt=z.strictObject({id:z.uuid(),requestId:z.uuid()});
export const rosterProposalList=z.strictObject({revision,items:z.array(z.strictObject({
 id:z.uuid(),studentIds:students,status:z.enum(['pending','approved','effective','rejected','stale']),reason:z.string().optional()
})),next:z.uuid().optional()});
export type RosterProposalInput=z.infer<typeof rosterProposalInput>;
