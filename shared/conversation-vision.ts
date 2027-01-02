// This is also the existing composer limit. Standard static images only;
// the authoritative worker verifies the file hash and detected MIME/size.
export const maxConversationImageBytes=5*1024*1024;
export const maxConversationImageEdge=4096;
export type VisionMime='image/png'|'image/jpeg'|'image/webp';
export type VisionDescriptor={size:number;sha256:string;mime:VisionMime;width:number;height:number};
export type VisionImage=VisionDescriptor&{base64:string};
export function visionMime(name:string):VisionMime|undefined{
 if(/\.png$/i.test(name))return 'image/png';
 if(/\.jpe?g$/i.test(name))return 'image/jpeg';
 if(/\.webp$/i.test(name))return 'image/webp';
}
export const looksLikeImage=(name:string)=>/\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
