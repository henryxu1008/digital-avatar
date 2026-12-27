import {copyFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pagePaths,roleSlug} from '../src/semantic-paths.ts';

// GitHub Pages has no rewrite rules. Serve real documents for all fixed
// routes. The same shell at 404.html boots links with runtime share keys.
// Vite's deployment base keeps every document on the same asset tree.
export async function writePagesEntries(dist){
 const entry=join(dist,'index.html');
 const routes=[...pagePaths,'/teaching','/login','/visitor','/visitor/works','/visitor/chats','/visitor/records','/visitor/account'];
 for(const role of Object.values(roleSlug))routes.push('/'+role,'/login/'+role);
 for(const path of routes){
  const dir=join(dist,path);
  await mkdir(dir,{recursive:true});
  await copyFile(entry,join(dir,'index.html'));
 }
 await copyFile(entry,join(dist,'404.html'));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await writePagesEntries('dist');
