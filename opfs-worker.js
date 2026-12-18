/* 九瓶 · 存进九瓶（OPFS 写入 Worker）
   页面把文件发给这里，这里写进浏览器的私有文件系统。
   用 Worker 是因为：Safari 里只有 Worker 能拿到 createSyncAccessHandle()，
   写大视频才够快、才不卡。
   速度要点：16MB 大块 + 读下一块的同时写当前块（流水线）。
*/
let dirPromise = null;
function getDir() {
  if (!dirPromise) {
    dirPromise = navigator.storage.getDirectory()
      .then(root => root.getDirectoryHandle('jiuping', { create: true }));
  }
  return dirPromise;
}

const CHUNK = 16 * 1024 * 1024;

async function writeWritable(fh, file, id) {
  const w = await fh.createWritable();
  const size = file.size;
  let pos = 0;
  while (pos < size) {
    const buf = await file.slice(pos, Math.min(size, pos + CHUNK)).arrayBuffer();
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
      let pos = 0;
      // 先发起第一块的读取
      let next = size > 0 ? file.slice(0, Math.min(CHUNK, size)).arrayBuffer() : null;
      while (pos < size) {
        const end = Math.min(size, pos + CHUNK);
        if (end < size) {
          // 写当前块的之前，先把下一块读起来（异步读和同步写重叠）
          const p = file.slice(end, Math.min(size, end + CHUNK)).arrayBuffer();
          const bufNow = await next;
          const n = h.write(new Uint8Array(bufNow), { at: pos });
          pos += (n || bufNow.byteLength);
          postMessage({ type: 'progress', id, done: pos, size });
          next = p;
        } else {
          const bufNow = await next;
          const n = h.write(new Uint8Array(bufNow), { at: pos });
          pos += (n || bufNow.byteLength);
          postMessage({ type: 'progress', id, done: pos, size });
        }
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