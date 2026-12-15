import { expect,test } from '@playwright/test';

import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {resolve,extname} from 'node:path';
import worker from '../server/index';
import type {Env} from '../server/env';
const dist=resolve('dist');
const html=readFileSync(resolve(dist,'index.html'));
const assetTypes:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};

test.beforeEach(async({page})=>{
 const db=new DatabaseSync(':memory:');
 page.on('close',()=>db.close());
 db.exec(readFileSync('migrations/0001_initial.sql','utf8'));
 db.exec(execFileSync(process.execPath,['scripts/e2e-fixture.mjs'],{encoding:'utf8'}));
 function stmt(sql:string,values:SQLInputValue[]=[]){
   return {bind:(...v:SQLInputValue[])=>stmt(sql,v),first:async()=>db.prepare(sql).get(...values)??null,
   all:async()=>({results:db.prepare(sql).all(...values)}),
   run:()=>{const r=db.prepare(sql).run(...values);return {meta:{changes:r.changes}};}};
 }
 const binding={prepare:stmt,batch:async(queries:ReturnType<typeof stmt>[])=>{
   db.exec('BEGIN');
   try {const result=queries.map(q=>q.run());db.exec('COMMIT');return result;}
   catch(error){db.exec('ROLLBACK');throw error;}
 }};
 const env={DB:binding,SESSION_SECRET:'test-key-exclusively-for-this-browser-setup',ADMIN_TOKEN:'test-editor-secret-never-for-production'} as unknown as Env;
 await page.route('https://pochim.test/**',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.pathname.startsWith('/api/')||u.pathname==='/health'||u.pathname==='/stats'){
     const headers=await req.allHeaders();
     const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers,body:req.postData()??undefined}),env,{} as ExecutionContext);
     await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers.entries()),body:await response.text()});
   }else if(u.pathname==='/'||u.pathname.startsWith('/edition/')){
     await route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
   }else{
     const file=resolve(dist,u.pathname==='/privacy'?'privacy.html':'.'+u.pathname);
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

test('dialog focus returns to its own trigger and game transitions focus the next heading',async({page})=>{
  await page.goto('/');
  const help=page.getByRole('button',{name:'Правила гри'});
  const stats=page.getByRole('button',{name:'Статистика'});
  const dialog=page.getByRole('dialog');
  await help.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading',{name:'Як грати'})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect.poll(()=>page.evaluate(()=>!!document.activeElement?.closest('dialog[open]'))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button',{name:'Закрити'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(help).toBeFocused();
  await stats.click();
  await expect(dialog.getByRole('heading',{name:'Твоя статистика'})).toBeFocused();
  await dialog.getByRole('button',{name:'Закрити'}).click();
  await expect(stats).toBeFocused();

  await page.getByRole('button',{name:'До гри'}).click();
  await expect(page.getByRole('heading',{name:'Тестовий товар 1'})).toBeFocused();
  const guess=page.getByLabel('Твоя оцінка всього договору');
  await page.getByRole('button',{name:'Перевірити суму'}).click();
  await expect(guess).toBeFocused();
  await expect(guess).toHaveAttribute('aria-invalid','true');
  await guess.fill('1000');
  await guess.press('Enter');
  await expect(page.getByRole('heading',{name:'Сума договору'})).toBeFocused();
  const report=page.getByRole('button',{name:'Повідомити про помилку'});
  await report.click();
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(report).toBeFocused();
  await page.getByRole('button',{name:'Наступне запитання'}).click();
  await expect(page.getByRole('heading',{name:'Тестовий товар 2'})).toBeFocused();
});

test('toolbar icons and tap targets have one size at a narrow width',async({page})=>{
  await page.setViewportSize({width:320,height:640});
  await page.goto('/');
  const rects=await page.locator('.bar button').evaluateAll(buttons=>buttons.map(button=>{
    const hit=button.getBoundingClientRect(),icon=button.querySelector('svg')!.getBoundingClientRect();
    return [hit.width,hit.height,icon.width,icon.height];
  }));
  expect(rects).toEqual([[44,44,20,20],[44,44,20,20],[44,44,20,20]]);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

test('privacy is public and anonymous statistics access is denied',async({page})=>{
  await page.goto('/');
  await page.getByRole('link',{name:'Приватність'}).click();
  await expect(page.getByRole('heading',{name:'Політика приватності'})).toBeVisible();
  await expect(page.getByText('contact@popalay.com')).toBeVisible();
  const response=await page.goto('/stats');
  expect(response?.status()).toBe(404); // the test environment has no Cloudflare Access bindings
  await expect(page.getByRole('table')).toHaveCount(0);
});
