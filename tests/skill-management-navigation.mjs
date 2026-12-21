export async function openNewPlatformForm(page){
 await page.getByRole('button',{name:'创建技能',exact:true}).click();
 await page.getByRole('button',{name:'使用表单配置'}).click();
}
export async function openAssistantSettings(page){
 const origin=new URL(page.url()).origin;
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('模型管理'));
 await page.reload();
 await page.getByText('技能生成服务',{exact:true}).first().click();
}
export async function openSkillManagement(page){
 const origin=new URL(page.url()).origin;
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));
 await page.reload();
}
export async function skillMenu(page,name,action){
 const card=page.locator('.scard').filter({has:page.getByRole('heading',{name,exact:true})});
 await card.getByRole('button',{name:name+'更多操作'}).click();
 await card.getByRole('button',{name:action,exact:true}).click();
}
