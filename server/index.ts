import { Hono } from 'hono';
import type { Env } from './env';
import { game } from './game';
import { stats } from './stats';
import { editor, publishDue, kyivDate } from './editor';
import { runIngest } from './ingest';

const app = new Hono<{Bindings:Env}>();
app.use('*', async (c,next)=>{
  await next();
  c.header('X-Content-Type-Options','nosniff');
  c.header('Referrer-Policy',c.req.path==='/stats'?'no-referrer':'strict-origin-when-cross-origin');
  c.header('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  if (c.req.path.startsWith('/api/') || c.req.path==='/health') c.header('Cache-Control','private, no-store');
});
app.onError((e,c)=>{
  console.error(JSON.stringify({event:'request_error',method:c.req.method,error:e.name}));
  return c.json({error:'Тимчасова помилка. Спробуй ще раз.'},500,{'Cache-Control':'private, no-store'});
});
app.get('/health',async(c)=>{
  await c.env.DB.prepare('SELECT 1').first();
  const today=kyivDate();
  const row=await c.env.DB.prepare("SELECT COUNT(*) AS count FROM editions WHERE release_date > ? AND status='scheduled'").bind(today).first<{count:number}>();
  const current=await c.env.DB.prepare("SELECT status FROM editions WHERE release_date=?").bind(today).first<{status:string}>();
  return c.json({ok:true,editionReady:current?.status==='published',futureEditions:row?.count??0});
});
app.use('/api/game/today',async(c,next)=>{
  const r=await c.env.DB.prepare("SELECT 1 FROM editions WHERE release_date=? AND status='scheduled'").bind(kyivDate()).first();
  if(r) await publishDue(c.env);
  return next();
});
app.route('/',stats);
app.route('/',editor);
app.route('/',game);
app.all('/api/*',c=>c.json({error:'Не знайдено'},404));
app.all('*',c=>c.env.ASSETS?.fetch(c.req.raw)??c.text('Not found',404));

export default {
  fetch: app.fetch,
  async scheduled(event:ScheduledController,env:Env,ctx:ExecutionContext){
    ctx.waitUntil((async()=>{
      const outcomes=await Promise.allSettled([
        publishDue(env),
        ...(event.cron==='13,43 * * * *' ? [runIngest(env)] : [env.DB.prepare('DELETE FROM rate_limits WHERE window < ?').bind(Math.floor(Date.now()/1000)-172800).run()])
      ]);
      for(const [job,outcome] of outcomes.entries()){
        if(outcome.status==='rejected')console.error(JSON.stringify({event:'scheduled_job_error',job,name:outcome.reason instanceof Error?outcome.reason.name:'Error'}));
      }
      if(outcomes.some(r=>r.status==='rejected'))throw new Error('Scheduled job failed');
    })());
  }
} satisfies ExportedHandler<Env>;
