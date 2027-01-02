const referenceNames:Record<string,string>={
 'error-types':'错因分类','examples':'参考内容','feedback-format':'反馈格式',
 'overview':'概览','guidelines':'使用指南','instructions':'操作说明','faq':'常见问题'
};

/** Prefer a Chinese document heading, keeping the package path unchanged. */
export function skillReferenceLabel(path:string,content:string,index:number){
 const heading=content.match(/^\s{0,3}#{1,3}\s+(.+)$/m)?.[1].trim().replace(/\s+#+$/,'').slice(0,80);
 if(heading&&/\p{Script=Han}/u.test(heading))return heading;
 const name=path.split('/').at(-1)?.replace(/\.(md|txt)$/i,'')||'';
 if(referenceNames[name.toLowerCase()])return referenceNames[name.toLowerCase()];
 if(/\p{Script=Han}/u.test(name))return name.replace(/[-_]/g,' ');
 return '参考资料 '+(index+1);
}
