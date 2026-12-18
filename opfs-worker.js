/* 九瓶 · 存进九瓶（OPFS 写入 Worker）
   页面把文件发给这里，这里写进浏览器的私有文件系统。
   用 Worker 是因为：Safari 里只有 Worker 能拿到 createSyncAccessHandle()，
   写大视频才够快、才不卡。
*/
let dirPromise = null;
function getDir() {
  if (!dirPromise) {
    dirPromise = navigator.storage.getDirectory()
      .then(root => root.getDirectoryHandle('jiuping', { create: true }));
  }
  return dirPromise;
}

async function writeWritable(fh, file, id) {
  const w = await fh.createWritable();
  const CH = 4 * 1024 * 1024;
  const size = file.size;
  let pos = 0;
  while (pos < size) {
    const buf = await file.slice(pos, Math.min(size, pos + CH)).arrayBuffer();
    await w.write(buf);
    pos += buf.byteLength;
    postMessage({ type: 'progress', id, done: pos, size });
  }
  await w.close();
}

async function writeFile(id, file) {
  const d = await getDir();
  const fh = await d.getFileHandle(id, { create: true });
  const size = file.size;
  if (fh.createSyncAccessHandle) {
    let h = null;
    try {
      h = await fh.createSyncAccessHandle();
      try { h.truncate(0); } catch (e) {}
      const CH = 4 * 1024 * 1024;
      let pos = 0;
      while (pos < size) {
        const buf = await file.slice(pos, Math.min(size, pos + CH)).arrayBuffer();
        const n = h.write(new Uint8Array(buf), { at: pos });
        pos += (n || buf.byteLength);
        postMessage({ type: 'progress', id, done: pos, size });
      }
      try { h.flush(); } catch (e) {}
      try { h.close(); } catch (e) {}
      h = null;
      return;
    } catch (err) {
      try { if (h) h.close(); } catch (e) {}
      // 同步句柄失败，改用普通写入
    }
  }
  await writeWritable(fh, file, id);
}

async function removeFile(id) {
  const d = await getDir();
  await d.removeEntry(id);
}

self.onmessage = async e => {
  const m = e.data || {};
  const id = m.id;
  try {
    if (m.type === 'write') {
      await writeFile(id, m.file);
      postMessage({ type: 'done', id });
    } else if (m.type === 'remove') {
      await removeFile(id);
      postMessage({ type: 'done', id });
    }
  } catch (err) {
    postMessage({ type: 'error', id, message: String((err && err.message) || err) });
  }
};