const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');

async function scanArchiveStorage(state, mediaFile) {
  const tasks = new Map(state.tasks.map(task => [task.id, task]));
  const candidates = new Map();
  function add(file, owner) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) return;
    const resolved = path.resolve(file);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!candidates.has(key)) candidates.set(key, { file: resolved, ...owner, owners: [] });
    if (owner.reportId && !candidates.get(key).owners.includes(owner.reportId)) candidates.get(key).owners.push(owner.reportId);
  }
  for (const report of state.reports) {
    const task = tasks.get(report.taskId);
    const owner = {
      archive: task?.name || report.taskName || '旧版归档',
      archiveId: report.taskId || 'legacy',
      reportId: report.id,
      topic: (report.prompt || task?.prompt || '').trim() || '未设置主题',
    };
    for (const image of report.images || []) {
      const name = image.local?.match(/^\/media\/([a-f0-9]{64}\.[a-z]+)$/i)?.[1];
      if (name) add(mediaFile('media', name), owner);
    }
    add(report.videoFile?.targetPath, owner);
    for (const file of report.videoFile?.subtitleFiles || []) add(file, owner);
    for (const row of report.collection?.rows || []) add(row.localPath, owner);
  }
  for (const job of state.analyses || []) {
    const task = tasks.get(job.taskId);
    add(job.savedPdfPath, {
      archive: task?.name || job.taskName || '分析报表',
      archiveId: job.taskId || 'analyses',
      topic: task?.prompt?.trim() || '未设置主题',
    });
  }

  const files = [];
  const volumes = new Map();
  const seen = new Map();
  let skipped = 0;
  for (const { file, ...owner } of candidates.values()) {
    try {
      const real = await fs.realpath(file);
      const key = process.platform === 'win32' ? real.toLowerCase() : real;
      if (seen.has(key)) {
        const existing = seen.get(key);
        existing.owners = [...new Set([...existing.owners, ...owner.owners])];
        continue;
      }
      const stat = await fs.stat(real);
      if (!stat.isFile()) continue;
      const volume = path.parse(real).root;
      const id = createHash('sha256').update(key + ':' + stat.size + ':' + stat.mtimeMs).digest('hex');
      const entry = { ...owner, id, path: real, name: path.basename(real), volume, bytes: stat.size, type: path.extname(real).toLowerCase() || '无扩展名' };
      seen.set(key, entry);
      files.push(entry);
      if (!volumes.has(volume)) volumes.set(volume, fs.statfs(volume).then(info => ({
        volume, capacity: info.blocks * info.bsize, available: info.bavail * info.bsize,
      })).catch(() => ({ volume, capacity: null, available: null })));
    } catch { skipped++; }
  }
  return { files, volumes: await Promise.all(volumes.values()), skipped };
}

async function recycleArchiveFiles(state, mediaFile, ids) {
  if (process.platform !== 'win32') throw Error('当前系统无法使用 Windows 回收站');
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !/^[a-f0-9]{64}$/.test(id))) {
    throw Error('请选择 1 至 500 个文件');
  }
  const { files } = await scanArchiveStorage(state, mediaFile);
  const requested = new Set(ids);
  const selected = files.filter(file => requested.has(file.id));
  if (selected.length !== requested.size) throw Error('文件已变动，请重新扫描后再清理');

  const settings = state.storageSettings || {};
  const roots = await Promise.all([
    ...settings.mediaRoots || [], ...settings.videoRoots || [], settings.reportDirectory,
    settings.defaultDownloadDirectory, ...state.tasks.map(task => task.downloadDirectory),
  ].filter(root => typeof root === 'string' && path.isAbsolute(root))
    .map(root => fs.realpath(root).catch(() => null)));
  const managed = file => roots.some(root => {
    if (!root || root === path.parse(root).root) return false;
    const relative = path.relative(root, file);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
  });
  const eligible = selected.filter(file => file.owners.length <= 1 && managed(file.path));
  const failed = selected.filter(file => !eligible.includes(file)).map(file => ({
    name: file.name, error: file.owners.length > 1 ? '多份摘录共用，已保留' : '文件不在轻摘管理目录内',
  }));
  if (!eligible.length) return { recycled: [], failed, bytes: 0, reportIds: [] };

  const script = [
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    '$items = [Console]::In.ReadToEnd() | ConvertFrom-Json',
    '$results = foreach ($item in $items) {',
    '  try {',
    '    $file = Get-Item -LiteralPath $item.path -ErrorAction Stop',
    '    if ($file.Length -ne $item.bytes) { throw "File changed" }',
    '    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($file.FullName))',
    '    if ($drive.DriveType -ne [IO.DriveType]::Fixed) { throw "Recycle bin unavailable" }',
    '    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($file.FullName, "OnlyErrorDialogs", "SendToRecycleBin", "ThrowException")',
    '    @{ id = $item.id; ok = $true }',
    '  } catch { @{ id = $item.id; ok = $false } }',
    '}',
    'ConvertTo-Json -InputObject @($results) -Compress',
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const input = JSON.stringify(eligible.map(({ id, path, bytes }) => ({ id, path, bytes })));
  const result = await new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true }, (error, output) => {
        if (error) return reject(Error('回收站操作失败，请重新扫描核对文件'));
        try { resolve(JSON.parse(output)); } catch { reject(Error('无法确认清理结果，请重新扫描')); }
      });
    child.stdin.end(input.replace(/[^\x00-\x7F]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')));
  });
  const successes = new Set(result.filter(item => item.ok).map(item => item.id));
  const recycled = eligible.filter(file => successes.has(file.id));
  for (const file of eligible) if (!successes.has(file.id)) failed.push({ name: file.name, error: '回收站不可用或文件已变动' });
  const reportIds = [...new Set(recycled.flatMap(file => file.owners))]
    .filter(id => files.filter(file => file.owners.includes(id)).every(file => successes.has(file.id)));
  return { recycled, failed, bytes: recycled.reduce((sum, file) => sum + file.bytes, 0), reportIds };
}

module.exports = { scanArchiveStorage, recycleArchiveFiles };
