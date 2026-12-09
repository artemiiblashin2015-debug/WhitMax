'use strict';

const { app, BrowserWindow, dialog, session, webContents } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { MAX_ORIGIN, MAX_URL } = require('../src/privacy.cjs');

const testDirectory = mkdtempSync(path.join(tmpdir(), 'whitemax-test-'));
const temporaryProfile = path.join(testDirectory, 'profile');
const documentPath = path.join(testDirectory, 'document.txt');
const photoPath = path.resolve(__dirname, '../assets/icon.png');
const documentContents = 'WhiteMaxMac attachment test';
const captchaPage = 'https://id.vk.ru/not_robot_captcha';
const captchaScript = 'https://st.vk.com/whitemax-captcha-fixture.js';
writeFileSync(documentPath, documentContents);
app.setPath('userData', temporaryProfile);

const attachments = [];
const seen = [];

const testServer = app.whenReady().then(() => {
  const profile = session.fromPartition('persist:whitemax-max', { cache: false });
  profile.protocol.handle('https', async request => {
    const url = new URL(request.url);
    seen.push(url.origin + url.pathname);
    if (url.origin === MAX_ORIGIN) {
      return new Response('<!doctype html><title>MAX fixture</title><input id="file" type="file" multiple>', {
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    if (url.origin + url.pathname === captchaPage) {
      if (!url.search) return Response.redirect(captchaPage + '?fixture=ready', 302);
      return new Response('<!doctype html><script src="' + captchaScript + '"></script>', {
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    }
    if (url.href === captchaScript) {
      return new Response(
        "fetch('/whitemax-verification-fixture').then(response => response.text()).then(result => " +
        'parent.postMessage(result, ' + JSON.stringify(MAX_ORIGIN) + '))',
        { headers: { 'content-type': 'text/javascript; charset=utf-8' } }
      );
    }
    if (url.href === 'https://id.vk.ru/whitemax-verification-fixture') {
      return new Response('fixture-widget-loaded');
    }
    if (url.hostname === 'fu.oneme.ru' && request.method === 'POST') {
      attachments.push(await request.text());
    }
    return new Response('ok', { headers: { 'access-control-allow-origin': MAX_ORIGIN } });
  });
  return profile;
});

require('../src/main.cjs');

async function waitFor(predicate, description) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const result = await predicate();
    if (result) return result;
    await delay(70);
  }
  throw new Error('Timed out: ' + description);
}

async function testApp() {
  const profile = await testServer;
  const remotePage = () => webContents.getAllWebContents().find(contents =>
    contents.session === profile && contents.getURL() === MAX_URL && !contents.isLoading()
  );
  const page = await waitFor(remotePage, 'MAX page');
  const [window] = BrowserWindow.getAllWindows();
  const chrome = window.webContents;
  await waitFor(
    () => chrome.getURL() && chrome.executeJavaScript("window.whiteMax && document.querySelector('#connection-dot')?.dataset.phase === 'ready'"),
    'app chrome'
  );

  assert.equal(await page.executeJavaScript('typeof window.whiteMax'), 'undefined');
  assert.equal(await page.executeJavaScript('typeof require'), 'undefined');
  assert.equal(await page.executeJavaScript("navigator.permissions.query({name:'geolocation'}).then(permission => permission.state)"), 'denied');

  const transport = await page.executeJavaScript(
    "Promise.all([fetch('https://fu.oneme.ru/check'), fetch('https://outside.example/collect').catch(() => null)]).then(([service, tracker]) => [service.ok, tracker === null])"
  );
  assert.deepEqual(transport, [true, true]);
  assert(!seen.includes('https://outside.example/collect'));

  await page.executeJavaScript(
    "const frame = document.createElement('iframe');" +
    "window.addEventListener('message', event => {" +
    "  if (event.source === frame.contentWindow && event.origin === 'https://id.vk.ru') {" +
    '    window.captchaFixtureStatus = event.data;' +
    '  }' +
    '});' +
    'frame.src = ' + JSON.stringify(captchaPage) + ';' +
    'document.body.append(frame);'
  );
  const captchaStatus = await waitFor(
    () => page.executeJavaScript('window.captchaFixtureStatus'),
    'embedded VK CAPTCHA page, redirect, script and request'
  );
  assert.equal(captchaStatus, 'fixture-widget-loaded');

  page.debugger.attach('1.3');
  try {
    const { root } = await page.debugger.sendCommand('DOM.getDocument');
    const { nodeId } = await page.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
    await page.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [documentPath, photoPath] });
  } finally {
    page.debugger.detach();
  }
  const selected = await page.executeJavaScript(
    "Promise.all(Array.from(document.querySelector('#file').files, async file => [file.name, file.size, file.type]))"
  );
  assert.deepEqual(selected, [
    ['document.txt', Buffer.byteLength(documentContents), 'text/plain'],
    ['icon.png', readFileSync(photoPath).length, 'image/png']
  ]);

  const uploaded = await page.executeJavaScript(
    "fetch('https://fu.oneme.ru/upload', {method:'POST', body:document.querySelector('#file').files[0]}).then(response => response.ok)"
  );
  assert.equal(uploaded, true);
  assert.deepEqual(attachments, [documentContents]);

  await page.executeJavaScript("localStorage.setItem('app-test-session', 'present')");
  await chrome.executeJavaScript("document.querySelector('#privacy-toggle').click()");
  await waitFor(
    () => chrome.executeJavaScript("!document.querySelector('#privacy').hidden && Number(document.querySelector('#blocked-count').textContent) > 0"),
    'privacy panel and blocked request count'
  );
  const previousId = page.id;
  dialog.showMessageBox = async () => ({ response: 1 });
  await chrome.executeJavaScript("document.querySelector('#clear').click()");
  const freshPage = await waitFor(() => {
    const contents = remotePage();
    return contents && contents.id !== previousId && contents;
  }, 'new page after session reset');
  assert.equal(await freshPage.executeJavaScript("localStorage.getItem('app-test-session')"), null);
}

const deadline = setTimeout(() => {
  console.error('WhiteMaxMac smoke test timed out');
  app.exit(1);
}, 35000);

app.once('quit', () => {
  clearTimeout(deadline);
  rmSync(testDirectory, { recursive: true, force: true });
});

testApp().then(() => {
  console.log('WhiteMaxMac smoke test passed');
  app.exit(0);
}, error => {
  console.error(error);
  app.exit(1);
});
