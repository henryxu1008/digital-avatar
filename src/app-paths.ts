// Only Vite's configured mount is trusted. Nested URLs and index.html must
// never become the base for the next navigation or a copied public link.
const mount=import.meta.env?.BASE_URL??'/';
const prefix=mount.startsWith('/')?mount.replace(/\/+$/,''):'';

export function appHref(path:string){
 if(!path.startsWith('/')||path.startsWith('//')||path.includes('\\'))throw Error('Invalid application path');
 return prefix+path;
}
export function relativePath(pathname:string){
 if(pathname===prefix)return '/';
 return pathname.startsWith(prefix+'/')?pathname.slice(prefix.length):null;
}
