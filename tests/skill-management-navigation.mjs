export async function openNewPlatformForm(page){
 await page.getByRole('button',{name:'创建技能',exact:true}).click();
 await page.getByRole('button',{name:'使用表单配置'}).click();
}
export async function openAssistantSettings(page){
 await page.getByRole('button',{name:'助手设置',exact:true}).click();
}
export async function skillMenu(page,name,action){
 const card=page.locator('.scard').filter({has:page.getByRole('heading',{name,exact:true})});
 await card.getByRole('button',{name:name+'更多操作'}).click();
 await card.getByRole('button',{name:action,exact:true}).click();
}
