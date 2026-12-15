import { Hono, type Context } from 'hono';
import type { Env } from './env';
import { kyivDate } from './game';

type App = {Bindings:Env};
type Ctx = Context<App>;
export type StatsRow = {
 editionDate:string; editionNumber:number; started:number; completed:number; averageScore:number|null;
 eligible:number|null; returnedCount:number|null; nextDate:string|null;
};
const encoder=new TextEncoder();
const esc=(value:string|number)=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]??c));
type AccessConfig={issuer:string; aud:string; owner:string};
function decode(s:string):Uint8Array<ArrayBuffer> {
 if(!s||!/^[\w-]+$/.test(s)||s.length%4===1)throw new Error('Invalid input');
 return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
type AccessJwk = JsonWebKey & {kid?:string};
export async function validAccessJwt(token:string|undefined, cfg:AccessConfig, fetcher:typeof fetch=fetch, now=Math.floor(Date.now()/1000)){
 const {issuer,aud,owner}=cfg;
 if(!token||token.length>8192||!aud||!owner||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))return false;
 try{
  const parts=token.split('.'); if(parts.length!==3)return false;
  const [h,p,signature]=parts, text=new TextDecoder(undefined,{fatal:true});
  const header=JSON.parse(text.decode(decode(h))), claims=JSON.parse(text.decode(decode(p)));
  if(header.alg!=='RS256'||typeof header.kid!=='string'||!header.kid||header.kid.length>256)return false;
  if(claims.iss!==issuer || !(Array.isArray(claims.aud)?claims.aud.includes(aud):claims.aud===aud)
      || !Number.isSafeInteger(claims.exp) || claims.exp<=now
      || (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now))
      || typeof claims.email!=='string'||claims.email.toLowerCase()!==owner.toLowerCase())return false;
  const keyRes=await fetcher(issuer+'/cdn-cgi/access/certs',{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!keyRes.ok)return false;
  const data=await keyRes.json() as {keys?:AccessJwk[]};
  if(!Array.isArray(data.keys))return false;
  const matching=data.keys.filter(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
  if(matching.length!==1)return false;
  const key=await crypto.subtle.importKey('jwk',matching[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(signature),encoder.encode(h+'.'+p));
 }catch{return false;}
}

export async function readStats(db:D1Database,today:string) {
 // Retention denominator: browsers that started the previous edition; no future/missing editions.
 const result=await db.prepare(`WITH recent AS (
   SELECT id,number,release_date FROM editions
   WHERE status='published' AND release_date<=?1 ORDER BY release_date DESC LIMIT 30
 ), rec_sessions AS (
   SELECT s.id,s.edition_id,s.player_id,s.completed_at
   FROM game_sessions s JOIN recent r ON r.id=s.edition_id
 ), counts AS (
   SELECT s.edition_id, count(*) AS started, count(s.completed_at) AS completed
   FROM rec_sessions s GROUP BY s.edition_id
 ), scores AS (
   SELECT s.id,s.edition_id,SUM(g.score) AS total FROM rec_sessions s
   JOIN guesses g ON g.session_id=s.id WHERE s.completed_at IS NOT NULL GROUP BY s.id,s.edition_id
 ), avg_scores AS (
   SELECT edition_id, AVG(total) AS averageScore FROM scores GROUP BY edition_id
 )
 SELECT r.release_date AS editionDate,r.number AS editionNumber,
   COALESCE(c.started,0) AS started,COALESCE(c.completed,0) AS completed,a.averageScore,
   CASE WHEN n.id IS NULL THEN NULL ELSE COALESCE(c.started,0) END AS eligible,
   CASE WHEN n.id IS NULL THEN NULL ELSE (
    SELECT COUNT(*) FROM rec_sessions p JOIN game_sessions q
    ON q.edition_id=n.id AND q.player_id=p.player_id WHERE p.edition_id=r.id
   ) END AS returnedCount,n.release_date AS nextDate
 FROM recent r
 LEFT JOIN counts c ON c.edition_id=r.id LEFT JOIN avg_scores a ON a.edition_id=r.id
 LEFT JOIN editions n ON n.release_date=date(r.release_date,'+1 day') AND n.status='published' AND n.release_date<=?1
 ORDER BY r.release_date DESC`).bind(today).all<StatsRow>();
 return result.results;
}

const nf=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:1});
const percentage=(num:number,den:number)=>den>0?nf.format(num/den*100)+'%':'—';
function page(title:string,content:string){
 return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>${esc(title)} · Почім?</title><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/stats.css"></head><body><main><p><a href="/">Почім?</a> / приватно</p><h1>${esc(title)}</h1>${content}</main></body></html>`;
}
function table(rows:StatsRow[],today:string){
 const body=rows.map(r=>{
  const retention=r.eligible===null||r.returnedCount===null?'—':`${nf.format(r.returnedCount)} / ${nf.format(r.eligible)} (${percentage(r.returnedCount,r.eligible)})${r.nextDate===today?' (неповний день)':''}`;
  return `<tr><th scope="row"><time datetime="${esc(r.editionDate)}">${esc(r.editionDate).replaceAll("-", "-<wbr>")}</time><br>№${esc(r.editionNumber)}</th><td>${nf.format(r.started)}</td><td>${nf.format(r.completed)}</td><td>${percentage(r.completed,r.started)}</td><td>${r.averageScore===null?'—':nf.format(r.averageScore)}</td><td>${retention}</td></tr>`;
 }).join('');
 return page('Статистика гри',`<p><a href="/cdn-cgi/access/logout">Вийти з Cloudflare Access</a></p><p>Останні 30 опублікованих випусків, дати за Києвом.</p><p>Початі й завершені ігри — сесії браузерів, не кількість людей. Історичні дані можуть включати тестові ігри команди. Середній бал рахується лише за завершеними іграми, максимум 500.</p><p>«Повернулися наступного дня» — браузери, що почали обидва випуски, із тих, хто почав перший. Якщо наступний випуск ще не опубліковано, показано «—». Поточний день ще не завершено.</p>${rows.length===0?'<p>Поки немає опублікованих випусків.</p>':`<div class="stats-table" tabindex="0" role="region" aria-label="Статистика за датами"><table><caption>Ігри за датами випуску</caption><thead><tr><th scope="col">Випуск</th><th scope="col">Почали</th><th scope="col">Завершили</th><th scope="col" aria-label="Частка завершених">% гри</th><th scope="col">Сер. бал</th><th scope="col" aria-label="Повернулися наступного дня">День 2</th></tr></thead><tbody>${body}</tbody></table></div>`}`);
}

export const stats=new Hono<App>();
stats.use('/stats',privateRoute);
stats.use('/stats/*',privateRoute);
async function privateRoute(c:Ctx,next:()=>Promise<void>){
 c.header('Cache-Control','private, no-store');
 c.header('X-Robots-Tag','noindex, nofollow, noarchive');
 c.header('Referrer-Policy','no-referrer');
 await next();
}
stats.get('/stats',async c=>{
 const {ACCESS_ISSUER,ACCESS_AUD,ACCESS_OWNER_EMAIL}=c.env;
 if(!ACCESS_ISSUER||!ACCESS_AUD||!ACCESS_OWNER_EMAIL)return c.text('Не знайдено',404);
 if(!await validAccessJwt(c.req.header('Cf-Access-Jwt-Assertion'),{
  issuer:ACCESS_ISSUER,aud:ACCESS_AUD,owner:ACCESS_OWNER_EMAIL
 }))return c.text('Доступ лише через Cloudflare Access',403);
 const today=kyivDate(new Date());
 return c.html(table(await readStats(c.env.DB,today),today));
});
