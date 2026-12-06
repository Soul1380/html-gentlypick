const archiveSelection=new Set();
async function stopCollection(id){try{const r=await api('/api/tasks/'+id+'/stop','POST');message(r.stopped?'正在停止，保留已保存结果':'任务已结束');await load()}catch(e){message(e.message)}}
function archiveVisible(){return [...document.querySelectorAll('[data-archive-select]')].map(n=>n.dataset.archiveSelect)}
function toggleArchiveSelection(){const nodes=[...document.querySelectorAll('[data-archive-select]')],checked=!nodes.every(n=>n.checked);for(const n of nodes){n.checked=checked;checked?archiveSelection.add(n.dataset.archiveSelect):archiveSelection.delete(n.dataset.archiveSelect)}}
function clearArchive(scope){clearArchiveIds(scope==='selected'?[...archiveSelection]:scope==='scope'?archiveVisible():data.reports.filter(r=>r.taskId===reportTask).map(r=>r.id))}
function clearArchiveIds(ids){ids=[...new Set(ids)].filter(id=>data.reports.some(r=>r.id===id));if(!ids.length)return message('请先选择摘录');const body=document.createElement('div'),text=document.createElement('p');text.textContent='清除 '+ids.length+' 篇摘录？';const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';label.append(check,' 同时删除对应本地文件');const status=document.createElement('p');status.setAttribute('role','status');body.append(text,label,status);const d=GPUI.dialog({title:'清除摘录',body,actions:[{label:'取消',run:d=>d.close()},{label:'确认清除',primary:true,run:async d=>{const buttons=d.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);try{const r=await api('/api/reports/clear','POST',{ids,deleteFiles:check.checked});ids.forEach(id=>archiveSelection.delete(id));d.close();await load();message('已清除 '+r.removed+' 篇摘录'+(r.failures.length?'；部分文件保留':''))}catch(e){status.textContent=e.message}finally{buttons.forEach(b=>b.disabled=false)}}}]});d.showModal()}
(()=>{let menu;function close(){menu?.remove();menu=null}document.addEventListener('pointerdown',e=>{if(!menu?.contains(e.target))close()});document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});window.addEventListener('blur',close);document.addEventListener('scroll',close,true);document.addEventListener('contextmenu',e=>{if(e.target.closest('input,textarea,[contenteditable="true"]'))return;e.preventDefault();close();const entries=[],taskId=e.target.closest('[data-task-id]')?.dataset.taskId,reportId=e.target.closest('.article-row[data-report-id]')?.dataset.reportId,archiveTask=e.target.closest('[data-archive-task]')?.dataset.archiveTask;if(taskId){const working=busy.has(taskId)||data.running.includes(taskId);entries.push([working?'停止摘录':'立即摘录',()=>working?stopCollection(taskId):runTask(taskId)]);if(!working)entries.push(['编辑任务',()=>edit(taskId)],['删除任务',()=>removeTask(taskId)]);entries.push([data.tasks.find(t=>t.id===taskId)?.enabled?'关闭定时':'开启定时',async()=>{try{const t=data.tasks.find(t=>t.id===taskId);await api('/api/tasks/'+taskId,'PUT',{...t,enabled:!t.enabled});await load()}catch(e){message(e.message)}}]);entries.push(['查看摘录',()=>{reportTask=taskId;view('reports')}])}else if(reportId||e.target.closest('#reportReader')){const id=reportId||selectedReport;if(id){entries.push(['复制文字',()=>copyReport(id)],['下载 TXT',()=>download(id)],['下载图文 HTML',()=>downloadHtml(id)],['清除此篇',()=>clearArchiveIds([id])]);if(data.reports.find(r=>r.id===id)?.method==='video')entries.push(['视频分析',()=>openVideoAnalysis(data.reports.find(r=>r.id===id)?.videoFile?.local||'')])}}else if(archiveTask)entries.push(['清除此任务档案',()=>clearArchiveIds(data.reports.filter(r=>r.taskId===archiveTask).map(r=>r.id))]);if(!entries.length)return;menu=document.createElement('div');menu.setAttribute('role','menu');menu.style.cssText='position:fixed;z-index:100000;min-width:160px;padding:6px;border:1px solid var(--border,#ccc);border-radius:12px;background:var(--surface,#fff);color:var(--ink,#222);box-shadow:0 8px 28px #0003';for(const [title,run] of entries){const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.textContent=title;b.style.cssText='display:block;width:100%;text-align:left;padding:9px 12px;border:0;background:transparent;color:inherit';b.onclick=()=>{close();run()};menu.append(b)}document.body.append(menu);menu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-menu.offsetWidth-4))+'px';menu.style.top=Math.max(4,Math.min(e.clientY,innerHeight-menu.offsetHeight-4))+'px';menu.querySelector('button').focus()});})();
function pageReadSettingsPanel(){const s=data.pageReadSettings||{warnMB:8,enforceLimit:false,limitMB:32};return `<section class="card"><h3>网页读取</h3><label>超过此大小时询问（MB）<input id="pageWarnMB" type="number" min="1" max="4096" value="${s.warnMB}"></label><label><input id="pageEnforceLimit" type="checkbox" ${s.enforceLimit?'checked':''}>启用网页大小硬性上限</label><label>硬性上限（MB）<input id="pageLimitMB" type="number" min="1" max="4096" value="${s.limitMB}"></label><button onclick="savePageReadSettings()">应用</button></section>`}
async function savePageReadSettings(){try{await api('/api/page-read/settings','PUT',{warnMB:Number($('pageWarnMB').value),limitMB:Number($('pageLimitMB').value),enforceLimit:$('pageEnforceLimit').checked});await load();message('网页读取设置已保存')}catch(e){message(e.message)}}
(()=>{let active=null;setInterval(()=>{const prompts=data.pageReadPrompts||[];if(active&&!prompts.some(p=>p.id===active.id)){active.dialog.close();active=null}if(active||!prompts.length||document.querySelector('dialog[open]'))return;const p=prompts[0],body=document.createElement('div'),text=document.createElement('p'),url=document.createElement('p');text.textContent='网页已读取 '+(p.bytes/1048576).toFixed(1)+' MB，是否继续？';url.textContent=p.url;url.style.overflowWrap='anywhere';body.append(text,url);let answered=false;async function decide(yes){if(answered)return;answered=true;try{await api('/api/page-read/decision','POST',{id:p.id,continue:yes})}catch(e){message(e.message)}finally{d.close();active=null;await load()}}const d=GPUI.dialog({title:'较大网页',body,actions:[{label:'取消读取',run:()=>decide(false)},{label:'继续读取',primary:true,run:()=>decide(true)}]});active={id:p.id,dialog:d};d.addEventListener('close',()=>{if(!answered&&active?.id===p.id)decide(false)},{once:true});d.showModal()},500)})();
async function openWebuiSettings() {
  const content = document.createElement('div');
  content.innerHTML = '<h3>Open WebUI 接入</h3><p id="webuiEndpoint"></p>' +
    '<p id="webuiStatus" role="status"></p><label for="webuiToken">接入令牌</label>' +
    '<input id="webuiToken" type="password" autocomplete="off" readonly>' +
    '<button type="button" id="webuiGenerate">重新随机</button>' +
    '<button type="button" id="webuiCopy">复制令牌</button>';
  const token = content.querySelector('#webuiToken');
  const status = content.querySelector('#webuiStatus');

  let busy = false;
  const render = config => {

    content.querySelector('#webuiEndpoint').textContent = config.endpoint;
    status.textContent = config.error || (config.enabled ? '已开启' : '已关闭');
    token.value = config.token;
  };
  content.querySelector('#webuiGenerate').onclick = async () => {
    if (!confirm('重新随机后，Open WebUI 需要填写新的令牌。继续吗？')) return;
    await change({ rotate: true });
  };
  content.querySelector('#webuiCopy').onclick = async () => {
    if (!token.value) return;
    try { await navigator.clipboard.writeText(token.value); status.textContent = '令牌已复制'; }
    catch { status.textContent = '无法复制，请选中令牌后手动复制'; }
  };
  const change = async input => {
    if (busy) return;
    busy = true;
    try {
      render(await api('/api/webui/settings', 'PUT', input));
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  };
  try { render(await api('/api/webui/settings')); }
  catch (error) { message(error.message); return; }
  GPUI.dialog({ title: '设置', body: content, actions: [
    { label: '关闭', run: () => change({ enabled: false }) },
    { label: '开启', primary: true, run: () => change({ enabled: true }) },
  ] }).showModal();
}

const imageSiteFields = {
  followImageDetails: ['followDetails', 'checked', true],
  renderImagePages: ['render', 'checked', true],
  imageDetailPath: ['detailPath', 'value', ''],
};
let newImageTaskDraft = false;
let imageDefaultsOrigin = '';
const manuallyChangedImageFields = new Set();

function resetImageSiteDefaults(isNew) {
  newImageTaskDraft = isNew;
  imageDefaultsOrigin = '';
  manuallyChangedImageFields.clear();
}

function applyImageSiteDefaults() {
  if (!newImageTaskDraft || !$('editor').open || $('collectType').value !== 'images') return;
  const values = $('mode').value === 'search'
    ? $('sources').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean)
    : [$('url').value.trim()].filter(Boolean);
  let origin = '';
  try {
    const origins = new Set(values.map(value => new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).origin));
    if (origins.size === 1) origin = origins.values().next().value;
  } catch {}
  if (origin === imageDefaultsOrigin) return;
  imageDefaultsOrigin = origin;
  const rule = data.imageSiteDefaults?.[origin];
  for (const [id, [key, property, fallback]] of Object.entries(imageSiteFields)) {
    if (!manuallyChangedImageFields.has(id)) $(id)[property] = rule?.[key] ?? fallback;
  }
}

$('editor').addEventListener('change', event => {
  const id = event.target.id;
  if (Object.hasOwn(imageSiteFields, id)) manuallyChangedImageFields.add(id);
  if (['url', 'sources', 'mode', 'collectType'].includes(id)) applyImageSiteDefaults();
});
