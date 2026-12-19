export type VisitorCredential={email:string;salt:string;hash:string};
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function derive(password:string,salt:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:210000,hash:'SHA-256'},key,256)));
}
export async function makeVisitorCredential(email:string,password:string):Promise<VisitorCredential>{
 email=email.trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&!/^1[3-9]\d{9}$/.test(email)||email.length>254)throw Error('请输入有效手机号或邮箱');
 if(password.length<8||password.length>128)throw Error('密码须为 8 至 128 个字符');
 const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
 return {email,salt,hash:await derive(password,salt)};
}
export async function verifyVisitorCredential(c:VisitorCredential,password:string){
 return password.length<=128&&await derive(password,c.salt)===c.hash;
}

// Local demonstration account only. Production accounts use randomly generated salts.
export const demoVisitorCredential:VisitorCredential={"email":"v001@demo.invalid","salt":"d9b0d3a80cc9dbc07626766feba5f88a","hash":"3913b889c8372edb4ab13bc64093a8cda5bfcceb8d420358bc04f6690fbd7bea"};
