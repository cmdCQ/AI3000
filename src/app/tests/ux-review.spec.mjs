import { test, expect } from '@playwright/test';

test.beforeEach(async ({page})=>{
 await page.route('https://**/*', r=>r.abort());
 await page.route('**/api/**',r=>r.fulfill({status:404,json:{error:'fixture endpoint'}}));
 await page.addInitScript(()=>{localStorage.setItem('ann_guest_shown',String(Date.now()));});
});
for(const width of [320,390,1280]){
 test(`UX public screens ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/announcement',r=>r.fulfill({json:{content:'# 公告\n测试公告'}}));
  for(const path of ['/','/hexagrams/','/my/','/login/','/register/','/forgot-password/','/suggestion/','/legal/','/mhys/','/liuyao/']){
   await page.goto(path);await page.locator('#root').waitFor();
   await expect.poll(()=>page.locator('#root').innerText()).not.toBe('');
   const text=await page.locator('body').innerText();
   expect(text).not.toMatch(/今日额度|本版还没做|欢迎来到易三千.*正式上线/);
   expect(await page.locator('a[href*="faka.somtfly.com"]').count()).toBe(0);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   if(path==='/')await expect(page.locator('#announcementTrack')).toHaveText('查看公告');
   if(path==='/hexagrams/')await expect(page.locator('details')).not.toHaveAttribute('open');
  }
  expect(errors).toEqual([]);
 });
}
test('命盘网络错误可重新加载而非宣称删除',async({page})=>{
 await page.addInitScript(()=>{document.cookie='sqw_username=fixture; path=/';document.cookie='sqw_token=fixture-token; path=/';});
 let count=0;
 await page.route('**/api/charts/**',r=>{count++;return r.fulfill({status:count===1?500:404,json:{error:'fixture'}});});
 await page.goto('/my-charts/?id=fixture');
 await expect(page.getByText('命盘加载失败',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'重新加载',exact:true}).click();
 await expect(page.getByText('命盘不存在或已删除',{exact:true})).toBeVisible();
 expect(count).toBe(2);
});
