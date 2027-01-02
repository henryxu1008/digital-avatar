import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {schoolGrants} from '../server/teaching/school-grants.mjs';
import {createProductionServer} from '../server/production.mjs';
import {teachingTestClient} from './teaching-test-client.mjs';

// Real least-privileged Web login against the same ephemeral school's
// PostgreSQL; the separate owner fixture continues to host the Studio queue.
export async function schoolFlashcardWeb(t,f){
 const url=new URL(f.env.TEACHING_DATABASE_URL),role='flashcard_web';
 url.username=role;url.password=randomUUID();
 await f.pool.query(`CREATE SCHEMA IF NOT EXISTS pilot; CREATE TABLE IF NOT EXISTS pilot.binding(school_id text,issuer text,origin text,project_id text,tag text);
  CREATE ROLE ${role} LOGIN PASSWORD '${url.password}'; ${schoolGrants('web',role).sql}`);
 const env={...f.env,TEACHING_DATABASE_URL:url.href,STUDIO_BATCH_ENABLED:'false',TEACHING_CONVERSATION_DISPATCH:'false'};
 const server=createProductionServer({env,redis:f.redis});server.listen(0,'127.0.0.1');await once(server,'listening');
 const close=async()=>{if(server.listening)await new Promise(resolve=>server.close(resolve));await server.teachingClosed};t.after(close);
 const port=server.address().port,origin=f.env.PLATFORM_ORIGIN,client=teachingTestClient({courseId:f.courseId,otherCourseId:f.otherCourseId,origin,env});
 return {base:'http://127.0.0.1:'+port,close,request:client.requestFor(port,origin,env.SKILL_SESSION_ISSUER)};
}
