import {randomUUID} from 'node:crypto';
import {Client} from 'minio';
import {GenericContainer,Wait} from 'testcontainers';

// All S3 checks run in a new private container. Never read external endpoints,
// bucket names or secrets from the development environment.
export function clearFileConfig(){
 for(const key of Object.keys(process.env))if(key.startsWith('TEACHING_FILES_'))delete process.env[key];
}
export async function isolatedMinio(t,image){
 clearFileConfig();
 const accessKey=randomUUID(),secretKey=randomUUID(),bucket='teaching-files';
 const minio=await new GenericContainer(image)
  .withEnvironment({MINIO_ROOT_USER:accessKey,MINIO_ROOT_PASSWORD:secretKey})
  .withCommand(['server','/data']).withExposedPorts(9000).withWaitStrategy(Wait.forHttp('/minio/health/live',9000))
  .start();
 t.after(()=>minio.stop());
 const port=minio.getMappedPort(9000),host=minio.getHost();
 const client=new Client({endPoint:host,port,accessKey,secretKey,useSSL:false,pathStyle:true});
 await client.makeBucket(bucket);
 const config={TEACHING_FILES_S3_BUCKET:bucket,TEACHING_FILES_S3_ENDPOINT:'http://'+host+':'+port,
  TEACHING_FILES_S3_ACCESS_KEY:accessKey,TEACHING_FILES_S3_SECRET_KEY:secretKey};
 Object.assign(process.env,config);
 return {client,bucket,config};
}
