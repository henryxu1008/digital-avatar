import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function releaseDirectory(t,release){
 if(!/^[0-9a-f]{40}$/.test(release))throw Error('Expected a pinned commit');
 const root=fileURLToPath(new URL('../',import.meta.url));
 const folder=join(root,'local-data');
 await mkdir(folder,{recursive:true});
 const dir=await mkdtemp(join(folder,'p6-rollback-'));
 t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
 const run=(file,args)=>execFileSync(file,args,{cwd:root,windowsHide:true});
 const archive=join(dir,'release.tar');
 run('git',['archive','--output',archive,release,'server','shared','src','api','deploy','package.json']);
 run('tar',['-xf',archive,'-C',dir]);
 return dir;
}
