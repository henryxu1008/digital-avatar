// Include module loading and IndexedDB migration in the navigation budget.
// Action timeouts below the fixture still measure the actual interaction.
export function waitForProject(page,timeout=30000){
 return page.locator('#root > *').first().waitFor({state:'attached',timeout});
}
