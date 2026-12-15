import { expect,test } from '@playwright/test';

import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {resolve,extname} from 'node:path';
import worker from '../server/index';
import type {Env} from '../server/env';
const dist=resolve('dist');
const html=readFileSync(resolve(dist,'index.html'));
const assetTypes:Record<string,string>={'.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};

test.beforeEach(async({page})=>{
 const db=new DatabaseSync(':memory:');
 page.on('close',()=>db.close());
 db.exec(readFileSync('migrations/0001_initial.sql','utf8'));
 db.exec(execFileSync(process.execPath,['scripts/e2e-fixture.mjs'],{encoding:'utf8'}));
 function stmt(sql:string,values:SQLInputValue[]=[]){
   return {bind:(...v:SQLInputValue[])=>stmt(sql,v),first:async()=>db.prepare(sql).get(...values)??null,
   all:async()=>({results:db.prepare(sql).all(...values)}),
   run:async()=>{const r=db.prepare(sql).run(...values);return {meta:{changes:r.changes}};}};
 }
 const env={DB:{prepare:stmt},SESSION_SECRET:'test-key-exclusively-for-this-browser-setup',ADMIN_TOKEN:'test-editor-secret-never-for-production'} as unknown as Env;
 await page.route('https://pochim.test/**',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.pathname.startsWith('/api/')||u.pathname==='/health'){
     const headers=await req.allHeaders();
     const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers,body:req.postData()??undefined}),env,{} as ExecutionContext);
     await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:await response.text()});
   }else if(u.pathname==='/'||u.pathname.startsWith('/edition/')){
     await route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
   }else{
     const file=resolve(dist,'.'+u.pathname);
     if(!file.startsWith(dist+'/'))return route.fulfill({status:404});
     try {await route.fulfill({body:readFileSync(file),contentType:assetTypes[extname(file)]??'application/octet-stream'});}
     catch {await route.fulfill({status:404});}
   }
 });
});

test('five editorial tiles, no source before guesses, real reveal flow and reload',async({page})=>{
  await page.goto('/');
  await expect(page.getByRole('list',{name:'Результати п’яти запитань'}).getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button',{name:'До гри'}).click();
  for(let p=1;p<=5;p++){
    await expect(page.getByRole('heading',{name:'Тестовий товар '+p})).toBeVisible();
    await expect(page.getByRole('link',{name:'Переглянути закупівлю на Prozorro'})).toHaveCount(0);
    await page.getByLabel('Твоя оцінка всього договору').fill('1000');
    await page.getByRole('button',{name:'Перевірити суму'}).click();
    await expect(page.getByRole('heading',{name:'Сума договору'})).toBeVisible();
    await expect(page.getByRole('link',{name:'Переглянути закупівлю на Prozorro'})).toHaveAttribute('href','https://prozorro.gov.ua/tender/UA-2000-01-01-00000'+p+'-a');
    await page.getByRole('button',{name:p===5?'Мій результат':'Наступне запитання'}).click();
    if(p===2)await page.reload();
  }
  await expect(page.getByRole('heading',{name:'Твій результат'})).toBeVisible();
  await expect(page.getByText('500 / 500')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Твій результат'})).toBeVisible();
  await page.getByText('Договори цього випуску').click();
  await expect(page.getByRole('link',{name:'Закупівля на Prozorro'})).toHaveCount(5);
});

test('help and theme are available by keyboard and no horizontal overflow',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Правила гри'}).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const theme=await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button',{name:'Змінити тему'}).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme',theme??'');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
