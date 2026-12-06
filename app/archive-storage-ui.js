function openArchiveStorage() {
  if (document.getElementById('archiveStorage')) return;
  const panel = document.createElement('section');
  panel.id = 'archiveStorage';
  panel.innerHTML = `
    <dl class="storage-summary" aria-live="polite">
      <div><dt>摘录文件总大小</dt><dd data-size>—</dd></div>
      <div><dt>文件数</dt><dd data-count>—</dd></div>
      <div><dt>扫描状态</dt><dd data-status></dd></div>
    </dl>
    <div class="row storage-filters">
      <label>查看方式 <select data-group><option value="archive">按档案</option><option value="topic">按主题</option><option value="type">按文件类型</option><option value="volume">按磁盘</option></select></label>
      <label>统计范围 <select data-volume><option value="">全部磁盘</option></select></label>
      <button type="button" data-scan>重新扫描</button>
    </div>
    <div class="storage-chart">
      <div class="storage-donut" aria-hidden="true"><div><strong data-center></strong><small data-caption></small></div></div>
      <div class="storage-legend" aria-label="分类明细"></div>
    </div>
    <div class="storage-file-workspace">
    <section class="storage-file-panel">
      <h3 data-files-title>文件</h3>
      <div class="storage-file-toolbar">
        <input type="search" data-file-search aria-label="搜索文件" placeholder="搜索文件">
        <button type="button" class="archive-icon" data-select-all title="全选当前结果" aria-label="全选当前结果"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2 2"/><path d="m8 12 3 3 5-6"/></svg></button>
        <button type="button" class="archive-icon" data-sort title="切换大小排序" aria-label="切换大小排序">⇅</button>
      </div>
      <div class="storage-file-list" data-files></div>
    </section>
    <section class="storage-file-panel storage-selected-panel">
      <h3>已选文件</h3>
      <div class="storage-file-toolbar">
        <span class="muted" data-selection aria-live="polite"></span>
        <button type="button" class="archive-icon" data-clear-selection title="清空选择" aria-label="清空选择" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2 2"/><path d="m9 9 6 6m0-6-6 6"/></svg></button>
        <button type="button" class="archive-icon" data-recycle title="移入回收站" aria-label="移入回收站" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7"/></svg></button>
      </div>
      <p role="status" data-clean-result></p>
      <div class="storage-selected-list" data-selected-files></div>
    </section>
    </div>
    <section><h3>磁盘占用</h3><div class="storage-volumes"></div></section>`;
  const find = selector => panel.querySelector(selector);
  const group = find('[data-group]');
  const volume = find('[data-volume]');
  const donut = find('.storage-donut');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const metricAnimations = new WeakMap();
  let frame = 0;
  let drawn = new Map();
  function updateMetric(selector, text, delay = 0) {
    const element = find(selector);
    if (element.textContent === text) return;
    element.textContent = text;
    metricAnimations.get(element)?.cancel();
    if (!reducedMotion.matches) {
      metricAnimations.set(element, element.animate(
        [{ opacity: .4, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 230, delay, easing: 'ease-out' },
      ));
    }
  }
  let scanData = { files: [], volumes: [], skipped: 0 };
  let fileGroup = null;
  let largestFirst = true;
  const selectedIds = new Set();
  const colors = ['#497ccc','#2c9b84','#8b65be','#bd6929','#bd4c77','#647d32','#367b8f','#84664b'];
  const size = bytes => {
    let unit = 0;
    while (bytes >= 1024 && unit < 4) { bytes /= 1024; unit++; }
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(bytes) +
      ' ' + ['B','KiB','MiB','GiB','TiB'][unit];
  };
  const pct = (part, total) => total > 0 ? (100 * part / total).toFixed(part > 0 ? 2 : 0) + '%' : '—';
  const sum = files => files.reduce((total, file) => total + file.bytes, 0);
  const categoryKey = file => group.value === 'archive' ? file.archiveId : file[group.value];
  function selectedFiles() { return scanData.files.filter(file => selectedIds.has(file.id)); }
  function updateSelection() {
    const files = selectedFiles();
    find('[data-recycle]').disabled = !files.length;
    find('[data-clear-selection]').disabled = !files.length;
    find('[data-selection]').textContent = `${files.length} 项 · ${size(sum(files))}`;
    for (const check of find('[data-files]').querySelectorAll('input[data-storage-id]')) {
      check.checked = selectedIds.has(check.dataset.storageId);
    }
    const list = find('[data-selected-files]');
    list.replaceChildren();
    if (!files.length) list.textContent = '暂无已选文件';
    for (const file of files) {
      const row = document.createElement('div');
      const info = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = file.name;
      name.title = file.path;
      const detail = document.createElement('small');
      detail.textContent = size(file.bytes) + ' · ' + file.archive + ' · ' + file.volume;
      info.append(name, detail);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'archive-icon';
      remove.textContent = '×';
      remove.title = '取消选择 ' + file.name;
      remove.setAttribute('aria-label', remove.title);
      remove.onclick = () => { selectedIds.delete(file.id); updateSelection(); };
      row.append(info, remove);
      list.append(row);
    }
  }
  function visibleFiles() {
    const search = find('[data-file-search]').value.trim().toLowerCase();
    return scanData.files.filter(file =>
      (!volume.value || file.volume === volume.value) &&
      (!fileGroup || categoryKey(file) === fileGroup.key) &&
      (!search || file.name.toLowerCase().includes(search)));
  }
  function renderFiles() {
    const files = visibleFiles();
    files.sort((a,b) => largestFirst ? b.bytes - a.bytes : a.bytes - b.bytes);
    find('[data-files-title]').textContent = (fileGroup?.name || '文件') + ' · ' + files.length;
    const list = find('[data-files]');
    list.replaceChildren();
    const batchSize = 100;
    let next = 0;
    function appendBatch() {
      for (const file of files.slice(next, next + batchSize)) {
        const row = document.createElement('div');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.dataset.storageId = file.id;
        check.setAttribute('aria-label', '选择 ' + file.name);
        check.disabled = file.owners?.length > 1;
        check.checked = selectedIds.has(file.id);
        check.onchange = () => {
          if (check.checked) selectedIds.add(file.id);
          else selectedIds.delete(file.id);
          updateSelection();
        };
        row.append(check);
        const name = document.createElement('span');
        name.textContent = file.name;
        name.title = file.path;
        const details = document.createElement('small');
        details.textContent = size(file.bytes) + ' · ' + file.archive + ' · ' + file.volume +
          (check.disabled ? ' · 共用' : '');
        row.append(name, details);
        if (window.chrome?.webview) {
          const reveal = document.createElement('button');
          reveal.type = 'button';
          reveal.title = '打开所在位置';
          reveal.setAttribute('aria-label', '打开所在位置');
          reveal.className = 'archive-icon';
          reveal.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 19V5h7l2 3h9v11z"/></svg>';
          reveal.onclick = () => GPUI.reveal(file.path);
          row.append(reveal);
        }
        list.append(row);
      }
      next += batchSize;
      more.hidden = next >= files.length;
      list.append(more);
    }
    const more = document.createElement('button');
    more.type = 'button';
    more.textContent = '显示更多';
    more.onclick = appendBatch;
    if (files.length) appendBatch();
    else list.textContent = '暂无匹配文件';
    updateSelection();
  }
  function confirmRecycle() {
    const files = selectedFiles();
    if (!files.length) return;
    const body = document.createElement('div');
    const detail = document.createElement('p');
    detail.textContent = `将 ${files.length} 个文件（${size(sum(files))}）移入回收站。`;
    const label = document.createElement('label');
    const removeReports = document.createElement('input');
    removeReports.type = 'checkbox';
    label.append(removeReports, ' 同时移除文件已全部清理的摘录记录');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    body.append(detail, label, status);
    GPUI.dialog({ title: '清理摘录文件', body, actions: [
      { label: '取消', run: dialog => dialog.close() },
      { label: '移入回收站', primary: true, run: async dialog => {
        if (dialog.querySelector('.primary').disabled) return;
        for (const button of dialog.querySelectorAll('button')) button.disabled = true;
        try {
          const result = await api('/api/archive/storage/recycle', 'POST', {
            ids: files.map(file => file.id), removeReports: removeReports.checked,
          });
          dialog.close();
          selectedIds.clear();
          const resultLabel = find('[data-clean-result]');
          resultLabel.textContent = `已移入回收站 ${result.count} 项（${size(result.bytes)}）` +
            (result.removed ? ` · 移除 ${result.removed} 条摘录` : '') +
            (result.failed.length ? ' · ' + result.failed.map(file => file.name + '：' + file.error).join('、') : '');
          await scan();
          if (result.removed) await load();
        } catch (error) {
          status.textContent = error.message;
          for (const button of dialog.querySelectorAll('button')) button.disabled = false;
        }
      } },
    ] }).showModal();
  }
  function render() {
    const selected = scanData.files.filter(file => !volume.value || file.volume === volume.value);
    const total = sum(selected);
    const groups = new Map();
    for (const file of selected) {
      const name = file[group.value];
      const key = group.value === 'archive' ? file.archiveId : name;
      const row = groups.get(key) || { key: group.value + ':' + key, name, bytes: 0, count: 0 };
      row.bytes += file.bytes;
      row.count++;
      groups.set(key, row);
    }
    const rows = [...groups.values()].sort((a, b) => b.bytes - a.bytes);
    const legend = find('.storage-legend');
    legend.replaceChildren();
    let activeKey;
    cancelAnimationFrame(frame);
    const segments = rows.map(({ key, name, bytes, count }, index) => {
      const color = colors[index % colors.length];
      const row = document.createElement('button');
      row.type = 'button';
      row.innerHTML = `<span class="storage-swatch" style="background:${color}"></span><span>${esc(name)}</span><span>${size(bytes)} · ${count} 个</span><strong>${pct(bytes,total)}</strong><span class="storage-share" aria-hidden="true"><i style="background:${color}"></i></span>`;
      const highlight = () => {
        activeKey = key;
        paintRing();
        find('[data-center]').textContent = size(bytes);
        find('[data-caption]').textContent = name + ' · ' + pct(bytes, total);
      };
      row.onmouseenter = row.onfocus = highlight;
      row.onclick = () => {
        const selectedKey = key.slice(group.value.length + 1);
        fileGroup = fileGroup?.key === selectedKey ? null : { key: selectedKey, name };
        for (const entry of legend.querySelectorAll('button')) entry.setAttribute('aria-pressed', 'false');
        row.setAttribute('aria-pressed', String(!!fileGroup));
        highlight();
        renderFiles();
      };
      row.onmouseleave = row.onblur = resetCenter;
      legend.append(row);
      return { key, color, target: total ? bytes / total : 0, from: drawn.get(key) || 0, bar: row.querySelector('i') };
    });
    drawn = new Map();
    function paintRing() {
      let cursor = 0;
      const stops = [];
      for (const { key, color } of segments) {
        const end = Math.min(100, cursor + (drawn.get(key) || 0) * 100);
        if (end > cursor) stops.push(`${activeKey && activeKey !== key ? 'var(--border)' : color} ${cursor}% ${end}%`);
        cursor = end;
      }
      if (!stops.length) donut.style.background = 'var(--border)';
      else {
        if (cursor < 100) stops.push(`var(--border) ${cursor}% 100%`);
        donut.style.background = `conic-gradient(${stops.join(',')})`;
      }
    }
    const start = performance.now();
    function draw(now) {
      if (!panel.isConnected) return;
      const progress = reducedMotion.matches ? 1 : Math.min(1, (now - start) / 600);
      const eased = 1 - (1 - progress) ** 3;
      for (const { key, target, from, bar } of segments) {
        const value = from + (target - from) * eased;
        drawn.set(key, value);
        bar.style.transform = `scaleX(${value})`;
      }
      paintRing();
      if (progress < 1) frame = requestAnimationFrame(draw);
    }
    function resetCenter() {
      activeKey = undefined;
      paintRing();
      find('[data-center]').textContent = size(total);
      find('[data-caption]').textContent = selected.length ? '当前范围 · ' + selected.length + ' 个文件' : '暂无文件';
    }
    resetCenter();
    draw(start);
    updateMetric('[data-size]', size(total));
    updateMetric('[data-count]', selected.length + ' 个', 35);
    find('.storage-volumes').innerHTML = scanData.volumes
      .filter(disk => !volume.value || disk.volume === volume.value)
      .map(disk => {
        const archiveBytes = sum(scanData.files.filter(file => file.volume === disk.volume));
        const used = disk.capacity === null ? null : disk.capacity - disk.available;
        return `<p><strong>${esc(disk.volume)}</strong> · 摘录 ${size(archiveBytes)}${used === null
          ? ' · 磁盘容量不可读'
          : ` · 总容量 ${size(disk.capacity)} · 占全盘 ${pct(archiveBytes,disk.capacity)} · 占已用 ${pct(archiveBytes,used)}`}</p>`;
      }).join('') || '<p class="muted">暂无可统计的磁盘</p>';
    renderFiles();
  }
  async function scan() {
    const button = find('[data-scan]');
    button.disabled = true;
    panel.classList.add('storage-scanning');
    updateMetric('[data-status]', '正在扫描…');
    try {
      scanData = await api('/api/archive/storage');
      const currentIds = new Set(scanData.files.map(file => file.id));
      for (const id of selectedIds) if (!currentIds.has(id)) selectedIds.delete(id);
      const previous = volume.value;
      volume.replaceChildren(new Option('全部磁盘', ''));
      for (const disk of scanData.volumes) volume.add(new Option(disk.volume, disk.volume));
      if (scanData.volumes.some(disk => disk.volume === previous)) volume.value = previous;
      render();
      updateMetric('[data-status]', scanData.skipped ? `扫描完成 · 跳过 ${scanData.skipped} 项` : '扫描完成', 70);
    } catch (error) {
      updateMetric('[data-status]', error.message);
    } finally {
      panel.classList.remove('storage-scanning');
      button.disabled = false;
    }
  }
  group.onchange = volume.onchange = () => { fileGroup = null; render(); };
  find('[data-file-search]').oninput = renderFiles;
  find('[data-sort]').onclick = () => { largestFirst = !largestFirst; renderFiles(); };
  find('[data-select-all]').onclick = () => {
    for (const file of visibleFiles()) if (!(file.owners?.length > 1)) selectedIds.add(file.id);
    updateSelection();
  };
  find('[data-clear-selection]').onclick = () => { selectedIds.clear(); updateSelection(); };
  find('[data-recycle]').onclick = confirmRecycle;
  find('[data-scan]').onclick = scan;
  GPUI.dialog({ title: '摘录存储统计', body: panel }).showModal();
  scan();
}
