// Web Speech API processLocally=true forbids a remote recognizer. Do not
// assign a made-up property to legacy engines: an unsupported setter looks
// successful but leaves their remote/default recognition policy unchanged.
export function configureSchoolDictation(engine:{processLocally?:boolean}){
 try{
  if(typeof engine.processLocally!=='boolean')return false;
  engine.processLocally=true;
  return engine.processLocally===true;
 }catch{return false}
}
