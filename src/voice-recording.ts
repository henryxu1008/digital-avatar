// Convert browser recordings to mono PCM WAV for providers that require WAV samples.
export async function recordingWav(blob:Blob):Promise<Blob>{
 const context=new AudioContext();
 try{
  const decoded=await context.decodeAudioData(await blob.arrayBuffer());
  if(decoded.duration<10||decoded.duration>31)throw Error('百炼复刻录音需要 10 至 30 秒，请重新录制。');
  const rate=24000,offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*rate),rate);
  const source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();
  const rendered=await offline.startRendering(),samples=rendered.getChannelData(0);
  const data=new ArrayBuffer(44+samples.length*2),view=new DataView(data);
  const write=(offset:number,text:string)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i))};
  write(0,'RIFF');view.setUint32(4,36+samples.length*2,true);write(8,'WAVEfmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
  write(36,'data');view.setUint32(40,samples.length*2,true);
  samples.forEach((v,i)=>{const s=Math.max(-1,Math.min(1,v));view.setInt16(44+i*2,s<0?s*32768:s*32767,true)});
  return new Blob([data],{type:'audio/wav'});
 }finally{await context.close().catch(()=>{})}
}
