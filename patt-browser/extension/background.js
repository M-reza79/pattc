/* Patt Browser — background service worker / event page.
 * Owns config storage, native-host communication, and browser proxy settings.
 * Shared parser/xray helpers are classic scripts loaded before this file.
 */
if (typeof importScripts === 'function' && (!globalThis.PattParser || !globalThis.PattXray)) {
  importScripts('lib/parser.js', 'lib/xray.js');
}

var HOST_NAME = 'com.patt.browser';
var DEFAULT_PORT = 10809;
var hasBrowserNs = typeof browser !== 'undefined' && browser && browser.runtime;
// Newer Chrome also exposes a promise-based "browser" namespace, so presence of
// "browser" is not enough to identify Firefox. getBrowserInfo only exists in Firefox.
var isFirefox = hasBrowserNs && typeof browser.runtime.getBrowserInfo === 'function';
var ext = hasBrowserNs ? browser : chrome;

var DEFAULTS = {
  configs: [],
  activeId: null,
  connected: false,
  activePort: null,
  connectedAt: null,
  delays: {},
  lastError: ''
};

var lockChain = Promise.resolve();

function withLock(fn) {
  var run = lockChain.then(fn, fn);
  lockChain = run.then(function () {}, function () {});
  return run;
}

function userError(message, code, log) {
  var err = new Error(message);
  if (code) err.code = code;
  if (log) err.log = log;
  return err;
}

function newId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  } catch (e) {}
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// ------------------------------------------------------------------ storage

function storageGet(keys) {
  return new Promise(function (resolve, reject) {
    try {
      if (hasBrowserNs && browser.storage) {
        browser.storage.local.get(keys).then(resolve, reject);
      } else {
        chrome.storage.local.get(keys, function (res) {
          var err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message)); else resolve(res || {});
        });
      }
    } catch (e) { reject(e); }
  });
}

function storageSet(obj) {
  return new Promise(function (resolve, reject) {
    try {
      if (hasBrowserNs && browser.storage) {
        browser.storage.local.set(obj).then(resolve, reject);
      } else {
        chrome.storage.local.set(obj, function () {
          var err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message)); else resolve();
        });
      }
    } catch (e) { reject(e); }
  });
}

function readStore() {
  return storageGet(Object.keys(DEFAULTS)).then(function (data) {
    var st = {};
    for (var k in DEFAULTS) st[k] = (data && data[k] !== undefined) ? data[k] : DEFAULTS[k];
    if (!Array.isArray(st.configs)) st.configs = [];
    if (!st.delays || typeof st.delays !== 'object') st.delays = {};
    return st;
  });
}

// ------------------------------------------------------------------ native host

function nativeSend(message) {
  return new Promise(function (resolve, reject) {
    function fail(err) {
      var text = err && err.message ? err.message : String(err);
      var e = new Error(text);
      if (/not found|forbidden|Access to the specified native messaging host/i.test(text)) e.code = 'HOST_NOT_FOUND';
      reject(e);
    }
    try {
      if (hasBrowserNs && browser.runtime.sendNativeMessage) {
        browser.runtime.sendNativeMessage(HOST_NAME, message).then(resolve, fail);
      } else {
        chrome.runtime.sendNativeMessage(HOST_NAME, message, function (res) {
          var err = chrome.runtime.lastError;
          if (err) fail(new Error(err.message)); else resolve(res);
        });
      }
    } catch (e) { fail(e); }
  });
}

// ------------------------------------------------------------------ proxy

function setProxyOn(port) {
  if (isFirefox && browser.proxy && browser.proxy.settings) {
    return browser.proxy.settings.set({
      value: {
        proxyType: 'manual',
        http: '127.0.0.1:' + port,
        ssl: '127.0.0.1:' + port,
        socks: '127.0.0.1:' + port,
        socksVersion: 5,
        passthrough: 'localhost, 127.0.0.1, [::1], <local>',
        proxyDNS: true,
        httpProxyAll: true
      },
      scope: 'regular'
    });
  }
  var value = {
    mode: 'fixed_servers',
    rules: {
      proxyForHttp: { scheme: 'http', host: '127.0.0.1', port: port },
      proxyForHttps: { scheme: 'http', host: '127.0.0.1', port: port },
      bypassList: ['localhost', '127.0.0.1', '[::1]', '<local>']
    }
  };
  return new Promise(function (resolve, reject) {
    try {
      chrome.proxy.settings.set({ value: value, scope: 'regular' }, function () {
        var err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message)); else resolve();
      });
    } catch (e) { reject(e); }
  });
}

function clearProxy() {
  if (isFirefox && browser.proxy && browser.proxy.settings) {
    if (typeof browser.proxy.settings.clear === 'function') {
      return browser.proxy.settings.clear({ scope: 'regular' }).catch(function () {
        return browser.proxy.settings.set({ value: { proxyType: 'system' }, scope: 'regular' });
      });
    }
    return browser.proxy.settings.set({ value: { proxyType: 'system' }, scope: 'regular' });
  }
  return new Promise(function (resolve) {
    try {
      chrome.proxy.settings.clear({ scope: 'regular' }, function () {
        void chrome.runtime.lastError;
        resolve();
      });
    } catch (e) { resolve(); }
  });
}

function updateBadge(on) {
  try {
    var action = ext.action || ext.browserAction;
    if (!action) return;
    Promise.resolve(action.setBadgeText({ text: on ? 'ON' : '' })).catch(function () {});
    Promise.resolve(action.setBadgeBackgroundColor({ color: '#10b981' })).catch(function () {});
    if (typeof action.setTitle === 'function') {
      Promise.resolve(action.setTitle({ title: on ? 'پت کروم — متصل' : 'پت کروم — قطع' })).catch(function () {});
    }
  } catch (e) {}
}

// ------------------------------------------------------------------ state

function getState() {
  return readStore().then(function (st) {
    var nativeInfo = { available: false };
    var status = { running: false };
    return nativeSend({ type: 'ping' }).then(function (ping) {
      nativeInfo = {
        available: true,
        xrayFound: !!(ping && ping.xrayFound),
        version: (ping && ping.version) || '',
        dataDir: (ping && ping.dataDir) || '',
        hostDir: (ping && ping.hostDir) || ''
      };
      if (nativeInfo.xrayFound) {
        return nativeSend({ type: 'status' }).then(function (s) {
          if (s) status = s;
        }, function () {});
      }
    }, function (err) {
      nativeInfo = { available: false, code: err.code || 'HOST_ERROR', error: err.message };
    }).then(function () {
      var activePort = st.activePort;
      if (status && status.running && status.port) activePort = status.port;
      return {
        configs: st.configs,
        activeId: st.activeId,
        connected: !!st.connected,
        activePort: activePort,
        connectedAt: st.connectedAt || null,
        delays: st.delays || {},
        lastError: st.lastError || '',
        native: nativeInfo,
        running: !!(status && status.running),
        runningPort: status && status.running ? status.port : null
      };
    });
  });
}

function buildStartConfig(cfg) {
  var parsed = PattParser.parseLink(cfg.link);
  if (!parsed.ok) throw userError('لینک این کانفیگ معتبر نیست: ' + parsed.error);
  return PattXray.buildClientConfig(parsed.profile, { port: DEFAULT_PORT });
}

function startForConfig(cfg) {
  var config;
  try {
    config = buildStartConfig(cfg);
  } catch (e) {
    return Promise.reject(e);
  }
  return nativeSend({ type: 'start', config: config, port: DEFAULT_PORT, name: cfg.name }).then(function (res) {
    if (!res || !res.ok) {
      var e = userError((res && res.error) || 'Xray نتوانست کانفیگ را اجرا کند', (res && res.code) || 'XRAY_START', res && res.log);
      throw e;
    }
    return res;
  });
}

function stopNativeQuietly() {
  return nativeSend({ type: 'stop' }).catch(function () {});
}

// ------------------------------------------------------------------ operations

function connect(cfgId) {
  return withLock(function () {
    return readStore().then(function (st) {
      var id = cfgId || st.activeId;
      var cfg = st.configs.filter(function (c) { return c.id === id; })[0];
      if (!cfg) throw userError('اول یک کانفیگ اضافه و انتخاب کن', 'NO_CONFIG');
      return startForConfig(cfg).then(function (res) {
        return setProxyOn(res.port).then(function () {
          return storageSet({
            activeId: cfg.id,
            connected: true,
            activePort: res.port,
            connectedAt: Date.now(),
            lastError: ''
          });
        }, function (proxyErr) {
          return stopNativeQuietly().then(function () {
            throw userError('تنظیم پروکسی مرورگر ناموفق بود: ' + proxyErr.message, 'PROXY_ERROR');
          });
        });
      }).then(function () {
        return updateBadge(true);
      }).then(getState);
    });
  });
}

function disconnect() {
  return withLock(function () {
    return clearProxy().catch(function () {}).then(function () {
      return stopNativeQuietly();
    }).then(function () {
      return storageSet({ connected: false, activePort: null, connectedAt: null, lastError: '' });
    }).then(function () {
      return updateBadge(false);
    }).then(getState);
  });
}

function setActive(cfgId) {
  return withLock(function () {
    return readStore().then(function (st) {
      var cfg = st.configs.filter(function (c) { return c.id === cfgId; })[0];
      if (!cfg) throw userError('کانفیگ پیدا نشد', 'NOT_FOUND');
      if (!st.connected || st.activeId === cfgId) {
        return storageSet({ activeId: cfgId }).then(getState);
      }

      var prevCfg = st.configs.filter(function (c) { return c.id === st.activeId; })[0];
      return startForConfig(cfg).then(function (res) {
        return setProxyOn(res.port).then(function () {
          return storageSet({ activeId: cfgId, activePort: res.port, connected: true, lastError: '' });
        });
      }).then(function () {
        return updateBadge(true);
      }).then(getState, function (err) {
        // Could not switch: try to bring the previous config back.
        var restore;
        if (prevCfg) {
          restore = startForConfig(prevCfg).then(function (r2) {
            return setProxyOn(r2.port).then(function () {
              return storageSet({ activePort: r2.port, connected: true });
            });
          }).catch(function () {
            return clearProxy().catch(function () {}).then(function () {
              return stopNativeQuietly();
            }).then(function () {
              return storageSet({ connected: false, activePort: null, connectedAt: null });
            }).then(function () { return updateBadge(false); });
          });
        } else {
          restore = clearProxy().catch(function () {}).then(function () {
            return storageSet({ connected: false, activePort: null, connectedAt: null });
          }).then(function () { return updateBadge(false); });
        }
        return restore.then(function () { throw err; });
      });
    });
  });
}

function addConfigs(text) {
  var results = PattParser.parseLinks(text);
  var errors = [];
  var added = [];
  var skipped = 0;

  return withLock(function () {
    return readStore().then(function (st) {
      var configs = st.configs.slice();
      var seen = {};
      configs.forEach(function (c) { seen[c.link] = true; });

      results.forEach(function (r) {
        if (!r.ok) {
          errors.push({ line: r.line, error: r.error, raw: r.raw });
          return;
        }
        var link = r.profile.rawLink || r.raw;
        if (seen[link]) { skipped++; return; }
        seen[link] = true;
        var p = r.profile;
        var item = {
          id: newId(),
          link: link,
          name: p.name || (p.address + ':' + p.port),
          type: p.type,
          address: p.address,
          port: p.port,
          addedAt: Date.now()
        };
        configs.push(item);
        added.push(item);
      });

      var activeId = st.activeId;
      if (!activeId && configs.length) activeId = configs[0].id;
      if (!added.length && !errors.length && skipped) {
        return {
          added: 0, skipped: skipped, errors: errors, state: null,
          note: 'همهٔ لینک‌ها از قبل در لیست بودند'
        };
      }
      return storageSet({ configs: configs, activeId: activeId }).then(function () {
        return getState().then(function (state) {
          return { added: added.length, skipped: skipped, errors: errors, state: state };
        });
      });
    });
  });
}

function deleteConfig(cfgId) {
  return withLock(function () {
    return readStore().then(function (st) {
      var wasActive = st.activeId === cfgId;
      var wasConnected = !!st.connected;
      var configs = st.configs.filter(function (c) { return c.id !== cfgId; });
      var delays = {};
      Object.keys(st.delays || {}).forEach(function (k) { if (k !== cfgId) delays[k] = st.delays[k]; });
      var activeId = st.activeId;
      if (wasActive) activeId = configs.length ? configs[0].id : null;

      function finish() {
        return getState();
      }

      return storageSet({ configs: configs, delays: delays, activeId: activeId }).then(function () {
        if (!(wasConnected && wasActive)) return finish();
        if (!activeId) {
          return clearProxy().catch(function () {}).then(function () {
            return stopNativeQuietly();
          }).then(function () {
            return storageSet({ connected: false, activePort: null, connectedAt: null });
          }).then(function () { return updateBadge(false); }).then(finish);
        }
        var next = configs.filter(function (c) { return c.id === activeId; })[0];
        return startForConfig(next).then(function (res) {
          return setProxyOn(res.port).then(function () {
            return storageSet({ connected: true, activePort: res.port });
          }).then(function () { return updateBadge(true); });
        }, function () {
          return clearProxy().catch(function () {}).then(function () {
            return stopNativeQuietly();
          }).then(function () {
            return storageSet({ connected: false, activePort: null, connectedAt: null });
          }).then(function () { return updateBadge(false); });
        }).then(finish);
      });
    });
  });
}

function testConfig(cfgId) {
  return withLock(function () {
    return readStore().then(function (st) {
      var cfg = st.configs.filter(function (c) { return c.id === cfgId; })[0];
      if (!cfg) throw userError('کانفیگ پیدا نشد', 'NOT_FOUND');
      var config;
      try {
        config = buildStartConfig(cfg);
      } catch (e) {
        return Promise.reject(e);
      }
      return nativeSend({ type: 'test', config: config }).then(function (res) {
        return res || { ok: false, error: 'پاسخی از هسته نرسید' };
      }, function (err) {
        return { ok: false, code: err.code || 'HOST_ERROR', error: err.message };
      }).then(function (res) {
        return readStore().then(function (fresh) {
          var delays = {};
          Object.keys(fresh.delays || {}).forEach(function (k) { delays[k] = fresh.delays[k]; });
          delays[cfgId] = res && res.ok
            ? { delay: res.delay, at: Date.now(), error: null }
            : { delay: null, at: Date.now(), error: (res && res.error) || 'خطای تست' };
          return storageSet({ delays: delays }).then(function () {
            return getState().then(function (state) {
              return {
                ok: !!(res && res.ok),
                delay: res && res.delay,
                error: res && res.error,
                code: res && res.code,
                log: res && res.log,
                state: state
              };
            });
          });
        });
      });
    });
  });
}

function reconcile() {
  return withLock(function () {
    return readStore().then(function (st) {
      if (!st.connected) {
        return clearProxy().catch(function () {}).then(function () {
          return updateBadge(false);
        });
      }
      var cfg = st.configs.filter(function (c) { return c.id === st.activeId; })[0];
      if (!cfg) {
        return clearProxy().catch(function () {}).then(function () {
          return storageSet({ connected: false, activePort: null, connectedAt: null });
        }).then(function () { return updateBadge(false); });
      }
      return nativeSend({ type: 'status' }).then(function (status) {
        if (status && status.running && status.port) {
          return { port: status.port };
        }
        return startForConfig(cfg);
      }).then(function (res) {
        return setProxyOn(res.port).then(function () {
          return storageSet({
            connected: true,
            activePort: res.port,
            connectedAt: st.connectedAt || Date.now(),
            lastError: ''
          });
        });
      }).then(function () {
        return updateBadge(true);
      }, function (err) {
        return clearProxy().catch(function () {}).then(function () {
          return storageSet({
            connected: false,
            activePort: null,
            connectedAt: null,
            lastError: (err && err.message) || 'خطا'
          });
        }).then(function () { return updateBadge(false); });
      });
    });
  });
}

// ------------------------------------------------------------------ messaging

function dispatch(msg) {
  var action = msg && msg.action;
  switch (action) {
    case 'state': return getState();
    case 'connect': return connect(msg.id);
    case 'disconnect': return disconnect();
    case 'setActive': return setActive(msg.id);
    case 'add': return addConfigs(msg.text || '');
    case 'delete': return deleteConfig(msg.id);
    case 'test': return testConfig(msg.id);
    default: return Promise.reject(userError('دستور ناشناخته: ' + action, 'UNKNOWN_ACTION'));
  }
}

if (ext && ext.runtime && ext.runtime.onMessage) {
  ext.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    dispatch(msg).then(function (result) {
      sendResponse({ ok: true, result: result });
    }, function (err) {
      sendResponse({
        ok: false,
        error: (err && err.message) || 'خطای نامشخص',
        code: (err && err.code) || 'ERROR',
        log: (err && err.log) || '',
        result: err && err.result
      });
    });
    return true;
  });
}

if (ext && ext.runtime && ext.runtime.onStartup) {
  ext.runtime.onStartup.addListener(function () { reconcile().catch(function () {}); });
}
if (ext && ext.runtime && ext.runtime.onInstalled) {
  ext.runtime.onInstalled.addListener(function () { reconcile().catch(function () {}); });
}
