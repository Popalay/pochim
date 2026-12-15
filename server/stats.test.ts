import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { beforeAll, expect, it, vi } from 'vitest';
import { stats, readStats, validAccessJwt } from './stats';
import type { Env } from './env';

const cfg={issuer:'https://example-access.cloudflareaccess.com',aud:'fake-application-aud', owner:'owner@example.com'};
const NOW=1797350000;
const typ={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])};
let key:CryptoKeyPair,jwk:JsonWebKey;
beforeAll(async()=>{
 key=await crypto.subtle.generateKey(typ,true,['sign','verify']);
 jwk=await crypto.subtle.exportKey('jwk',key.publicKey);
});
const base64=(s:Buffer|string)=>Buffer.from(s).toString('base64url');
async function token(overrides:Record<string,unknown>={},header:Record<string,unknown>={}){
 const body=base64(JSON.stringify({alg:'RS256',kid:'rotated-valid',...header}))+'.'+base64(JSON.stringify({
  iss:cfg.issuer,aud:[cfg.aud],exp:NOW+60,nbf:NOW-60,email:cfg.owner,...overrides,
 }));
 return body+'.'+base64(Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key.privateKey,new TextEncoder().encode(body))));
}
function fetchKeys(){
 return vi.fn(async()=>Response.json({keys:[{kid:'rotated-valid',use:'sig',...jwk}]})) as unknown as typeof fetch;
}

it('validates a signed owner application token against live key format',async()=>{
 const fetcher=fetchKeys();
 expect(await validAccessJwt(await token(),cfg,fetcher,NOW)).toBe(true);
 expect(fetcher).toHaveBeenCalledWith(cfg.issuer+'/cdn-cgi/access/certs',expect.objectContaining({redirect:'error'}));
});
it('rejects expired, early, malformed, non-owner, wrong audience or issuer',async()=>{
 const fetcher=fetchKeys();
 for(const t of [
  undefined,'bad.token.string',await token({exp:NOW}),await token({nbf:NOW+1}),await token({aud:['different']}),
  await token({iss:'https://attacker.example'}),await token({email:'other@example.com'}),await token({},{alg:'none'}),
 ]) expect(await validAccessJwt(t,cfg,fetcher,NOW)).toBe(false);
 expect(fetcher).not.toHaveBeenCalled();
});
it('rejects a forged signature, unknown key or key fetch failure',async()=>{
 const valid=await token();
 const split=valid.split('.');
 const sig=Buffer.from(split[2],'base64url');
 sig[0]^=1;
 expect(await validAccessJwt([split[0],split[1],base64(sig)].join('.'),cfg,fetchKeys(),NOW)).toBe(false);
 expect(await validAccessJwt(await token({},{kid:'unknown'}),cfg,fetchKeys(),NOW)).toBe(false);
 const failure=vi.fn(async()=>new Response(null,{status:503})) as unknown as typeof fetch;
 expect(await validAccessJwt(valid,cfg,failure,NOW)).toBe(false);
});
it('fails closed at origin and never trusts email headers or leaves a cacheable response',async()=>{
 const url='https://play.example/stats';
 const env={ACCESS_ISSUER:cfg.issuer,ACCESS_AUD:cfg.aud,ACCESS_OWNER_EMAIL:cfg.owner} as unknown as Env;
 const response=await stats.request(url,{headers:{'Cf-Access-Authenticated-User-Email':cfg.owner}},env);
 expect(response.status).toBe(403);
 expect(response.headers.get('Cache-Control')).toContain('no-store');
 expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
 expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
 expect((await stats.request(url,{},{} as Env)).status).toBe(404);
});
it('calculates completion, average and next-day browser retention with missing-day exclusions',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
 db.exec(`
   DROP TRIGGER edition_insert_as_draft;
   INSERT INTO editions VALUES
    ('a',1,'2026-12-10','2026-12-10','published'),
    ('b',2,'2026-12-11','2026-12-11','published'),
    ('c',3,'2026-12-13','2026-12-13','published'),
    ('future',4,'2026-12-14',NULL,'scheduled');
   INSERT INTO game_sessions VALUES
    ('a1','a','p1','2026-12-10','2026-12-10'),
    ('a2','a','p2','2026-12-10',NULL),
    ('a3','a','p3','2026-12-10','2026-12-10'),
    ('b1','b','p2','2026-12-11',NULL),
    ('b2','b','p4','2026-12-11','2026-12-11');
   INSERT INTO guesses VALUES
    ('a1',1,1000,80,'2026-12-10'),
    ('a1',2,1000,90,'2026-12-10'),
    ('a2',1,1000,10,'2026-12-10'),
    ('a3',1,1000,50,'2026-12-10'),
    ('b2',1,1000,70,'2026-12-11');
 `);
 const dbBinding={prepare:(s:string)=>({bind:(date:string)=>({all:async()=>({results:db.prepare(s.replaceAll('?1',':date')).all({date})})})})} as unknown as D1Database;
 const rows=await readStats(dbBinding,'2026-12-13');
 expect(rows).toHaveLength(3);
 expect(rows[2]).toMatchObject({editionDate:'2026-12-10',started:3,completed:2,averageScore:110,eligible:3,returnedCount:1,nextDate:'2026-12-11'});
 expect(rows[1]).toMatchObject({editionDate:'2026-12-11',started:2,completed:1,eligible:null,returnedCount:null});
 expect(rows[0]).toMatchObject({editionDate:'2026-12-13',started:0,completed:0,averageScore:null,nextDate:null});
 db.close();
});
