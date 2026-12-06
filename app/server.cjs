const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ROOT = __dirname;
const pageRead=require('./page-read-policy.cjs');
const taskControl=require('./task-control.cjs');
function currentAppVersion(){try{const v=JSON.parse(fs.readFileSync(path.join(ROOT,'..','version.json'),'utf8').replace(/^\uFEFF/,'')).version;return typeof v==='string'&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v)?v:'未知';}catch{return '未知';}}
const localAdapterService=process.env.EXCERPT_LOCAL_ADAPTER_SERVICE==='1'&&!process.env.SITE_ADAPTER_SERVICE_URL;

if(localAdapterService)process.env.SITE_ADAPTER_SERVICE_URL='http://127.0.0.1:3921';
const DATA = process.env.EXCERPT_DATA || path.join(ROOT, 'data.json');
const runtimeConfigPath=path.join(path.dirname(DATA),'local-model-runtime.json');
const ollamaRuntime=require('./ollama-runtime.cjs').createRuntime();
const modelInventory=require('./local-model-inventory.cjs').createInventory({runtime:ollamaRuntime,configPath:path.join(path.dirname(DATA),'model-inventory.json')});
const ollamaSetup=require('./ollama-setup.cjs').createSetup({runtime:ollamaRuntime,directory:path.join(path.dirname(DATA),'runtime-downloads')});
const localModelDownload=require('./local-model-download.cjs').createManager({ensure:()=>ollamaRuntime.ensure(),onImported:(file,name)=>modelInventory.registered(file,name)});

function activateWhisper(config){if(!config||!path.isAbsolute(config.python||'')||!path.isAbsolute(config.home||'')||!fs.existsSync(config.python))return false;process.env.GENTLYPICK_PYTHON=config.python;process.env.GENTLYPICK_WHISPER_HOME=config.home;return true}
let whisperConfigured=false;try{whisperConfigured=activateWhisper(JSON.parse(fs.readFileSync(runtimeConfigPath,'utf8')))}catch{}
if(!whisperConfigured&&!process.env.GENTLYPICK_PYTHON&&!process.env.GENTLYPICK_WHISPER_HOME){const home=require('os').homedir(),legacy=path.join(home,'Documents','Codex','video-analysis-lab','local-whisper'),python=path.join(home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');if(fs.existsSync(path.join(legacy,'vendor','faster_whisper'))&&fs.existsSync(path.join(legacy,'models'))&&fs.existsSync(python))activateWhisper({python,home:legacy})}
const whisperInstaller=require('./whisper-install.cjs').createManager({onReady:async config=>{fs.mkdirSync(path.dirname(runtimeConfigPath),{recursive:true});fs.writeFileSync(runtimeConfigPath+'.tmp',JSON.stringify(config));fs.renameSync(runtimeConfigPath+'.tmp',runtimeConfigPath);activateWhisper(config)}});
const DEFAULT_TEMPLATE = '# {{title}}\n\n采集时间：{{time}}\n来源：{{url}}\n\n{{text}}';
let state = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : {tasks: [], reports: []};
const ai=require('./ai-provider.cjs'),analysis=require('./analysis-engine.cjs'),catalog=require('./analysis-catalog.cjs');analysis.init(state);if(state.aiTest?.status==='测试中'){state.aiTest.status='失败';state.aiTest.error='本地服务重启，测试已中断，请重新测试';state.aiTest.finishedAt=new Date().toISOString();}for(const job of state.analyses){if(job.status==='生成中'){job.status='失败';job.error='本地服务重启，分析已中断，可重试未完成批次';job.finishedAt=new Date().toISOString();}}
const library=require('./library.cjs');
if(!state.library)state.library=JSON.parse(JSON.stringify(library.topics));
const pref=require('./preferences.cjs');pref.init(state);
const reportCounts=require('./report-counts.cjs');
const {cleanReportImages}=require('./image-filters.cjs');state.reports=state.reports.map(cleanReportImages);
const adapters=require('./adapters.cjs');adapters.init(state);
const submitting=new Set();
async function submitIssue(issue){if(submitting.has(issue.id))return;submitting.add(issue.id);try{const result=await adapters.request('/reports',{url:issue.url,kind:issue.kind,error:issue.error,adapterVersion:adapters.match(state.siteAdapters,issue.url)?.version||0});issue.serverId=result.id;issue.status='已提交服务器';issue.serverStatus=result.status;issue.submittedAt=new Date().toISOString();issue.uploadError='';}catch(e){issue.uploadError=e.message;}finally{submitting.delete(issue.id);save();}}
let adapterSyncing=false;async function syncSiteAdapters(){if(adapterSyncing)throw Error('规则正在同步，请稍后');adapterSyncing=true;try{const manifest=await adapters.request('/rules');if(!Array.isArray(manifest.adapters)||manifest.adapters.length>500)throw Error('规则清单无效');const incoming=manifest.adapters.map(adapters.rule);for(const rule of incoming){const old=state.siteAdapters.find(x=>x.host===rule.host&&x.pathPrefix===rule.pathPrefix);if(!old)state.siteAdapters.push(rule);else if(rule.version>old.version)Object.assign(old,rule);for(const issue of state.siteIssues)if(adapters.match([rule],issue.url)&&issue.status!=='已验证可摘录')issue.status='有新规则待重试';}await Promise.all(state.siteIssues.filter(x=>x.serverId).slice(0,20).map(async issue=>{try{const job=await adapters.request('/reports/'+issue.serverId);issue.serverStatus=job.status;issue.serverReason=job.reason||'';}catch(e){issue.uploadError=e.message;}}));state.adapterSettings.lastSync=new Date().toISOString();save();return {received:incoming.length};}finally{adapterSyncing=false;}}
function markIssue(url,kind,error){const issue=adapters.mark(state,url,kind,error);save();if(state.adapterSettings.autoReport&&adapters.service()&&!issue.serverId&&!['network','rate_limit'].includes(kind))submitIssue(issue);return issue;}
const running = new Set();
const reconciledAnalysisRows=analysis.reconcile(state);
function save() { taskControl.check(); fs.mkdirSync(path.dirname(DATA), {recursive:true}); fs.writeFileSync(DATA+'.tmp', JSON.stringify(state,null,2)); fs.renameSync(DATA+'.tmp', DATA); }
if(reconciledAnalysisRows)save();
function urlOf(value) { if(!value || (/^[a-z][a-z\d+.-]*:\/\//i.test(value)&&!/^https?:\/\//i.test(value)))throw Error('请填写 HTTP/HTTPS 网页地址');const u = new URL(/^https?:\/\//i.test(value) ? value : 'https://'+value); if (!['http:','https:'].includes(u.protocol) || u.username || u.password) throw Error('请填写 HTTP/HTTPS 网页地址，不要在地址中填写密码'); return u.href; }
function decode(s) { return s.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos|nbsp);/gi, (_,n,e) => { if(e) return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[e.toLowerCase()]; const code = n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n); return code>0 && code<=0x10ffff?String.fromCodePoint(code):''; }); }
const {extract}=require('./extraction.cjs');
const search=require('./search.cjs');
const {runBatch,depthInput}=require('./batch.cjs');
const imageTasks=require('./image-tasks.cjs');
const videoTasks=require('./video-tasks.cjs');
const videoDownload=require('./video-download.cjs');
const pageVideos=require('./page-video.cjs');
async function capturePageVideos(task,result){if(!task.pageVideos||!result.pageVideos?.length)return [];const outcomes=[];for(const item of result.pageVideos){const entry={url:item.url,status:'下载中'};outcomes.push(entry);const report={id:crypto.randomUUID(),taskId:task.id,taskName:task.name,url:item.url,title:'网页视频',method:'video',text:'',content:'',time:new Date().toISOString(),images:[],parentUrl:result.url};try{await videoDownload.download(report,{directory:mediaDir(task,'videos'),tools:path.join(ROOT,'tools'),save,height:task.videoOptions?.height||1080,cookieBrowser:task.videoOptions?.cookieBrowser||'',maxSizeMB:task.videoOptions?.maxSizeMB??500});entry.status=report.videoFile?.status||'失败';entry.error=report.videoFile?.error||'';entry.path=report.videoFile?.targetPath||'';}catch(e){entry.status='失败';entry.error=e.message;}}return outcomes;}
const VIDEO_DIRECTORY=path.join(path.dirname(DATA),'videos');
const loginSessions=require('./login-sessions.cjs');const desktopBridge=require('./desktop-bridge.cjs');
const {archiveImages,MIME}=require('./media.cjs');
const storagePaths=require('./storage-paths.cjs');
state.storageSettings??={reportDirectory:path.join(path.dirname(DATA),'reports')};
const MEDIA=path.join(path.dirname(DATA),'media');
state.storageSettings.defaultDownloadDirectory??=path.join(path.dirname(DATA),'downloads');state.storageSettings.mediaRoots??=[MEDIA];state.storageSettings.videoRoots??=[VIDEO_DIRECTORY];
state.pageReadSettings??={warnMB:8,enforceLimit:false,limitMB:32};pageRead.configure(()=>state.pageReadSettings);
function mediaDir(task,kind){const root=task?.downloadDirectory||state.storageSettings.defaultDownloadDirectory;const directory=path.join(storagePaths.location(root),'tasks',task?.id||'unassigned',kind);const roots=kind==='media'?state.storageSettings.mediaRoots:state.storageSettings.videoRoots;if(!roots.includes(directory)){roots.unshift(directory);save();}return directory;}
function mediaFile(kind,name){const roots=kind==='media'?state.storageSettings.mediaRoots:state.storageSettings.videoRoots;return roots.map(root=>path.join(root,name)).find(f=>fs.existsSync(f))||null;}
async function get(url, limit=2*1024*1024, beforeRedirect) {
 const htmlPage=limit===2*1024*1024,ticket={};
 for(let i=0;i<6;i++) {
  const r = await fetch(url,{redirect:'manual', signal:AbortSignal.timeout(htmlPage?300000:15000),headers:new URL(url).hostname==='api.bilibili.com'?{'User-Agent':'Mozilla/5.0','Referer':'https://www.bilibili.com/','Accept':'application/json'}:{'User-Agent':'LiteExcerpt/1.0','Accept':'text/html,text/plain;q=0.9'}});
  if([301,302,303,307,308].includes(r.status)) { await r.body?.cancel(); const next=r.headers.get('location'); if(!next) throw Error('重定向缺少地址'); url=urlOf(new URL(next,url).href); if(beforeRedirect)await beforeRedirect(url); continue; }
  let chunks=[],size=0; for await(const c of r.body||[]) { size+=c.length; if(htmlPage)await pageRead.check(size,url,ticket);else if(size>limit)throw Error('辅助资源超过大小限制'); chunks.push(c); }
  const buf=Buffer.concat(chunks); const charset=(r.headers.get('content-type')||'').match(/charset=["']?([^;\s"']+)/i)?.[1] || buf.subarray(0,2048).toString('ascii').match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8';
  let text; try{text=new TextDecoder(charset).decode(buf);}catch{text=buf.toString('utf8');}
  return {status:r.status,text,url,type:r.headers.get('content-type')||''};
 }
 throw Error('网页重定向次数过多');
}
function robotsAllowed(text,url) {
 const groups=[]; let group=null,hasRules=false;
 for(const raw of text.split(/\r?\n/)) { const line=raw.split('#')[0].trim(), pos=line.indexOf(':'); if(pos<0)continue; const k=line.slice(0,pos).toLowerCase(),v=line.slice(pos+1).trim();
  if(k==='user-agent'){if(!group||hasRules){group={agents:[],rules:[]};groups.push(group);hasRules=false;}group.agents.push(v.toLowerCase());}
  else if(group&&['allow','disallow'].includes(k)){hasRules=true;if(v)group.rules.push({allow:k==='allow',pattern:v});}
 }
 const specific=groups.filter(g=>g.agents.some(a=>a!=='*'&&'liteexcerpt'.includes(a))); const selected=specific.length?specific:groups.filter(g=>g.agents.includes('*')); const target=new URL(url).pathname+new URL(url).search;
 let best=null; for(const rule of selected.flatMap(g=>g.rules)){ const end=rule.pattern.endsWith('$');const p=(end?rule.pattern.slice(0,-1):rule.pattern).split('*').map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*'); if(new RegExp('^'+p+(end?'$':'')).test(target) && (!best||rule.pattern.length>best.pattern.length||(rule.pattern.length===best.pattern.length&&rule.allow)))best=rule; }
 return !best||best.allow;
}
async function collect(url, respectRobots = false, sources) {
 try{
 const check=async target=>{if(sources&&!search.allowed(target,sources))throw Error('跳转地址超出指定网站范围');if(!respectRobots)return;const robots=await get(new URL('/robots.txt',target).href,512*1024);if(robots.status!==404&&robots.status!==410){if(robots.status!==200)throw Error('无法确认 robots 规则（HTTP '+robots.status+'）');if(!robotsAllowed(robots.text,target))throw Error('此路径的 robots 规则不允许采集');}};
 await check(url); const page=desktopBridge.active()?await desktopBridge.page(url):await get(url,2*1024*1024,check);await check(page.url);const problem=adapters.problem(page.text,page.status);if(problem){const e=Error(problem==='browser'?'网站需要浏览器验证或渲染，已标记待适配':problem==='login'?'网站需要登录，不能仅靠采集规则解决':'网站限制了自动访问（HTTP '+page.status+'）');e.siteKind=problem;throw e;} if(page.status!==200)throw Error('网页访问失败：HTTP '+page.status);
 if(!/text\/(html|plain)|application\/xhtml\+xml/i.test(page.type))throw Error('仅支持 HTML 或纯文字网页');
 let result;const adapter=adapters.match(state.siteAdapters,page.url);if(adapter&&adapter.kind!=='article')result=adapters.gallery(page.text,page.url,adapter.kind==='embedded-images');else{try{result=/text\/plain/i.test(page.type)?{title:new URL(page.url).hostname,text:page.text.trim(),images:[]}:extract(page.text,page.url);}catch(e){try{result=adapters.gallery(page.text,page.url,true);}catch{throw e;}}}
 if(!result.images?.length&&/__NEXT_DATA__|application\/json/i.test(page.text))try{result=adapters.gallery(page.text,page.url,true);}catch{}if(!result.text.trim())throw Error('页面没有可摘录内容');if(adapter)for(const issue of state.siteIssues)if(issue.url===adapters.cleanUrl(page.url)&&issue.status==='有新规则待重试'){issue.status='已验证可摘录';issue.resolvedAt=new Date().toISOString();}return {...result,url:page.url,pageVideos:pageVideos.discoverPageVideos(page.text,page.url)};
 }catch(e){if(!/robots|范围/.test(e.message))markIssue(url,e.siteKind||(/HTTP 429/.test(e.message)?'rate_limit':/fetch failed|timeout|超时|HTTP 5\d\d/.test(e.message)?'network':/HTTP 401/.test(e.message)?'login':'method'),e.message);throw e;}
}
function render(template,values){return template.replace(/\{\{(title|time|url|text)\}\}/g,(_,k)=>values[k]);}
function day(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
async function runImageTask(task) {
  const result = await imageTasks.runImages(task, {
    state, save, render, get, archiveImages, MEDIA: mediaDir(task, 'media'),
    markIssue, robotsAllowed, borrowReader: loginSessions.borrow,
  });
  const options = imageTasks.options(task.imageOptions);
  const rules = state.imageSiteDefaults ??= Object.create(null);
  for (const item of result.batch.items) {
    if (item.status !== '已保存' || !item.parentUrl) continue;
    const { origin } = new URL(item.parentUrl);
    rules[origin] = {
      followDetails: options.followDetails,
      render: options.render,
      detailPath: options.detailPath,
    };
  }
  if (result.batch.saved) save();
  return result;
}

async function run(id) { return taskControl.run(id,()=>runCore(id)); }
async function runCore(id) {
 const task=state.tasks.find(t=>t.id===id);if(!task)throw Error('任务不存在');if(running.has(id))throw Error('任务正在运行');running.add(id);const run={id:crypto.randomUUID(),taskId:id,taskName:task.name,prompt:task.prompt||'',startedAt:new Date().toISOString(),status:'运行中',reportIds:[]};state.runs.unshift(run);task.activeRunId=run.id;task.status='采集中';save();
 try { if(['comments','attachments'].includes(task.collectType))return await require('./collection-types.cjs').run(task,{state,save,render,get,robotsAllowed,directory:mediaDir(task,'attachments')});if(task.collectType==='video')return await videoTasks.runVideos(task,{downloadVideo:report=>videoDownload.download(report,{directory:mediaDir(task,'videos'),tools:path.join(ROOT,'tools'),save,height:task.videoOptions?.height||1080,cookieBrowser:task.videoOptions?.cookieBrowser||'',maxSizeMB:task.videoOptions?.maxSizeMB??500}),state,save,render,get,archiveImages,MEDIA:mediaDir(task,'media'),markIssue,robotsAllowed,borrowReader:loginSessions.borrow});if(task.collectType==='images')return await runImageTask(task);if(task.mode==='search'||task.depth?.enabled)return await runSearch(task);let result; for(let attempt=0;attempt<3;attempt++){try{result=await collect(task.url, task.respectRobots === true);break;}catch(e){if(attempt===2||/robots|HTTP 40[134]|仅支持/.test(e.message))throw e;await new Promise(r=>setTimeout(r,1000*(attempt+1)));}}
 const hash=crypto.createHash('sha256').update(result.title+'\n'+result.text+'\n'+JSON.stringify(result.images||[])+(result.blocks?.length?'\n'+JSON.stringify(result.blocks):'')).digest('hex');task.lastRun=new Date().toISOString();task.error='';
 if(hash===task.hash){task.status='无变化';return {unchanged:true};}
 const images=await archiveImages(result.images,result.url,mediaDir(task,'media'),desktopBridge.active()?desktopBridge.reader([result.url]).fetchImage:undefined);
 const report={runId:run.id,images,id:crypto.randomUUID(),taskId:id,taskName:task.name,title:result.title,url:result.url,time:task.lastRun,text:result.text,blocks:result.blocks||[],template:task.template};report.content=render(task.template,{...report,time:new Date(report.time).toLocaleString('zh-CN',{hour12:false})});state.reports.unshift(report);task.hash=hash;report.pageVideos=await capturePageVideos(task,result);task.status='已完成';return {report};
 }catch(e){task.status=taskControl.current()?.controller.signal.aborted?'已停止':'失败';task.lastRun=new Date().toISOString();task.error=e.message;throw e;}finally{if(taskControl.current()){if(taskControl.current().controller.signal.aborted){task.status='已停止';task.error='';}taskControl.current().finalizing=true;}running.delete(id);run.finishedAt=new Date().toISOString();run.status=task.status;run.error=task.error||'';run.reportIds=state.reports.filter(r=>r.runId===run.id&&reportCounts.accepted(r,state.tasks)).map(r=>r.id);run.saved=run.reportIds.length;run.duplicates=task.lastBatch?.runId===run.id?task.lastBatch.duplicates:(task.status==='无变化'?1:0);const learned=pref.learn(state,task,run);delete task.activeRunId;save();if(task.status!=='已停止'&&task.analysisOptions?.enabled&&run.reportIds.length&&!['images','video'].includes(task.collectType)){try{const job=await analysis.generate(state,{...task.analysisOptions,taskId:task.id,runId:run.id},{save});run.analysisId=job.id;task.lastAnalysisError='';save();}catch(e){task.lastAnalysisError=e.message;save();}}if(learned&&state.preferences.sharedEnabled){pref.hubRequest('/events',{eventId:run.id,words:learned.words}).then(()=>{state.preferences.syncStatus='已同步聚合词条';save();}).catch(e=>{state.preferences.syncStatus=e.message;save();});}}
}
async function runSearch(task){return runBatch(task,{get:async url=>{const isSearx=task.searchEngine==='searxng'&&url.startsWith(search.searxUrl(task.searxUrl,'').split('?')[0]);const page=isSearx?await get(url):desktopBridge.active()?await desktopBridge.page(url):await get(url);if(!isSearx&&!new URL(url).hostname.endsWith('bing.com')){const kind=adapters.problem(page.text,page.status);if(kind){markIssue(url,kind,'发现入口需要浏览器验证、登录或访问授权');throw Error('此网站需要专用适配：'+kind);}const active=adapters.match(state.siteAdapters,page.url);if(active&&active.kind!=='article')page.galleryCandidate=true;if(!active&&/<script/i.test(page.text)&&/id=["'](?:root|app|__next)["']/i.test(page.text)&&!search.links(page.text,page.url).length){markIssue(url,'method','动态入口没有可用链接，需要专用搜索适配');throw Error('动态页面尚无搜索适配方法');}}return page;},collect,archiveImages,MEDIA:mediaDir(task,'media'),state,save,render,capturePageVideos});}
function tick(now=new Date()){const today=day(now),hm=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');for(const t of state.tasks){if(t.enabled&&t.time<=hm&&t.lastScheduledDay!==today&&!running.has(t.id)){t.lastScheduledDay=today;save();run(t.id).catch(()=>{});}}}
async function body(req,limit=100000){let text='';for await(const c of req){text+=c;if(text.length>limit)throw Error('提交内容过大');}return JSON.parse(text||'{}');}
function taskInput(data){if(!String(data.name||'').trim())throw Error('请填写任务名称');if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time||''))throw Error('请选择有效时间');const template=String(data.template||DEFAULT_TEMPLATE);if(template.length>20000)throw Error('模板过长');if(/\{\{(?!title\}\}|time\}\}|url\}\}|text\}\})/.test(template))throw Error('模板仅支持 title、time、url、text 四个字段');const mode=['comments','attachments'].includes(data.collectType)?'url':data.mode==='search'?'search':'url';const searchEngine=data.searchEngine==='searxng'?'searxng':'bing';const searxUrl=String(data.searxUrl||'').trim();if(mode==='search'&&searchEngine==='searxng')search.searxUrl(searxUrl,'test');const depth=depthInput(data.depth),collectType=['images','video','comments','attachments'].includes(data.collectType)?data.collectType:'article',videoOptions=videoTasks.options(data.videoOptions),imageOptions=imageTasks.options(data.imageOptions);let sources=[],prompt=String(data.prompt||'').trim().slice(0,500),maxResults=10;if(mode==='search'){prompt=String(data.prompt||'').trim();if(!prompt||prompt.length>500||(!search.terms(prompt).length&&!(collectType==='images'&&/[\p{L}\p{N}]/u.test(prompt))))throw Error('请填写具体搜索主题，最多500字');const raw=Array.isArray(data.sources)?data.sources:String(data.sources||'').split(/\r?\n/);sources=[...new Set(raw.map(x=>String(x).trim()).filter(Boolean).map(urlOf))];if(!sources.length||sources.length>5)throw Error('请填写1至5个网站地址，每行一个');maxResults=Number(data.maxResults||10);if(!Number.isInteger(maxResults)||maxResults<1||maxResults>30)throw Error('每次摘录数量应为1至30');}return {aiSearch:{expand:data.aiSearch?.expand===true,filter:data.aiSearch?.filter===true},pageVideos:data.pageVideos===true,searchEngine,searxUrl,analysisOptions:collectType==='article'?(()=>{const {enabled,categoryId,metricIds,instruction,mode}=analysis.config(state,data.analysisOptions||{});return {enabled,categoryId,metricIds,instruction,mode};})():{enabled:false},collectType,collectionOptions:require('./collection-types.cjs').options(data.collectionOptions),videoOptions,imageOptions,depth,mode,prompt,sources,maxResults,name:String(data.name).trim().slice(0,100),url:mode==='search'?sources[0]:urlOf(String(data.url||'').trim()),time:data.time,enabled:!!data.enabled,respectRobots:data.respectRobots===true,template};}
function createTask(input) {
  const task = { id: crypto.randomUUID(), ...taskInput(input), status: '待运行' };
  state.tasks.push(task);
  try { save(); }
  catch (error) {
    state.tasks.pop();
    throw error;
  }
  return task;
}

const webuiImages = require('./webui-images.cjs');
const webuiConfig = path.join(path.dirname(DATA), 'webui-access.json');
let webuiListener;
let webuiSettings;
let webuiError = '';
let webuiChanging = false;

function saveWebuiSettings(settings) {
  fs.mkdirSync(path.dirname(webuiConfig), { recursive: true });
  const temporary = webuiConfig + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(settings), { mode: 0o600 });
  fs.renameSync(temporary, webuiConfig);
  webuiSettings = settings;
}

function getWebuiSettings() {
  if (webuiSettings) return webuiSettings;
  if (fs.existsSync(webuiConfig)) {
    const stored = JSON.parse(fs.readFileSync(webuiConfig, 'utf8'));
    if (typeof stored.token !== 'string' || !stored.token) throw Error('无法读取 WebUI 接入令牌');
    return webuiSettings = { token: stored.token, enabled: stored.enabled !== false };
  }
  saveWebuiSettings({ token: crypto.randomBytes(24).toString('hex'), enabled: false });
  return webuiSettings;
}

function webuiStatus() {
  return { endpoint: webuiImages.endpoint, enabled: !!webuiListener?.listening, error: webuiError, token: getWebuiSettings().token };
}

function submitWebuiImageTask(url, { mode, query, maxDetails, scrollRounds }) {
  const isHuabanPin = /(^|\.)huaban\.com$/i.test(url.hostname) && /^\/pins\/\d+/.test(url.pathname);
  const rule = state.imageSiteDefaults?.[url.origin];
  const isBaiduImages = url.hostname === 'image.baidu.com';
  if (mode === 'search' && isBaiduImages) {
    url.pathname = '/search/index';
    url.searchParams.set('tn', 'baiduimage');
    url.searchParams.set('fm', 'result');
    url.searchParams.set('ie', 'utf-8');
    url.searchParams.set('word', query.trim());
  }
  const source = mode === 'search' && url.hostname === 'stock.adobe.com' &&
    url.pathname === '/' && !url.searchParams.has('k')
    ? 'https://stock.adobe.com/search?k={{query}}' : url.href;
  const task = createTask({
    name: 'Gemma 图片采集 · ' + url.hostname,
    collectType: 'images',
    mode,
    url: source,
    ...(mode === 'search' ? { prompt: query, sources: [source] } : {}),
    time: '09:00',
    enabled: false,
    imageOptions: {
      maxDetails,
      scrollRounds,
      imagesPerDetail: 1,
      followDetails: !isHuabanPin && (rule?.followDetails ?? !isBaiduImages),
      render: rule?.render,
      detailPath: rule?.detailPath,
    },
  });
  run(task.id).catch(() => {});
  return task.id;
}

function submitWebuiVideoTask(url, { mode, maxVideos, height, query }) {
  const task = createTask({
    name: 'Gemma 视频摘录 · ' + url.hostname,
    collectType: 'video',
    mode,
    url: url.href,
    ...(mode === 'search' ? { prompt: query, sources: [url.href] } : {}),
    time: '09:00',
    enabled: false,
    videoOptions: { downloadVideo: true, maxVideos, height, maxSizeMB: 6 * 1024 },
  });
  run(task.id).catch(() => {});
  return task.id;
}

async function startWebui() {
  const listener = webuiImages.createListener(() => webuiSettings.token, undefined, submitWebuiImageTask, submitWebuiVideoTask);
  const address = new URL(webuiImages.endpoint);
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(Number(address.port), address.hostname, resolve);
  });
  listener.removeAllListeners('error');
  listener.on('error', error => { webuiError = error.message; });
  return listener;
}

async function configureWebui(input) {
  if (webuiChanging) throw Error('正在更新 WebUI 设置');
  webuiChanging = true;
  try {
    const settings = getWebuiSettings();
    if (input.rotate === true) {
      saveWebuiSettings({ ...settings, token: crypto.randomBytes(24).toString('hex') });
      return webuiStatus();
    }
    if (typeof input.enabled !== 'boolean') throw Error('请选择开启或关闭');

    if (input.enabled && !webuiListener?.listening) {
      const listener = await startWebui();
      try {
        saveWebuiSettings({ ...settings, enabled: true });
      } catch (error) {
        listener.close();
        listener.closeAllConnections();
        throw error;
      }
      webuiListener = listener;
    } else if (!input.enabled) {
      saveWebuiSettings({ ...settings, enabled: false });
      if (webuiListener) {
        webuiListener.close();
        webuiListener.closeAllConnections();
        webuiListener = undefined;
      }
    }
    webuiError = '';
    return webuiStatus();
  } finally { webuiChanging = false; }
}

let recyclingArchive = false;
const server=http.createServer(async(req,res)=>{
 const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
 try{const u=new URL(req.url,'http://localhost');const host=req.headers.host||'';if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))return send(403,{error:'仅允许本机访问'});
 if(req.method!=='GET'&&req.headers.origin&&req.headers.origin!==`http://${host}`)return send(403,{error:'拒绝跨站请求'});
 if(u.pathname==='/api/webui/settings'){
   if(req.method==='GET')return send(200,webuiStatus());
   if(req.method==='PUT'){
     if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});
     return send(200,await configureWebui(await body(req,4096)));
   }
 }
 if(u.pathname.startsWith('/video-lab/')){req.url=req.url.slice('/video-lab'.length);return require('./video-analysis/handler.cjs').emit('request',req,res)}
 if(req.method==='GET'&&u.pathname==='/api/local-models/device')return send(200,require('./device-profile.cjs').inspect());
 if(req.method==='GET'&&u.pathname==='/api/local-models/catalog'){const profile=require('./device-profile.cjs').inspect(),catalog=require('./local-model-catalog.cjs');return send(200,{...catalog,deepseek:catalog.deepseek.map(m=>({...m,recommended:m.quant===profile.recommended.deepseek})),whisper:catalog.whisper.map(m=>({...m,recommended:m.model===profile.recommended.whisper}))});}
 if(u.pathname==='/api/video-analysis/session'){const file=path.join(path.dirname(DATA),'video-analysis-session.json');if(req.method==='GET'){try{return send(200,{session:JSON.parse(fs.readFileSync(file,'utf8'))})}catch(e){if(e.code==='ENOENT')return send(200,{session:null});throw Error('无法读取上次视频分析记录')}}if(req.method==='POST'){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});const session=await body(req,Infinity);if(!session||typeof session.source?.name!=='string'||!Array.isArray(session.segments)||!Array.isArray(session.items))throw Error('视频分析记录格式无效');fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(temp,JSON.stringify(session),{flag:'wx'});fs.renameSync(temp,file)}finally{try{fs.unlinkSync(temp)}catch{}}return send(200,{saved:true})}}
 if(req.method==='GET'&&u.pathname==='/api/local-models/discover'){const home=require('os').homedir(),local=process.env.LOCALAPPDATA||path.join(home,'AppData','Local'),base=path.join(local,'Programs','Python'),candidates=[process.env.GENTLYPICK_PYTHON,path.join(home,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe')];try{for(const entry of fs.readdirSync(base,{withFileTypes:true}))if(entry.isDirectory()&&/^Python3\d+$/.test(entry.name))candidates.push(path.join(base,entry.name,'python.exe'))}catch{}const python=candidates.find(p=>p&&path.isAbsolute(p)&&fs.existsSync(p))||'';const modelHome=process.env.GENTLYPICK_WHISPER_HOME||'';const configured=!!(process.env.GENTLYPICK_PYTHON&&modelHome);const preferred='D:\\DeepSeekLocal';return send(200,{python,configured,modelHome:configured?modelHome:'',directory:fs.existsSync(preferred)?preferred:''});}
 if(req.method==='GET'&&u.pathname==='/api/local-models/whisper-models'){const base=process.env.GENTLYPICK_WHISPER_HOME?path.join(process.env.GENTLYPICK_WHISPER_HOME,'models'):'';const models=require('./local-model-catalog.cjs').whisper.map(m=>{const owner=m.model==='large-v3-turbo'?'mobiuslabsgmbh':'Systran',repo=m.model==='large-v3-turbo'?'faster-whisper-large-v3-turbo':'faster-whisper-'+m.model,folder=base&&path.join(base,'models--'+owner+'--'+repo,'snapshots');let installed=false;try{installed=fs.readdirSync(folder).some(v=>fs.existsSync(path.join(folder,v,'model.bin'))&&fs.existsSync(path.join(folder,v,'config.json')))}catch{}return {model:m.model,installed,recommended:m.model===require('./device-profile.cjs').inspect().recommended.whisper}});return send(200,{configured:!!base,models});}
 if(req.method==='GET'&&u.pathname==='/api/local-models/whisper')return send(200,{job:whisperInstaller.state(),configured:!!(process.env.GENTLYPICK_PYTHON&&process.env.GENTLYPICK_WHISPER_HOME),model:whisperInstaller.state()?.state==='installed'?whisperInstaller.state().model:(()=>{try{return JSON.parse(fs.readFileSync(runtimeConfigPath,'utf8')).model||null}catch{return null}})()});
 if(req.method==='POST'&&u.pathname==='/api/local-models/whisper'){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});return send(202,{job:whisperInstaller.start(await body(req))})}
 if(req.method==='POST'&&u.pathname==='/api/local-models/whisper/cancel'){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});return send(200,{job:whisperInstaller.cancel()})}
 if(req.method==='GET'&&u.pathname==='/api/local-models/download')return send(200,{job:localModelDownload.snapshot()});
 if(req.method==='POST'&&u.pathname==='/api/local-models/download'){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});const input=await body(req);if(input.directory){if(!path.isAbsolute(input.directory))throw Error('请填写绝对保存路径');fs.mkdirSync(input.directory,{recursive:true});modelInventory.remember(input.directory);}if(input.install){const status=await ollamaRuntime.ensure();if(!status.available)throw Error('请先补全 Ollama 环境')}return send(202,{job:localModelDownload.start(input)})}
 if(req.method==='POST'&&u.pathname==='/api/local-models/download/cancel'){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});return send(200,{job:localModelDownload.cancel()})}
 if(req.method==='GET'&&u.pathname==='/local-models'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(fs.readFileSync(path.join(ROOT,'local-models.html')))}
 if(req.method==='GET'&&u.pathname==='/api/local-models/installed')return send(200,await ollamaRuntime.status());
 if(req.method==='GET'&&u.pathname==='/api/local-models/inventory')return send(200,await modelInventory.scan());
 if(req.method==='GET'&&u.pathname==='/api/local-models/setup')return send(200,{job:ollamaSetup.snapshot()});
 if(req.method==='POST'&&['/api/local-models/start','/api/local-models/setup','/api/local-models/scan','/api/local-models/import'].includes(u.pathname)){
  if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});
  if(u.pathname.endsWith('/start'))return send(200,await ollamaRuntime.ensure());
  if(u.pathname.endsWith('/setup'))return send(202,{job:ollamaSetup.start()});
  const input=await body(req);
  if(u.pathname.endsWith('/scan'))return send(200,await modelInventory.scan(input.directory));
  const inventory=await modelInventory.scan(),file=inventory.files.find(f=>f.path===input.file);
  if(!file)throw Error('请先扫描模型所在目录');
  return send(202,{job:localModelDownload.importFile({file:file.path,name:file.name})});
 }

 if(req.method==='GET'&&/^\/tutorial-assets\/[a-z0-9-]+\.png$/.test(u.pathname)){const file=path.join(ROOT,u.pathname.slice(1));if(!fs.existsSync(file))return send(404,{error:'图片不存在'});res.writeHead(200,{'Content-Type':'image/png','X-Content-Type-Options':'nosniff'});return fs.createReadStream(file).pipe(res)}
 if(req.method==='GET'&&['/tutorial.js','/ui-scrollbars.js','/ui-components.js','/ui-selection.js','/workspace-actions.js','/archive-storage-ui.js','/ui-workflows.js','/local-environment.js','/library-ui.js','/workspace-ui.js','/adapters-ui.js','/analysis-ui.js','/modern-ui.js','/boot-host.js','/folder-picker.js'].includes(u.pathname)){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(fs.readFileSync(path.join(ROOT,u.pathname.slice(1))));}
 if(req.method==='GET'&&/^\/report-samples\/(brief|compare|trend|data)\.png$/.test(u.pathname)){const file=path.join(ROOT,u.pathname.slice(1));if(!fs.existsSync(file))return send(404,{error:'样张暂不可用'});res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});return fs.createReadStream(file).pipe(res);}
 if(req.method==='GET'&&u.pathname==='/boot.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(ROOT,'boot.html')));}
 if(req.method==='GET'&&u.pathname==='/tutorial.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(ROOT,'tutorial.html')));}
 if(req.method==='GET'&&['/modern-ui.css','/ui-components.css','/ui-theme.css','/embedded-ui.css','/ui-scrollbars.css','/tutorial.css'].includes(u.pathname)){res.writeHead(200,{'Content-Type':'text/css; charset=utf-8'});return res.end(fs.readFileSync(path.join(ROOT,u.pathname.slice(1))));}
 if(req.method==='GET'&&u.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'"});return res.end(fs.readFileSync(path.join(ROOT,'index.html')));}
 if(req.method==='GET'&&/^\/media\/[a-f0-9]{64}\.(jpg|png|webp|gif|avif)$/.test(u.pathname)){const name=u.pathname.slice(7),file=mediaFile('media',name);if(!file)return send(404,{error:'图片文件不存在'});const ext=name.split('.').pop(),type=Object.keys(MIME).find(k=>MIME[k]===ext);res.writeHead(200,{'Content-Type':type,'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=86400'});return fs.createReadStream(file).pipe(res);}
 if(req.method==='GET'&&/^\/videos\/[a-f0-9]{64}\.mp4$/.test(u.pathname)){const file=mediaFile('videos',u.pathname.slice(8));if(!file)return send(404,{error:'视频文件不存在'});const size=fs.statSync(file).size;let start=0,end=size-1,status=200;const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Disposition':'inline','X-Content-Type-Options':'nosniff'};if(req.headers.range){const m=req.headers.range.match(/^bytes=(\d+)-(\d*)$/);if(!m)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();start=Number(m[1]);end=m[2]?Math.min(Number(m[2]),size-1):size-1;if(start>=size||start>end)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+size;}headers['Content-Length']=end-start+1;res.writeHead(status,headers);return fs.createReadStream(file,{start,end}).pipe(res);}
 const videoJob=u.pathname.match(/^\/api\/reports\/([\w-]+)\/download-video$/);if(req.method==='POST'&&videoJob){const report=state.reports.find(x=>x.id===videoJob[1]);if(!report||report.method!=='video')throw Error('请选择视频报告');const input=await body(req);const height=Number(input.height||1080);if(![360,480,720,1080].includes(height))throw Error('清晰度应为360、480、720或1080');videoDownload.download(report,{directory:mediaDir(state.tasks.find(t=>t.id===report.taskId),'videos'),tools:path.join(ROOT,'tools'),save,height,cookieBrowser:state.tasks.find(t=>t.id===report.taskId)?.videoOptions?.cookieBrowser||'',maxSizeMB:Number(input.maxSizeMB??500)}).catch(e=>{report.videoFile={status:'失败',error:e.message};save();});return send(202,{started:true});}
 if(u.pathname.startsWith('/api/desktop/')){if(!process.env.EXCERPT_DESKTOP_TOKEN||req.headers['x-desktop-token']!==process.env.EXCERPT_DESKTOP_TOKEN)return send(403,{error:'需要桌面会话授权'});if(req.method==='POST'&&u.pathname==='/api/desktop/page-size'){const input=await body(req);if(input.requestId&&!desktopBridge.has(input.requestId))throw Error('任务读取已结束');await pageRead.check(Number(input.bytes)||0,String(input.url||''),{},desktopBridge.signal(input.requestId));return send(200,{ok:true});}if(req.method==='GET'&&u.pathname==='/api/desktop/commands')return send(200,{command:desktopBridge.poll()});if(req.method==='POST'&&u.pathname==='/api/desktop/result'){desktopBridge.complete(await body(req,Infinity));return send(200,{ok:true});}if(req.method==='POST'&&u.pathname==='/api/desktop/import'){const input=await body(req,Infinity),t=state.tasks.find(t=>t.id===input.taskId);if(!t)throw Error('请先选择任务');const url=urlOf(input.url),extracted=extract(String(input.html||''),url);if(!extracted.text.trim())throw Error('当前页面没有可摘录正文');const report={id:crypto.randomUUID(),taskId:t.id,taskName:t.name,title:extracted.title,url,time:new Date().toISOString(),text:extracted.text,blocks:extracted.blocks||[],template:t.template,method:'desktop-browser',images:await archiveImages(extracted.images,url,mediaDir(t,'media'),desktopBridge.reader([url]).fetchImage)};report.content=render(t.template,{...report,time:new Date(report.time).toLocaleString('zh-CN')});state.reports.unshift(report);save();return send(201,{title:report.title});}return send(404,{error:'桌面接口不存在'});}
 if(req.method==='PUT'&&u.pathname==='/api/page-read/settings'){const input=await body(req);for(const key of ['warnMB','limitMB'])if(!Number.isFinite(input[key])||input[key]<1||input[key]>4096)throw Error('请输入1至4096 MB');state.pageReadSettings={warnMB:input.warnMB,limitMB:input.limitMB,enforceLimit:input.enforceLimit===true};save();return send(200,{ok:true});}
 if(req.method==='POST'&&u.pathname==='/api/page-read/decision'){const input=await body(req);pageRead.decide(input.id,input.continue);return send(200,{ok:true});}
 if (req.method === 'POST' && u.pathname === '/api/archive/storage/recycle') {
   if (req.headers.origin !== `http://${host}`) return send(403,{error:'需要本机页面操作'});
   const input = await body(req);
   if (running.size || videoDownload.hasActiveDownloads()) return send(409,{error:'请先等待采集和下载完成'});
   if (recyclingArchive) return send(409,{error:'正在清理，请稍候'});
   recyclingArchive = true;
   try {
     const result = await require('./archive-storage.cjs').recycleArchiveFiles(state,mediaFile,input.ids);
     let removed = 0;
     if (input.removeReports === true && result.reportIds.length) {
       removed = require('./report-clear.cjs').clear(state,{ids:result.reportIds},{running,save,activeDownloads:videoDownload.hasActiveDownloads()}).removed;
     }
     return send(200,{count:result.recycled.length,bytes:result.bytes,failed:result.failed,removed});
   } finally { recyclingArchive = false; }
 }
 if(req.method==='GET'&&u.pathname==='/api/archive/storage')return send(200,await require('./archive-storage.cjs').scanArchiveStorage(state,mediaFile));
 if(req.method==='GET'&&u.pathname==='/api/state'){reportCounts.recount(state,running);return send(200,{appVersion:currentAppVersion(),desktopBrowser:desktopBridge.active(),acceptedReportIds:state.reports.filter(r=>reportCounts.accepted(r,state.tasks)).map(r=>r.id),...state,aiSettings:ai.publicConfig(state),aiPresets:ai.presets,analysisMethods:catalog.methods,pageReadPrompts:pageRead.list(),running:[...running],defaultTemplate:DEFAULT_TEMPLATE,preferenceCloud:pref.cloud(state),sharedAvailable:!!pref.hub(),adapterServiceAvailable:!!adapters.service(),loginSessions:loginSessions.status(),adapterServiceKind:adapters.service()&&['localhost','127.0.0.1'].includes(new URL(adapters.service()).hostname)?'local':'remote',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone});}
 if(req.method==='PUT'&&u.pathname==='/api/ai/settings'){const result=ai.update(state,await body(req));save();return send(200,result);}
 if(req.method==='POST'&&u.pathname==='/api/ai/test'){if(state.aiTest?.status==='测试中')throw Error('接口测试正在进行');if(!ai.publicConfig(state).ready)throw Error('请先保存完整的AI设置');const test=state.aiTest={id:crypto.randomUUID(),status:'测试中',startedAt:new Date().toISOString(),events:[]};const event=e=>{test.telemetry={...test.telemetry,...e};if(e.stage!=='receiving')test.events.push(e);};ai.completion(state,[{role:'user',content:'Return JSON only: {"ok":true}'}],{onEvent:event}).then(r=>{test.status='成功';test.reply=r.text.slice(0,500);test.model=r.model;test.finishedAt=new Date().toISOString();save();}).catch(e=>{test.status='失败';test.error=e.message;test.finishedAt=new Date().toISOString();save();});return send(202,{started:true});}
 if(req.method==='PUT'&&u.pathname==='/api/analysis/categories'){state.analysisCategories=catalog.validate((await body(req)).categories);save();return send(200,{ok:true});}
 if(req.method==='PUT'&&u.pathname==='/api/storage/download-directory'){if(running.size||videoDownload.hasActiveDownloads())throw Error('请等待采集和视频下载结束');const input=await body(req),task=input.taskId?state.tasks.find(t=>t.id===input.taskId):null;if(input.taskId&&!task)throw Error('任务不存在');const current=task?(task.downloadDirectory||state.storageSettings.defaultDownloadDirectory):state.storageSettings.defaultDownloadDirectory;const next=task&&!String(input.directory||'').trim()?state.storageSettings.defaultDownloadDirectory:storagePaths.location(String(input.directory||''));fs.mkdirSync(next,{recursive:true});let copied=0,files=[],movedRoots=[];if(input.copyExisting===true&&path.resolve(current)!==path.resolve(next)){const tasks=task?[task]:state.tasks.filter(t=>!t.downloadDirectory);for(const t of tasks){if(!/^[a-zA-Z0-9-]+$/.test(t.id))throw Error('任务标识无效');const from=path.join(current,'tasks',t.id),to=path.join(next,'tasks',t.id),result=storagePaths.copyVerified(from,to);copied+=result.copied;files.push(...result.files);for(const type of ['media','videos'])movedRoots.push({type,dir:path.join(to,type)});}if(!task){for(const item of [{type:'media',from:MEDIA,pattern:/^[a-f0-9]{64}\.(jpg|png|webp|gif|avif)$/},{type:'videos',from:VIDEO_DIRECTORY,pattern:/^[a-f0-9]{64}\.mp4$/}]){const to=path.join(next,'legacy',item.type),result=storagePaths.copyVerified(item.from,to,{fileFilter:name=>item.pattern.test(name)});copied+=result.copied;files.push(...result.files);movedRoots.push({type:item.type,dir:to});}}}const previous=JSON.parse(JSON.stringify(state.storageSettings));const previousTask=task?.downloadDirectory;try{for(const item of movedRoots){const roots=item.type==='media'?state.storageSettings.mediaRoots:state.storageSettings.videoRoots;if(!roots.includes(item.dir))roots.unshift(item.dir);}if(task)task.downloadDirectory=String(input.directory||'').trim()?next:'';else state.storageSettings.defaultDownloadDirectory=next;save();}catch(e){state.storageSettings=previous;if(task)task.downloadDirectory=previousTask;throw e;}const cleanup=input.copyExisting===true?storagePaths.removeVerified(files):{removed:0,failures:[]};return send(200,{directory:next,copied,removed:cleanup.removed,cleanupFailures:cleanup.failures,legacyRetained:false});}
 if(req.method==='PUT'&&u.pathname==='/api/storage/report-directory'){const input=await body(req);const old=state.storageSettings.reportDirectory;const dest=storagePaths.location(String(input.directory||''));let result={files:[],copied:0};if(input.copyExisting===true&&path.resolve(old)!==path.resolve(dest))result=storagePaths.copyVerified(old,dest,{fileFilter:name=>/\.pdf$/i.test(name)});fs.mkdirSync(dest,{recursive:true});const previous=(state.analyses||[]).map(j=>j.savedPdfPath);try{for(const job of state.analyses||[]){const moved=result.files.find(x=>x.src===job.savedPdfPath);if(moved)job.savedPdfPath=moved.dst;}state.storageSettings.reportDirectory=dest;save();}catch(e){state.storageSettings.reportDirectory=old;(state.analyses||[]).forEach((j,i)=>j.savedPdfPath=previous[i]);throw e;}const cleanup=input.copyExisting===true?storagePaths.removeVerified(result.files):{removed:0,failures:[]};return send(200,{directory:dest,copied:result.copied,removed:cleanup.removed,cleanupFailures:cleanup.failures});}
 const savePdf=u.pathname.match(/^\/api\/analyses\/([\w-]+)\/save-pdf$/);if(req.method==='POST'&&savePdf){const job=state.analyses.find(x=>x.id===savePdf[1]);if(!job)return send(404,{error:'报表不存在'});if(!['已完成','部分完成'].includes(job.status))throw Error('请等待报表生成完成');const bytes=await require('./report-layout.cjs').exportFile(job,'pdf');const directory=storagePaths.location(state.storageSettings.reportDirectory);fs.mkdirSync(directory,{recursive:true});const filename=String(job.taskName||'报告').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)+'-'+job.id+'.pdf';const dest=path.join(directory,filename);const tmp=dest+'.tmp-'+crypto.randomUUID();try{fs.writeFileSync(tmp,bytes,{flag:'wx'});fs.renameSync(tmp,dest);}finally{try{fs.unlinkSync(tmp)}catch{}}job.savedPdfPath=dest;save();return send(200,{path:dest});}
 const dataMatch=u.pathname.match(/^\/api\/analyses\/([\w-]+)\/data$/);if(req.method==='POST'&&dataMatch){if(req.headers.origin!==`http://${host}`)return send(403,{error:'需要本机页面操作'});const job=state.analyses.find(j=>j.id===dataMatch[1]);if(!job)return send(404,{error:'报告不存在'});if(job.status==='生成中')throw Error('请等待报告生成结束再添加数据');const input=await body(req),dataset=require('./report-data.cjs').fromCsv(String(input.csv||''),input.metadata||{});job.datasets=[...(job.datasets||[]).filter(d=>d.id!==dataset.id),dataset];save();return send(200,{charts:require('./report-data.cjs').plans(job).map(p=>({type:p.type,reason:p.reason})),rows:dataset.records.length});}
 const layoutMatch=u.pathname.match(/^\/api\/analyses\/([\w-]+)\/report$/);if(req.method==='GET'&&layoutMatch){const job=state.analyses.find(j=>j.id===layoutMatch[1]);if(!job)return send(404,{error:'报表不存在'});const format=u.searchParams.get('format')||'html';if(!['html','pdf','png','xlsx'].includes(format))throw Error('不支持该格式');const layout=require('./report-layout.cjs');const result=format==='html'?layout.render(job):await layout.exportFile(job,format);const headers={'Content-Type':{html:'text/html; charset=utf-8',pdf:'application/pdf',png:'image/png',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}[format],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'"};if(u.searchParams.get('download')==='1'||format!=='html')headers['Content-Disposition']="attachment; filename=report."+format+"; filename*=UTF-8''"+encodeURIComponent(job.taskName+'-'+job.category.name+'.'+format);res.writeHead(200,headers);return res.end(result);}
 if(req.method==='GET'&&u.pathname==='/api/analysis/transparency'){const files=['analysis-engine.cjs','ai-provider.cjs','analysis-catalog.cjs','report-layout.cjs','extraction.cjs','search.cjs','batch.cjs','server.cjs'];const name=u.searchParams.get('source');if(name){if(!files.includes(name))throw Error('文件不在公开实现列表中');return send(200,{file:name,source:fs.readFileSync(path.join(ROOT,name),'utf8')});}return send(200,{systemPrompt:analysis.systemPrompt,repairPrompt:analysis.repairPrompt,sourceFiles:files,transport:{...ai.publicConfig(state),hasKey:undefined,ready:undefined},methods:catalog.methods});}
 if(req.method==='POST'&&u.pathname==='/api/analysis/plan'){const input=await body(req),c=analysis.config(state,input),sample=analysis.inputs(state,input.taskId,input.runId,input.reportIds),metrics=c.metrics.filter(m=>!['coverage','keywords','numbers'].includes(m.method));return send(200,{kind:'未执行预览',category:c.category.name,mode:c.mode,sourceCount:sample.sources.length,excluded:sample.excluded,batches:analysis.batches(sample.sources).map((batch,i)=>({batch:i+1,sourceIds:batch.sources.map(s=>s.id),characters:batch.sources.reduce((n,s)=>n+s.text.length,0),messages:c.mode==='ai'&&metrics.length?analysis.buildMessages(c,batch.sources,metrics):[],note:c.mode==='basic'?'基础整理不调用AI':metrics.length?'此消息为当前规则下的预览，尚未调用模型':'所选小类均由程序计算，无需模型'}))});}
 if(req.method==='POST'&&u.pathname==='/api/analyses'){return send(202,await analysis.generate(state,await body(req),{save}));}
 if(req.method==='PUT'&&u.pathname==='/api/adapters/settings'){const input=await body(req);if(input.autoReport===true&&!adapters.service())throw Error('尚未连接适配服务器，无法开启自动上传');state.adapterSettings.autoReport=input.autoReport===true;state.adapterSettings.autoUpdate=input.autoUpdate!==false;save();return send(200,state.adapterSettings);}
 if(req.method==='POST'&&u.pathname==='/api/adapters/probe'){const input=await body(req);const url=urlOf(String(input.url||'').trim());try{const result=await collect(url);return send(200,{ok:true,title:result.title,images:result.images?.length||0,textLength:result.text.length});}catch(e){return send(200,{ok:false,error:e.message});}}
 const issueMatch=u.pathname.match(/^\/api\/adapters\/issues\/([\w-]+)\/submit$/);if(req.method==='POST'&&issueMatch){const issue=state.siteIssues.find(x=>x.id===issueMatch[1]);if(!issue)return send(404,{error:'反馈不存在'});if(!adapters.service())throw Error('尚未连接网站适配服务器');await submitIssue(issue);return send(200,issue);}
 if(req.method==='POST'&&u.pathname==='/api/adapters/sync')return send(200,await syncSiteAdapters());
 if(req.method==='PUT'&&u.pathname==='/api/preferences'){const input=await body(req);if(input.sharedEnabled===true&&!pref.hub())throw Error('尚未连接多人共享服务，不能开启联网互通');state.preferences={...state.preferences,collectPersonal:input.collectPersonal===true,sharedEnabled:input.sharedEnabled===true};save();return send(200,state.preferences);}
 if(req.method==='DELETE'&&u.pathname==='/api/preferences/history'){state.preferenceHistory=[];state.wordStats={};state.wordPairs={};save();return send(200,{ok:true});}
 if(req.method==='GET'&&u.pathname==='/api/preferences/suggestions'){const prompt=(u.searchParams.get('q')||'').slice(0,500);let shared=[],error='';if(state.preferences.sharedEnabled)try{const result=await pref.hubRequest('/suggestions?q='+encodeURIComponent(search.terms(prompt).join(' ')));shared=Array.isArray(result.suggestions)?result.suggestions.filter(x=>typeof x.term==='string').slice(0,15).map(x=>({term:x.term.slice(0,80),count:Number(x.count)||0})):[];}catch(e){error=e.message;}return send(200,{personal:pref.suggestions(state,prompt),shared,error});}
 if(req.method==='PUT'&&u.pathname==='/api/library'){const input=await body(req);state.library=library.validate(input.topics);save();return send(200,{topics:state.library});}
 if(req.method==='POST'&&u.pathname==='/api/tasks'){return send(201,createTask(await body(req)));}
 const imported=u.pathname.match(/^\/api\/tasks\/([\w-]+)\/import$/);
 if(req.method==='POST'&&imported){const t=state.tasks.find(x=>x.id===imported[1]);if(!t)return send(404,{error:'任务不存在'});if(running.has(t.id))throw Error('请等待采集结束后导入');const input=await body(req);if(typeof input.text!=='string'||!input.text.trim())throw Error('请粘贴文章正文');if(input.text.length>60000)throw Error('正文最多支持60000字');const title=String(input.title||t.name).trim().slice(0,300),text=input.text.trim();const hash=crypto.createHash('sha256').update(title+'\n'+text+'\n'+t.template).digest('hex');if(hash===t.manualHash)return send(200,{unchanged:true});const report={id:crypto.randomUUID(),taskId:t.id,taskName:t.name,title,url:t.url,time:new Date().toISOString(),text,template:t.template,method:'manual'};report.content=render(t.template,{...report,time:new Date(report.time).toLocaleString('zh-CN',{hour12:false})});state.reports.unshift(report);t.manualHash=hash;t.lastImport=report.time;save();return send(201,{report});}
 const loginMatch=u.pathname.match(/^\/api\/tasks\/([\w-]+)\/(login|continue|close-login)$/);if(req.method==='POST'&&loginMatch){const t=state.tasks.find(x=>x.id===loginMatch[1]);if(!t||!['images','video'].includes(t.collectType))throw Error('请先选择图片或视频采集任务');if(running.has(t.id))throw Error('任务正在运行');if(loginMatch[2]==='login')return send(200,await loginSessions.open(t));if(loginMatch[2]==='close-login'){await loginSessions.close(t.id);return send(200,{ok:true});}loginSessions.ready(t);run(t.id).catch(()=>{});return send(202,{started:true});}
 const stopMatch=u.pathname.match(/^\/api\/tasks\/([\w-]+)\/stop$/);if(req.method==='POST'&&stopMatch){const task=state.tasks.find(t=>t.id===stopMatch[1]);if(!task)return send(404,{error:'任务不存在'});const stopped=taskControl.stop(task.id);if(stopped){task.status='正在停止';save();await loginSessions.close(task.id,true);}return send(200,{stopped});}
 if(req.method==='POST'&&u.pathname==='/api/reports/clear'){const input=await body(req);return send(200,require('./report-clear.cjs').clear(state,input,{running,save,activeDownloads:videoDownload.hasActiveDownloads()}));}
 const collectionExport=u.pathname.match(/^\/api\/tasks\/([\w-]+)\/collection-export$/);if(req.method==='GET'&&collectionExport){const report=state.reports.find(r=>r.taskId===collectionExport[1]&&r.collection);if(!report)return send(404,{error:'尚无采集结果'});const csv=require('./collection-types.cjs').csv(report.collection.rows);res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="collection.csv"'});return res.end(csv);}const match=u.pathname.match(/^\/api\/tasks\/([\w-]+)(\/run)?$/);if(match){const t=state.tasks.find(x=>x.id===match[1]);if(!t)return send(404,{error:'任务不存在'});if(req.method==='POST'&&match[2]){if(running.has(t.id))throw Error('任务正在运行');if(t.mode==='search'||t.depth?.enabled||['images','video'].includes(t.collectType)){run(t.id).catch(()=>{});return send(202,{started:true});}return send(200,await run(t.id));}if(req.method==='PUT'){if(running.has(t.id))throw Error('请等待采集结束后编辑');const input=taskInput(await body(req));if(t.url!==input.url||t.template!==input.template)t.hash=null;Object.assign(t,input);save();return send(200,t);}if(req.method==='DELETE'){if(running.has(t.id))throw Error('请等待采集结束后删除');state.tasks=state.tasks.filter(x=>x.id!==t.id);save();return send(200,{ok:true});}}
 return send(404,{error:'地址不存在'});
 }catch(e){send(400,{error:e.message});}
});
if(require.main===module){if(localAdapterService){const child=require('node:child_process').spawn(process.execPath,[path.join(ROOT,'adapter-service.cjs')],{windowsHide:true,stdio:'ignore',env:{...process.env,ADAPTER_SERVICE_HOST:'127.0.0.1',ADAPTER_SERVICE_PORT:process.env.ADAPTER_SERVICE_PORT||'3921',ADAPTER_SERVICE_DATA:path.join(path.dirname(DATA),'adapter-service-data.json')}});child.on('error',e=>console.log('配套适配服务未启动：'+e.message));process.on('exit',()=>child.kill());process.on('SIGINT',()=>process.exit(0));process.on('SIGTERM',()=>process.exit(0));}const port=Number(process.env.PORT)||3817;server.on('error',e=>{console.error('启动失败：'+e.message);process.exitCode=1;});server.listen(port,'127.0.0.1',()=>{const url='http://127.0.0.1:'+port;ollamaRuntime.ensure().catch(()=>{});console.log('网页摘录已启动：'+url);console.log('请保持此窗口打开，每日任务按电脑本地时间执行。');if(process.env.EXCERPT_OPEN==='1'&&process.platform==='win32')require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>{if(err)console.log('请在浏览器中打开上面的地址。');});tick();setInterval(tick,15000);const sync=()=>{if(adapters.service()&&state.adapterSettings.autoUpdate!==false)syncSiteAdapters().catch(e=>{state.adapterSettings.syncError=e.message;save();});};sync();setInterval(sync,15*60*1000);});}
if (require.main === module && fs.existsSync(webuiConfig)) {
  try {
    if (getWebuiSettings().enabled) configureWebui({ enabled: true }).catch(error => { webuiError = error.message; });
  } catch {
    webuiError = '无法读取 WebUI 接入配置';
  }
}
server.on('close', () => { webuiListener?.close(); webuiListener?.closeAllConnections(); });
module.exports={server,extract,robotsAllowed,render,taskInput,tick,run,state,day};

