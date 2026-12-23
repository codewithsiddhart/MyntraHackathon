import { createServer } from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const envText=await readFile(resolve(root,'.env'),'utf8').catch(()=> '');
for(const line of envText.split(/\r?\n/)){const match=line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);if(match&&!Object.hasOwn(process.env,match[1]))process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');}
const dataDir = resolve(root, '.data');
const dataFile = resolve(dataDir, 'store.json');
const port = Number(process.env.API_PORT || process.env.PORT || 3001);
const mime = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon' };
let store = {};
const aiRequests = new Map();

try { store = JSON.parse(await readFile(dataFile, 'utf8')); } catch { store = {}; }

async function persist() {
  await mkdir(dataDir, { recursive: true });
  const temp = `${dataFile}.tmp`;
  await writeFile(temp, JSON.stringify(store, null, 2), 'utf8');
  await rename(temp, dataFile);
}

function readBody(request) {
  return new Promise((resolveBody, reject) => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; if (raw.length > 1_000_000) reject(new Error('Request too large')); });
    request.on('end', () => { try { resolveBody(JSON.parse(raw || '{}')); } catch { reject(new Error('Invalid JSON')); } });
    request.on('error', reject);
  });
}

function send(response, status, value) {
  response.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
  response.end(JSON.stringify(value));
}

function takeAiRequest(ip) {
  const now=Date.now();
  const recent=(aiRequests.get(ip)||[]).filter(time=>now-time<60_000);
  if(recent.length>=12)return false;
  recent.push(now);aiRequests.set(ip,recent);return true;
}

async function answerAda(body, response, request) {
  if(!process.env.OPENAI_API_KEY)return send(response,503,{error:'Ada AI is not configured. Add OPENAI_API_KEY to your local .env file.'});
  const ip=request.socket.remoteAddress||'local';
  if(!takeAiRequest(ip))return send(response,429,{error:'Ada is getting too many messages. Please wait a moment and try again.'});
  const messages=Array.isArray(body.messages)?body.messages.slice(-12).filter(message=>['user','assistant'].includes(message?.role)&&typeof message.text==='string').map(message=>({role:message.role,content:message.text.slice(0,1800)})):[];
  if(!messages.length||messages.at(-1).role!=='user')return send(response,400,{error:'A user message is required.'});
  const products=Array.isArray(body.products)?body.products.slice(0,40).map(product=>({id:product.id,name:String(product.name||'').slice(0,100),category:String(product.category||'').slice(0,40),occasion:String(product.occasion||'').slice(0,50),audience:String(product.gender||'women').slice(0,20),price:Number(product.price)||0,colour:String(product.color||'').slice(0,40),rating:Number(product.rating)||0})):[];
  const search=body.webSearch===true;
  const instructions=`You are Ada, the assistant inside Thread, a fashion storefront prototype. Focus on Thread shopping, the supplied catalog, outfit planning, sizing guidance, style, colour coordination, and basic help navigating this site. You may answer adjacent general fashion questions. If a request is unrelated, briefly help if simple and steer back to Thread. For product recommendations, use only the supplied catalog; never invent products, prices, ratings, stock, product details, or policies. Product prices are in INR. The storefront has a local demo bag and simulated checkout only. You cannot access accounts or orders, issue refunds, place orders, or contact support; clearly say so and point users to the on-screen Bag, Orders, or Profile sections as useful. Do not claim you used real shopper fit cohorts: fit guidance shown in the UI is computed locally from profile measurements, product chart, and available fit notes. Ask one concise follow-up if occasion, audience, budget, or other details needed for a useful answer are missing. Keep replies warm, direct, and concise. Current catalog JSON: ${JSON.stringify(products)}${search?' The user asked for current or web-based information; use web search, cite sources with markdown links, and separate general advice from Thread catalog facts.':''}`;
  try {
    const result=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-6.3-astra',instructions,input:messages,tools:search?[{type:'web_search',search_context_size:'low'}]:undefined,max_output_tokens:420})});
    const data=await result.json();
    if(!result.ok){console.error('Ada provider request failed:',result.status);return send(response,502,{error:'Ada could not reach the AI service. Please try again in a moment.'});}
    const text=data.output_text||data.output?.flatMap(item=>item.content||[]).filter(item=>item.type==='output_text').map(item=>item.text).join('\n')||'';
    const citations=[...new Map((data.output||[]).flatMap(item=>item.content||[]).flatMap(item=>item.annotations||[]).filter(annotation=>annotation.type==='url_citation'&&annotation.url).map(annotation=>[annotation.url,{title:annotation.title||annotation.url,url:annotation.url}])).values()];
    return send(response,200,{text:text||'I’m sorry, I couldn’t form a useful answer. Could you rephrase that?',citations});
  } catch(error) { console.error('Ada provider request failed:',error.message);return send(response,502,{error:'Ada could not reach the AI service. Please try again in a moment.'}); }
}

async function serveStatic(pathname, response) {
  const dist = resolve(root, 'dist');
  let target = resolve(dist, `.${decodeURIComponent(pathname)}`);
  if (!target.startsWith(`${dist}${sep}`) && target !== resolve(dist, 'index.html')) target = resolve(dist, 'index.html');
  try {
    const content = await readFile(target);
    response.writeHead(200, { 'Content-Type':mime[extname(target)] || 'application/octet-stream' });
    response.end(content);
  } catch {
    try { response.writeHead(200, { 'Content-Type':mime['.html'] }); response.end(await readFile(resolve(dist, 'index.html'))); }
    catch { response.writeHead(503, { 'Content-Type':'text/plain; charset=utf-8' }); response.end('Build the storefront first with npm run build.'); }
  }
}

let firebaseApi = null;
try {
  const { createApp } = await import('./app.js');
  const { db, verify } = await import('./firebase.js');
  firebaseApi = createApp(db, verify);
} catch (error) { console.error('Firebase backend not loaded:', error.message); }

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (/^\/api\/(products|me|orders|feedback|sync|fit-data|reviews)$/.test(url.pathname)) {
    return firebaseApi ? firebaseApi(request, response) : send(response, 503, { error:'Firebase backend is not configured' });
  }
  if (url.pathname === '/api/health') return send(response, 200, { ok:true, service:'Thread storefront API',aiConfigured:Boolean(process.env.OPENAI_API_KEY) });
  if (url.pathname === '/api/ada' && request.method === 'POST') {
    try { const body=await readBody(request);return await answerAda(body,response,request); }
    catch(error) { return send(response,400,{error:error.message}); }
  }
  if (url.pathname === '/api/state' && request.method === 'GET') {
    const guestId = url.searchParams.get('guestId');
    if (!guestId) return send(response, 400, { error:'guestId is required' });
    return send(response, 200, store[guestId] || { profiles:[], activeProfileId:null, savedLooks:[], feedback:[], orders:[] });
  }
  if (url.pathname === '/api/state' && request.method === 'PUT') {
    try {
      const body = await readBody(request);
      if (typeof body.guestId !== 'string' || body.guestId.length > 100) return send(response, 400, { error:'Invalid guestId' });
      const state = body.state || {};
      store[body.guestId] = {
        profiles:Array.isArray(state.profiles) ? state.profiles.slice(0,4) : [],
        activeProfileId:state.activeProfileId || null,
        savedLooks:Array.isArray(state.savedLooks) ? state.savedLooks.slice(0,200) : [],
        feedback:Array.isArray(state.feedback) ? state.feedback.slice(0,2000) : [],
        orders:Array.isArray(state.orders) ? state.orders.slice(0,200) : [],
        updatedAt:new Date().toISOString()
      };
      await persist();
      return send(response, 200, { ok:true, updatedAt:store[body.guestId].updatedAt });
    } catch (error) { return send(response, 400, { error:error.message }); }
  }
  if (url.pathname === '/api/insights' && request.method === 'GET') {
    const guestId = url.searchParams.get('guestId');
    const feedback = store[guestId]?.feedback || [];
    const reasons = feedback.reduce((counts, entry) => { const key = entry.reason || entry.fit || 'Unspecified'; counts[key] = (counts[key] || 0) + 1; return counts; }, {});
    return send(response, 200, { feedbackCount:feedback.length, reasons:Object.entries(reasons).sort((a,b)=>b[1]-a[1]), latest:feedback.at(-1) || null });
  }
  if (url.pathname.startsWith('/api/')) return send(response, 404, { error:'API route not found' });
  if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, { error:'Method not allowed' });
  return serveStatic(url.pathname, response);
});

server.listen(port, '0.0.0.0', () => console.log(`Thread API and production web server listening on http://localhost:${port}`));
