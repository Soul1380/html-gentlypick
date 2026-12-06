const manaVideo = require('./mana-video.cjs');
const videoSource = require('./video-source.cjs');
const path = require('node:path');
const {parse,decode}=require('./extraction.cjs'),search=require('./search.cjs'),crypto=require('node:crypto');
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
function options(x={}){const o={maxSizeMB:Number(x.maxSizeMB??500),downloadVideo:x.downloadVideo===true,height:Number(x.height||1080),maxVideos:Number(x.maxVideos??10),render:x.render===true,cookieBrowser:['chrome','edge'].includes(x.cookieBrowser)?x.cookieBrowser:'',scrollRounds:Number(x.scrollRounds??0)};if(!Number.isInteger(o.maxSizeMB)||(o.maxSizeMB!==0&&(o.maxSizeMB<100||o.maxSizeMB>20480)))throw Error('文件上限应为100至20480MB');if(![360,480,720,1080].includes(o.height))throw Error('视频清晰度应为360、480、720或1080');if(!Number.isInteger(o.maxVideos)||o.maxVideos<1||o.maxVideos>30)throw Error('视频数量应为1至30');if(!Number.isInteger(o.scrollRounds)||o.scrollRounds<0||o.scrollRounds>3)throw Error('视频列表滚动次数应为0至3');return o;}
function extractorPlatform(url) {
  const { hostname, pathname } = new URL(url);
  if (videoSource.isYouTube(url)) return 'YouTube';
  if (hostname === 'video.blender.org' && /^\/(?:w|videos\/watch)\/[\w-]+\/?$/.test(pathname)) return 'Blender Video';
  if (hostname === 'studio.blender.org' && /^\/training\/[^/]+\/[^/]+\/?$/.test(pathname)) return 'Blender Studio';
  return '';
}
function canonical(raw,base){try{const u=new URL(decode(raw),base);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;u.hash='';if(/^(video|studio)\.blender\.org$/.test(u.hostname)&&extractorPlatform(u.href))return u.href;if(/(^|\.)bilibili\.com$/.test(u.hostname)){const episode=u.pathname.match(/^\/bangumi\/play\/(ep\d+|ss\d+)\/?$/);if(episode)return 'https://www.bilibili.com/bangumi/play/'+episode[1];const id=u.pathname.match(/^\/video\/(BV[\da-z]+|av\d+)/i)?.[1];if(!id)return null;return 'https://www.bilibili.com/video/'+id+'/';}if(/\/watch$/.test(u.pathname)&&u.searchParams.get('v'))return u.origin+'/watch?v='+encodeURIComponent(u.searchParams.get('v'));if(/\/(videos?|watch)\/[^/]+/.test(u.pathname)){u.search='';return u.href;}return null;}catch{return null;}}
function list(html,base){const results=new Map();const text=n=>typeof n==='string'?n:n.children.map(text).join('');const walk=n=>{if(typeof n==='string')return;if(/^(nav|header|footer|aside|script|style)$/.test(n.tag)||/advert|banner|comment/i.test((n.attrs.class||'')+' '+(n.attrs.id||'')))return;if(n.tag==='a'&&n.attrs.href){const url=canonical(n.attrs.href,base);if(url){const title=(n.attrs.title||text(n)).trim();const old=results.get(url);if(!old||title.length>old.title.length)results.set(url,{url,title});}}for(const c of n.children)walk(c);};walk(parse(html));return [...results.values()];}
function initialState(html){let fallback=null;for(const assignment of html.matchAll(/\b(?:window\.)?__INITIAL_STATE__\s*=(?!=)\s*/g)){const start=assignment.index+assignment[0].length;if(html[start]!=='{')continue;let depth=0,quoted=false,escaped=false;for(let i=start;i<html.length;i++){const c=html[i];if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}if(c==='"'){quoted=true;continue;}if(c==='{')depth++;if(c==='}'&&--depth===0){try{const state=JSON.parse(html.slice(start,i+1));if(state.videoData||state.videoInfo)return state;fallback=state;}catch{}break;}}}return fallback;}
function extractVideo(html,url){const tree=parse(html),meta={};const walk=n=>{if(typeof n==='string')return;if(n.tag==='meta')meta[n.attrs.property||n.attrs.name||'']=n.attrs.content||'';for(const c of n.children)walk(c);};walk(tree);const state=initialState(html),v=state?.videoData||state?.videoInfo||((state?.epInfo||state?.mediaInfo)?{title:state.mediaInfo?.title||state.epInfo?.long_title||state.epInfo?.title,pic:state.epInfo?.cover||state.mediaInfo?.cover,desc:state.mediaInfo?.evaluate||'',duration:state.epInfo?.duration?Math.round(state.epInfo.duration/1000):null}:null);
 let jsonVideo;for(const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi))try{const data=JSON.parse(m[1]);const nodes=Array.isArray(data)?data:[data,...(data['@graph']||[])];jsonVideo=nodes.find(x=>x['@type']==='VideoObject')||jsonVideo;}catch{}
 const title=decode(v?.title||jsonVideo?.name||meta['og:title']||html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'').replace(/<[^>]*>/g,'').replace(/_哔哩哔哩_bilibili$/,'').trim();if(!title||/浏览器版本过低|安全验证|访问验证|错误|Access Denied/i.test(title))throw Error('未取得有效视频信息，页面可能受限');if(/(^|\.)bilibili\.com$/.test(new URL(url).hostname)&&!v)throw Error('播放页没有提供可验证的视频数据，请尝试浏览器渲染或登录采集');
 const coverRaw=v?.pic||(Array.isArray(jsonVideo?.thumbnailUrl)?jsonVideo.thumbnailUrl[0]:jsonVideo?.thumbnailUrl)||meta['og:image'],cover=coverRaw?new URL(coverRaw,url).href:null;const author=v?.owner?.name||jsonVideo?.author?.name||meta.author||'',description=v?.desc||jsonVideo?.description||meta['og:description']||meta.description||'';return {title,author,description:decode(description),cover:cover&&/^https?:/.test(cover)?(cover.startsWith('http:')&&new URL(cover).hostname.endsWith('hdslb.com')?'https:'+cover.slice(5):cover):null,bvid:v?.bvid||null,duration:typeof v?.duration==='number'?v.duration:null,publishedAt:v?.pubdate?new Date(v.pubdate*1000).toISOString():jsonVideo?.uploadDate||null,views:v?.stat?.view??null,likes:v?.stat?.like??null,platform:/(^|\.)bilibili\.com$/.test(new URL(url).hostname)?'哔哩哔哩':new URL(url).hostname,url};}
async function readStatic(url,scope){for(let i=0;i<6;i++){if(!search.allowed(url,scope))throw Error('视频跳转超出指定网站范围');const r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(300000),headers:{'User-Agent':UA,Referer:new URL(url).origin+'/',Accept:'text/html'}});if([301,302,303,307,308].includes(r.status)){await r.body?.cancel();url=new URL(r.headers.get('location'),url).href;continue;}if(!r.ok)throw Error('视频网站访问失败：HTTP '+r.status);let length=0,chunks=[],sizeTicket={};for await(const c of r.body){length+=c.length;await require('./page-read-policy.cjs').check(length,url,sizeTicket);chunks.push(c);}return {url,snapshots:[Buffer.concat(chunks).toString('utf8')]};}throw Error('视频页面重定向过多');}
function seconds(value){if(value===null)return '未注明';return Math.floor(value/3600)?Math.floor(value/3600)+':'+String(Math.floor(value/60)%60).padStart(2,'0')+':'+String(value%60).padStart(2,'0'):Math.floor(value/60)+':'+String(value%60).padStart(2,'0');}
async function isVideoFile(url) {
  if (/\.(mp4|webm|mov|m4v|mkv)$/i.test(new URL(url).pathname)) return true;
  try {
    const response = await fetch(url, {
      method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': UA },
    });
    return response.ok && /^video\//i.test(response.headers.get('content-type') || '');
  } catch {
    return false;
  }
}

function fileVideoMetadata(url) {
  const parsed = new URL(url);
  const name = parsed.pathname.split('/').filter(Boolean).at(-1);
  return {
    url, title: decode(name || '视频文件'), platform: parsed.hostname,
    author: '', description: '', cover: '', duration: null,
  };
}

async function runVideos(task,env){const {state,save,render,archiveImages,MEDIA,markIssue}=env,o=task.videoOptions||options(),scope=task.mode==='search'?task.sources:[task.url],batch={runId:task.activeRunId,time:new Date().toISOString(),found:0,processed:0,saved:0,duplicates:0,irrelevant:0,failed:0,items:[],warnings:[],videoTask:true,opened:0,parsed:0,downloaded:0,skipped:0,downloadRequired:o.downloadVideo,target:o.maxVideos};task.lastBatch=batch;task.status='视频列表检索中';save();let reader;
 try{if(env.borrowReader)reader=env.borrowReader(task);const read=async(url,scroll=0)=>{if(!reader&&o.render)reader=await require('./image-browser.cjs').createReader(scope);if(task.respectRobots){const rules=await env.get(new URL('/robots.txt',url).href);if(rules.status!==404&&rules.status!==410&&(rules.status!==200||!env.robotsAllowed(rules.text,url)))throw Error('robots 规则不允许采集此视频页');}return reader?reader.read(url,scroll):readStatic(url,scope);},queue=new Map();
 for(let source of scope){source=source.replaceAll('{{query}}',encodeURIComponent(task.prompt||''));if(task.mode==='url'&&!canonical(source)&&await isVideoFile(source)){queue.set(source,{url:source,file:true,depth:0});continue;}if (manaVideo.matches(source)) {
   try {
     const result = await manaVideo.collect(source, o.maxVideos, o.scrollRounds);
     for (const video of result.items) queue.set(video.url, { url: video.url, title: video.title, parentUrl: source, depth: 1, video });
     for (const error of result.failures) batch.warnings.push({ url: source, error });
   } catch (error) {
     batch.warnings.push({ url: source, error: error.message });
   }
   continue;
 }const direct=canonical(source);if(direct){queue.set(direct,{url:direct,title:'视频播放页',parentUrl:'',depth:0});continue;}const u=new URL(source);if(task.mode==='search'&&/(^|\.)bilibili\.com$/.test(u.hostname)&&u.pathname==='/'){u.hostname='search.bilibili.com';u.pathname='/video';u.search='';u.searchParams.set('keyword',task.prompt);source=u.href;}try{const page=await read(source,o.scrollRounds);if(task.mode==='search'&&new URL(source).hostname==='search.bilibili.com'&&new URL(page.url).hostname!=='search.bilibili.com')throw Error('搜索页跳转到了其他页面，请登录后重新检索；不会改采首页推荐');for(const html of page.snapshots)for(const item of list(html,page.url))if(search.allowed(item.url,scope)&&(task.mode!=='search'||search.terms(task.prompt).some(term=>item.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'').includes(term.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')))))queue.set(item.url,{...item,parentUrl:page.url,depth:1});if(!queue.size)throw Error('列表中未发现可识别的视频播放链接，请尝试浏览器渲染');}catch(e){batch.warnings.push({url:source,error:e.message});if(!/robots/.test(e.message))markIssue?.(source,'method',e.message);}}
 batch.found=queue.size;batch.scanLimit=Math.min(100,Math.max(20,o.maxVideos*5));task.videoSeen??={};for(const item of queue.values()){if(batch.saved>=o.maxVideos||batch.processed>=batch.scanLimit)break;task.status='合格视频 '+batch.saved+'/'+o.maxVideos+' · 检查候选 '+(batch.processed+1)+'/'+Math.min(queue.size,batch.scanLimit);save();let outcome={...item,via:item.file?'视频文件直链':item.depth?'搜索卡片→二级播放页':'视频播放页',depth:item.depth||0,parentUrl:item.parentUrl||''};try{let video;
 if (item.video) {
   video = item.video;
   outcome.metadataMethod = 'MANA 浏览器播放器';
   batch.opened++;
 } else if (item.file) {
   if (task.respectRobots) {
     const rules = await env.get(new URL('/robots.txt', item.url).href);
     if (rules.status !== 404 && rules.status !== 410 && (rules.status !== 200 || !env.robotsAllowed(rules.text, item.url))) throw Error('robots 规则不允许采集此视频文件');
   }
   video = fileVideoMetadata(item.url);
   outcome.metadataMethod = '视频文件直链';
 } else if (extractorPlatform(item.url)) {
   const info = await videoSource.inspect(item.url, path.join(__dirname, 'tools'), o.height, o.cookieBrowser);
   video = { ...info, url: item.url, platform: extractorPlatform(item.url), cover: '' };
   outcome.metadataMethod = video.platform + ' 视频提取器';
   batch.opened++;
 } else {
 const page=await read(item.url);if(canonical(page.url)!==canonical(item.url))throw Error('播放页跳转到了其他目标，已停止，未采集推荐视频');batch.opened++;try{video=extractVideo(page.snapshots[0],page.url);}catch(error){if(!reader)throw error;const original=await readStatic(item.url,scope);video=extractVideo(original.snapshots[0],original.url);outcome.metadataMethod='二级播放页原始JSON回退';}
 }
 batch.parsed++;const hash=crypto.createHash('sha256').update(JSON.stringify([video.title,video.author,video.description,video.cover,video.duration,task.template])).digest('hex');if(task.videoSeen[item.url]===hash){if(o.downloadVideo){const previous=state.reports.find(r=>r.taskId===task.id&&r.method==='video'&&r.url===video.url);if(previous){if(previous.videoFile?.status!=='已下载')await env.downloadVideo(previous);if(previous.videoFile?.status!=='已下载')throw Error(previous.videoFile?.error||'视频下载未完成');if(o.maxSizeMB&&previous.videoFile.size&&previous.videoFile.size>o.maxSizeMB*1024*1024)throw Error('已存文件超过当前大小上限');batch.downloaded++;outcome.reportId=previous.id;}}batch.duplicates++;outcome.status='重复';continue;}const images=video.cover?await archiveImages([{url:video.cover,alt:'视频封面'}],video.url,MEDIA,reader?.fetchImage||((url,options)=>fetch(url,{...options,headers:{...options.headers,'User-Agent':UA}}))):[];const text=`平台：${video.platform}\n作者：${video.author||'未注明'}\n时长：${seconds(video.duration)}\n发布时间：${video.publishedAt?new Date(video.publishedAt).toLocaleString('zh-CN'):'未注明'}\n播放量（采集时）：${video.views??'未注明'}\n点赞量（采集时）：${video.likes??'未注明'}\n播放链接：${video.url}\n\n视频简介：\n${video.description||'未提供简介'}\n\n本报告为视频页面信息摘录，不包含视频内容转录或视频文件。`,report={id:crypto.randomUUID(),runId:task.activeRunId,taskId:task.id,taskName:task.name,method:'video',metadataOnly:!o.downloadVideo,parentUrl:item.parentUrl||'',via:outcome.via,depth:item.depth||0,title:video.title,url:video.url,time:new Date().toISOString(),text,video,images,template:task.template};report.content=render(task.template,{...report,time:new Date(report.time).toLocaleString('zh-CN',{hour12:false})});state.reports.unshift(report);save();if(o.downloadVideo){task.status='下载视频文件 '+(batch.processed+1);save();await env.downloadVideo(report);if(report.videoFile?.status==='已下载')batch.downloaded++;if(report.videoFile?.status!=='已下载'){outcome.reportId=report.id;throw Error(report.videoFile?.error||'视频文件未下载完成');}}task.videoSeen[item.url]=hash;batch.saved++;outcome={...outcome,title:video.title,status:o.downloadVideo&&report.videoFile?.status!=='已下载'?'信息已保存，视频下载失败':'已保存',reportId:report.id};}catch(e){const skipped=/超过.*上限|超出.*上限/.test(e.message);if(skipped)batch.skipped++;else batch.failed++;outcome={...outcome,status:skipped?'跳过（超出大小上限）':'失败',error:e.message};if(!skipped&&!/robots/.test(e.message))markIssue?.(item.url,'method',e.message);}finally{batch.processed++;batch.items.push(outcome);save();}}
 batch.shortfall=Math.max(0,o.maxVideos-batch.saved);batch.remaining=Math.max(0,queue.size-batch.processed);batch.limitReason=batch.saved>=o.maxVideos?'已达到合格视频数量目标':batch.processed>=batch.scanLimit?'已达到候选检查上限，未补足数量':'当前候选已检查完，未补足数量';for(const item of [...queue.values()].slice(batch.processed))batch.items.push({...item,status:'未处理（'+batch.limitReason+'）'});task.status=batch.failed||batch.warnings.length?(batch.saved||batch.duplicates?'部分完成':'失败'):batch.saved?'已完成':batch.duplicates?'无新增':'无匹配';task.error=task.status==='失败'?(batch.warnings[0]?.error||'视频信息未能成功摘录，请查看明细'):'';task.lastRun=new Date().toISOString();save();return {batch};
 }finally{await reader?.close();}}
module.exports={options,canonical,list,initialState,extractVideo,readStatic,runVideos,seconds};
