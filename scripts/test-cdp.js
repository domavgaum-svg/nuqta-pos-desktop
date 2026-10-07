import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const exePath = path.join(process.env.LOCALAPPDATA, 'Programs', 'pos-platform', 'POS Platform.exe');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-cdp-trial-'));

console.log('Testing installed app at:', exePath);
console.log('Using POS_DATA_DIR:', tempDir);

const child = spawn(exePath, ['--remote-debugging-port=9222'], {
  env: {
    ...process.env,
    POS_DATA_DIR: tempDir,
    ELECTRON_ENABLE_LOGGING: '1'
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

child.stdout.on('data', d => console.log('[STDOUT]', d.toString()));
child.stderr.on('data', d => console.log('[STDERR]', d.toString()));
child.on('exit', (code, sig) => console.log('[EXIT]', code, sig));


async function run() {
  try {
    // Poll for devtools port
    let pageTarget = null;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 1000));
      try {
        const res = await fetch('http://127.0.0.1:9222/json');
        if (res.ok) {
          const list = await res.json();
          pageTarget = list.find(t => t.type === 'page');
          if (pageTarget) break;
        }
      } catch {}
    }

    if (!pageTarget) {
      throw new Error('Could not find Electron page target on port 9222');
    }

    console.log('Found page target:', pageTarget.title, pageTarget.url);
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);

    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let msgId = 1;
    function sendCommand(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = msgId++;
        const handler = (evt) => {
          const data = JSON.parse(evt.data);
          if (data.id === id) {
            ws.removeEventListener('message', handler);
            if (data.error) reject(new Error(data.error.message));
            else resolve(data.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    await sendCommand('Page.enable');
    const titleRes = await sendCommand('Runtime.evaluate', {
      expression: 'document.title'
    });
    console.log('Page document.title:', titleRes.result?.value);

    const screenshotRes = await sendCommand('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(screenshotRes.data, 'base64');
    fs.writeFileSync('docs/e2e/test_connection.png', buffer);
    console.log('Captured screenshot test_connection.png, bytes:', buffer.length);

    ws.close();
  } finally {
    try {
      child.kill('SIGTERM');
    } catch {}
    // Clean up
    await new Promise(r => setTimeout(r, 1000));
    try {
      const { execSync } = await import('node:child_process');
      execSync('taskkill /F /IM "POS Platform.exe" /T 2>nul || exit 0', { shell: 'cmd.exe' });
    } catch {}
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

run().catch(err => {
  console.error('Trial failed:', err);
  process.exit(1);
});
