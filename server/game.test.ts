import { describe, expect, it } from 'vitest';
import { game, kyivDate, nextKyivMidnight, scoreGuess } from './game';

describe('Kyiv calendar',()=>{
 it('switches edition at winter midnight',()=>{
  expect(kyivDate(new Date('2026-12-15T21:59:59.999Z'))).toBe('2026-12-15');
  expect(kyivDate(new Date('2026-12-15T22:00:00.000Z'))).toBe('2026-12-16');
  expect(nextKyivMidnight(new Date('2026-12-15T21:59:59.999Z'))).toBe('2026-12-15T22:00:00.000Z');
 });
 it('accounts for summer and DST change',()=>{
  expect(kyivDate(new Date('2026-06-12T21:00:00.000Z'))).toBe('2026-06-13');
  expect(nextKyivMidnight(new Date('2026-03-28T22:00:00.000Z'))).toBe('2026-03-29T21:00:00.000Z');
  expect(nextKyivMidnight(new Date('2026-10-24T21:00:00.000Z'))).toBe('2026-10-25T22:00:00.000Z');
 });
});

describe('integer scores',()=>{
 it('is symmetric and uses half-up rounding',()=>{
  expect(scoreGuess(20,20)).toBe(100);
  expect(scoreGuess(3,8)).toBe(38);
  expect(scoreGuess(8,3)).toBe(38);
  expect(scoreGuess(1,1_000_000_000)).toBe(0);
  expect(scoreGuess(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER-1)).toBe(100);
 });
 it('rejects invalid inputs',()=>{
  for(const x of [0,-1,1.2,Infinity,NaN,Number.MAX_SAFE_INTEGER+1])expect(()=>scoreGuess(x,10)).toThrow();
 });
});

describe('mutating routes',()=>{
 it('rejects cross-origin before touching DB and marks errors no-store',async()=>{
  const res=await game.request('https://example.com/api/game/x/start',{method:'POST',headers:{Origin:'https://untrusted.example'}});
  expect(res.status).toBe(403);
  expect(res.headers.get('Cache-Control')).toContain('no-store');
 });
});

describe('anonymous access',()=>{
 it('never exposes an unauthenticated session',async()=>{
  const url='https://example.com/api/session/045eb003-bacf-49de-8860-ed9b76633428';
  const env={ SESSION_SECRET:'k'.repeat(40) } as import('./env').Env;
  for(const suffix of ['','/challenge','/result']){
   const res=await game.request(url+suffix,{},env);
   expect(res.status).toBe(404);
   expect(res.headers.get('Cache-Control')).toContain('no-store');
  }
 });
});
