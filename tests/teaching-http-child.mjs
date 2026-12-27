import {createProductionServer} from '../server/production.mjs';

// Separate application process. Tests can crash it without restarting the DB.
process.once('message',({env,port})=>{
 const server=createProductionServer({env,dist:process.env.TEACHING_TEST_DIST});
 server.listen(port,'127.0.0.1',()=>process.send(server.address().port));
});
