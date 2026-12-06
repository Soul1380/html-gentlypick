(()=>{'use strict';
const $=id=>document.getElementById(id),chapters=[...document.querySelectorAll('.chapter')],scenarios={search:{name:'电池技术观察',query:'新能源汽车 电池 技术进展',source:'https://www.news.cn/'},url:{name:'我收藏的技术文章',query:'https://example.com/news/001',source:''}};let demoTimers=[];
function filter(){const q=$('guideSearch').value.trim().toLowerCase();let count=0;for(const c of chapters){c.hidden=!!q&&!((c.textContent+' '+c.dataset.keywords).toLowerCase().includes(q));if(!c.hidden)count++}$('guideEmpty').hidden=count>0;$('guideSearchCount').textContent=q?'找到 '+count+' 个相关章节':'下面的示例可以照填，也可以一键带到任务草稿中。';window.GPScrollbars?.refresh();updateCurrent()}
$('guideSearch').oninput=filter;document.querySelectorAll('.guide-nav a,.choice-grid a').forEach(a=>a.addEventListener('click',e=>{const target=document.querySelector(a.getAttribute('href'));if(!target)return;e.preventDefault();if(target.hidden){$('guideSearch').value='';filter()}target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth',block:'start'})}));
function chooseScenario(){const type=$('demoScenario').value,s=scenarios[type];$('demoName').value=s.name;$('demoQuery').value=s.query;$('demoSource').value=s.source;$('demoQueryLabel').textContent=type==='search'?'你想找什么？':'文章链接';$('demoSource').hidden=type!=='search';$('demoSourceLabel').hidden=type!=='search';$('demoSourceHint').textContent=type==='search'?'网站范围一行一个。主题不是网址，不要填在这里。':'这里是示例地址；实际使用时换成你自己的文章链接。';$('demoOutput').textContent='这是演示，不会联网。可以先改一改，再演示或带到任务草稿中。';demoTimers.forEach(clearTimeout);document.querySelectorAll('#demoSteps li').forEach(n=>n.className='')}
$('demoScenario').onchange=chooseScenario;chooseScenario();
function draft(){return {name:$('demoName').value.trim(),mode:$('demoScenario').value,query:$('demoQuery').value.trim(),source:$('demoSource').value.trim()}}
$('demoRun').onclick=()=>{const d=draft();if(!d.name||!d.query){$('demoOutput').textContent='先填写任务名称和主题（或文章链接），再演示。';return}demoTimers.forEach(clearTimeout);const steps=[...document.querySelectorAll('#demoSteps li')];steps.forEach(n=>n.className='');steps[0].className='current';$('demoOutput').textContent='① 已填写“'+d.name+'”。\n下一步是保存计划；演示不会真的保存。';const messages=['② 实际使用时：点保存，让任务出现在列表中。','③ 实际使用时：点“立即运行”，才会开始联网收集。','④ 完成后去“摘录档案”核对内容，再选择是否生成报告。\n演示结束：没有联网、没有保存任务，也没有调用 AI。'];for(let i=1;i<4;i++)demoTimers.push(setTimeout(()=>{steps[i-1].className='done';steps[i].className='current';$('demoOutput').textContent=messages[i-1]},i*420))};
function action(action,payload={}){if(window.parent===window){GPUI.message('请从轻摘内打开教程，再使用页面跳转；示例内容仍可复制。');return}window.parent.postMessage({type:'gentlypick-help-action',action,payload},location.origin)}
$('fillTask').onclick=()=>{const d=draft();if(!d.name||!d.query){GPUI.message('请先填写任务名称和主题或链接');return}action('task-draft',d)};
$('copyDemo').onclick=async()=>{const d=draft();try{await navigator.clipboard.writeText('任务名称：'+d.name+'\n'+(d.mode==='search'?'搜索主题：':'文章链接：')+d.query+(d.mode==='search'?'\n网站范围：'+d.source:''));GPUI.message('已复制，可以粘贴到任务设置中')}catch{GPUI.message('复制失败，可直接选中上面的示例内容复制')}};
document.querySelectorAll('[data-help-action]').forEach(b=>b.onclick=()=>action(b.dataset.helpAction));
document.querySelectorAll('[data-image]').forEach(b=>b.onclick=()=>{const image=document.createElement('img');image.src='/tutorial-assets/'+b.dataset.image+'.png';image.alt=b.querySelector('img').alt;image.className='tutorial-zoom';const d=GPUI.dialog({title:'操作图 · 点击返回继续阅读',body:image});d.showModal()});
function updateCurrent() {
  const visible = chapters.filter(chapter => !chapter.hidden);
  const edge = document.querySelector('.guide-nav').getBoundingClientRect().bottom + 24;
  const scroller = document.scrollingElement;
  const atBottom = scroller.scrollTop > 0 &&
    scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
  let current = visible[0];
  for (const chapter of visible) {
    if (chapter.getBoundingClientRect().top > edge) break;
    current = chapter;
  }
  if (atBottom) current = visible.at(-1);
  document.querySelectorAll('.guide-nav a').forEach(link => {
    const active = link.hash === '#' + current?.id;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}
let navQueued=false;window.addEventListener('scroll',()=>{if(navQueued)return;navQueued=true;requestAnimationFrame(()=>{navQueued=false;updateCurrent()})},{passive:true});window.addEventListener('resize',updateCurrent);updateCurrent();
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){e.preventDefault();action('back')}});
})();
