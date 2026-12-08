'use strict';

const MAX_ORIGIN = 'https://web.max.ru';
const MAX_URL = MAX_ORIGIN + '/';
const MAX_DOMAINS = ['max.ru', 'oneme.ru'];
const MEDIA_DOMAINS = ['okcdn.ru', 'userapi.com', 'vkuser.net', 'vkuseraudio.net', 'vkuservideo.net'];
const EXTERNAL_TRACKERS = ['appmetrica.yandex.net', 'mc.yandex.ru', 'top.mail.ru', 'trk.mail.ru'];
const TRACKER_LABEL = /^(ads?|analytics|beacon|metrika|metrics|pixel|sentry|stats|telemetry|track|tracking|trk)(?:-|$)/i;
const TRACKING_PATH = /^\/(?:api\/)?(?:analytics|telemetry|beacon|tracking|metrics)(?:\/|$)/i;
const MEDIA_TYPES = new Set(['image', 'font', 'media', 'xhr', 'other']);
const PHOTO_COMPRESSOR = '/npm/browser-image-compression@2.0.2/dist/browser-image-compression.js';

function parseURL(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isWithin(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

function isTracker(url) {
  const host = url.hostname.replace(/\.$/, '');
  return EXTERNAL_TRACKERS.some(domain => isWithin(host, domain)) ||
    host.split('.').some(label => TRACKER_LABEL.test(label));
}

function isMaxPage(value) {
  const url = parseURL(value);
  return url?.protocol === 'https:' && url.origin === MAX_ORIGIN && !url.username && !url.password;
}

function isAllowedRequest(value, resourceType) {
  const url = parseURL(value);
  if (!url || resourceType === 'ping') return false;

  // MAX uses object URLs for selected files, previews and downloads.
  if (url.protocol === 'blob:') {
    return resourceType !== 'mainFrame' && isMaxPage(url.origin);
  }
  if (url.protocol === 'data:' || url.protocol === 'about:') {
    return resourceType !== 'mainFrame';
  }

  if (url.port || url.username || url.password || isTracker(url)) return false;
  if (resourceType === 'mainFrame') return isMaxPage(value) && !TRACKING_PATH.test(url.pathname);

  const isService = MAX_DOMAINS.some(domain => isWithin(url.hostname, domain));
  if (url.protocol === 'wss:') return isService && !TRACKING_PATH.test(url.pathname);
  if (url.protocol !== 'https:') return false;
  if (isService) return !TRACKING_PATH.test(url.pathname);
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname === PHOTO_COMPRESSOR) return true;

  return MEDIA_TYPES.has(resourceType) && MEDIA_DOMAINS.some(domain => isWithin(url.hostname, domain));
}

function externalLink(value) {
  const url = parseURL(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || isTracker(url)) {
    return null;
  }
  return url;
}

module.exports = { MAX_URL, MAX_ORIGIN, isMaxPage, isAllowedRequest, externalLink };
