import type {ZodType} from 'zod';
import type {OutlineInput} from './studio-outline.mjs';
import type {StudioSource} from './studio-batch.mjs';
type Request=OutlineInput&{layer:{index:number;prior:string[]}};
export function layeredMaterialsIssue(sources:StudioSource[]):string|null;
export function layeredStep(input:Request):{phase:'plan'|'chapter'|'synthesis';source?:string;schema:ZodType};
export function readLayeredStep(input:Request,raw:string):{issue:string;text?:never;assembled?:never}|{issue:null;text:string;assembled?:string};
