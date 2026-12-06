function adaptersPage(){const available=data.adapterServiceAvailable,settings=data.adapterSettings||{},issues=data.siteIssues||[],rules=data.siteAdapters||[];return `<section class="card"><h3>网站适配与问题反馈</h3><p>自动识别“现有方法无法提取”的页面，收集问题 → 提交分析 → 样本验证 → 发布规则 → 客户端更新 → 重试验证。</p><p class="muted">${available?(data.adapterServiceKind==='local'?'已配置本机配套分析服务（不是多人云端）。网址只提交到本机，分析服务会请求目标网站。':'已配置远程适配服务器。')+' 提交后可同步分析状态和已发布规则。':'尚未连接适配服务器。目前仅保存在本机，不会上传。配套分析服务可在部署后接入。'}</p><label><input id="autoSiteReport" type="checkbox" ${settings.autoReport?'checked':''} ${available?'':'disabled'} onchange="saveAdapterSettings()"> 自动上传无法摘录的公开网址与失败类型</label><small>上传地址可能含搜索词和文章 ID；不上传 Cookie、登录密码、网页正文或图片。不应提交私人、登录专属或含敏感内容的搜索网址。</small><label><input id="autoAdapterUpdate" type="checkbox" ${settings.autoUpdate!==false?'checked':''} ${available?'':'disabled'} onchange="saveAdapterSettings()"> 自动同步已发布规则（每15分钟）</label><div class="row actions"><button onclick="syncAdapters()" ${available?'':'disabled'}>同步规则与处理状态</button><button onclick="exportSiteIssues()">导出本地问题清单</button></div><p class="muted">${settings.lastSync?'最近同步：'+new Date(settings.lastSync).toLocaleString():'尚未同步规则'}</p></section><section class="card" style="margin-top:18px"><h3>测试一个网站</h3><form onsubmit="probeSite(event)"><label for="probeUrl">网页或图片搜索网址</label><input id="probeUrl" required placeholder="https://huaban.com/search?q=游戏角色原画"><button class="primary actions" id="probeButton">检查现有采集方法</button></form><p id="probeResult" role="status" class="muted"></p></section><section class="card" style="margin-top:18px"><h3>待适配网站 · ${issues.length}</h3><div class="table-wrap"><table><thead><tr><th>网站 / 示例</th><th>类型与原因</th><th>状态</th><th>操作</th></tr></thead><tbody>${issues.map((i,index)=>`<tr><td><strong>${esc(i.host)}</strong><p class="url">${safeLink(i.url)}</p><small>出现 ${i.count} 次</small></td><td>${esc(({browser:'需要浏览器适配',method:'现有规则无法提取',login:'需要登录授权',blocked:'访问受限',network:'网络异常',rate_limit:'请求限流'})[i.kind]||i.kind)}<p class="muted">${esc(i.error)}</p></td><td>${esc(i.status)}${i.serverStatus?'<p>服务器：'+esc(i.serverStatus)+'</p>':''}${i.serverReason?'<small>'+esc(i.serverReason)+'</small>':''}${i.uploadError?'<p class="error">'+esc(i.uploadError)+'</p>':''}</td><td><button onclick="retryIssue(${index})">重试检查</button><button onclick="submitSiteIssue(${index})" ${available?'':'disabled'}>提交服务器</button></td></tr>`).join('')||'<tr><td colspan="4">尚无问题记录。任务运行遇到不支持页面后会自动登记。</td></tr>'}</tbody></table></div></section><section class="card" style="margin-top:18px"><h3>已安装规则 · ${rules.length}</h3>${rules.map(r=>`<p>${esc(r.host+r.pathPrefix)} · ${esc(r.kind)} · v${r.version} · 样本测试通过</p>`).join('')||'<p class="muted">暂无专用规则。普通正文与静态图片方法仍可使用。</p>'}</section>`;}
async function saveAdapterSettings(){try{await api('/api/adapters/settings','PUT',{autoReport:$('autoSiteReport').checked,autoUpdate:$('autoAdapterUpdate').checked});await load();message('适配设置已保存');}catch(e){message(e.message);}}
async function syncAdapters(){message('正在同步规则与分析状态…');try{const result=await api('/api/adapters/sync','POST');await load();message('同步完成，收到 '+result.received+' 条已发布规则');}catch(e){message(e.message);}}
async function probeSite(event,url){event?.preventDefault();const target=url||$('probeUrl').value;$('probeButton').disabled=true;try{const result=await api('/api/adapters/probe','POST',{url:target});await load();$('probeUrl').value=target;$('probeResult').textContent=result.ok?'可以提取：'+result.title+' · '+result.images+' 张图片 · '+result.textLength+' 字；仅检查，未生成报告。':'暂时无法提取：'+result.error+'。问题已登记在本机。';}catch(e){$('probeResult').textContent=e.message;}finally{$('probeButton').disabled=false;}}
function retryIssue(index){probeSite(null,data.siteIssues[index].url);}
async function submitSiteIssue(index){const issue=data.siteIssues[index];if(!confirm('将此公开网址（可能包含搜索词）及失败类型提交到已配置的适配服务器？\n'+issue.url))return;try{const result=await api('/api/adapters/issues/'+issue.id+'/submit','POST');await load();message(result.uploadError?'提交失败：'+result.uploadError:'已提交，服务器状态：'+result.serverStatus);}catch(e){message(e.message);}}
function exportSiteIssues(){const url=URL.createObjectURL(new Blob([JSON.stringify({exportedAt:new Date().toISOString(),issues:data.siteIssues||[]},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='网站适配问题清单.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function collectionRulesPanel() {
  const rules = [
    ['花瓣 · 主题页、画板、作品页', '图片', '主题和画板按作品卡片采集。单个作品链接直接采集该作品。', '主题页已实测入库，站内关键词搜索仍待验证。'],
    ['百度图片 · 搜索结果页', '图片', '浏览器渲染后直接采集列表图。WebUI 可用站点首页加关键词。', '曾实测入库。新版的最近复测出现素材下载失败。'],
    ['Adobe Stock · 搜索结果页', '图片', '从关键词生成搜索页，地区跳转后校验关键词，从素材卡片保存公开预览图和详情地址。', '模拟流程通过，实站返回 HTTP 403。'],
    ['YouTube · 播放页', '视频', '内置下载器读取信息和下载，默认使用本机 7897 代理。', '已实测完整下载。'],
    ['哔哩哔哩 · 播放页、番剧和搜索', '视频', '识别普通视频和番剧播放页。主题搜索使用 B 站搜索入口。', '内置规则，结果和下载受页面可访问性影响。'],
    ['MANA · 搜索结果和作品页', '视频', '浏览器渲染，打开作品卡片，从播放器读取视频源。', '“数字交互”搜索已实测摘录并下载。'],
    ['Blender Studio · 课程视频', '视频', '通过视频提取器读取课程视频。', '已实测信息入库。'],
    ['Blender Video · PeerTube 播放页', '视频', '识别 /w/ 和 /videos/watch/ 播放页。', '已实测信息入库。'],
    ['视频文件直链', '视频', '指定 URL 时识别 MP4、WebM、MOV、M4V、MKV 或服务器的 video/* 内容类型。', 'MDN MP4 已实测下载并校验。'],
    ['通用网页', '图片、视频', '图片按当前任务的列表或详情页设置采集。视频按播放页或列表链接识别。', '不同站点的页面结构会影响结果。'],
  ];
  const learned = Object.entries(data.imageSiteDefaults || {}).map(([origin, rule]) => [
    origin,
    rule.followDetails ? '详情页' : '列表直采',
    rule.render ? '浏览器渲染' : '静态读取',
    rule.detailPath || '自动识别',
  ]);
  const table = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map(value =>
    '<th scope="col">' + esc(value) + '</th>').join('')}</tr></thead><tbody>${rows.map(row =>
    '<tr>' + row.map(value => '<td>' + esc(value) + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`;
  return `<section class="card"><h3>采集规则清单</h3>
    <details><summary>内置规则与验证结果 · ${rules.length}</summary>${table(['站点或入口','类型','采集方式','验证结果'], rules)}</details>
    <details><summary>本机记住的图片规则 · ${learned.length}</summary>
    ${learned.length ? table(['网站','图片来源','读取方式','详情路径'], learned) : '<p class="muted">图片采集成功后会在这里显示站点规则。</p>'}</details>
  </section>`;
}
