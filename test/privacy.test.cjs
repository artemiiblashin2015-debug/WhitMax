'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MAX_ORIGIN, isAllowedRequest, isAllowedFrameNavigation, isMaxPage, externalLink
} = require('../src/privacy.cjs');

const captchaFrame = 'https://id.vk.ru/not_robot_captcha?session=fixture';

test('keeps MAX sign-in, messaging and attachment transport available', () => {
  const requests = [
    ['https://web.max.ru/', 'mainFrame'],
    ['https://web.max.ru/_app/immutable/entry/app.js', 'script'],
    ['wss://api.oneme.ru/websocket', 'webSocket'],
    ['wss://ws-api.oneme.ru/websocket', 'webSocket'],
    ['https://fu.oneme.ru/upload?token=example', 'xhr'],
    ['https://iu.oneme.ru/upload', 'xhr'],
    ['https://st.max.ru/avatar.webp', 'image'],
    ['https://omub.okcdn.ru/upload', 'xhr'],
    ['https://maxvd123.okcdn.ru/video.mp4', 'media'],
    ['blob:https://web.max.ru/file', 'other'],
    ['https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.js', 'script']
  ];
  for (const [url, type] of requests) assert.equal(isAllowedRequest(url, type), true, url);
});

test('blocks trackers, beacons, lookalike hosts and unexpected transports', () => {
  const requests = [
    ['https://analytics.max.ru/collect', 'xhr'],
    ['https://api.oneme.ru/telemetry/report', 'xhr'],
    ['https://web.max.ru/api/metrics', 'xhr'],
    ['https://web.max.ru/', 'ping'],
    ['https://trk.mail.ru/c/example', 'xhr'],
    ['https://a.top.mail.ru/counter', 'image'],
    ['https://web.max.ru.evil.example/a', 'script'],
    ['https://web.max.ru@evil.example/', 'mainFrame'],
    ['https://evil.example@web.max.ru/', 'mainFrame'],
    ['https://web.max.ru:8443/', 'mainFrame'],
    ['wss://evil.example/socket', 'webSocket'],
    ['https://cdn.jsdelivr.net/npm/unrelated/script.js', 'script'],
    ['https://cdn.okcdn.ru/script.js', 'script'],
    ['http://web.max.ru/', 'mainFrame'],
    ['https://max.ru/', 'mainFrame'],
    ['blob:https://web.max.ru/file', 'mainFrame'],
    ['blob:https://evil.example/file', 'other'],
    ['data:text/html,<p>new document</p>', 'mainFrame'],
    ['file:///Users/example/private.txt', 'xhr']
  ];
  for (const [url, type] of requests) assert.equal(isAllowedRequest(url, type), false, url);
});

test('accepts only the official HTTPS origin as a MAX document', () => {
  assert.equal(isMaxPage('https://web.max.ru/123'), true);
  assert.equal(isMaxPage('https://evil.example@web.max.ru/'), false);
  assert.equal(isMaxPage('blob:https://web.max.ru/id'), false);
  assert.equal(isMaxPage('http://web.max.ru/'), false);
  assert.equal(isMaxPage('https://web.max.ru.evil.example/'), false);
});

test('allows the VK CAPTCHA document as a frame requested by MAX', () => {
  const fromMax = { initiatorOrigin: MAX_ORIGIN };
  assert.equal(isAllowedFrameNavigation(captchaFrame, false), true);
  assert.equal(isAllowedFrameNavigation(captchaFrame, true), false);
  assert.equal(isAllowedRequest(captchaFrame, 'subFrame', fromMax), true);
  assert.equal(isAllowedRequest(captchaFrame, 'mainFrame', fromMax), false);
  assert.equal(isAllowedRequest(captchaFrame, 'subFrame', { initiatorOrigin: 'https://example.org' }), false);
  for (const url of [
    'https://id.vk.ru/not_robot_captcha_example',
    'https://id.vk.ru/',
    'https://id.vk.ru.example.org/not_robot_captcha',
    'http://id.vk.ru/not_robot_captcha',
    'https://id.vk.ru:444/not_robot_captcha'
  ]) {
    assert.equal(isAllowedFrameNavigation(url, false), false, url);
    assert.equal(isAllowedRequest(url, 'subFrame', fromMax), false, url);
  }
});

test('allows VK widget resources from the verification frame and keeps tracking blocked', () => {
  const script = 'https://st.vk.com/verification/widget.js';
  assert.equal(isAllowedRequest(script, 'script', { frameUrl: captchaFrame }), true);
  assert.equal(isAllowedRequest(script, 'script', { frameUrl: MAX_ORIGIN }), false);
  assert.equal(isAllowedRequest(script, 'script', { frameUrl: 'https://id.vk.ru/' }), false);
  assert.equal(isAllowedRequest('https://id.vk.ru/verification', 'xhr', { frameUrl: captchaFrame }), true);
  assert.equal(isAllowedRequest('https://id.vk.ru/verification', 'ping', { frameUrl: captchaFrame }), false);
  assert.equal(isAllowedRequest('https://id.vk.ru/analytics/collect', 'xhr', { frameUrl: captchaFrame }), false);
  assert.equal(isAllowedRequest('https://api.vk.com/method/stats.trackEvents', 'xhr', { frameUrl: captchaFrame }), false);
  assert.equal(isAllowedRequest('https://example.org/verification', 'xhr', { frameUrl: captchaFrame }), false);
});

test('limits external handoff to web URLs without credentials or known trackers', () => {
  assert.equal(externalLink('https://help.max.ru/').hostname, 'help.max.ru');
  for (const url of [
    'file:///tmp/script',
    'javascript:open()',
    'max://profile/test',
    'https://user:secret@example.org/',
    'https://trk.mail.ru/c/example'
  ]) {
    assert.equal(externalLink(url), null, url);
  }
});
