'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, WebContentsView } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  MAX_URL, MAX_ORIGIN, isMaxPage, isAllowedFrameNavigation, isAllowedRequest, externalLink
} = require('./privacy.cjs');

const SHELL_PAGE = path.join(__dirname, 'shell', 'index.html');
const SHELL_URL = pathToFileURL(SHELL_PAGE).href;
const TOOLBAR_HEIGHT = 64;
const POLICY_URL = 'https://legal.max.ru/pp';
const MAC = process.platform === 'darwin';
const SAFE_WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  webSecurity: true,
  spellcheck: false,
  devTools: false
};

app.setName('WhiteMaxMac');
app.commandLine.appendSwitch('disable-background-networking');

let window;
let quitting = false;

class MessengerWindow {
  constructor() {
    this.state = { phase: 'loading', privacy: false, blocked: 0, error: '', mac: MAC };
    this.view = null;
    this.filterUpdate = null;
    this.confirming = false;
    this.profile = session.fromPartition('persist:whitemax-max', { cache: false });

    this.browser = new BrowserWindow({
      width: 1160,
      height: 820,
      minWidth: 740,
      minHeight: 520,
      show: false,
      title: 'WhiteMaxMac',
      titleBarStyle: MAC ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 19, y: 22 },
      backgroundColor: '#102022',
      webPreferences: {
        ...SAFE_WEB_PREFERENCES,
        preload: path.join(__dirname, 'shell', 'preload.cjs')
      }
    });

    this.configureProfile();
    const chrome = this.browser.webContents;
    chrome.setWindowOpenHandler(() => ({ action: 'deny' }));
    chrome.on('will-frame-navigate', event => event.preventDefault());
    chrome.on('will-redirect', event => event.preventDefault());
    chrome.on('did-finish-load', () => this.sendState());
    this.browser.once('ready-to-show', () => this.show());
    this.browser.on('resize', () => this.layout());
    this.browser.on('close', event => {
      if (MAC && !quitting) {
        event.preventDefault();
        this.browser.hide();
        return;
      }
      if (this.state.phase === 'clearing') event.preventDefault();
    });
    this.browser.on('closed', () => {
      clearTimeout(this.filterUpdate);
      void this.closePage();
      window = null;
    });
    void this.browser.loadFile(SHELL_PAGE);
    this.openMax();
  }

  configureProfile() {
    this.profile.webRequest.onBeforeRequest(({ url, resourceType, initiatorOrigin, frame }, done) => {
      const allowed = this.state.phase !== 'clearing' &&
        isAllowedRequest(url, resourceType, { initiatorOrigin, frameUrl: frame?.url });
      done({ cancel: !allowed });
      if (!allowed && this.state.phase !== 'clearing') {
        this.state.blocked += 1;
        if (this.filterUpdate === null) {
          this.filterUpdate = setTimeout(() => {
            this.filterUpdate = null;
            this.sendState();
          }, 250);
        }
      }
    });

    const permits = (origin, permission) => isMaxPage(origin) &&
      ['fullscreen', 'clipboard-sanitized-write'].includes(permission);

    this.profile.setPermissionCheckHandler((_contents, permission, origin, details) =>
      isMaxPage(details?.embeddingOrigin || origin) && permits(origin, permission)
    );
    this.profile.setPermissionRequestHandler((contents, permission, done, details) => {
      const url = details?.requestingUrl || details?.securityOrigin || contents?.getURL();
      done(contents === this.view?.webContents && permits(url, permission));
    });
    this.profile.setDevicePermissionHandler(() => false);
    this.profile.setDisplayMediaRequestHandler((_request, done) => done({}));
    this.profile.setSpellCheckerEnabled(false);
    const browserAgent = this.profile.getUserAgent().replace(/ (?:WhiteMaxMac|Electron)\/\S+/gi, '');
    this.profile.setUserAgent(browserAgent);

    this.profile.on('will-download', this.onDownload = (event, item, sender) => {
      const initiator = item.getInitiatorOrigin();
      if (sender !== this.view?.webContents || (initiator && initiator !== MAX_ORIGIN) ||
          !isAllowedRequest(item.getURL(), 'other')) {
        event.preventDefault();
        return;
      }
      item.setSaveDialogOptions({ title: 'Сохранить вложение MAX' });
    });
    this.browser.once('closed', () => {
      this.profile.removeListener('will-download', this.onDownload);
    });
  }

  createPage() {
    const page = new WebContentsView({
      webPreferences: {
        ...SAFE_WEB_PREFERENCES,
        session: this.profile,
        navigateOnDragDrop: false
      }
    });
    const contents = page.webContents;
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    contents.setWindowOpenHandler(({ url, postBody }) => {
      if (this.view === page && !this.state.privacy && this.state.phase === 'ready' && !postBody) {
        if (isMaxPage(url)) this.openMax(url);
        else void this.openExternal(url);
      }
      return { action: 'deny' };
    });

    contents.on('will-frame-navigate', event => {
      if (isAllowedFrameNavigation(event.url, event.isMainFrame)) return;
      event.preventDefault();
      if (event.isMainFrame && this.state.phase === 'ready' && !this.state.privacy) {
        void this.openExternal(event.url);
      }
    });
    contents.on('will-redirect', event => {
      if (!isAllowedFrameNavigation(event.url, event.isMainFrame)) event.preventDefault();
    });
    contents.on('did-start-navigation', event => {
      if (this.view === page && event.isMainFrame && !event.isSameDocument) this.setPhase('loading');
    });
    contents.on('did-finish-load', () => {
      if (this.view === page && isMaxPage(contents.getURL())) this.setPhase('ready');
    });
    contents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (this.view === page && mainFrame && code !== -3) this.setPhase('unavailable');
    });
    contents.on('render-process-gone', () => {
      if (this.view === page) this.setPhase('unavailable', 'Веб-клиент завершил работу. Откройте MAX снова.');
    });

    page.setVisible(false);
    this.browser.contentView.addChildView(page);
    this.view = page;
    this.layout();
  }

  show() {
    this.browser.show();
    if (this.state.phase === 'ready' && !this.state.privacy) this.view.webContents.focus();
  }

  layout() {
    if (!this.view || this.browser.isDestroyed()) return;
    const [width, height] = this.browser.getContentSize();
    this.view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) });
    this.view.setVisible(this.state.phase === 'ready' && !this.state.privacy);
  }

  sendState() {
    if (!this.browser.isDestroyed()) this.browser.webContents.send('whitemax:state', this.state);
  }

  setPhase(phase, error = '') {
    Object.assign(this.state, { phase, error });
    this.layout();
    this.sendState();
  }

  showPrivacy(visible) {
    this.state.privacy = visible;
    this.layout();
    this.sendState();
    if (visible) this.browser.webContents.focus();
    else if (this.state.phase === 'ready') this.view.webContents.focus();
  }

  openMax(url = MAX_URL) {
    if (!isMaxPage(url) || this.state.phase === 'clearing') return;
    if (this.view?.webContents.isCrashed()) void this.closePage();
    if (!this.view) this.createPage();

    const page = this.view;
    this.setPhase('loading');
    void page.webContents.loadURL(url).catch(error => {
      if (this.view === page && this.state.phase === 'loading' && error.code !== 'ERR_ABORTED') {
        this.setPhase('unavailable');
      }
    });
  }

  reload() {
    const url = this.view?.webContents.getURL();
    this.openMax(isMaxPage(url) ? url : MAX_URL);
  }

  closePage() {
    const page = this.view;
    this.view = null;
    if (!page || page.webContents.isDestroyed()) return Promise.resolve();
    if (!this.browser.isDestroyed()) this.browser.contentView.removeChildView(page);
    return new Promise(resolve => {
      page.webContents.once('destroyed', resolve);
      page.webContents.close();
    });
  }

  async clearSession() {
    if (this.confirming || this.state.phase === 'clearing') return;
    this.confirming = true;
    try {
      const { response } = await dialog.showMessageBox(this.browser, {
        type: 'warning',
        message: 'Очистить локальный сеанс MAX?',
        detail: 'История чатов в MAX сохранится. Чтобы продолжить, понадобится снова войти в аккаунт.',
        buttons: ['Отмена', 'Очистить'],
        defaultId: 0,
        cancelId: 0
      });
      if (response !== 1 || this.browser.isDestroyed()) return;
      this.setPhase('clearing');
      await this.closePage();
      await this.profile.clearData();
      this.state.blocked = 0;
      this.state.privacy = false;
      this.setPhase('loading');
      this.openMax();
    } catch {
      this.setPhase('unavailable', 'Не удалось очистить локальные данные. Попробуйте ещё раз.');
    } finally {
      this.confirming = false;
    }
  }

  async openExternal(value) {
    const url = externalLink(value);
    if (!url || this.confirming || this.state.phase === 'clearing' || !this.browser.isVisible()) return;
    this.confirming = true;
    try {
      const { response } = await dialog.showMessageBox(this.browser, {
        type: 'question',
        message: 'Открыть ссылку в браузере?',
        detail: url.hostname,
        buttons: ['Отмена', 'Открыть'],
        defaultId: 1,
        cancelId: 0
      });
      if (response === 1 && !this.browser.isDestroyed()) await shell.openExternal(url.href);
    } catch {
      if (!this.browser.isDestroyed()) dialog.showErrorBox('Ссылка не открылась', 'Проверьте настройки браузера.');
    } finally {
      this.confirming = false;
    }
  }
}

function buildMenu() {
  const protection = {
    label: 'Защита',
    accelerator: 'CmdOrCtrl+,',
    click: () => window?.showPrivacy(!window.state.privacy)
  };
  const view = {
    label: 'Вид',
    submenu: [
      { label: 'Обновить MAX', accelerator: 'CmdOrCtrl+R', click: () => window?.reload() },
      ...(!MAC ? [protection] : []),
      { type: 'separator' },
      { role: 'togglefullscreen' }
    ]
  };
  const template = [
    { role: 'editMenu', label: 'Правка' },
    view,
    { role: 'windowMenu', label: 'Окно' }
  ];
  if (MAC) {
    template.unshift({
      label: 'WhiteMaxMac',
      submenu: [
        { role: 'about', label: 'О WhiteMaxMac' },
        { type: 'separator' },
        protection,
        { label: 'Очистить локальный сеанс…', click: () => void window?.clearSession() },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Выйти из WhiteMaxMac' }
      ]
    });
  }
  return Menu.buildFromTemplate(template);
}

function showApp() {
  if (window) window.show();
  else window = new MessengerWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showApp);
  app.on('activate', showApp);
  app.on('before-quit', event => {
    if (window?.state.phase === 'clearing') event.preventDefault();
    else quitting = true;
  });
  app.on('window-all-closed', () => {
    if (!MAC) app.quit();
  });

  ipcMain.on('whitemax:action', (event, action) => {
    if (!window || event.sender !== window.browser.webContents ||
        event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== SHELL_URL) {
      return;
    }
    if (action === 'state') window.sendState();
    if (action === 'privacy') window.showPrivacy(!window.state.privacy);
    if (action === 'reload') {
      window.showPrivacy(false);
      window.reload();
    }
    if (action === 'clear') void window.clearSession();
    if (action === 'policy') void window.openExternal(POLICY_URL);
  });

  app.whenReady().then(() => {
    app.setAboutPanelOptions({ applicationName: 'WhiteMaxMac', applicationVersion: app.getVersion() });
    Menu.setApplicationMenu(buildMenu());
    showApp();
  });
}
