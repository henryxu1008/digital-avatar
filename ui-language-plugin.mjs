import ts from 'typescript';

// Translate presentation literals while keeping application identifiers and values unchanged.
export function uiLanguagePlugin(){
 return {name:'ui-language-literals',enforce:'pre',transform(source,id){
  if(!/\/src\/.*\.tsx(?:\?|$)/.test(id.replaceAll('\\','/'))||!/[\u3400-\u9fff]/.test(source))return;
  const file=ts.createSourceFile(id,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),edits=[];
  const chinese=s=>/[\u3400-\u9fff]/.test(s);
  const add=(start,end,text)=>edits.push({start,end,text});
  const literal=node=>{if(ts.isStringLiteral(node)&&chinese(node.text))add(node.getStart(file),node.end,`__uiTranslate(${JSON.stringify(node.text)})`);
   else if(ts.isConditionalExpression(node)){literal(node.whenTrue);literal(node.whenFalse)}
   else if(ts.isParenthesizedExpression(node))literal(node.expression)};
  const visit=node=>{
   if(ts.isJsxElement(node)&&['code','pre','textarea','script','style'].includes(node.openingElement.tagName.getText(file)))return;
   if(ts.isJsxElement(node)&&node.openingElement.tagName.getText(file)==='option'){
    const hasValue=node.openingElement.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.getText(file)==='value');
    if(!hasValue){
     if(node.children.length!==1||!ts.isJsxText(node.children[0]))return;
     const value=node.children[0].text.trim();
     if(!chinese(value))return;
     // Without an explicit value, the option's text is also its submitted value.
     add(node.openingElement.end-1,node.openingElement.end-1,` value={${JSON.stringify(value)}}`);
    }
   }
   if(ts.isJsxText(node)){
    const raw=source.slice(node.pos,node.end);
    if(chinese(raw)){
     const lines=raw.replace(/\r/g,'').split('\n');
     const clean=lines.map((line,i)=>{let s=line.replace(/\t/g,' ');if(i>0)s=s.replace(/^ +/,'');if(i<lines.length-1)s=s.replace(/ +$/,'');return s}).filter(Boolean).join(' ');
     if(clean)add(node.pos,node.end,`{__uiTranslate(${JSON.stringify(clean)})}`);
    }
    return;
   }
   if(ts.isJsxAttribute(node)&&node.initializer&&ts.isStringLiteral(node.initializer)&&['placeholder','title','aria-label','aria-description','alt'].includes(node.name.getText(file))&&chinese(node.initializer.text)){
    add(node.initializer.getStart(file),node.initializer.end,`{__uiTranslate(${JSON.stringify(node.initializer.text)})}`);return;
   }
   if(ts.isJsxExpression(node)&&node.parent&&(ts.isJsxElement(node.parent)||ts.isJsxFragment(node.parent))&&node.expression)literal(node.expression);
   ts.forEachChild(node,visit);
  };
  visit(file);if(!edits.length)return;
  let code=source;for(const e of edits.sort((a,b)=>b.start-a.start))code=code.slice(0,e.start)+e.text+code.slice(e.end);
  return {code:`import {translate as __uiTranslate} from '/src/i18n';\n${code}`,map:null};
 }};
}
