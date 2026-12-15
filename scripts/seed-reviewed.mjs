/** node scripts/seed-reviewed.mjs /private/POCHIM-dani.json YYYY-MM-DD --approve-reviewed > /private/seed.sql */
import fs from 'node:fs'
import {isAbsolute} from 'node:path'
const [file,start,approve,...rest]=process.argv.slice(2)
if(!file||!isAbsolute(file)||!/^\d{4}-\d{2}-\d{2}$/.test(start??'')||approve!=='--approve-reviewed'||rest.length)throw Error('Provide an absolute path, first Kyiv release date, and --approve-reviewed after reviewing sources.')
const origin=new Date(start+'T00:00:00Z')
if(Number.isNaN(+origin)||origin.toISOString().slice(0,10)!==start)throw Error('Bad start date.')
const editions=JSON.parse(fs.readFileSync(file,'utf8'))
if(!Array.isArray(editions)||editions.length<14)throw Error('At least 14 reviewed editions required.')
const q=v=>typeof v==='number'?String(v):`'${String(v).replaceAll("'","''")}'`
const insert=(table,fields,values)=>`INSERT INTO ${table} (${fields}) VALUES (${values.map(q).join(',')});`
const unique=new Set(),tenders=new Set(),refs=new Set(),lines=[]
const record=/^[a-f0-9]{32}$/,tender=/^UA-\d{4}-\d\d-\d\d-\d+-[a-z]$/
const clean=s=>typeof s==='string'&&!!s.trim()&&s.length<=2000&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(s)
const now=new Date().toISOString()
for(const [i,e] of editions.entries()){
 const day=new Date(+origin+i*86400000).toISOString().slice(0,10), eid=`edition-${day}`
 const qs=e.questions
 if(e.number!==i+1||!Array.isArray(qs)||qs.length!==5||new Set(qs.map(x=>x.category)).size<3||!qs.some(x=>x.unusual===true))throw Error('Wrong edition shape: '+(i+1))
 lines.push(insert('editions','id,number,release_date,status',[eid,e.number,day,'draft']))
 for(const [j,x] of qs.entries()){
  const s=x.sourceSnapshot??{}
  if(!record.test(s.id??'')||!tender.test(s.tender??'')||typeof s.contract!=='string'||!s.contract.startsWith(s.tender+'-')||unique.has(s.id)||tenders.has(s.tender)||refs.has(s.contract)||
     x.currency!=='UAH'||!Number.isSafeInteger(x.actualPriceMinor)||x.actualPriceMinor<50000||x.actualPriceMinor>1e9||!/^\d{4}-\d{2}-\d{2}$/.test(s.signed??'')||!Number.isFinite(Date.parse(s.signed))||
     x.sourceUrl!=='https://prozorro.gov.ua/tender/'+s.tender||x.contractApi!=='https://public-api.prozorro.gov.ua/api/2.5/contracts/'+s.id||
     ![x.title,x.scope,x.category,s.buyer].every(clean)||typeof x.unusual!=='boolean'||/[₴]|https?:|UA-\d{4}-|\d\s*грн/iu.test(x.title+' '+x.scope)||
     !Number.isFinite(x.difficultyEstimate)||!Array.isArray(s.items)||!s.items.length||s.items.some(k=>!Array.isArray(k)||!clean(k[0])||!Number.isFinite(Number(k[1]))||Number(k[1])<=0||!clean(k[2])))throw Error('Unsafe or duplicate question: '+(i+1)+' / '+(j+1))
  unique.add(s.id);tenders.add(s.tender);refs.add(s.contract)
  const buyerContext=/зоопарк/iu.test(s.buyer)?'Міський зоопарк':/освіт|школ|гімназ|ліцей/iu.test(s.buyer)?'Заклад або управління освіти':/лікарн|медич|здоров/iu.test(s.buyer)?'Заклад охорони здоров’я':/міськ|селищ|комуналь/iu.test(s.buyer)?'Місцевий публічний замовник':'Публічний замовник'
  lines.push(insert('challenges','id,tender_id,contract_id,title,description,buyer,buyer_context,category,actual_price_minor,currency,source_url,signed_at,source_snapshot,difficulty,unusual,status,created_at',[
   s.id,s.tender,s.contract,x.title,x.scope,s.buyer,buyerContext,x.category,x.actualPriceMinor,'UAH',x.sourceUrl,s.signed,JSON.stringify({...s,contractApi:x.contractApi,actualPriceMinor:x.actualPriceMinor,currency:'UAH'}),x.difficultyEstimate,Number(x.unusual),'approved',now
  ]))
  lines.push(insert('edition_challenges','edition_id,challenge_id,position',[eid,s.id,j+1]))
 }
 lines.push(`UPDATE editions SET status='scheduled' WHERE id=${q(eid)};`)
}
process.stdout.write(lines.join('\n')+'\n')
