import { Hono, type Context } from 'hono';
import { getSignedCookie, setSignedCookie } from 'hono/cookie';
import { z } from 'zod';
import type { Env } from './env';

type App = { Bindings: Env; Variables: { player: string } };
type Ctx = Context<App>;
type Edition = {id:string; number:number; release_date:string};
type Session = {id:string; edition_id:string; player_id:string; completed_at:string|null};
type PublicQuestion = {position:number; title:string; description:string; buyerContext:string; category:string};
type RevealRow = {position:number; guessedPriceMinor:number; actualPriceMinor:number; score:number; sourceUrl:string; signedAt:string; buyer:string};
const TZ = 'Europe/Kyiv';
const calendar = new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
const cookie = '__Host-pochim';
const uid = z.string().uuid();
const encoder = new TextEncoder();
async function anonymousRateKey(secret:string,ip:string) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',key,encoder.encode(ip));
  return Array.from(new Uint8Array(signature).slice(0,16), x=>x.toString(16).padStart(2,'0')).join('');
}
const editionId = z.string().min(1).max(100);
const position = z.number().int().min(1).max(5);
const guessPayload = z.object({position,guessedPriceMinor:z.number().int().min(1).max(1_000_000_000_000)}).strict();
const reportPayload = z.object({sessionId:uid,position,message:z.string().trim().min(5).max(1000)}).strict();
export const game = new Hono<App>();

export function kyivDate(now:Date):string {
  const parts = Object.fromEntries(calendar.formatToParts(now).map(p=>[p.type,p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function nextKyivMidnight(now:Date): string {
  const current=kyivDate(now);
  let lo=now.getTime(), hi=lo+26*3_600_000;
  while(hi-lo>1) {
    const mid=Math.floor((lo+hi)/2);
    if(kyivDate(new Date(mid))===current)lo=mid;else hi=mid;
  }
  return new Date(hi).toISOString();
}
export function scoreGuess(guess:number,actual:number): number {
  if(!Number.isSafeInteger(guess)||!Number.isSafeInteger(actual)||guess<1||actual<1) throw new RangeError('positive safe integers required');
  const a=BigInt(Math.min(guess,actual)), b=BigInt(Math.max(guess,actual));
  return Number((200n*a+b)/(2n*b));
}

const shapeEdition=(e:Edition)=>({id:e.id,number:e.number,releaseDate:e.release_date,nextEditionAt:nextKyivMidnight(new Date())});
function error(c:Ctx,status:400|403|404|409|429|503,message:string) { return c.json({error:message},status); }
const limitSql=`INSERT INTO rate_limits(key,window,count) VALUES(?,?,1)
ON CONFLICT(key,window) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`;
async function limited(c:Ctx,key:string,max:number,seconds=60) {
  const w=Math.floor(Date.now()/1000/seconds)*seconds;
  return !(await c.env.DB.prepare(limitSql).bind(key,w,max).first());
}
async function credential(c:Ctx) {
  const s=c.env.SESSION_SECRET;
  if(!s || s.length<32) return null;
  const p=uid.safeParse(await getSignedCookie(c,s,cookie));
  return p.success?p.data:null;
}
async function own(c:Ctx,id=String(c.req.param('id'))){
  if(!uid.safeParse(id).success)return null;
  const player=await credential(c);
  if(!player)return null;
  return c.env.DB.prepare('SELECT id,edition_id,player_id,completed_at FROM game_sessions WHERE id=? AND player_id=?').bind(id,player).first<Session>();
}
async function edition(c:Ctx,where:string,value:string) {
 return c.env.DB.prepare(`SELECT id,number,release_date FROM editions WHERE ${where}=? AND status='published' AND release_date<=? AND published_at IS NOT NULL`).bind(value,kyivDate(new Date())).first<Edition>();
}
async function state(c:Ctx,s:Session){
  const e=await edition(c,'id',s.edition_id);
  if(!e)return null;
  const rows=await c.env.DB.prepare(`
 SELECT g.position,g.guessed_price_minor AS guessedPriceMinor, h.actual_price_minor AS actualPriceMinor,g.score,
 h.source_url AS sourceUrl,h.signed_at AS signedAt,h.buyer
 FROM guesses g JOIN edition_challenges ec ON ec.edition_id=? AND ec.position=g.position
 JOIN challenges h ON h.id=ec.challenge_id WHERE g.session_id=? ORDER BY g.position`)
 .bind(s.edition_id,s.id).all<RevealRow>();
 const reveals=(rows.results??[]).map(r=>({...r,nextPosition:r.position<5?r.position+1:null}));
 return {id:s.id,edition:shapeEdition(e),nextPosition:reveals.length<5?reveals.length+1:null,reveals,completed:reveals.length===5};
}
async function json(c:Ctx) {
  if(!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type')??'')) return null;
  const stream=c.req.raw.body;
  if(!stream)return null;
  const r=stream.getReader();
  const decoder=new TextDecoder(undefined,{fatal:true});
  let raw='', size=0;
  try {
    while(true){
      const {done,value}=await r.read();if(done)break;
      size+=value.byteLength;
      if(size>8192){ await r.cancel();return null; }
      raw+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(raw+decoder.decode());
  } catch {return null;} finally {r.releaseLock();}
}

game.use('/api/*',async(c,next)=>{
  if(c.req.method==='POST'){
    const origin=c.req.header('Origin'), site=c.req.header('Sec-Fetch-Site');
    if((origin&&origin!==new URL(c.req.url).origin)||(site&&site!=='same-origin'&&site!=='none'))
      return c.json({error:'Недозволене джерело запиту'},403,{'Cache-Control':'private, no-store'});
  }
  await next();
  c.header('Cache-Control','private, no-store');
});

game.get('/api/game/today',async c=>{
 const e=await edition(c,'release_date',kyivDate(new Date()));
 return e?c.json(shapeEdition(e)):error(c,404,'Сьогоднішній випуск ще не готовий');
});
game.get('/api/game/edition/:date',async c=>{
 const date=c.req.param('date');
 const e=/^\d{4}-\d{2}-\d{2}$/.test(date)?await edition(c,'release_date',date):null;
 return e?c.json(shapeEdition(e)):error(c,404,'Випуск не знайдено');
});
game.post('/api/game/:id/start',async c=>{
 const secret=c.env.SESSION_SECRET;
 if(!secret||secret.length<32)return error(c,503,'Гра тимчасово недоступна');
 const id=editionId.safeParse(c.req.param('id'));
 if(!id.success)return error(c,404,'Випуск не знайдено');
 const e=await edition(c,'id',id.data);
 if(!e)return error(c,404,'Випуск не знайдено');
 const old=await credential(c);
 const player=old??crypto.randomUUID();
 const ip=c.req.header('CF-Connecting-IP')??'local';
 if(await limited(c,'start:'+await anonymousRateKey(secret,ip),60))return error(c,429,'Забагато запитів. Спробуй за хвилину.');
 let session=old?await c.env.DB.prepare('SELECT id,edition_id,player_id,completed_at FROM game_sessions WHERE edition_id=? AND player_id=?').bind(e.id,player).first<Session>():null;
 if(!session){
  if(e.release_date!==kyivDate(new Date()))return error(c,404,'Нові ігри доступні лише для сьогоднішнього випуску');
  await c.env.DB.prepare('INSERT INTO game_sessions(id,edition_id,player_id,created_at) VALUES(?,?,?,?) ON CONFLICT(edition_id,player_id) DO NOTHING').bind(crypto.randomUUID(),e.id,player,new Date().toISOString()).run();
  session=await c.env.DB.prepare('SELECT id,edition_id,player_id,completed_at FROM game_sessions WHERE edition_id=? AND player_id=?').bind(e.id,player).first<Session>();
 }
 if(!session)return error(c,503,'Не вдалося почати гру');
 await setSignedCookie(c,cookie,player,secret,{secure:true,httpOnly:true,sameSite:'Strict',path:'/',maxAge:31536000});
 const result=await state(c,session);
 return result?c.json(result):error(c,503,'Не вдалося почати гру');
});
game.get('/api/session/:id',async c=>{
 const s=await own(c);
 const st=s?await state(c,s):null;
 return st?c.json(st):error(c,404,'Гру не знайдено');
});
game.get('/api/session/:id/challenge',async c=>{
 const s=await own(c);
 if(!s)return error(c,404,'Гру не знайдено');
 const q=await c.env.DB.prepare(`
 SELECT ec.position,h.title,h.description,h.buyer_context AS buyerContext,h.category
 FROM edition_challenges ec JOIN challenges h ON h.id=ec.challenge_id
 WHERE ec.edition_id=? AND ec.position=(SELECT count(*)+1 FROM guesses WHERE session_id=?)`)
 .bind(s.edition_id,s.id).first<PublicQuestion>();
 return q?c.json(q):error(c,409,'Випуск завершено або запитання недоступне');
});
game.post('/api/session/:id/guess',async c=>{
 const s=await own(c);
 if(!s)return error(c,404,'Гру не знайдено');
 const parsed=guessPayload.safeParse(await json(c));
 if(!parsed.success)return error(c,400,'Введи коректну суму і номер запитання');
 const {position:pos,guessedPriceMinor:guess}=parsed.data;
 const prior=await c.env.DB.prepare('SELECT guessed_price_minor AS value FROM guesses WHERE session_id=? AND position=?').bind(s.id,pos).first<{value:number}>();
 if(prior&&prior.value!==guess)return error(c,409,'Першу відповідь уже збережено');
 if(!prior){
  if(await limited(c,'guess:'+s.player_id,40))return error(c,429,'Забагато запитів. Спробуй за хвилину.');
  const row=await c.env.DB.prepare('SELECT h.actual_price_minor AS amount FROM challenges h JOIN edition_challenges ec ON ec.challenge_id=h.id WHERE ec.edition_id=? AND ec.position=?').bind(s.edition_id,pos).first<{amount:number}>();
  if(!row)return error(c,409,'Запитання недоступне');
  const now=new Date().toISOString(), score=scoreGuess(guess,row.amount);
  await c.env.DB.batch([
   c.env.DB.prepare(`INSERT INTO guesses(session_id,position,guessed_price_minor,score,created_at)
    SELECT ?,?,?,?,? WHERE ?=(SELECT count(*)+1 FROM guesses WHERE session_id=?)
    ON CONFLICT(session_id,position) DO NOTHING`).bind(s.id,pos,guess,score,now,pos,s.id),
   c.env.DB.prepare(`UPDATE game_sessions SET completed_at=? WHERE id=? AND completed_at IS NULL
    AND (SELECT count(*) FROM guesses WHERE session_id=?)=5`).bind(now,s.id,s.id),
  ]);
 }
 const st=await state(c,s);
 const reveal=st?.reveals.find(r=>r.position===pos);
 if(!reveal||reveal.guessedPriceMinor!==guess)return error(c,409,'Це запитання ще не відкрите або відповідь уже збережено');
 return c.json(reveal);
});
game.get('/api/session/:id/result',async c=>{
 const s=await own(c);
 const st=s?await state(c,s):null;
 if(!st)return error(c,404,'Гру не знайдено');
 if(!st.completed)return error(c,409,'Спочатку заверши випуск');
 return c.json({...st,totalScore:st.reveals.reduce((a,r)=>a+r.score,0)});
});
game.post('/api/report',async c=>{
 const p=reportPayload.safeParse(await json(c));
 if(!p.success)return error(c,400,'Напиши від 5 до 1000 символів');
 const {sessionId,position:pos,message}=p.data;
 const s=await own(c,sessionId);
 if(!s)return error(c,404,'Гру не знайдено');
 if(await limited(c,'report:'+s.player_id,8,3600))return error(c,429,'Забагато повідомлень');
 const found=await c.env.DB.prepare('SELECT 1 FROM guesses WHERE session_id=? AND position=?').bind(s.id,pos).first();
 if(!found)return error(c,409,'Спершу дай відповідь на запитання');
 await c.env.DB.prepare('INSERT INTO reports(id,session_id,position,message,created_at) VALUES(?,?,?,?,?)')
 .bind(crypto.randomUUID(),s.id,pos,message,new Date().toISOString()).run();
 return c.json({ok:true},201);
});
