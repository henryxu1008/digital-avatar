import type {PersonalSpec} from './personal-studio.ts';
import type {personalOutput} from './personal-studio.ts';
import type {z} from 'zod';
export function personalPrompt(spec:PersonalSpec):string;
export function personalInput(spec:PersonalSpec):{mode:string;question:string;kind:string;count:number;quizType?:string;sources:{id:string;material:string;section:string;text:string}[]};
export function personalOutputLimit(spec:PersonalSpec):number;
export function readPersonalOutput(spec:PersonalSpec,text:string):z.infer<typeof personalOutput>|undefined;
