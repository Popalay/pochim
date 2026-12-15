export type DailyScore = { date: string; score: number };
export function bumpDay(date: string, delta: number) {
  const d = new Date(date+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()+delta);
  return d.toISOString().slice(0,10);
}
export function kyivDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const val = (k: string) => parts.find(p=>p.type===k)!.value;
  return [val('year'),val('month'),val('day')].join('-');
}
export function summarize(data: DailyScore[], today: string) {
  const dates = Array.from(new Set(data.map(d=>d.date))).sort();
  const byDate = new Set(dates);
  let longest=0, run=0, prior='';
  for (const date of dates) { run = prior && bumpDay(prior,1)===date ? run+1 : 1; longest=Math.max(longest,run); prior=date; }
  let current=0, d=byDate.has(today)?today:bumpDay(today,-1);
  while(byDate.has(d)) { current++; d=bumpDay(d,-1); }
  const histogram=[0,0,0,0,0];
  data.forEach(({score})=>histogram[Math.min(4,Math.floor(score/100))]++);
  return { count:data.length, best:Math.max(0,...data.map(x=>x.score)), average:Math.round(data.reduce((a,x)=>a+x.score,0)/(data.length||1)),current,longest,histogram };
}
export function parsePrice(s:string) {
  const text=s.trim().replace(/[\s\u00a0\u202f]/g,'');
  if (!/^\d{1,10}(?:[,.]\d{1,2})?$/.test(text)) return null;
  const [whole,coins='']=text.split(/[,.]/);
  const minor=Number(whole)*100+Number(coins.padEnd(2,'0'));
  return Number.isSafeInteger(minor)&&minor>0&&minor<=100000000000?minor:null;
}
