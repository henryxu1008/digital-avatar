// Only examine a disposable database, even when TEACHING_DATABASE_URL is set.
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {teachingDatabase} from './teaching-postgres.mjs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export async function inventory(pool){
 const app=createTeachingApp(pool,()=>{throw Error('Inventory does not dispatch requests')},'https://example.invalid');
 const {paths}=app.getOpenAPI31Document({openapi:'3.1.0',info:{title:'Teaching',version:'1.0.0'}});
 const manifest=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
 const modules=['hono','@hono/zod-openapi','zod','pg','openid-client','bullmq','idb-keyval','@testcontainers/postgresql','playwright',
  'minio','minisearch','@xmldom/xmldom','mp4box','pdfjs-dist','fflate','@noble/hashes','@dagrejs/graphlib','eventsource-parser'];
 const tables=await pool.query("SELECT schemaname||'.'||tablename AS name FROM pg_tables WHERE schemaname IN ('teaching','bullmq')");
 const history=await pool.query('SELECT filename FROM teaching.migrations ORDER BY version');
 return {
  dependencies:Object.fromEntries(modules.map(name=>[name,manifest.packages['node_modules/'+name].version])),
  operations:Object.entries(paths).flatMap(([path,v])=>Object.keys(v).map(m=>m.toUpperCase()+' '+path)).sort(),
  tables:tables.rows.map(row=>row.name).sort(),
  migrations:history.rows.map(row=>row.filename),
 };
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const cleanup=[];
 try{
  const {pool}=await teachingDatabase({after:f=>cleanup.push(f)});
  await migrate(pool);
  await migrateStudio(pool);
  console.log(JSON.stringify(await inventory(pool),null,2));
 }finally{for(const close of cleanup.reverse())await close()}
}
