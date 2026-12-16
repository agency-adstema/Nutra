/** Local mobile GEO matrix. Use PUBLIC_CATALOG_ORDER_SUBMISSIONS=true npm run build first.
 * No external navigation or order requests: all API responses are intercepted and the local server is test-only.
 */
import { chromium } from 'playwright-core'; import {spawn} from 'node:child_process';
const server=spawn(process.execPath,['dist/server/entry.mjs'],{env:{...process.env,PORT:'4608',HOST:'127.0.0.1',ORDER_MODE:'test'},stdio:'ignore'}); const origin='http://127.0.0.1:4608';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/google-chrome',args:['--no-sandbox']});
const report={};
try{
 for(let i=0;i<30;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 for(const [geo,path,phone] of [['RS','/zglobovi-i-bolovi/nautubone/','060 123 45 67'],['BA','/ponude/ba/nautubone/','061 123 456'],['HR','/ponude/hr/nautubone/','091 234 5678']]){
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 await ctx.route('**/*', route => route.request().url().startsWith(origin+'/') ? route.continue() : route.abort());
 const page=await ctx.newPage(); await page.addInitScript(()=>{localStorage.setItem('bk_consent',JSON.stringify({analytics:true,v:1}));window._events=[];addEventListener('bk:track',e=>_events.push(e.detail));});
 let mode='created'; const seen=[];
 await page.route('**/api/order/',async route=>{seen.push(route.request().postDataJSON().packageId); return route.fulfill({status:mode==='created'?200:mode==='api'?503:400,contentType:'application/json',body:JSON.stringify(mode==='created'?{status:'created',message:'Mock success',orderId:'ORDER_PRIVATE'}:mode==='api'?{status:'error',message:'Mock error',code:'server_error'}:{status:'created',message:'Not an actual success'})})});
 const choices=await (async()=>{await page.goto(origin+path); const raw=await page.locator('[data-order-form]').getAttribute('data-config',{timeout:3500});return JSON.parse(raw).packageIds})();
 for (const [i,pkg] of choices.entries()){
 await page.goto(origin+path);
 if(i===0){await page.locator('[data-submit]').click();const errors=await page.evaluate(()=>_events.filter(e=>e.event==='form_error'));if(!errors.some(x=>x.params.error_field==='firstName'&&x.params.error_type==='missing_field'))throw Error(geo+' validation missing');}
 await page.fill('#of-first','Mock');await page.fill('#of-last','Test');await page.fill('#of-phone',phone);
 const pkgurl=page.locator('input[type=radio][name=packageId]').filter({visible:true});
 if(await pkgurl.count()) await page.locator('input[type=radio][name=packageId][value="'+pkg+'"]').check();
 if(await page.locator('input[name=consent]').count()) await page.check('input[name=consent]');
 if(i===0){
 for(const failure of ['api','falseCreated']){mode=failure;await page.locator('[data-submit]').click();await page.locator('[data-order-status][data-kind=error]').waitFor();if(await page.evaluate(()=>_events.some(e=>e.event==='generate_lead')))throw Error(geo+' false success');}
 }
 mode='created';
 await page.locator('[data-submit]').click(); await page.locator('[data-order-status][data-kind=success]').waitFor();
 const events=await page.evaluate(()=>_events);
 const leads=events.filter(e=>e.event==='generate_lead');
 if(!events.some(e=>e.event==='view_item'&&e.params.geo===geo)||!events.some(e=>e.event==='order_submit')||leads.length!==1||JSON.stringify(leads[0].params)!==JSON.stringify({geo,lead_source:'order_form'}))throw Error(JSON.stringify(events));
 }
 report[geo]={packages:choices.length,interceptedRequests:seen.length}; await ctx.close();
 }
 console.log(report);
}finally{await browser.close();server.kill()}
