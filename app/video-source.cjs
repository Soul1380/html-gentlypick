const {execFile}=require('node:child_process'),path=require('node:path');
function isYouTube(url) {
  return /(^|\.)youtube\.com$/i.test(new URL(url).hostname) || new URL(url).hostname === 'youtu.be';
}
function networkArgs(url) {
  if (!isYouTube(url)) return [];
  return ['--proxy', process.env.GENTLYPICK_YOUTUBE_PROXY ?? 'http://127.0.0.1:7897',
    '--js-runtimes', 'node:' + process.execPath];
}
function format(height){return `bv[vcodec^=avc1][height<=${height}]+ba[ext=m4a]/b[ext=mp4][height<=${height}]/bv*[height<=${height}]+ba/b[height<=${height}]/b[height<=?${height}]`;}
function cookieArgs(browser){if(!browser)return [];if(!['chrome','edge'].includes(browser))throw Error('不支持的登录浏览器');return ['--cookies-from-browser',browser];}
function assertComplete(stderr){if(/only preview|premium member|preview format/i.test(stderr||''))throw Error('当前只能取得试看：请在任务中选择已登录且有观看权限的浏览器，关闭浏览器后重试。不会将试看保存为完整版。');}
function inspect(url,tools,height,browser){return new Promise((resolve,reject)=>execFile(path.join(tools,'yt-dlp.exe'),['--ignore-config',...networkArgs(url),...cookieArgs(browser),'--no-playlist','--skip-download','--dump-single-json','--socket-timeout','20','--format',format(height),'--',url],{signal:require('./task-control.cjs').signal(),windowsHide:true,timeout:90000,maxBuffer:10*1024*1024},(error,out,stderr)=>{if(error)return reject(Error((stderr||error.message).trim().slice(-1200)));try{assertComplete(stderr);const info=JSON.parse(out),selected=info.requested_formats||[info],streams=selected.map(f=>({kind:f.vcodec&&f.vcodec!=='none'?'视频':'音频',format:f.format_id,width:f.width||null,height:f.height||null,bytes:f.filesize||f.filesize_approx||null,approximate:!f.filesize,host:f.url?new URL(f.url).hostname:null}));resolve({pageUrl:url,title:info.title,author:info.uploader||info.channel||'',description:info.description||'',duration:info.duration||null,estimatedBytes:streams.every(s=>s.bytes)?streams.reduce((n,s)=>n+s.bytes,0):null,streams,scope:'当前分P（不批量下载整个合集）'});}catch(e){reject(e);}}));}
function sizeLimitMessage(bytes,limitMB){return '所选音视频流合计约 '+(bytes/1024/1024).toFixed(1)+' MB，超过当前 '+limitMB+' MB 上限；尚未下载。请提高大小上限或降低画质。';}
module.exports={isYouTube,networkArgs,format,inspect,sizeLimitMessage,cookieArgs,assertComplete};
