import { describe,it,expect,vi } from 'vitest';
import { offers } from '../src/data/offers';
import { v3Catalog } from '../src/server/monadlead-v3-catalog';
import { createV3Db,createV3Handler,parseV3Response,V3_URL } from '../src/server/monadlead-v3';
const NOW=1800000000000;
const KEY='test-key-never-log';
const salt='0123456789abcdef0123456789abcdef';
const phones={RS:'0601234567',BA:'061123456',HR:'0911234567'};
const international={RS:'+381601234567',BA:'+38761123456',HR:'+385911234567'};
function req(slug:string,phone:string,extra:Record<string,unknown>={}){
  return new Request('https://zdravica.rs/api/order/',{method:'POST',headers:{'content-type':'application/json','origin':'https://zdravica.rs','referer':'https://zdravica.rs/ponude/rs/altea/?private=hidden','user-agent':'Mock browser'},body:JSON.stringify({productSlug:slug,firstName:'Test',lastName:'Test',phone,packageId:'1-komad',consent:true,website:'',startedAt:NOW-5000,idempotencyKey:'test-12345678',attribution:{utm_source:'google',sub_10:'abc'},...extra})});
}
const ok=(status=201)=>new Response(JSON.stringify({ok:true,data:{id:'lead-1',click_id:'click-1'}}),{status});
function setup(mode:'live'|'pilot'='live',impl:(i:number)=>Response|Promise<Response>=()=>ok()){
  const calls:any[]=[];
  const db=createV3Db(':memory:');
  const fetchImpl=vi.fn(async(url,init)=>{calls.push({url,headers:init.headers,body:JSON.parse(init.body as string)});return impl(calls.length);}) as unknown as typeof fetch;
  const h=createV3Handler({db,apiKey:KEY,salt,mode,fetchImpl,now:()=>NOW,sleep:async()=>{}});
  return {h,calls,db};
}
describe('MonadLead v3',()=>{
  it('covers exactly 162 public offers: 155 correct price tier and 7 held',()=>{
    const active:Record<string,number>={RS:0,BA:0,HR:0};
    const held:Record<string,number>={RS:0,BA:0,HR:0};
    for(const o of offers){const c=v3Catalog(o.geo.toLowerCase()+'-'+o.slug)!;expect(c).toBeDefined();if(c.available){active[o.geo]++;expect(c.price!.type).toBe(c.mapped!.tier);}else held[o.geo]++;}
    expect(active).toEqual({RS:52,BA:64,HR:39});expect(held).toEqual({RS:1,BA:1,HR:5});
    expect(v3Catalog('rs-dia-caps')?.mapped?.id).toBe(252);
    expect(v3Catalog('rs-dia-drops')?.mapped?.id).toBe(259);
    expect(v3Catalog('ba-celluless')?.mapped?.id).toBe(200);
    expect(v3Catalog('hr-apolloss')?.mapped?.id).toBe(135);
    expect(v3Catalog('bonecontrol')?.mapped?.id).toBe(889);
    expect(v3Catalog('rs-slim-ease')).toBeUndefined();
  });
  it('validates every active catalog package through mock transport; never accepts browser offer IDs',async()=>{
    for(const o of offers){
      const c=v3Catalog(o.geo.toLowerCase()+'-'+o.slug)!;
      for(const pkg of c.packages){
        const {h,calls,db}=setup();
        const r=await h(req(c.canonicalSlug,phones[o.geo],{packageId:pkg.id,offer_id:111111}), '203.0.113.7');
        if(!c.available){expect(r.status).toBe(409);expect(calls).toHaveLength(0);}
        else{
          expect(r.status,c.canonicalSlug+' '+pkg.id).toBe(200);expect(calls).toHaveLength(1);
          expect(calls[0].url).toBe(V3_URL);expect(calls[0].headers['X-Api-Key']).toBe(KEY);
          expect(calls[0].body).toMatchObject({offer_id:c.mapped!.id,country_code:o.geo,phone:international[o.geo],quantity:pkg.quantity});
          expect(calls[0].body).not.toHaveProperty('api_key');expect(calls[0].body).not.toHaveProperty('test_mode');
          expect(Object.keys(calls[0].body).sort()).toEqual(['country_code','name','offer_id','partner_click_id','phone','quantity']);
          expect(db.prepare('SELECT status,upstream_id FROM leads').get()).toMatchObject({status:'created',upstream_id:'lead-1'});
        }
        db.close();
      }
    }
  });
  it.each([
    [{referrer:'https://www.google.rs/'},'search'],
    [{referrer:'https://www.bing.com/'},'search'],
    [{utm_source:'google',utm_medium:'organic'},'search'],
    [{utm_source:'Google',utm_medium:'Organic'},'search'],
    [{utm_source:'google',utm_medium:'organic',gclid:'paid-click'},undefined],
    [{referrer:'https://google.com/',gclid:'paid-click'},undefined],
    [{utm_source:'google',utm_medium:'cpc'},undefined],
    [{utm_source:'facebook',utm_medium:'organic'},undefined],
    [{referrer:'https://www.facebook.com/'},undefined],
    [{referrer:'https://zdravica.rs/'},undefined],
    [{},undefined],
  ])('only sends generic search for organic attribution %o',async(attribution,expected)=>{
    const {h,calls,db}=setup();
    expect((await h(req('rs-altea',phones.RS,{attribution,traffic_source:'SEO'}))).status).toBe(200);
    expect(calls[0].body.traffic_source).toBe(expected);
    const fields=['country_code','name','offer_id','partner_click_id','phone','quantity',...(expected?['traffic_source']:[])];
    expect(Object.keys(calls[0].body).sort()).toEqual(fields.sort());db.close();
  });
  it('pilot exactly one offer, always test_mode=yes, no created event, idempotent',async()=>{
    const {h,calls,db}=setup('pilot');
    expect((await h(req('ba-altea',phones.BA))).status).toBe(409);
    expect(calls).toHaveLength(0);
    const r=await h(req('rs-altea',international.RS));expect(r.status).toBe(202);
    expect(await r.json()).toMatchObject({status:'test_mode',code:'v3_test_created',orderId:'lead-1'});
    expect((await h(req('rs-altea',phones.RS))).status).toBe(202);
    expect(calls).toHaveLength(1);expect(calls[0].body).toMatchObject({offer_id:864,test_mode:'yes',phone:international.RS});
    db.close();
  });
  it('rejects invalid phone, missing name, honeypot, lack of consent, unknown GEO',async()=>{
    const {h,calls,db}=setup();
    for(const extra of [{firstName:''},{phone:'+385911234567'},{website:'spam'},{consent:false},{geo:'BA'}]){
      expect((await h(req('rs-altea',phones.RS,extra))).status).toBe(400);
    }
    expect(calls).toHaveLength(0);db.close();
  });
  it('double click locks while sending and retried id returns cached success',async()=>{
    let release!:()=>void; const gate=new Promise<void>(r=>release=r);
    const {h,calls,db}=setup('live',async()=>{await gate;return ok();});
    const p=h(req('rs-altea',phones.RS));await Promise.resolve();await new Promise(r=>setTimeout(r,5));
    const r=await h(req('rs-altea',phones.RS));expect(r.status).toBe(409);
    release();expect((await p).status).toBe(200);expect((await h(req('rs-altea',phones.RS))).status).toBe(200);
    expect(calls).toHaveLength(1);db.close();
  });
  it.each([400,401,403,404,409,422])('does not retry HTTP %s',async(status)=>{
    const {h,calls,db}=setup('live',()=>new Response(JSON.stringify({ok:false,error:{fields:{phone:'wrong'}}}),{status}));
    expect((await h(req('rs-altea',phones.RS))).status).not.toBe(200);expect(calls).toHaveLength(1);
    expect(db.prepare('SELECT status FROM leads').get()).toMatchObject({status:'rejected'});db.close();
  });
  it('retries 429 then 5xx, uses exactly same immutable payload and recognizes 200 duplicate',async()=>{
    const {h,calls,db}=setup('live',i=>i===1?new Response(JSON.stringify({ok:false,error:{details:{retry_after_seconds:1}}}),{status:429}):i===2?new Response('{}',{status:500}):ok(200));
    expect((await h(req('rs-altea',phones.RS))).status).toBe(200);
    expect(calls).toHaveLength(3);expect(calls.every(c=>JSON.stringify(c.body)===JSON.stringify(calls[0].body))).toBe(true);db.close();
  });
  it('bounded timeout retries and durable uncertain record',async()=>{
    const {h,calls,db}=setup('live',()=>{throw new DOMException('timeout','TimeoutError');});
    expect((await h(req('rs-altea',phones.RS))).status).toBe(504);
    expect(calls).toHaveLength(4);expect(db.prepare('SELECT status,attempts FROM leads').get()).toMatchObject({status:'uncertain',attempts:4});
    expect((await h(req('rs-altea',phones.RS))).status).toBe(504);expect(calls).toHaveLength(4);db.close();
  });
  it('recovers persisted retries after browser leaves without changing partner ID',async()=>{
    let t=NOW;
    const db=createV3Db(':memory:');const calls:any[]=[];
    const h=createV3Handler({db,apiKey:KEY,salt,mode:'live',now:()=>t,sleep:async()=>{},fetchImpl:(async(_url,init)=>{calls.push(JSON.parse(init!.body as string));return calls.length===1?new Response(JSON.stringify({ok:false,error:{details:{retry_after_seconds:60}}}),{status:429}):ok();}) as typeof fetch});
    expect((await h(req('rs-altea',phones.RS))).status).toBe(429);
    await h.recoverOne();expect(calls).toHaveLength(1);
    t+=61000;await h.recoverOne();expect(calls).toHaveLength(2);expect(calls[1]).toEqual(calls[0]);
    expect(db.prepare('SELECT status,upstream_id FROM leads').get()).toMatchObject({status:'created',upstream_id:'lead-1'});db.close();
  });
  it('permits correcting definitive validation rejection without resending the rejected ID',async()=>{
    const {h,calls,db}=setup('live',i=>i===1?new Response(JSON.stringify({ok:false,error:{fields:{name:'wrong'}}}),{status:400}):ok());
    expect((await h(req('rs-altea',phones.RS))).status).toBe(400);
    expect((await h(req('rs-altea',phones.RS,{firstName:'Newname'}))).status).toBe(200);
    expect(calls[0].body.partner_click_id).not.toBe(calls[1].body.partner_click_id);db.close();
  });
  it('never counts unknown or failed 200 as successful',()=>{
    expect(parseV3Response(200,{}).ok).toBe(false);expect(parseV3Response(201,{ok:true,data:{id:123}}).ok).toBe(true);expect(parseV3Response(200,{ok:false,data:{id:123}}).ok).toBe(false);
  });
});
