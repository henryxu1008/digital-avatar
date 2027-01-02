import {z} from 'zod';

// Unknown also covers a different owner or course. Never disclose whether
// somebody else's request exists. This endpoint never dispatches a task.
export const courseChatReceipt=z.discriminatedUnion('state',[
 z.strictObject({state:z.literal('unknown')}),
 z.strictObject({state:z.literal('complete'),discussionId:z.uuid()})
]);
