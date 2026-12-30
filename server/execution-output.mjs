// A bounded, untrusted output channel. Only the container reads the work directory.
// The host never mounts user files or uses a user-supplied name as a path.
export const pythonSetup=`import os,tempfile
if data.get('collect'):
 os.chdir(tempfile.mkdtemp(dir='/tmp'))
 if 'input' in data:
  import base64
  os.mkdir('inputs')
  with open('inputs/source','xb') as source:
   source.write(base64.b64decode(data.pop('input'),validate=True))
`;
export const pythonCollect=`
if data.get('collect'):
 import base64,stat
 remaining=data['collect']
 entries=0
 for entry in os.scandir('.'):
  if not entry.is_file(follow_symlinks=False): continue
  entries+=1
  if entries>16: raise ValueError('Too many output files')
  with open(entry.name,'rb',opener=lambda path,flags:os.open(path,flags|os.O_NOFOLLOW|os.O_NONBLOCK)) as f:
   if not stat.S_ISREG(os.fstat(f.fileno()).st_mode): raise ValueError('Invalid output')
   buf=f.read(remaining+1)
   remaining-=len(buf)
   if remaining<0: raise ValueError('Output exceeds file quota')
   print('\\n@artifact:'+json.dumps([entry.name,base64.b64encode(buf).decode('ascii')]))
`;
export const nodeSetup=`if(data.collect){
 process.chdir(fs.mkdtempSync('/tmp/work-'));
 if(typeof data.input==='string'){
  fs.mkdirSync('inputs');
  fs.writeFileSync('inputs/source',Buffer.from(data.input,'base64'),{flag:'wx'});
  delete data.input;
 }
}`;
export const nodeCollect=`
if(data.collect){
 let remaining=data.collect,count=0;
 for(const entry of fs.readdirSync('.',{withFileTypes:true})){
  if(!entry.isFile())continue;
  if(++count>16)throw Error('Too many output files');
  const fd=fs.openSync(entry.name,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
   const meta=fs.fstatSync(fd);
   if(!meta.isFile()||meta.size>remaining)throw Error('Output exceeds file quota');
   const buf=fs.readFileSync(fd);
   remaining-=buf.length;
   if(remaining<0)throw Error('Output exceeds file quota');
   console.log('\\n@artifact:'+JSON.stringify([entry.name,buf.toString('base64')]));
  }finally{fs.closeSync(fd)}
 }
}`;
export const types=new Map(Object.entries({
 txt:'text/plain',csv:'text/csv',json:'application/json',md:'text/markdown',pdf:'application/pdf',
 png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 zip:'application/zip',mp3:'audio/mpeg',mp4:'video/mp4'
}));
export function parseOutput(stdout,maxBytes){
 const logs=[],outputs=[];
 let size=0;
 for(const line of stdout.split('\n')){
  if(!line.startsWith('@artifact:')){
   size+=line.length;
   if(size>64000)throw Error('日志过长');
   logs.push(line);continue;
  }
  const pair=JSON.parse(line.slice(10));
  if(!Array.isArray(pair)||pair.length!==2||typeof pair[1]!=='string'||outputs.length>=16)throw Error('产物格式错误');
  const bytes=Buffer.from(pair[1],'base64');
  maxBytes-=bytes.length;
  if(maxBytes<0||bytes.toString('base64')!==pair[1])throw Error('产物过大或编码异常');
  outputs.push({name:pair[0],bytes});
 }
 return {logs:logs.join('\n'),outputs};
}
