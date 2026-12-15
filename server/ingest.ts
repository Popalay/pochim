import type { Env } from './env'
const api = 'https://public-api.prozorro.gov.ua/api/2.5'
const bad = /військ|оборон|безпілот|боєприп|дрон|збро|вибух|підрозділ|прикордон|розвідк|поліці|служба безпеки|(?<!\p{L})(?:МВС|СБУ|ФОП)(?!\p{L})|паспорт|рнокпп|https?:|@[\w.-]+|(?:\+380|0)\d{9}/iu
type Value = { amount?: number; currency?: string }
type Item = { description?: string; quantity?: number; unit?: {name?: string}; classification?: { id?: string } }
type Contract = { id?:string; tender_id?:string; tenderID?:string; contractID?:string; status?:string; dateSigned?:string; title?:string; value?:Value; changes?:unknown[]; items?:Item[]; buyer?:{name?:string} }
type Tender = { id?:string; tenderID?:string; status?: string; mode?:string; procurementMethodType?:string; contracts?:Contract[];procuringEntity?:{name?:string} }
type Page = { data:{id:string;status?:string}[]; next_page?:{offset:string}; prev_page?:{offset:string} }
const idOk = (x?:string): x is string => /^[a-f0-9]{32}$/.test(x ?? '')
const strip = (x?:string) => (x ?? '').trim().replace(/\s+/gu, ' ')
const cpv:Record<string,string> = {'03':'Природа і тварини','15':'Їжа і напої','18':'Одяг і взуття','22':'Книги і друк','30':'Техніка й офіс','31':'Світло','32':'Електроніка','33':'Медицина','34':'Транспорт','37':'Спорт і дозвілля','38':'Вимірювальна техніка','39':'Меблі й побут','44':'Матеріали'}
export function normalize(c:Contract,t:Tender, now=new Date()){
 const id=c.id, ti=c.tender_id, reference=c.tenderID, contract=c.contractID
 const ts=Date.parse(c.dateSigned ?? ''), oldest=new Date(now);oldest.setUTCFullYear(oldest.getUTCFullYear()-1)
 if(!idOk(id)||!idOk(ti)||!reference||!/^UA-\d{4}-\d\d-\d\d-\d+-[a-z]$/.test(reference)||!contract||t.id!==ti||t.tenderID!==reference||t.mode==='test'||/defen[cs]|restricted/i.test(t.procurementMethodType??'')||t.status==='cancelled'||t.status==='unsuccessful'||c.status!=='active'||c.changes?.length||!Number.isFinite(ts)||ts<oldest.getTime()||ts>now.getTime())return null
 const amount=c.value?.amount, currency=c.value?.currency, peer=t.contracts?.find(x=>x.id===id)
 if(typeof amount!=='number'||!Number.isFinite(amount)||amount<500||amount>1e7||Math.abs(amount*100-Math.round(amount*100))>1e-5||currency!=='UAH'||peer?.status!=='active'||peer.value?.amount!==amount||peer.value.currency!==currency)return null
 // Initial automated queue is deliberately limited to one well-defined item. Human-curated imports can carry coherent groups.
 if(c.items?.length!==1)return null
 const item=c.items[0],title=strip(item.description),buyer=strip(c.buyer?.name??t.procuringEntity?.name), quantity=item.quantity,unit=strip(item.unit?.name)
 const category=cpv[(item.classification?.id??'').slice(0,2)]
 if(!category||!buyer||title.length<13||title.length>450||!unit||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0||/послуг|робот|лот|асортимент|(?:^|\s)різн|(?:грн|₴)/iu.test(title)||bad.test(buyer+' '+title+' '+unit))return null
 const description=`Обсяг договору: ${quantity.toLocaleString('uk-UA',{maximumFractionDigits:8})} ${unit==='штука'?'шт.':unit}.`
 return {id,ti:reference,contract,title,description,buyer,category,minor:Math.round(amount*100),url:`https://prozorro.gov.ua/tender/${reference}`,date:c.dateSigned!,snapshot:JSON.stringify({id,tender:reference,title,buyer,items:[[title,String(quantity),unit]],date:c.dateSigned,value:c.value})}
}
async function read<T>(url:string):Promise<T|null>{
 const r=await fetch(url,{signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}})
 if(r.status===404)return null
 if(!r.ok){const err=new Error(`upstream ${r.status}`);Object.assign(err,{delay:Number(r.headers.get('retry-after'))||0});throw err}
 return await r.json() as T
}
export async function runIngest(env:Env){
 // Cursor advances only after a full page; repeated fetches are harmless. One small batch per cron.
 for(const feed of ['contracts','tenders'] as const){
  const state=await env.DB.prepare('SELECT cursor,updated_at FROM ingest_cursors WHERE feed=?').bind(feed).first<{cursor:string,updated_at:string}>()
  let s:{cursor?:string;back?:string;forward?:string;phase?:number;fail?:number;retry?:number}={}
  try{s=state?JSON.parse(state.cursor):{}}catch{}
  if((s.retry??0)>Date.now())continue
  const save=()=>env.DB.prepare('INSERT INTO ingest_cursors(feed,cursor,updated_at) VALUES(?,?,?) ON CONFLICT(feed) DO UPDATE SET cursor=excluded.cursor,updated_at=excluded.updated_at').bind(feed,JSON.stringify(s),new Date().toISOString()).run()
  try{
   const backward=(s.phase??0)<4, cursor=backward?s.back:s.forward
   const qs=new URLSearchParams({limit:'6',opt_fields:'status'})
   if(backward)qs.set('descending','1');if(cursor)qs.set('offset',cursor)
   const page=await read<Page>(`${api}/${feed}?${qs}`);if(!page)continue
   for(const row of page.data){
    if(!idOk(row.id)||(feed==='contracts'&&row.status!=='active'))continue
    if(feed==='contracts'){
     const present=await env.DB.prepare('SELECT 1 FROM challenges WHERE id=?').bind(row.id).first();if(present)continue
     const c=(await read<{data:Contract}>(`${api}/contracts/${row.id}`))?.data
     if(c&&idOk(c.tender_id))await saveCandidate(env,c,(await read<{data:Tender}>(`${api}/tenders/${c.tender_id}`))?.data)
    }else{
     if(row.status!=='complete'&&row.status!=='active.awarded')continue
     const t=(await read<{data:Tender}>(`${api}/tenders/${row.id}`))?.data
     for(const peer of (t?.contracts??[]).filter(x=>x.status==='active').slice(0,2)){
      if(!idOk(peer.id)||await env.DB.prepare('SELECT 1 FROM challenges WHERE id=?').bind(peer.id).first())continue
      await saveCandidate(env,(await read<{data:Contract}>(`${api}/contracts/${peer.id}`))?.data,t)
     }
    }
   }
   if(backward){s.forward??=page.prev_page?.offset;s.back=page.next_page?.offset;s.phase=(s.phase??0)+1}
   else if(page.data.length)s.forward=page.next_page?.offset??s.forward
   s.fail=0;s.retry=0;await save()
  }catch(error){
   s.fail=Math.min((s.fail??0)+1,8)
   const seconds=typeof error==='object'&&error&&'delay' in error?Number(error.delay)||0:0
   s.retry=Date.now()+Math.max(seconds,Math.min(3600,30*2**s.fail))*1e3;await save()
   console.log(JSON.stringify({event:'ingest_retry',feed,retryAt:new Date(s.retry).toISOString()}))
  }
 }
}
async function saveCandidate(env:Env,c?:Contract,t?:Tender){
 const d=c&&t?normalize(c,t):null;if(!d)return
 await env.DB.prepare(`INSERT OR IGNORE INTO challenges(id,tender_id,contract_id,title,description,buyer,buyer_context,category,actual_price_minor,currency,source_url,signed_at,source_snapshot,difficulty,unusual,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,'UAH',?,?,?,?,0,'draft',?)`).bind(d.id,d.ti,d.contract,d.title,d.description,d.buyer,'Публічний замовник',d.category,d.minor,d.url,d.date,d.snapshot,Math.log10(d.minor/100),new Date().toISOString()).run()
}
