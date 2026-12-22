import ts from 'typescript';

// Only presentation strings are translated. Identifiers, form values and user content stay intact.
export function uiLanguagePlugin(){
 return {name:'ui-language-literals',enforce:'pre',transform(source,id){
  if(!/\/src\/.*\.tsx(?:\?|$)/.test(id.replaceAll('\\','/'))||!/[\u3400-\u9fff]/.test(source))return;
  const file=ts.createSourceFile(id,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),edits=[];
  const chinese=s=>/[\u3400-\u9fff]/.test(s);
  const add=(start,end,text)=>edits.push({start,end,text});
  const wrap=node=>add(node.getStart(file),node.end,`__uiTranslate(${JSON.stringify(node.text)})`);
  const presentation=node=>{
   if(ts.isStringLiteral(node)&&chinese(node.text))wrap(node);
   else if(ts.isConditionalExpression(node)){presentation(node.whenTrue);presentation(node.whenFalse)}
   else if(ts.isParenthesizedExpression(node))presentation(node.expression);
   else if(ts.isBinaryExpression(node)){
    if(node.operatorToken.kind===ts.SyntaxKind.PlusToken){presentation(node.left);presentation(node.right)}
    else if([ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind))presentation(node.right);
   }
  };
  const cleanText=raw=>raw.replace(/\r/g,'').split('\n').map((line,i,lines)=>{
   let s=line.replace(/\t/g,' ');if(i>0)s=s.replace(/^ +/,'');if(i<lines.length-1)s=s.replace(/ +$/,'');return s;
  }).filter(Boolean).join(' ');
  const literalOnlyAncestor=node=>{
   for(let p=node.parent;p;p=p.parent)if(ts.isJsxElement(p)&&['code','pre','textarea','script','style'].includes(p.openingElement.tagName.getText(file)))return true;
   return false;
  };
  const visit=node=>{
   if(ts.isJsxElement(node)&&node.openingElement.tagName.getText(file)==='option'){
    const explicit=node.openingElement.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.getText(file)==='value');
    if(!explicit){
     // An implicit option value is its text. Preserve it before translating the label.
     if(node.children.length!==1||!ts.isJsxText(node.children[0]))return;
     const value=node.children[0].text.trim();
     if(chinese(value))add(node.openingElement.end-1,node.openingElement.end-1,` value={${JSON.stringify(value)}}`);
    }
   }
   if(ts.isJsxText(node)){
    if(!literalOnlyAncestor(node)&&chinese(node.text)){
     const clean=cleanText(source.slice(node.pos,node.end));
     if(clean)add(node.pos,node.end,`{__uiTranslate(${JSON.stringify(clean)})}`);
    }
    return;
   }
   if(ts.isJsxAttribute(node)&&['placeholder','title','aria-label','aria-description','alt'].includes(node.name.getText(file))&&node.initializer){
    if(ts.isStringLiteral(node.initializer)&&chinese(node.initializer.text)){
     add(node.initializer.getStart(file),node.initializer.end,`{__uiTranslate(${JSON.stringify(node.initializer.text)})}`);return;
    }
    if(ts.isJsxExpression(node.initializer)&&node.initializer.expression)presentation(node.initializer.expression);
    return;
   }
   if(ts.isJsxExpression(node)&&(ts.isJsxElement(node.parent)||ts.isJsxFragment(node.parent))&&node.expression&&!literalOnlyAncestor(node))presentation(node.expression);
   if(ts.isCallExpression(node)&&node.arguments.length&&ts.isStringLiteral(node.arguments[0])&&chinese(node.arguments[0].text)){
    const callee=node.expression.getText(file);
    if(['window.confirm','window.alert','notify','setToast'].includes(callee))wrap(node.arguments[0]);
   }
   ts.forEachChild(node,visit);
  };
  visit(file);if(!edits.length)return;
  let code=source;for(const e of edits.sort((a,b)=>b.start-a.start))code=code.slice(0,e.start)+e.text+code.slice(e.end);
  return {code:`import {translate as __uiTranslate} from '/src/i18n';\n${code}`,map:null};
 }};
}
