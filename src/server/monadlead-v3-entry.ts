/** Standalone Node service. Pilot CLI has no listening socket and always sends test_mode=yes. */
import { createServer } from 'node:http';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createV3Db, createV3Handler } from './monadlead-v3';
import { PILOT_SLUG } from './monadlead-v3-catalog';

const pilot=process.argv.includes('--pilot');
if(!pilot && process.env.MONADLEAD_V3_MODE!=='live')throw Error('Live activation must be explicit');
const dir=process.env.MONADLEAD_V3_STATE_DIR;
if(!dir||!dir.startsWith('/'))throw Error('Absolute private state directory required');
process.umask(0o077);
mkdirSync(dir,{recursive:true,mode:0o700});chmodSync(dir,0o700);
const db=createV3Db(join(dir,pilot?'pilot.sqlite':'orders.sqlite'));
chmodSync(join(dir,pilot?'pilot.sqlite':'orders.sqlite'),0o600);
const apiKey=process.env.MONADLEAD_V3_API_KEY||'';
if(!apiKey)throw Error('New MonadLead v3 key missing');
const handle=createV3Handler({db,apiKey,salt:process.env.ORDER_HASH_SALT||'',mode:pilot?'pilot':'live',
  turnstileSecret:process.env.TURNSTILE_SECRET_KEY,sheetUrl:process.env.LEADS_SHEET_URL,sheetToken:process.env.LEADS_SHEET_TOKEN,
  background:p=>{void p.catch(()=>console.warn('lead_archive_failed'));}});
if(pilot){
  // Identical validation/mapping/transport as live, but isolated DB, fixed test data and explicit test_mode.
  const body={productSlug:PILOT_SLUG,firstName:'Test',lastName:'Test',phone:'0601234567',packageId:'1-komad',consent:true,website:'',startedAt:Date.now()-4000,idempotencyKey:'zdravica-v3-altea-pilot-20261222'};
  const r=await handle(new Request('https://zdravica.rs/api/order/',{method:'POST',headers:{'content-type':'application/json','origin':'https://zdravica.rs','referer':'https://zdravica.rs/ponude/rs/altea/'},body:JSON.stringify(body)}));
  const result=await r.json() as any;
  console.log(JSON.stringify({http:r.status,status:result.status,code:result.code,offer_id:result.preview?.offer_id,lead_id:result.orderId,click_id:result.preview?.click_id,partner_click_id:result.preview?.partner_click_id,provider_http:result.preview?.http_status}));
  db.close();if(r.status!==202||result.code!=='v3_test_created')process.exitCode=1;
}else{
  const port=Number(process.env.PORT||4377);
  const srv=createServer(async(req,res)=>{
    const send=(status:number,obj:unknown)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-robots-tag':'noindex'});res.end(JSON.stringify(obj));};
    try{
      const path=(req.url||'').split('?')[0];
      if(path==='/healthz'&&req.method==='GET')return send(200,{ok:true,version:'monadlead-v3'});
      if(path!=='/api/order'&&path!=='/api/order/')return send(404,{status:'error'});
      if(req.method!=='POST')return send(405,{status:'error',code:'method'});
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of req){const b=Buffer.from(chunk);size+=b.length;if(size>12000){send(413,{status:'error',code:'invalid_request'});return;}chunks.push(b);}
      const headers=new Headers();
      for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);
      // Only bind loopback. Nginx must overwrite X-Real-IP, not trust customer headers.
      const candidate=headers.get('x-real-ip')||'';
      const ip=/^[0-9a-fA-F:.]{3,45}$/.test(candidate)?candidate:undefined;
      const r=await handle(new Request('https://zdravica.rs/api/order/',{method:'POST',headers,body:Buffer.concat(chunks).toString('utf8')}),ip);
      res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());
    }catch{if(!res.headersSent)send(503,{status:'error',code:'server_error',message:'Servis za porudžbine trenutno nije dostupan.'});else res.end();}
  });
  srv.listen(port,'127.0.0.1');
  let recovering=false;
  const timer=setInterval(async()=>{
    if(recovering)return;
    recovering=true;
    try{await handle.recoverOne();}catch{console.warn('lead_queue_recovery_error');}
    finally{recovering=false;}
  },3000);
  timer.unref();
}
