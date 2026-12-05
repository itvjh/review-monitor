// Runs the existing n8n CLI workflow. Raw node output may contain credentials: never log or return it.
const { spawn, execFile } = require('child_process');
const net = require('net');
const path = require('path');
const root = path.join(__dirname, '../..');
const OUTPUT_LIMIT = 32 * 1024 * 1024;

function failureOf(output, stderr = '') {
  // Failure output can include Config credentials. Return only fixed labels, never the raw error text.
  const marker = output.indexOf('Execution error:');
  if (marker >= 0) {
    const start = output.indexOf('{', marker);
    try {
      const execution = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1));
      const result = execution.data?.resultData;
      const node = result?.lastNodeExecuted;
      const names = ['Validate AI', 'Validate Repaired Reply', 'AI Analysis', 'Repair Reply', 'Save Review', 'Save Run', 'Run Summary', 'Auth Summary', 'Browser: Get Businesses', 'Browser: Read Reviews', 'Known Review IDs', 'Flatten Reviews'];
      if (names.includes(node)) return new Error(`n8n dừng tại bước "${node}". Xem lỗi của bước này trong Executions.`);
    } catch (_) { /* fallback uses fixed messages only */ }
  }
  const logs = output + '\n' + stderr;
  if (/EADDRINUSE|address already in use|port .*already in use/i.test(logs)) return new Error('n8n không khởi động được vì cổng chạy đang được sử dụng. Hãy chạy lại.');
  if (/SQLITE_BUSY|database is locked/i.test(logs)) return new Error('Cơ sở dữ liệu n8n đang bận. Hãy chạy lại sau ít giây.');
  return new Error('n8n không hoàn tất workflow. Kiểm tra trang Executions trong n8n; lỗi này chưa xác định là do phiên đăng nhập Chrome.');
}

function resultOf(output, code, stderr = '') {
  if (code !== 0 || !/^Execution was successful:\r?$/m.test(output)) {
    throw failureOf(output, stderr);
  }
  // CLI emits its execution object after this marker; expose only the run summary, never node inputs.
  const marker = output.indexOf('Execution was successful:');
  const start = output.indexOf('{', marker);
  let execution;
  try { execution = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1)); } catch { return {}; }
  const nodes = execution.data?.resultData?.runData || {};
  const summaryNode = ['Run Summary', 'Auth Summary'].flatMap((name) => nodes[name] || []);
  const value = summaryNode.flatMap((run) => run.data?.main?.flat() || []).map((i) => i.json).find((i) => i && i.summary);
  if (!value) return {};
  const summary = {};
  for (const key of ['businesses_checked', 'reviews_scanned', 'new_reviews', 'errors']) {
    if (Number.isFinite(value.summary[key]) && value.summary[key] >= 0) summary[key] = value.summary[key];
  }
  const outcome = ['SUCCESS', 'PARTIAL', 'FAILED', 'AUTH_REQUIRED'].includes(value.status) ? value.status : null;
  const errorCodes = [...new Set((value.errors || []).map((e) => e.error_code).filter((c) => typeof c === 'string' && /^[A-Z_]{1,40}$/.test(c)))];
  return { summary, outcome, errorCodes };
}

// n8n's task broker needs a TCP port of its own (the running n8n server has 5679). A fixed one is held for good by a crawl that outlived a restart, so take a free one each run.
const freePort = () => new Promise((ok, fail) => {
  const server = net.createServer();
  server.once('error', fail);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => ok(port)); });
});

// `signal` (optional) stops the run: the n8n process and its task runner are killed.
async function execute(workflowId, signal) {
  // IDs come only from the platform registry; also validate before passing through Windows' command shim.
  if (!/^[a-zA-Z0-9_-]+$/.test(workflowId)) throw new Error('ID workflow không hợp lệ.');
  if (signal?.aborted) throw new Error('Đã dừng.');
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const child = spawn('n8n', ['execute', '--id=' + workflowId], {
      cwd: root, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, N8N_RUNNERS_BROKER_PORT: String(port) },
    });
    let output = '', stderr = '', timedOut = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => { if (output.length < OUTPUT_LIMIT) output += text.slice(0, OUTPUT_LIMIT - output.length); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text) => { if (stderr.length < 65536) stderr += text.slice(0, 65536 - stderr.length); });
    const kill = () => {
      if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else child.kill('SIGTERM');
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, 60 * 60 * 1000);
    signal?.addEventListener('abort', kill, { once: true });
    child.once('error', () => { clearTimeout(timer); reject(new Error('Không khởi động được n8n. Kiểm tra n8n đã được cài và có trong PATH.')); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (signal?.aborted) return reject(new Error('Đã dừng.'));
      if (timedOut) return reject(new Error('Workflow vượt quá 60 phút và đã được dừng.'));
      try { resolve(resultOf(output, code, stderr)); } catch (e) { reject(e); }
    });
  });
}

module.exports = { execute, resultOf };
