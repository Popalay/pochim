import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { expect, it } from 'vitest';
import { game, kyivDate } from './game';
import type { Env } from './env';

function database() {
 const db = new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
 const now=new Date().toISOString();
 db.prepare('INSERT INTO editions(id,number,release_date) VALUES (?,?,?)').run('edition',1,kyivDate(new Date()));
 for(let i=1;i<=5;i++){
  db.prepare(`INSERT INTO challenges
   (id,tender_id,contract_id,title,description,buyer,buyer_context,category,actual_price_minor,currency,source_url,signed_at,source_snapshot,difficulty,unusual,status,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,'UAH',?,?,'{}',?,?,'approved',?)`)
  .run('hidden-challenge-'+i,'hidden-tender-'+i,'hidden-contract-'+i,'Demo '+i,'Demo scope','Exact buyer','Публічна установа','category'+i,
    100000*i,'https://prozorro.gov.ua/tender/UA-test-'+i,now,i,i===5?1:0,now);
  db.prepare('INSERT INTO edition_challenges(edition_id,challenge_id,position) VALUES(?,?,?)').run('edition','hidden-challenge-'+i,i);
 }
 db.prepare("UPDATE editions SET status='published',published_at=? WHERE id='edition'").run(now);
 function statement(sql:string,values:SQLInputValue[]=[]){
  return {
   bind:(...next:SQLInputValue[])=>statement(sql,next),
   first:async()=>db.prepare(sql).get(...values)??null,
   all:async()=>({results:db.prepare(sql).all(...values)}),
   run:()=>db.prepare(sql).run(...values),
  };
 }
 const binding={
  prepare:statement,
  batch:async (queries:ReturnType<typeof statement>[])=>{
   db.exec('BEGIN');
   try {const res=[];for(const q of queries)res.push(q.run());db.exec('COMMIT');return res;}
   catch(e){db.exec('ROLLBACK');throw e;}
  },
 };
 return { db, env:{DB:binding as unknown as D1Database,SESSION_SECRET:'1'.repeat(40)} as Env };
}

it('plays against production schema with no spoiler leaks and race-safe idempotence',async()=>{
 const { db, env }=database();
 const root='https://play.example';
 const start=await game.request(root+'/api/game/edition/start',{method:'POST'},env);
 expect(start.status).toBe(200);
 expect(start.headers.get('Set-Cookie')).toMatch(/Secure/);
 expect(start.headers.get('Set-Cookie')).toMatch(/HttpOnly/);
 const cookie=start.headers.get('Set-Cookie')!.split(';')[0];
 const st=await start.json() as {id:string;nextPosition:number};
 expect(st.nextPosition).toBe(1);
 const url=root+'/api/session/'+st.id;
 const challenge=await game.request(url+'/challenge',{headers:{Cookie:cookie}},env);
 expect(challenge.status).toBe(200);
 expect(await challenge.json()).toEqual({position:1,title:'Demo 1',description:'Demo scope',buyerContext:'Публічна установа',category:'category1'});
 expect(challenge.headers.get('Cache-Control')).toContain('no-store');
 const submit=(position:number,guessedPriceMinor:number)=>game.request(url+'/guess',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({position,guessedPriceMinor})},env);
 expect((await submit(2,200000)).status).toBe(409);
 const first=await submit(1,50000);
 expect(first.status).toBe(200);
 const reveal=await first.json();
 expect(reveal).toMatchObject({position:1,actualPriceMinor:100000,score:50,nextPosition:2,buyer:'Exact buyer'});
 expect(await (await submit(1,50000)).json()).toEqual(reveal);
 expect((await submit(1,100000)).status).toBe(409);
 const racers=await Promise.all([submit(2,200000),submit(2,100000)]);
 expect(racers.map(r=>r.status).sort()).toEqual([200,409]);
 const winningScore=(await racers.find(r=>r.status===200)!.json() as {score:number}).score;
 for(let i=3;i<=5;i++)expect((await submit(i,100000*i)).status).toBe(200);
 expect(await (await game.request(url+'/result',{headers:{Cookie:cookie}},env)).json()).toMatchObject({completed:true,totalScore:350+winningScore,nextPosition:null});
 expect((await game.request(url+'/result',{},env)).status).toBe(404);
 expect((await game.request(root+'/api/report',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({sessionId:st.id,position:1,message:'Перевірте суму'})},env)).status).toBe(201);
 db.close();
});
