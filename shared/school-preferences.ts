import {z} from 'zod';
export const preferencesPath='/me/preferences';
export const language=z.enum(['zh','en']);
export const preferenceInput=z.strictObject({language,expectedRevision:z.int().nonnegative().max(2147483646)});
export const preferenceView=z.object({language:language.nullable(),revision:z.int().nonnegative()});
export type PreferenceInput=z.infer<typeof preferenceInput>;
