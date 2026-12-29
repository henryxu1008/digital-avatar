import {readBuildMode} from '../server/build-profile.mjs';
import {parseExecutionConfig,parseWebConfig} from '../server/deployment-config.mjs';
import {pilotStores,initializePilotFiles} from '../server/pilot-isolation.mjs';

const mode=process.argv[2];
try{
 if(process.env.PILOT_ISOLATION!=='true'||process.argv.length!==3)
  throw Error('请启用 PILOT_ISOLATION=true，并只指定 web 或 execution');
 process.umask(0o077);
 if(mode==='web'){
  parseWebConfig(process.env,await readBuildMode(undefined,true));
  await pilotStores(process.env,{initialize:true});
 }else if(mode==='execution'){
  parseExecutionConfig(process.env);
  initializePilotFiles(process.env,'execution');
 }else throw Error('参数应为 web 或 execution');
 console.log(mode+' 试点存储绑定已核对，请继续执行预检。');
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
