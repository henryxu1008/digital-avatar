import {readBuildMode} from '../server/build-profile.mjs';
import {parseExecutionConfig,parseWebConfig} from '../server/deployment-config.mjs';

const mode=process.argv[2]||'web';
try{
 const pilot=process.env.PILOT_ISOLATION==='true';
 if(mode==='web')parseWebConfig(process.env,await readBuildMode(undefined,pilot));
 else if(mode==='execution')parseExecutionConfig(process.env);
 else throw Error('参数应为 web 或 execution');
 if(pilot){
  const {pilotStores,verifyPilotFiles}=await import('../server/pilot-isolation.mjs');
  if(mode==='web')await pilotStores(process.env,{startup:process.argv[3]==='--startup'});
  else verifyPilotFiles(process.env,'execution');
 }
 console.log(mode+(pilot?' 配置和试点存储绑定检查通过':' 配置格式检查通过')+'，请继续验证 /readyz 和实际业务流程。');
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
