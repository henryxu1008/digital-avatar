import type {AvatarPersonality} from './avatar-personality';

// Translate only these labels at render time. Snapshot keys and values are shared across languages.
export const personalityFields=[
 {key:'identity',label:'身份设定',required:'请填写身份设定',desc:'分身是谁，主要承担什么角色？',placeholder:'例如：人工智能课程学习伙伴'},
 {key:'values',label:'价值观',required:'请填写价值观',desc:'分身在思考和判断时遵循哪些原则？',placeholder:'例如：准确、尊重、独立思考'},
 {key:'style',label:'沟通风格',required:'请填写沟通风格',desc:'希望分身以什么方式交流？',placeholder:'例如：循序渐进，结合案例讲解'},
 {key:'boundaries',label:'行为边界',required:'请填写行为边界',desc:'明确分身不应该做哪些事情。',placeholder:'例如：尊重隐私，不代替本人完成考核'}
] as const satisfies readonly {key:keyof AvatarPersonality;label:string;required:string;desc:string;placeholder:string}[];
