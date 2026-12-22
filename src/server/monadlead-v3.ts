import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { getMarket } from '../config/countries';
import { validateOrderFields } from '../lib/order/validate';
import { cleanValue, sanitizeAttribution, pickUtm, deriveChannel, firstClickId } from '../lib/tracking';
import { orderMessages, type OrderApiResponse } from '../lib/order/messages';
import { archiveLead, belgradeTimestamp, type LeadArchiveRecord } from '../lib/order/lead-archive';
import { v3Catalog, PILOT_SLUG } from './monadlead-v3-catalog';

export const V3_URL = 'https://v3.monadlead.com/api/v1/public/leads';
const SITE = 'https://zdravica.rs';
type V3Payload = Record<string, string | number>;
type Result = { ok: true; id: string; clickId?: string; http: number } |
  { ok: false; kind: string; http: number; field?: 'phone'|'name'|'other'; retryAfter?: number };
function safeId(v: unknown) {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  return /^[a-zA-Z0-9_-]{1,100}$/.test(s) ? s : undefined;
}
export function parseV3Response(http: number, body: unknown): Result {
  const b = body as any;
  const id = safeId(b?.data?.id), clickId = safeId(b?.data?.click_id);
  if ((http === 200 || http === 201) && b?.ok === true && id && !b?.error) return { ok:true,id,clickId,http };
  const fields = b?.error?.fields;
  const keys = fields && typeof fields === 'object' ? Object.keys(fields).concat(Array.isArray(fields) ? fields.map(f => typeof f === 'string' ? f : String(f?.field??'')) : []) : [];
  const field = keys.includes('phone') ? 'phone' : keys.includes('name') ? 'name' : 'other';
  if (http === 400) return {ok:false,kind:'validation',http,field};
  if ([401,403,404].includes(http)) return {ok:false,kind:'config',http};
  if (http===409||http===422) return {ok:false,kind:'unavailable',http};
  if (http===429) {
    const n=Number(b?.error?.details?.retry_after_seconds);
    return {ok:false,kind:'rate_limited',http,retryAfter:Number.isFinite(n)&&n>=0 ? Math.max(1,Math.ceil(n)) : 5};
  }
  return {ok:false,kind:(http>=500||http>=200&&http<300)?'server':'rejected',http};
}
export function createV3Db(path: string) {
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
   CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, idem TEXT NOT NULL UNIQUE,
     phonehash TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL,
     created INTEGER NOT NULL, changed INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
     next_attempt INTEGER NOT NULL DEFAULT 0, upstream_id TEXT, click_id TEXT, http INTEGER, kind TEXT, local TEXT);
   CREATE INDEX IF NOT EXISTS leads_phone ON leads(phonehash,created);
   CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, n INTEGER NOT NULL, expires INTEGER NOT NULL);`);
  if (!(db.prepare('PRAGMA table_info(leads)').all() as {name:string}[]).some(c=>c.name==='local')) db.exec('ALTER TABLE leads ADD COLUMN local TEXT');
  return db;
}
type Row={id:string;idem:string;phonehash:string;payload:string;status:string;created:number;changed:number;attempts:number;next_attempt:number;upstream_id:string|null;click_id:string|null;http:number|null;kind:string|null;local:string|null};
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const wait=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
function safePage(value: unknown, own:boolean) {
  try {
    const u=new URL(String(value)); if(!['https:','http:'].includes(u.protocol)||u.username||u.password) return undefined;
    if(own&&!['zdravica.rs','www.zdravica.rs'].includes(u.hostname)) return;
    // Do not forward arbitrary query strings (which may contain private form data).
    return (u.origin+u.pathname).slice(0,500);
  } catch { return; }
}
const response=(status:number,body:OrderApiResponse,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex','X-Zdravica-Order-API':'monadlead-v3',...extra}});
const fail=(status:number,code:keyof typeof orderMessages,extra:Partial<OrderApiResponse>={})=>response(status,{status:status===429?'rate_limited':'error',message:orderMessages[code],code,...extra});
export function createV3Handler(opts:{db:DatabaseSync; apiKey:string; salt:string; mode:'pilot'|'live'; fetchImpl?:typeof fetch; now?:()=>number; sleep?:(ms:number)=>Promise<void>; turnstileSecret?:string; sheetUrl?:string; sheetToken?:string; background?:(p:Promise<unknown>)=>void}) {
  if(!opts.salt || opts.salt.length<16) throw Error('Order hash salt missing');
  const db=opts.db, net=opts.fetchImpl??fetch, now=opts.now??Date.now, sleep=opts.sleep??wait, pilot=opts.mode==='pilot';
  const secretHash=(v:string)=>hash(opts.salt+':'+v);
  async function sendRow(row:Row):Promise<Result> {
    const t=now();
    if(row.attempts>=4) {
      db.prepare("UPDATE leads SET status='uncertain',changed=? WHERE id=? AND status<>'created'").run(t,row.id);
      return {ok:false,kind:'timeout',http:0};
    }
    const locked=db.prepare("UPDATE leads SET status='sending',changed=? WHERE id=? AND (status IN ('queued','retry') OR status='sending' AND changed<=?)").run(t,row.id,t-120000);
    if(!locked.changes)return {ok:false,kind:'in_progress',http:409};
    const stored=JSON.parse(row.payload) as V3Payload;
    let r:Result={ok:false,kind:'network',http:0}, attempts=row.attempts;
    const deadline=t+19000;
    while(attempts<4){
      attempts++;db.prepare('UPDATE leads SET attempts=?,changed=? WHERE id=?').run(attempts,now(),row.id);
      try{
        const res=await net(V3_URL,{method:'POST',redirect:'error',headers:{'X-Api-Key':opts.apiKey,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(stored),signal:AbortSignal.timeout(4000)});
        let data:unknown;try{data=await res.json();}catch{}
        r=parseV3Response(res.status,data);
      }catch(e){r={ok:false,kind:['TimeoutError','AbortError'].includes((e as Error).name)?'timeout':'network',http:0};}
      if(r.ok)break;
      if(!['network','timeout','server','rate_limited'].includes(r.kind)||attempts>=4)break;
      const delay=r.retryAfter!==undefined?r.retryAfter*1000:300*attempts;
      if(now()+delay+4000>deadline)break;
      await sleep(delay);
    }
    if(r.ok){
      db.prepare("UPDATE leads SET status='created',changed=?,upstream_id=?,click_id=?,http=?,kind=NULL,next_attempt=0 WHERE id=?").run(now(),r.id,r.clickId??null,r.http,row.id);
      if(!pilot&&opts.sheetUrl&&opts.sheetToken&&row.local){
        const record=JSON.parse(row.local) as LeadArchiveRecord;
        const p=archiveLead({...record,monadlead_order_id:r.id},{url:opts.sheetUrl,token:opts.sheetToken,fetchImpl:net}).then(ok=>{
          if(!ok) console.warn(JSON.stringify({event:'lead_archive_failed',id:row.id}));
          else db.prepare('UPDATE leads SET local=NULL WHERE id=?').run(row.id);
        });
        if(opts.background)opts.background(p);
        else await p;
      }
    } else {
      const retryable=['network','timeout','server','rate_limited'].includes(r.kind);
      const status=retryable ? attempts>=4?'uncertain':'retry' : 'rejected';
      db.prepare('UPDATE leads SET status=?,changed=?,http=?,kind=?,next_attempt=? WHERE id=?').run(status,now(),r.http,r.kind,r.retryAfter?now()+r.retryAfter*1000:now()+1000,row.id);
      console.warn(JSON.stringify({event:'monadlead_v3_rejected',offer:stored.offer_id,kind:r.kind,http:r.http}));
    }
    return r;
  }
  async function recoverOne() {
    if(pilot)return;
    const t=now();
    // Recover durable orders after a disconnect or process restart. A single worker,
    // a DB claim and the same immutable provider ID prevent duplicate delivery.
    const row=db.prepare("SELECT * FROM leads WHERE (status IN ('queued','retry') AND next_attempt<=?) OR (status='sending' AND changed<=?) ORDER BY created LIMIT 1").get(t,t-120000) as Row|undefined;
    if(row)await sendRow(row);
  }
  async function handle(request:Request, ip?:string):Promise<Response> {
    if(request.method!=='POST') return response(405,{status:'error',message:orderMessages.invalid_request,code:'method'},{Allow:'POST'});
    if(!opts.apiKey) return fail(503,'config_error');
    const origin=request.headers.get('origin');
    if(origin && origin!==SITE && origin!=='https://www.zdravica.rs' && origin!=='https://lamena.io') return fail(403,'invalid_request');
    if(!request.headers.get('content-type')?.includes('application/json')) return fail(415,'invalid_request');
    const raw=await request.text(); if(Buffer.byteLength(raw)>12000)return fail(413,'invalid_request');
    let body:Record<string,unknown>; try{body=JSON.parse(raw); if(!body||typeof body!=='object'||Array.isArray(body))throw 0;}catch{return fail(400,'invalid_request');}
    const t=now();
    if(cleanValue(body.website)||cleanValue(body.company_url))return fail(400,'bot_suspected');
    if(!Number.isFinite(Number(body.startedAt))||t-Number(body.startedAt)<2500)return fail(400,'too_fast');
    // IP comes from the existing trusted Nginx reverse proxy, never from form JSON.
    const key=secretHash('rate:'+ (ip||'unknown'));
    db.prepare('DELETE FROM rate WHERE expires<=?').run(t);
    db.prepare('INSERT INTO rate(key,n,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1').run(key,t+600000);
    if(Number((db.prepare('SELECT n FROM rate WHERE key=?').get(key) as any).n)>10)return fail(429,'rate_limited');
    const slug=cleanValue(body.productSlug,80)||'';
    const cat=v3Catalog(slug);
    if(!cat||!cat.available||!cat.mapped||!cat.price||(pilot&&cat.canonicalSlug!==PILOT_SLUG))return fail(409,'unavailable');
    if(body.geo!==undefined && String(body.geo).toUpperCase()!==cat.geo)return fail(400,'invalid_request');
    if(opts.turnstileSecret && !pilot){
      const token=cleanValue(body.turnstileToken,2048);
      let ok=false;
      if(token)try{
        const form=new URLSearchParams({secret:opts.turnstileSecret,response:token});if(ip)form.set('remoteip',ip);
        const r=await net('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form,signal:AbortSignal.timeout(4000)});
        ok=(await r.json() as any).success===true;
      }catch{}
      if(!ok)return fail(400,'captcha_failed');
    }
    const v=validateOrderFields({firstName:String(body.firstName??''),lastName:String(body.lastName??''),phone:String(body.phone??''),packageId:String(body.packageId??''),consent:body.consent===true},{market:getMarket(cat.geo),packageIds:cat.packages.map(p=>p.id),requireConsent:true});
    if(!v.ok)return response(400,{status:'invalid',message:orderMessages.crm_validation,code:'validation',fieldErrors:v.fieldErrors});
    const f=v.value, pkg=cat.packages.find(p=>p.id===f.packageId)!;
    const clientId=cleanValue(body.idempotencyKey,64);
    if(!clientId||! /^[A-Za-z0-9-]{8,64}$/.test(clientId))return fail(400,'invalid_request');
    const idem=secretHash((pilot?'test:':'live:')+clientId);
    const phonehash=secretHash((pilot?'test:':'live:')+cat.canonicalSlug+':'+f.phoneE164);
    let row=db.prepare('SELECT * FROM leads WHERE idem=?').get(idem) as Row|undefined;
    const attribution=sanitizeAttribution(body.attribution), utm=pickUtm(attribution);
    // Only the generic partner-approved search tag for actual organic search.
    // Paid/affiliate click IDs override contradictory campaign labels.
    const channel=deriveChannel(attribution,'zdravica.rs');
    const organicSearch=!firstClickId(attribution)
      && channel.medium.toLowerCase()==='organic'
      && ['google','bing','yahoo','duckduckgo','yandex','ecosia'].includes(channel.source.toLowerCase());
    // No landing URL, referrer, click ID, UTM or visitor data leaves for the provider.
    const payload:V3Payload={
      offer_id:cat.mapped.id,country_code:cat.geo,name:f.firstName+' '+f.lastName,phone:f.phoneE164,
      quantity:pkg.quantity,partner_click_id:row?.id??randomUUID(),
    };
    if(organicSearch)payload.traffic_source='search';
    if(pilot)payload.test_mode='yes';
    const local:LeadArchiveRecord={created_at:belgradeTimestamp(t),status:'poslato',country:cat.geo,product_slug:cat.canonicalSlug,product_name:cat.name,offer_id:String(cat.mapped.id),package:pkg.label,price:pkg.newPrice,currency:cat.price.currency,first_name:f.firstName,last_name:f.lastName,phone:f.phoneE164,phone_national:f.phoneNational,utm_source:utm.utm_source,utm_medium:utm.utm_medium,utm_campaign:utm.utm_campaign,page:safePage(request.headers.get('referer'),true)??SITE+'/ponude/'+cat.geo.toLowerCase()+'/'+cat.slug+'/'};
    // A definitive provider validation failure can be corrected; an ambiguous
    // delivery may never be reset or sent under a new ID.
    if(row?.status==='rejected'&&row.kind==='validation'){
      const prev=JSON.parse(row.payload);
      if(row.phonehash!==phonehash||prev.name!==payload.name||prev.quantity!==payload.quantity){
        db.prepare('UPDATE leads SET idem=? WHERE id=?').run('rejected:'+row.id,row.id);
        row=undefined;payload.partner_click_id=randomUUID();
      }
    }
    if (row) {
      const prev=JSON.parse(row.payload);
      if(row.phonehash!==phonehash||prev.offer_id!==payload.offer_id||prev.quantity!==payload.quantity||prev.name!==payload.name)return fail(409,'invalid_request');
    } else {
      const prior=db.prepare("SELECT * FROM leads WHERE phonehash=? AND created>? AND status IN ('created','queued','sending','retry','uncertain') ORDER BY created DESC LIMIT 1").get(phonehash,t-1800000) as Row|undefined;
      if(prior)return prior.status==='created' ? response(409,{status:'duplicate',message:orderMessages.duplicate,code:'duplicate'}) : fail(409,'timeout_uncertain');
      db.prepare('INSERT INTO leads(id,idem,phonehash,payload,status,created,changed,local) VALUES(?,?,?,?,?,?,?,?)').run(String(payload.partner_click_id),idem,phonehash,JSON.stringify(payload),'queued',t,t,opts.sheetUrl&&opts.sheetToken&&!pilot?JSON.stringify(local):null);
      row=db.prepare('SELECT * FROM leads WHERE idem=?').get(idem) as Row;
    }
    const success=(r:Row)=>pilot?response(202,{status:'test_mode',code:'v3_test_created',message:'Test lead je potvrđen na novoj MonadLead platformi. Nije prava porudžbina.',orderId:r.upstream_id??undefined,preview:{offer_id:cat.mapped!.id,partner_click_id:r.id,http_status:r.http,click_id:r.click_id}}):response(200,{status:'created',message:orderMessages.success,orderId:r.upstream_id??undefined});
    if(row.status==='created')return success(row);
    if(row.status==='rejected')return fail(409,'unavailable');
    if(row.status==='sending'&&t-row.changed<120000)return response(409,{status:'in_progress',message:orderMessages.in_progress,code:'in_progress'});
    if(row.attempts>=4)return fail(504,'timeout_uncertain');
    if(row.next_attempt>t)return response(429,{status:'rate_limited',message:orderMessages.rate_limited,code:'rate_limited'},{'Retry-After':String(Math.ceil((row.next_attempt-t)/1000))});
    const r=await sendRow(row);
    if(r.ok)return success(db.prepare('SELECT * FROM leads WHERE id=?').get(row.id) as Row);
    if(r.kind==='in_progress')return response(409,{status:'in_progress',message:orderMessages.in_progress,code:'in_progress'});
    const retryable=['network','timeout','server','rate_limited'].includes(r.kind);
    if(r.kind==='rate_limited')return response(429,{status:'rate_limited',message:orderMessages.rate_limited,code:'rate_limited'},{'Retry-After':String(r.retryAfter??5)});
    if(r.kind==='validation')return response(400,{status:'invalid',message:orderMessages.crm_validation,code:'crm_validation',fieldErrors:r.field==='phone'?{phone:orderMessages.crm_phone}:r.field==='name'?{firstName:orderMessages.crm_name}:undefined});
    if(r.kind==='unavailable')return fail(409,'unavailable');
    if(retryable)return fail(504,'timeout_uncertain');
    return fail(502,'config_error');
  }
  return Object.assign(handle,{recoverOne});
}
