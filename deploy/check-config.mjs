import {readBuildMode} from '../server/build-profile.mjs';
import {parseExecutionConfig,parseWebConfig} from '../server/deployment-config.mjs';

const mode=process.argv[2]||'web';
try{
 if(mode==='web')parseWebConfig(process.env,await readBuildMode());
 else if(mode==='execution')parseExecutionConfig(process.env);
 else throw Error('参数应为 web 或 execution');
 console.log(mode+' 配置格式检查通过，请继续验证 /readyz 和实际业务流程。');
}catch(error){
 console.error(error.message);
 process.exitCode=1;
}
