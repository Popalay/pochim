import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { kyivDate, parsePrice, summarize, type DailyScore } from './stats';
import { Icon } from './icons';
import './style.css';
type Edition={id:string;number:number;releaseDate:string;nextEditionAt:string};
type Reveal={position:number;guessedPriceMinor:number;actualPriceMinor:number;score:number;sourceUrl:string;signedAt:string;buyer:string;nextPosition:number|null};
type Question={position:number;title:string;description:string;buyerContext:string;category:string};
type Session={id:string;edition:Edition;nextPosition:number|null;reveals:Reveal[];completed:boolean};
const money=(n:number)=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',minimumFractionDigits:n%100?2:0}).format(n/100);
const day=(d:string)=>new Intl.DateTimeFormat('uk-UA',{timeZone:'Europe/Kyiv',day:'numeric',month:'long'}).format(new Date(d.slice(0,10)+'T12:00:00Z'));
const color=(score:number)=>score>=90?'green':score>=70?'yellow':score>=40?'orange':'grey';
const tile=(score:number)=>({green:'🟩',yellow:'🟨',orange:'🟧',grey:'⬜'})[color(score)];
const datePath=/^\/edition\/(\d{4}-\d{2}-\d{2})\/?$/.exec(location.pathname)?.[1];
const sessionKey=(id:string)=>'pochim:session:'+id;
function load<T,>(k:string,fallback:T):T { try {const v=localStorage.getItem(k); return v===null?fallback:JSON.parse(v) as T;} catch{return fallback;} }
function save(k:string,v:unknown){try{localStorage.setItem(k,JSON.stringify(v));}catch{}}
function remove(k:string){try{localStorage.removeItem(k);}catch{}}
class RequestError extends Error { constructor(readonly status:number){super(String(status));} }
async function api<T,>(path:string,body?:unknown):Promise<T>{
  const res=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',cache:'no-store'});
  if(!res.ok)throw new RequestError(res.status);
  return res.json() as Promise<T>;
}
function countdown(next:string,now:number) {
  const t=Math.max(0,Math.floor((new Date(next).getTime()-now)/1000)); if(!Number.isFinite(t))return '—';
  return [Math.floor(t/3600),Math.floor(t/60)%60,t%60].map(x=>String(x).padStart(2,'0')).join(':');
}
function validSource(s:string){try{const u=new URL(s);return u.protocol==='https:'&&u.hostname==='prozorro.gov.ua'&&u.pathname.startsWith('/tender/');}catch{return false;}}
function App(){
  const [edition,setEdition]=useState<Edition|null>(null);
  const [session,setSession]=useState<Session|null>(null);
  const [question,setQuestion]=useState<Question|null>(null);
  const [reveal,setReveal]=useState<Reveal|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [guess,setGuess]=useState('');
  const [invalid,setInvalid]=useState(false);
  const [now,setNow]=useState(Date.now);
  const [history,setHistory]=useState(()=>load<DailyScore[]>('pochim:scores',[]));
  const [modal,setModal]=useState<'help'|'stats'|'report'|null>(null);
  const [report,setReport]=useState('');
  const [notice,setNotice]=useState('');
  const [theme,setTheme]=useState(()=>load<'light'|'dark'|null>('pochim:theme',null));
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const dialogHeading=useRef<HTMLHeadingElement>(null);
  const reportInput=useRef<HTMLTextAreaElement>(null);
  const modalOpener=useRef<HTMLButtonElement|null>(null);
  const guessInput=useRef<HTMLInputElement>(null);
  const started=useRef(false);
  const stats=summarize(history,kyivDate(new Date(now)));
  const current=question?.position??session?.nextPosition??1;
  const total=session?.reveals.reduce((s,r)=>s+r.score,0)??0;
  const finished=Boolean(session?.completed&&!reveal);
  const newDay=Boolean(edition&&kyivDate(new Date(now))>edition.releaseDate);
  const archived=Boolean(datePath&&datePath!==kyivDate(new Date(now)));
  useEffect(()=>{const i=window.setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(i);},[]);
  useEffect(()=>{if(theme)document.documentElement.dataset.theme=theme;else delete document.documentElement.dataset.theme;},[theme]);
  const scene=reveal?'reveal:'+reveal.position:finished?'result':question?'question:'+question.position:'welcome';
  function openModal(name:'help'|'stats'|'report',trigger:HTMLButtonElement){
    modalOpener.current=trigger;
    setModal(name);
  }
  useLayoutEffect(()=>{
    const dlg=dialog.current;
    if(!dlg)return;
    if(modal){
      if(!dlg.open)dlg.showModal();
      (modal==='report'?reportInput.current:dialogHeading.current)?.focus({preventScroll:true});
      return;
    }
    if(dlg.open){
      dlg.close();
      const opener=modalOpener.current;
      modalOpener.current=null;
      if(opener?.isConnected&&!opener.disabled)opener.focus({preventScroll:true});
      else heading.current?.focus();
    }
  },[modal]);
  useLayoutEffect(()=>{if(started.current&&!dialog.current?.open)heading.current?.focus();},[scene]);
  function record(s:Session){
    if(!s.completed||s.reveals.length!==5)return;
    setHistory(old=>{const entry={date:s.edition.releaseDate,score:s.reveals.reduce((n,r)=>n+r.score,0)};
      if(old.some(x=>x.date===entry.date))return old;
      const arr=[...old,entry];save('pochim:scores',arr);return arr;});
  }
  async function getQuestion(s:Session){setQuestion(await api<Question>('/session/'+s.id+'/challenge'));}
  async function restore(){
    setBusy(true);setError('');
    try {
      const e=await api<Edition>(datePath?'/game/edition/'+datePath:'/game/today');setEdition(e);
      const id=load<string|null>(sessionKey(e.id),null);
      if(!id)return;
      let s:Session;
      try{s=await api<Session>('/session/'+id);}
      catch(err){if(err instanceof RequestError&&[401,403,404].includes(err.status)){remove(sessionKey(e.id));return;}throw err;}
      setSession(s);record(s);
      const pending=load<number|null>('pochim:reveal:'+s.id,null), saved=s.reveals.find(r=>r.position===pending);
      if(saved)setReveal(saved);
      else if(!s.completed&&!archived)await getQuestion(s);
    }catch(err){
      setError(err instanceof RequestError&&err.status===404?'Цей випуск поки недоступний.':'Не вдалося завантажити гру. Спробуй ще раз.');
    }finally{setBusy(false);}
  }
  useEffect(()=>{void restore();},[]);
  async function start(){
    if(!edition||busy)return;started.current=true;setBusy(true);setError('');
    try { const s=await api<Session>('/game/'+edition.id+'/start',{});save(sessionKey(edition.id),s.id);setSession(s);record(s);if(!s.completed)await getQuestion(s); }
    catch{setError('Не вдалося почати гру. Спробуй ще раз.');}finally{setBusy(false);}
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();if(!session||!question||busy)return;
    const value=parsePrice(guess);if(!value){setInvalid(true);guessInput.current?.focus();return;}
    const body={position:question.position,guessedPriceMinor:value};
    setBusy(true);setError('');started.current=true;
    save('pochim:reveal:'+session.id,body.position);
    try{
      const r=await api<Reveal>('/session/'+session.id+'/guess',body);
      const s={...session,reveals:[...session.reveals.filter(x=>x.position!==r.position),r],nextPosition:r.nextPosition,completed:r.nextPosition===null};
      setSession(s);record(s);setReveal(r);setGuess('');setInvalid(false);
    }catch(err){
      if(err instanceof RequestError&&err.status===409){await restore();return;}
      setError('Не вдалося отримати відповідь. Повтори спробу з тією самою сумою.');
    }finally{setBusy(false);}
  }
  async function next(){
    if(!session||busy)return;setBusy(true);setError('');
    try{if(!session.completed)await getQuestion(session);remove('pochim:reveal:'+session.id);setReveal(null);}
    catch{setError('Не вдалося завантажити наступне питання. Спробуй ще раз.');}
    finally{setBusy(false);}
  }
  async function share(){
    if(!session)return;const e=session.edition,url=location.origin+'/edition/'+e.releaseDate;
    const text='Почім? #'+e.number+'\n'+session.reveals.map(r=>tile(r.score)).join('')+'\n'+total+'/500\nА ти скільки набереш?\n'+url;
    try{if(navigator.share){await navigator.share({text});return;}}catch(err){if(err instanceof DOMException&&err.name==='AbortError')return;}
    try{await navigator.clipboard.writeText(text);setNotice('Результат скопійовано.');}
    catch{setNotice('Не вдалося скопіювати результат.');}
  }
  async function sendReport(e:React.FormEvent){
    e.preventDefault();if(!session||!reveal||report.trim().length<5)return;
    setBusy(true);
    try{await api('/report',{sessionId:session.id,position:reveal.position,message:report.trim()});setModal(null);setReport('');setNotice('Дякую, повідомлення надійшло.');}
    catch{setNotice('Не вдалося надіслати. Спробуй ще раз.');}finally{setBusy(false);}
  }
  function flip(){const dark=theme==='dark'||(!theme&&matchMedia('(prefers-color-scheme: dark)').matches);const t=dark?'light':'dark';save('pochim:theme',t);setTheme(t);}
  const indicator=<ol className="progress" aria-label="Результати п’яти запитань">{[1,2,3,4,5].map(i=>{const r=session?.reveals.find(r=>r.position===i);return <li key={i} className={r?color(r.score):i===current&&question?'current':''} aria-label={r?'Питання '+i+': '+r.score+' балів':'Питання '+i} aria-current={!r&&i===current&&question?'step':undefined}>{r?r.score:String(i).padStart(2,'0')}</li>;})}</ol>;
  return <div className="wrap">
    <header className="bar"><button className="top-help" onClick={e=>openModal('help',e.currentTarget)} aria-label="Правила гри" title="Правила гри"><Icon name="help"/></button><a className="brand" href="/" aria-label="Почім? На головну">Почім<span>?</span></a><nav aria-label="Керування"><button onClick={e=>openModal('stats',e.currentTarget)} aria-label="Статистика" title="Статистика"><Icon name="stats"/></button><button onClick={flip} aria-label="Змінити тему" title="Змінити тему"><Icon name="theme"/></button></nav></header>
    <main id="game" aria-busy={busy}>
      <div className="edition"><span>ЩОДЕННА ГРА {edition?' / № '+String(edition.number).padStart(3,'0'):''}</span>{edition&&<time dateTime={edition.releaseDate}>{day(edition.releaseDate)}</time>}</div>
      {indicator}
      <section className="card" aria-label="Гра">
        {reveal?<><div className="eyebrow">ВІДПОВІДЬ / {String(reveal.position).padStart(2,'0')}</div><h1 ref={heading} tabIndex={-1}>Сума договору</h1><div className="actual">{money(reveal.actualPriceMinor)}</div><div className="split"><span>Твоя оцінка<br/><strong>{money(reveal.guessedPriceMinor)}</strong></span><span>Бали<br/><strong>{reveal.score} / 100</strong></span></div><p className="buyer">{reveal.buyer} <span>· {day(reveal.signedAt)}</span></p>{validSource(reveal.sourceUrl)&&<a className="source" href={reveal.sourceUrl} target="_blank" rel="noopener noreferrer">Переглянути закупівлю на Prozorro <Icon name="external"/></a>}<button className="primary" disabled={busy} onClick={()=>void next()}>{session?.completed?'Мій результат':'Наступне запитання'} <Icon name="forward"/></button><button className="utility" onClick={e=>{setNotice('');openModal('report',e.currentTarget);}}>Повідомити про помилку</button></>
        : finished ? <><div className="eyebrow">П’ЯТЬ ВІДПОВІДЕЙ / ГОТОВО</div><h1 ref={heading} tabIndex={-1}>Твій результат</h1><div className="actual">{total} <small>/ 500</small></div><div className="split metrics"><span>Ігор<br/><strong>{stats.count}</strong></span><span>Серія<br/><strong>{stats.current}</strong></span><span>Рекорд серії<br/><strong>{stats.longest}</strong></span></div><button className="primary" onClick={()=>void share()}>Поділитися результатом <Icon name="external"/></button>{edition&&!archived&&(newDay?<a href="/" className="source">Новий випуск уже є →</a>:<p className="countdown">До нового випуску <strong>{countdown(edition.nextEditionAt,now)}</strong></p>)}<details className="sources"><summary>Договори цього випуску</summary><ol>{session?.reveals.map(r=><li key={r.position}><strong>{money(r.actualPriceMinor)}</strong><span>{r.buyer}</span>{validSource(r.sourceUrl)&&<a className="source" href={r.sourceUrl} target="_blank" rel="noopener noreferrer">Закупівля на Prozorro <Icon name="external"/></a>}</li>)}</ol></details>{archived&&<a className="source" href="/">Перейти до сьогоднішньої гри →</a>}</>
        : question ? <><div className="eyebrow">{question.category} / {String(current).padStart(2,'0')} ІЗ 05</div><h1 ref={heading} tabIndex={-1}>{question.title}</h1><p className="description">{question.description}</p>{question.buyerContext&&<p className="buyer">{question.buyerContext}</p>}<form onSubmit={submit} noValidate><label htmlFor="guess">Твоя оцінка всього договору</label><div className="input"><input ref={guessInput} id="guess" inputMode="decimal" autoComplete="off" placeholder="0" value={guess} onChange={e=>{setGuess(e.target.value);setInvalid(false);}} aria-invalid={invalid||undefined} aria-describedby={invalid?'invalid':undefined} disabled={busy}/><span aria-hidden="true">₴</span></div>{invalid&&<p id="invalid" className="error">Введи суму більшу за нуль, до двох знаків після коми.</p>}<div className="shortcuts" aria-label="Швидкі суми">{[1000,10000,100000,1000000].map(n=><button type="button" key={n} onClick={()=>{setGuess(String(n));setInvalid(false);}} disabled={busy}>{n>=1000000?'1 млн':n/1000+' тис.'}</button>)}</div><button className="primary" disabled={busy}>Перевірити суму <Icon name="forward"/></button></form></>
        : <><div className="eyebrow">П’ЯТЬ ЗАКУПІВЕЛЬ / ОДНА СПРОБА</div><h1 ref={heading} tabIndex={-1}>{archived?'Минулий випуск':'Вгадай, за скільки купила держава.'}</h1><p className="description">{archived?'Грати можна в сьогоднішній випуск.':'Щодня п’ять реальних закупівель. Наскільки близько ти будеш до суми договору?'}</p>{archived?<a className="source" href="/">Зіграти сьогодні →</a>:<button className="primary" disabled={busy||!edition} onClick={()=>void start()}>{busy?'Завантажую…':'До гри'} <Icon name="forward"/></button>}</>}
        {error&&<div className="error" role="alert">{error}{!question&&!reveal&&<button className="utility" onClick={()=>void restore()}>Оновити випуск</button>}</div>}
      </section>
      <div className="receipt-end" aria-hidden="true"><span></span><b>№ {edition?String(edition.number).padStart(3,'0'):'—'}</b></div>
      <p className="notice" role="status">{!modal&&notice}</p>
    </main>
    <footer><span>Дані Prozorro</span><span>Новий випуск опівночі за Києвом</span><a href="/privacy">Приватність</a></footer>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();setModal(null);}} aria-labelledby="dialog-title" onKeyDown={e=>{
      if(e.key!=='Tab')return;
      const controls=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], select:not([disabled])')).filter(el=>el.getClientRects().length>0);
      const first=controls[0],last=controls[controls.length-1],active=document.activeElement;
      if(!first||!last)return;
      if((e.shiftKey&&active===first)||(!e.shiftKey&&active===last)||!controls.some(control=>control===active)){
        e.preventDefault();
        (e.shiftKey?last:first).focus();
      }
    }}>
      {modal==='help'&&<><h2 ref={dialogHeading} id="dialog-title" tabIndex={-1}>Як грати</h2><p>П’ять реальних закупівель щодня. Для кожної вкажи ціну всього договору в гривнях. Спроба лише одна.</p><p>Точний збіг дає 100 балів. Інакше ділимо меншу суму на більшу, множимо на 100 та округлюємо.</p><p>Сума договору не обов’язково дорівнює фактичній оплаті. Джерело відкриється після відповіді.</p></>}
      {modal==='stats'&&<><h2 ref={dialogHeading} id="dialog-title" tabIndex={-1}>Твоя статистика</h2><p>Зберігається лише в цьому браузері.</p><dl className="statlist"><div><dt>Зіграно</dt><dd>{stats.count}</dd></div><div><dt>Середній бал</dt><dd>{stats.average}</dd></div><div><dt>Найкраща гра</dt><dd>{stats.best}</dd></div><div><dt>Поточна серія</dt><dd>{stats.current}</dd></div><div><dt>Найдовша серія</dt><dd>{stats.longest}</dd></div></dl><h3>Розподіл балів</h3><ul className="histogram">{stats.histogram.map((x,i)=><li key={i}><span>{100*i}–{i===4?500:(i+1)*100-1}</span><meter min="0" max={Math.max(1,...stats.histogram)} value={x}>{x}</meter><b>{x}</b></li>)}</ul></>}
      {modal==='report'&&<><h2 ref={dialogHeading} id="dialog-title" tabIndex={-1}>Що не так?</h2><form onSubmit={sendReport}><label htmlFor="report">Опиши помилку без персональних даних (від 5 символів)</label><textarea ref={reportInput} id="report" value={report} onChange={e=>setReport(e.target.value)} maxLength={500} required/><button className="primary" disabled={busy||report.trim().length<5}>Надіслати</button></form><p role="status">{notice}</p></>}
      <button className="close" onClick={()=>setModal(null)} aria-label="Закрити"><Icon name="close"/></button>
    </dialog>
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
