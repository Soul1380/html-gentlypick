/* Product compositions built on the shared primitives. Drafts remain in memory. */
(()=>{'use strict';
const drafts=new Map();let renderedPage=page,manager=null,skipCapture='',sourceQuery='';const sourceExpanded=new Set();
window.clearPageDraft=function(key){drafts.delete(key);skipCapture=key};
function capture(){if(skipCapture===renderedPage){skipCapture='';return}const root=document.getElementById('content');if(!root)return;const values=[];root.querySelectorAll('input,select,textarea').forEach(n=>{if(n.type==='file'||!n.id&&!n.name)return;values.push({id:n.id,name:n.name,key:n.value,type:n.type,value:n.value,checked:n.checked})});drafts.set(renderedPage,{values,scroll:scrollY,active:document.activeElement?.id,start:document.activeElement?.selectionStart,end:document.activeElement?.selectionEnd});}
function restore(){const draft=drafts.get(page);if(!draft)return;for(const v of draft.values){let n=v.id?document.getElementById(v.id):[...document.querySelectorAll('#content [name]')].find(n=>n.name===v.name&&n.value===v.key);if(!n)continue;if(['checkbox','radio'].includes(v.type))n.checked=v.checked;else n.value=v.value;}if(!document.querySelector('dialog[open]')){const n=document.getElementById(draft.active);if(n){n.focus({preventScroll:true});try{n.setSelectionRange(draft.start,draft.end)}catch{}}scrollTo(0,draft.scroll)}}
const previousPaint=window.paint;window.paint=function(){if(document.getElementById('content')?.hidden&&['localModelsFrame','videoAnalysisFrame'].some(id=>{const frame=document.getElementById(id);return frame&&!frame.hidden}))return;capture();previousPaint();renderedPage=page;restore();if(page==='ai'){const provider=document.getElementById('aiProvider')?.value;document.getElementById('ollamaPicker').hidden=provider!=='ollama';document.getElementById('aiDocs').innerHTML=providerDocs(provider);if(provider==='ollama')refreshAnalysisModels()}};
const openModelsPage=window.openLocalModels;window.openLocalModels=function(){capture();openModelsPage()};
window.manageLocalModels=function(){capture();if(!manager){const frame=document.createElement('iframe');frame.id='localModelsManagerFrame';frame.title='环境与模型';frame.className='ui-model-frame';manager=GPUI.dialog({title:'环境与模型',description:'关闭后返回原页面，保留未保存的输入。',body:frame,keepAlive:true});manager.addEventListener('close',()=>{if(document.getElementById('aiOllamaModel'))refreshAnalysisModels();GPUI.refreshVideoModels()});frame.addEventListener('load',()=>{try{frame.contentDocument.documentElement.dataset.theme=document.documentElement.dataset.theme||'light'}catch{}});frame.src='/local-models?embedded=1'}if(!manager.open)manager.showModal()};
let standaloneDialog;
let standalonePage;

window.closeStandaloneWindow = function () {
  standaloneDialog?.close();
  standaloneDialog?.remove();
  standaloneDialog = undefined;
  standalonePage = undefined;
};

function showStandaloneWindow(page, title, body) {
  const dialog = GPUI.dialog({ title, body });
  standaloneDialog = dialog;
  standalonePage = page;
  dialog.classList.add('standalone-window');
  dialog.addEventListener('close', () => {
    if (standaloneDialog === dialog) window.closeStandaloneWindow();
  }, { once: true });
  dialog.showModal();
}

window.openPlanWindow = function () {
  if (standaloneDialog?.open && standalonePage === 'plan') return;
  window.closeStandaloneWindow();
  const content = document.createElement('section');
  content.innerHTML = transparencyPage();
  showStandaloneWindow('plan', '生成方案 / 实现说明', content);
  loadTransparency();
};

window.openTutorial = function () {
  if (standaloneDialog?.open && standalonePage === 'tutorial') return;
  window.closeStandaloneWindow();
  const frame = document.createElement('iframe');
  frame.id = 'tutorialFrame';
  frame.title = '使用教程';
  frame.addEventListener('load', () => {
    frame.contentDocument.documentElement.dataset.theme = document.documentElement.dataset.theme || 'light';
  });
  frame.src = '/tutorial.html';
  showStandaloneWindow('tutorial', '使用教程', frame);
};
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==document.getElementById('tutorialFrame')?.contentWindow||e.data?.type!=='gentlypick-help-action')return;const action=e.data.action;document.getElementById('tutorialFrame').closest('dialog').close();if(action==='back')return;if(['tasks','reports','analysis','ai','preferences'].includes(action)){view(action);return}if(action==='models'){openLocalModels();return}if(action==='video'){openVideoAnalysis();return}if(action==='task-draft'){const input=e.data.payload||{},mode=input.mode==='url'?'url':'search';view('tasks');edit();document.getElementById('collectType').value='article';document.getElementById('collectType').dispatchEvent(new Event('change'));document.getElementById('mode').value=mode;document.getElementById('mode').dispatchEvent(new Event('change'));document.getElementById('name').value=String(input.name||'教程示例').slice(0,80);document.getElementById(mode==='search'?'prompt':'url').value=String(input.query||'').slice(0,1500);if(mode==='search')document.getElementById('sources').value=String(input.source||'').slice(0,3000);GPUI.message('示例已填入草稿，尚未保存或运行。请先核对内容。')}});
window.openAnalysisSources=function(){const reports=(data.reports||[]).filter(r=>!['video','images'].includes(r.method)&&String(r.text||'').trim()),selected=new Set(analysisChoice.reportIds),groups=new Map();for(const r of reports){const task=data.tasks.find(t=>t.id===r.taskId),key=r.taskId||r.taskName||'unfiled';if(!groups.has(key))groups.set(key,{name:task?.name||r.taskName||'未归类摘录',items:[]});groups.get(key).items.push(r)}const body=GPUI.el('div'),search=GPUI.el('input','ui-search'),tools=GPUI.el('div','ui-picker-tools'),all=GPUI.el('button','','选择全部搜索结果'),clear=GPUI.el('button','','清空选择'),count=GPUI.el('span','ui-count'),list=GPUI.el('div');search.type='search';search.value=sourceQuery;search.placeholder='搜索摘录项目或文章标题';search.setAttribute('aria-label','搜索资料');tools.append(all,clear,count);body.append(search,tools,list);const expanded=sourceExpanded;const dialog=GPUI.dialog({title:'选择资料',description:'按项目整组选取，或展开选择文章。自动分批；每篇最多取前 8000 字。',body,actions:[{label:'取消',run:d=>d.close()},{label:'确认选择',primary:true,run:d=>{analysisChoice.reportIds=[...selected];updateSummary();d.close()}}]});
function matches(group){const q=search.value.trim().toLowerCase();return group.name.toLowerCase().includes(q)?group.items:group.items.filter(r=>(r.title||'').toLowerCase().includes(q))}function render(){count.textContent='已选 '+selected.size+' 篇';list.replaceChildren();for(const [key,g] of groups){const items=matches(g);if(!items.length)continue;const card=GPUI.el('section','ui-project'),head=GPUI.el('div','ui-project-head'),checkbox=GPUI.el('input'),title=GPUI.el('strong','',g.name),size=GPUI.el('small','',g.items.length+' 篇'),toggle=GPUI.el('button','',expanded.has(key)?'收起':'查看文章');checkbox.type='checkbox';checkbox.setAttribute('aria-label','选择项目 '+g.name);checkbox.checked=g.items.every(r=>selected.has(r.id));checkbox.indeterminate=!checkbox.checked&&g.items.some(r=>selected.has(r.id));checkbox.onchange=()=>{for(const r of g.items)checkbox.checked?selected.add(r.id):selected.delete(r.id);render()};toggle.type='button';toggle.onclick=()=>{expanded.has(key)?expanded.delete(key):expanded.add(key);render()};head.append(checkbox,title,size,toggle);card.append(head);if(expanded.has(key)||search.value.trim()){const articles=GPUI.el('div','ui-project-articles');for(const r of items){const label=GPUI.el('label'),check=GPUI.el('input');check.type='checkbox';check.checked=selected.has(r.id);check.onchange=()=>{check.checked?selected.add(r.id):selected.delete(r.id);render()};label.append(check,document.createTextNode(r.title||'未命名文章'));articles.append(label)}card.append(articles)}list.append(card)}if(!list.children.length)list.append(GPUI.el('div','ui-empty','没有匹配的项目或文章'))}
all.type=clear.type='button';all.onclick=()=>{for(const g of groups.values())for(const r of matches(g))selected.add(r.id);render()};clear.onclick=()=>{selected.clear();render()};search.oninput=()=>{sourceQuery=search.value;render()};render();dialog.showModal();search.focus();};
function updateSummary(){const ids=analysisChoice.reportIds;const selected=data.reports.filter(r=>ids.includes(r.id));let batchCount=0,size=0,count=0;for(const r of selected){const length=Math.min(8000,String(r.text||'').length);if(count&&(count>=3||size+length>12000)){batchCount++;size=0;count=0}size+=length;count++}if(count)batchCount++;const label=document.getElementById('analysisCount');if(label)label.textContent='已选 '+ids.length+' 篇 · 预计 '+batchCount+' 批';const summary=document.getElementById('analysisSelectionSummary');if(summary)summary.textContent=ids.length?'已选 '+new Set(selected.map(r=>r.taskId||r.taskName)).size+' 个项目中的 '+ids.length+' 篇文章':'按项目整组选取，也可选择部分文章'}
})();
