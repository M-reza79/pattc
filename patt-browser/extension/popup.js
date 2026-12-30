/* Patt Browser — popup UI controller. */
(function () {
  'use strict';

  var state = null;
  var busy = { global: false, testAll: false, id: null, kind: null, progress: null };
  var lastError = null;
  var confirmDeleteId = null;
  var confirmTimer = null;
  var toastTimer = null;
  var profileCache = Object.create(null);
  var els = {};

  var hasBrowserNs = typeof browser !== 'undefined' && browser && browser.runtime;

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function faDigits(value) {
    var map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
    return String(value == null ? '' : value).replace(/[0-9]/g, function (d) { return map[Number(d)]; });
  }

  function icon(name) {
    return '<svg class="ic" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function formatDuration(ms) {
    if (!ms || ms < 0) ms = 0;
    var total = Math.floor(ms / 1000);
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var parts = h > 0 ? [h, m, s] : [m, s];
    return faDigits(parts.map(function (n) { return (n < 10 ? '0' : '') + n; }).join(':'));
  }

  function send(action, payload) {
    return new Promise(function (resolve, reject) {
      var msg = Object.assign({ action: action }, payload || {});
      function handle(res) {
        if (res && res.ok) { resolve(res.result); return; }
        var err = new Error((res && res.error) || 'خطای نامشخص');
        err.code = res && res.code;
        err.log = res && res.log;
        reject(err);
      }
      try {
        if (hasBrowserNs && browser.runtime.sendMessage) {
          browser.runtime.sendMessage(msg).then(handle, reject);
        } else {
          chrome.runtime.sendMessage(msg, function (res) {
            var e = chrome.runtime.lastError;
            if (e) reject(new Error(e.message)); else handle(res);
          });
        }
      } catch (e) { reject(e); }
    });
  }

  function friendlyError(err) {
    var code = err && err.code;
    if (code === 'HOST_NOT_FOUND') {
      return 'برنامهٔ واسط (Native Host) نصب یا ثبت نشده. فایل install.bat را اجرا کن و مرورگر را دوباره باز کن.';
    }
    if (code === 'XRAY_NOT_FOUND') {
      return 'فایل xray.exe پیدا نشد. install.bat را دوباره اجرا کن.';
    }
    if (code === 'NO_CONFIG') {
      return 'اول یک کانفیگ اضافه و انتخاب کن.';
    }
    if (code === 'XRAY_CONFIG') {
      return 'Xray کانفیگ ساخته‌شده را نپذیرفت. جزئیات خطا را ببین.';
    }
    var msg = (err && err.message) || 'خطای نامشخص';
    return msg.replace(/\s+/g, ' ').slice(0, 220);
  }

  // ------------------------------------------------------------------ toast / modal

  function showToast(text, kind) {
    clearTimeout(toastTimer);
    els.toast.textContent = text;
    els.toast.className = 'toast show' + (kind ? ' ' + kind : '');
    toastTimer = setTimeout(function () { els.toast.className = 'toast'; }, 3200);
  }

  function showOverlay(node, focusSelector) {
    node.classList.remove('hidden');
    setTimeout(function () {
      try {
        var target = focusSelector ? node.querySelector(focusSelector) : node.querySelector('.sheet');
        if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        if (target) target.focus();
      } catch (e) {}
    }, 40);
  }

  function hideOverlay(node) {
    node.classList.add('hidden');
  }

  function resetConfirmDelete() {
    if (confirmDeleteId) {
      confirmDeleteId = null;
      clearTimeout(confirmTimer);
    }
  }

  // ------------------------------------------------------------------ helpers

  function activeConfig() {
    if (!state) return null;
    return state.configs.filter(function (c) { return c.id === state.activeId; })[0] || null;
  }

  function profileInfo(cfg) {
    if (profileCache[cfg.id] && profileCache[cfg.id].link === cfg.link) return profileCache[cfg.id];
    var info = { proto: '', net: '', sec: '', link: cfg.link };
    try {
      var r = PattParser.parseLink(cfg.link);
      if (r.ok) {
        info.proto = PattParser.labelForType(r.profile.type);
        var netMap = { raw: 'TCP', ws: 'WS', grpc: 'gRPC', httpupgrade: 'HTTPUpgrade', xhttp: 'xHTTP' };
        info.net = netMap[r.profile.network || 'raw'] || (r.profile.network || '');
        if (r.profile.security === 'tls') info.sec = 'TLS';
        else if (r.profile.security === 'reality') info.sec = 'Reality';
      }
    } catch (e) {}
    if (!info.proto) info.proto = PattParser.labelForType(cfg.type);
    profileCache[cfg.id] = info;
    return info;
  }

  function refreshStateQuietly() {
    return send('state').then(function (s) {
      state = s;
      render();
    }, function () {});
  }

  function handleActionError(err) {
    lastError = {
      message: friendlyError(err),
      log: (err && (err.log || err.message)) || ''
    };
    if (err && (err.code === 'HOST_NOT_FOUND' || err.code === 'XRAY_NOT_FOUND')) {
      return refreshStateQuietly();
    }
    return Promise.resolve();
  }

  // ------------------------------------------------------------------ rendering

  function render() {
    if (!state) return;
    renderBanners();
    renderHero();
    renderList();
    renderListHead();
    renderFooter();
    tickTimer();
  }

  function renderBanners() {
    var html = '';
    var n = state.native || { available: false };
    if (!n.available) {
      html += '<div class="banner warn">' + icon('alert') +
        '<div class="banner-body"><strong>هستهٔ محلی هنوز نصب نشده</strong>' +
        '<span>برای استفاده، فایل install.bat را از پوشهٔ dist اجرا کن و مرورگر را دوباره باز کن.</span></div>' +
        '<button class="btn ghost small" type="button" data-banner="help">راهنما</button></div>';
    } else if (!n.xrayFound) {
      html += '<div class="banner danger">' + icon('alert') +
        '<div class="banner-body"><strong>فایل xray.exe پیدا نشد</strong>' +
        '<span>install.bat را دوباره اجرا کن تا هسته کنار برنامهٔ واسط نصب شود.</span></div>' +
        '<button class="btn ghost small" type="button" data-banner="help">راهنما</button></div>';
    } else if (state.connected && !state.running) {
      html += '<div class="banner warn">' + icon('alert') +
        '<div class="banner-body"><strong>هستهٔ Xray متوقف شده است</strong>' +
        '<span>اتصال را دوباره برقرار کن تا پروکسی مرورگر فعال شود.</span></div>' +
        '<button class="btn ghost small" type="button" data-banner="reconnect">اتصال مجدد</button></div>';
    }
    if (lastError) {
      html += '<div class="banner danger">' + icon('alert') +
        '<div class="banner-body"><strong>عملیات ناموفق بود</strong><span>' + esc(lastError.message) + '</span>' +
        (lastError.log ? '<details><summary>جزئیات خطا</summary><pre>' + esc(lastError.log) + '</pre></details>' : '') +
        '</div><button class="icon-btn" type="button" data-banner="dismiss" aria-label="بستن پیام خطا">' + icon('x') + '</button></div>';
    }
    els.banners.innerHTML = html;
  }

  function renderHero() {
    var cfg = activeConfig();
    if (!cfg) {
      var hasConfigs = state.configs.length > 0;
      els.hero.innerHTML =
        '<div class="hero-top"><span class="hero-status"><i class="status-dot"></i> کانفیگی انتخاب نشده</span></div>' +
        '<div class="hero-name">' + (hasConfigs ? 'یک کانفیگ انتخاب کن' : 'آماده برای شروع') + '</div>' +
        '<div class="hero-empty">' + (hasConfigs ? 'از لیست پایین یکی از کانفیگ‌ها را انتخاب کن.' : 'لینک کانفیگت را اضافه کن تا اینجا نمایش داده شود.') + '</div>' +
        '<div class="hero-actions"><button class="btn-connect" type="button" disabled>' + icon('power') + ' اتصال</button></div>';
      return;
    }

    var info = profileInfo(cfg);
    var meta = [info.net, info.sec].filter(Boolean).join(' · ');
    var isOn = !!state.connected;
    var switching = !!(busy.id && busy.kind === 'switch');
    var testingActive = !!(busy.id === cfg.id && busy.kind === 'test') || busy.testAll;
    var dotClass = '';
    var statusText = 'قطع';
    if (busy.global) {
      statusText = isOn ? 'در حال قطع…' : 'در حال اتصال…';
      dotClass = 'warn';
    } else if (switching) {
      statusText = 'در حال تغییر کانفیگ…';
      dotClass = 'warn';
    } else if (isOn && state.running) {
      statusText = 'متصل';
      dotClass = 'on';
    } else if (isOn) {
      statusText = 'هستهٔ Xray متوقف است';
      dotClass = 'warn';
    }

    var showTimer = isOn && state.running && state.connectedAt && !busy.global && !switching;
    var timerHtml = showTimer
      ? ' · <span class="timer" id="heroTimer">' + formatDuration(Date.now() - state.connectedAt) + '</span>'
      : '';

    var mainDisabled = busy.global || switching || busy.testAll;
    var mainInner;
    if (busy.global || switching) {
      mainInner = '<span class="spinner' + (isOn ? '' : ' dark') + '"></span><span>لطفاً صبر کن…</span>';
    } else if (isOn) {
      mainInner = icon('power') + '<span>قطع اتصال</span>';
    } else {
      mainInner = icon('power') + '<span>اتصال</span>';
    }

    var testDisabled = busy.global || busy.testAll || switching || testingActive;
    var testInner = testingActive ? '<span class="spinner" style="width:14px;height:14px"></span>' : icon('bolt');

    els.hero.innerHTML =
      '<div class="hero-top">' +
        '<span class="hero-status"><i class="status-dot ' + dotClass + '"></i> ' + esc(statusText) + timerHtml + '</span>' +
        '<span class="proto proto-' + esc(cfg.type) + '">' + esc(info.proto) + '</span>' +
        (meta ? '<span class="chip">' + esc(meta) + '</span>' : '') +
      '</div>' +
      '<div class="hero-name" dir="auto">' + esc(cfg.name) + '</div>' +
      '<div class="hero-addr" dir="ltr">' + esc(cfg.address) + ':' + esc(cfg.port) + '</div>' +
      '<div class="hero-actions">' +
        '<button class="btn-connect' + (isOn ? ' on' : '') + '" type="button" data-hero="toggle"' + (mainDisabled ? ' disabled' : '') + '>' + mainInner + '</button>' +
        '<button class="icon-btn hero-test" type="button" data-hero="test" title="تست تاخیر این کانفیگ" aria-label="تست تاخیر این کانفیگ"' + (testDisabled ? ' disabled' : '') + '>' + testInner + '</button>' +
      '</div>';
  }

  function renderListHead() {
    var btn = els.testAllBtn;
    if (busy.testAll && busy.progress) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" style="width:12px;height:12px"></span><span>تست ' + faDigits(busy.progress.cur) + '/' + faDigits(busy.progress.total) + '</span>';
    } else {
      btn.disabled = !state.configs.length || busy.global;
      btn.innerHTML = icon('bolt') + '<span>تست همه</span>';
    }
  }

  function renderList() {
    var scrollTop = els.listScroll.scrollTop;
    var configs = state.configs;
    els.cfgCount.textContent = faDigits(configs.length);

    if (!configs.length) {
      els.emptyState.classList.remove('hidden');
      els.configList.innerHTML = '';
      els.listScroll.scrollTop = 0;
      return;
    }
    els.emptyState.classList.add('hidden');

    var html = '';
    configs.forEach(function (cfg) {
      var isActive = cfg.id === state.activeId;
      var info = profileInfo(cfg);
      var dInfo = state.delays && state.delays[cfg.id];
      var delayHtml = '';
      if (dInfo && dInfo.delay != null) {
        var cls = dInfo.delay < 350 ? 'delay-good' : (dInfo.delay < 900 ? 'delay-mid' : 'delay-bad');
        delayHtml = '<span class="delay-chip ' + cls + '">' + faDigits(dInfo.delay) + ' ms</span>';
      } else if (dInfo && dInfo.error) {
        delayHtml = '<span class="delay-chip delay-bad">بدون پاسخ</span>';
      }
      var meta = [info.net, info.sec].filter(Boolean).join(' · ');
      var isTesting = busy.id === cfg.id && busy.kind === 'test';
      var isSwitching = busy.id === cfg.id && busy.kind === 'switch';
      var isConfirm = confirmDeleteId === cfg.id;

      html += '<div class="cfg' + (isActive ? ' active' : '') + (isSwitching ? ' loading' : '') + '" data-id="' + esc(cfg.id) + '" role="button" tabindex="0" aria-pressed="' + (isActive ? 'true' : 'false') + '" aria-label="' + esc(cfg.name) + '">' +
        '<span class="cfg-radio">' + icon('check') + '</span>' +
        '<div class="cfg-main">' +
          '<div class="cfg-name-row">' +
            '<span class="cfg-name" dir="auto">' + esc(cfg.name) + '</span>' +
            '<span class="proto proto-' + esc(cfg.type) + '">' + esc(info.proto) + '</span>' +
          '</div>' +
          '<div class="cfg-meta">' +
            '<span class="cfg-addr" dir="ltr">' + esc(cfg.address) + ':' + esc(cfg.port) + '</span>' +
            (meta ? '<span class="cfg-transport">' + esc(meta) + '</span>' : '') +
            delayHtml +
          '</div>' +
        '</div>' +
        '<div class="cfg-side">' +
          '<button class="icon-btn" type="button" data-act="test" data-id="' + esc(cfg.id) + '" title="تست تاخیر" aria-label="تست تاخیر">' +
            (isTesting ? '<span class="spinner" style="width:12px;height:12px"></span>' : icon('bolt')) +
          '</button>' +
          '<button class="icon-btn danger' + (isConfirm ? ' confirm' : '') + '" type="button" data-act="delete" data-id="' + esc(cfg.id) + '" title="' + (isConfirm ? 'برای حذف دوباره بزن' : 'حذف') + '" aria-label="حذف کانفیگ">' +
            (isConfirm ? 'حذف؟' : icon('trash')) +
          '</button>' +
        '</div>' +
      '</div>';
    });
    els.configList.innerHTML = html;
    els.listScroll.scrollTop = scrollTop;
  }

  function renderFooter() {
    var n = state.native || {};
    var dot = els.coreStatus.querySelector('.dot');
    var txt = els.coreStatus.querySelector('span');
    if (!n.available) {
      dot.className = 'dot bad';
      txt.textContent = 'هسته: نصب نشده';
    } else if (!n.xrayFound) {
      dot.className = 'dot bad';
      txt.textContent = 'هسته: xray پیدا نشد';
    } else if (state.running) {
      dot.className = 'dot ok';
      txt.textContent = 'هسته: فعال · پورت ' + faDigits(state.runningPort || state.activePort || '');
    } else {
      dot.className = 'dot';
      txt.textContent = 'هسته: آماده';
    }
  }

  function tickTimer() {
    var el = document.getElementById('heroTimer');
    if (!el || !state || !state.connected || !state.connectedAt || !state.running) return;
    el.textContent = formatDuration(Date.now() - state.connectedAt);
  }

  // ------------------------------------------------------------------ actions

  function runConnectFlow(explicitConnect) {
    if (busy.global || busy.testAll || (busy.id && busy.kind === 'switch')) return;
    if (!state.configs.length) {
      openAdd();
      return;
    }
    lastError = null;
    busy.global = true;
    render();
    var willDisconnect = !explicitConnect && state.connected;
    var p = willDisconnect
      ? send('disconnect')
      : send('connect', { id: state.activeId });

    p.then(function (newState) {
      state = newState;
      busy.global = false;
      showToast(willDisconnect ? 'اتصال قطع شد' : 'اتصال برقرار شد', willDisconnect ? '' : 'ok');
      render();
    }).catch(function (err) {
      busy.global = false;
      var done = handleActionError(err);
      showToast(friendlyError(err), 'bad');
      Promise.resolve(done).then(render);
    });
  }

  function runSetActive(id) {
    if (!id || busy.global || busy.testAll || (busy.id && busy.kind === 'switch')) return;
    if (id === state.activeId) return;
    resetConfirmDelete();
    lastError = null;
    var switching = !!state.connected;
    if (switching) {
      busy.id = id;
      busy.kind = 'switch';
      render();
    }
    send('setActive', { id: id }).then(function (newState) {
      state = newState;
      busy.id = null;
      busy.kind = null;
      if (switching) showToast('کانفیگ فعال عوض شد', 'ok');
      render();
    }).catch(function (err) {
      busy.id = null;
      busy.kind = null;
      handleActionError(err).then(render);
      showToast(friendlyError(err), 'bad');
    });
  }

  function runTest(id) {
    if (!id || busy.global || busy.testAll || (busy.id && busy.kind === 'test') || (busy.id && busy.kind === 'switch')) return;
    resetConfirmDelete();
    lastError = null;
    busy.id = id;
    busy.kind = 'test';
    render();
    send('test', { id: id }).then(function (res) {
      if (res && res.state) state = res.state;
      busy.id = null;
      busy.kind = null;
      if (res && res.ok) {
        showToast('تاخیر: ' + faDigits(res.delay) + ' میلی‌ثانیه', 'ok');
        render();
      } else {
        var err = new Error((res && res.error) || 'تست ناموفق بود');
        err.code = res && res.code;
        err.log = res && res.log;
        handleActionError(err).then(render);
        showToast(friendlyError(err), 'bad');
      }
    }).catch(function (err) {
      busy.id = null;
      busy.kind = null;
      handleActionError(err).then(render);
      showToast(friendlyError(err), 'bad');
    });
  }

  function runTestAll() {
    if (busy.testAll || busy.global || !state.configs.length) return;
    if (!state.native || !state.native.available || !state.native.xrayFound) {
      openHelp();
      return;
    }
    resetConfirmDelete();
    lastError = null;
    var ids = state.configs.map(function (c) { return c.id; });
    busy.testAll = true;
    busy.progress = { cur: 0, total: ids.length };
    render();
    var idx = 0;

    function step() {
      if (idx >= ids.length) {
        busy.testAll = false;
        busy.progress = null;
        showToast('تست همهٔ کانفیگ‌ها تمام شد', 'ok');
        render();
        return;
      }
      var id = ids[idx];
      busy.progress = { cur: idx + 1, total: ids.length };
      render();
      send('test', { id: id }).then(function (res) {
        if (res && res.state) state = res.state;
      }, function (err) {
        lastError = { message: friendlyError(err), log: (err && (err.log || err.message)) || '' };
      }).then(function () {
        idx++;
        step();
      });
    }
    step();
  }

  function runDeleteClick(id) {
    if (busy.global || busy.testAll) return;
    if (confirmDeleteId !== id) {
      confirmDeleteId = id;
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(function () {
        confirmDeleteId = null;
        renderList();
      }, 2600);
      renderList();
      return;
    }
    clearTimeout(confirmTimer);
    confirmDeleteId = null;
    lastError = null;
    busy.id = id;
    busy.kind = 'delete';
    render();
    send('delete', { id: id }).then(function (newState) {
      state = newState;
      busy.id = null;
      busy.kind = null;
      showToast('کانفیگ حذف شد', '');
      render();
    }).catch(function (err) {
      busy.id = null;
      busy.kind = null;
      handleActionError(err).then(render);
      showToast(friendlyError(err), 'bad');
    });
  }

  // ------------------------------------------------------------------ add modal

  function showFormErrors(errors, addedCount) {
    els.addErrors.className = 'form-errors';
    var head = addedCount
      ? '<div class="form-note">' + faDigits(addedCount) + ' کانفیگ اضافه شد؛ خطاهای زیر را اصلاح کن:</div>'
      : '';
    els.addErrors.innerHTML = head + errors.map(function (e) {
      return '<div class="form-error">' +
        (e.line ? '<span class="fe-line">خط ' + faDigits(e.line) + '</span>' : '') +
        '<span>' + esc(e.error || '') + '</span></div>';
    }).join('');
  }

  function setAddLoading(loading) {
    var label = els.addSubmit.querySelector('.btn-label');
    els.addSubmit.disabled = loading;
    els.addText.disabled = loading;
    if (loading) {
      label.innerHTML = '<span class="spinner dark" style="display:inline-block;vertical-align:-2px;width:12px;height:12px;margin-left:5px"></span> در حال افزودن…';
    } else {
      label.textContent = 'افزودن';
    }
  }

  function openAdd() {
    els.addErrors.className = 'form-errors hidden';
    els.addErrors.innerHTML = '';
    setAddLoading(false);
    showOverlay(els.addOverlay, '#addText');
  }

  function submitAdd() {
    var text = els.addText.value;
    if (!text.trim()) {
      els.addErrors.className = 'form-errors';
      els.addErrors.innerHTML = '<div class="form-error"><span>لینک کانفیگ را وارد کن.</span></div>';
      els.addText.focus();
      return;
    }
    setAddLoading(true);
    send('add', { text: text }).then(function (res) {
      setAddLoading(false);
      if (res.state) state = res.state;
      render();
      var errors = res.errors || [];
      if (res.note) {
        els.addErrors.className = 'form-errors info';
        els.addErrors.textContent = res.note;
        return;
      }
      if (errors.length) {
        els.addText.value = errors.map(function (e) { return e.raw || ''; }).filter(Boolean).join('\n');
        showFormErrors(errors, res.added);
        return;
      }
      hideOverlay(els.addOverlay);
      els.addText.value = '';
      els.addErrors.className = 'form-errors hidden';
      var msg = faDigits(res.added) + ' کانفیگ اضافه شد';
      if (res.skipped) msg += ' (' + faDigits(res.skipped) + ' تکراری نادیده گرفته شد)';
      showToast(msg, 'ok');
    }).catch(function (err) {
      setAddLoading(false);
      showFormErrors([{ line: 0, error: friendlyError(err) }]);
    });
  }

  // ------------------------------------------------------------------ help modal

  function openHelp() {
    var n = (state && state.native) || {};
    var el = els.helpHostStatus;
    if (!n.available) {
      el.className = 'help-status bad';
      el.innerHTML = 'وضعیت: برنامهٔ واسط (Native Host) پیدا نشد. فایل <code>install.bat</code> را از پوشهٔ <code>dist</code> اجرا کن، بعد مرورگر را کامل ببند و باز کن.';
    } else if (!n.xrayFound) {
      el.className = 'help-status bad';
      el.innerHTML = 'وضعیت: برنامهٔ واسط نصب است ولی <code>xray.exe</code> در کنارش پیدا نشد. <code>install.bat</code> را دوباره اجرا کن.';
    } else {
      el.className = 'help-status ok';
      var parts = ['وضعیت: هستهٔ محلی آماده است'];
      if (state.running) parts.push('در حال اجرا روی پورت <code>' + faDigits(state.runningPort || state.activePort || '') + '</code>');
      if (n.version) parts.push('نسخهٔ واسط ' + esc(n.version));
      el.innerHTML = parts.join(' · ');
    }
    showOverlay(els.helpOverlay);
  }

  // ------------------------------------------------------------------ events

  function bindEvents() {
    els.helpBtn.addEventListener('click', openHelp);
    els.helpClose.addEventListener('click', function () { hideOverlay(els.helpOverlay); });
    els.addBtn.addEventListener('click', openAdd);
    els.emptyAddBtn.addEventListener('click', openAdd);
    els.addClose.addEventListener('click', function () {
      setAddLoading(false);
      hideOverlay(els.addOverlay);
    });
    els.addCancel.addEventListener('click', function () {
      setAddLoading(false);
      hideOverlay(els.addOverlay);
    });
    els.addSubmit.addEventListener('click', submitAdd);
    els.addText.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        submitAdd();
      }
    });
    els.testAllBtn.addEventListener('click', runTestAll);

    els.hero.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-hero]');
      if (!btn || btn.disabled) return;
      var act = btn.getAttribute('data-hero');
      if (act === 'toggle') runConnectFlow(false);
      else if (act === 'test' && state.activeId) runTest(state.activeId);
    });

    els.banners.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-banner]');
      if (!b) return;
      var act = b.getAttribute('data-banner');
      if (act === 'help') openHelp();
      else if (act === 'reconnect') runConnectFlow(true);
      else if (act === 'dismiss') { lastError = null; render(); }
    });

    els.configList.addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-act]');
      if (btn) {
        ev.stopPropagation();
        var id = btn.getAttribute('data-id');
        var act = btn.getAttribute('data-act');
        if (busy.global || busy.testAll) return;
        if (act === 'test') runTest(id);
        else if (act === 'delete') runDeleteClick(id);
        return;
      }
      var card = ev.target.closest('.cfg');
      if (card) runSetActive(card.getAttribute('data-id'));
    });

    els.configList.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      if (ev.target.closest('button')) return;
      var card = ev.target.closest('.cfg');
      if (!card) return;
      ev.preventDefault();
      runSetActive(card.getAttribute('data-id'));
    });

    els.addOverlay.addEventListener('mousedown', function (ev) {
      if (ev.target === els.addOverlay) hideOverlay(els.addOverlay);
    });
    els.helpOverlay.addEventListener('mousedown', function (ev) {
      if (ev.target === els.helpOverlay) hideOverlay(els.helpOverlay);
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (!els.helpOverlay.classList.contains('hidden')) hideOverlay(els.helpOverlay);
      else if (!els.addOverlay.classList.contains('hidden')) hideOverlay(els.addOverlay);
    });
  }

  function cacheEls() {
    els = {
      banners: $('banners'),
      hero: $('hero'),
      cfgCount: $('cfgCount'),
      testAllBtn: $('testAllBtn'),
      addBtn: $('addBtn'),
      emptyAddBtn: $('emptyAddBtn'),
      listScroll: $('listScroll'),
      configList: $('configList'),
      emptyState: $('emptyState'),
      coreStatus: $('coreStatus'),
      toast: $('toast'),
      addOverlay: $('addOverlay'),
      addText: $('addText'),
      addErrors: $('addErrors'),
      addSubmit: $('addSubmit'),
      addClose: $('addClose'),
      addCancel: $('addCancel'),
      helpOverlay: $('helpOverlay'),
      helpClose: $('helpClose'),
      helpBtn: $('helpBtn'),
      helpHostStatus: $('helpHostStatus')
    };
  }

  function init() {
    cacheEls();
    bindEvents();
    try {
      var manifest = (hasBrowserNs ? browser.runtime : chrome.runtime).getManifest();
      var verEl = document.querySelector('.ver');
      if (verEl && manifest && manifest.version) verEl.textContent = 'v' + manifest.version;
    } catch (e) {}
    send('state').then(function (s) {
      state = s;
      render();
    }).catch(function (err) {
      state = {
        configs: [],
        activeId: null,
        connected: false,
        activePort: null,
        connectedAt: null,
        delays: {},
        native: { available: false, error: err.message },
        running: false,
        runningPort: null
      };
      lastError = { message: 'ارتباط با بخش پس‌زمینهٔ افزونه برقرار نشد: ' + err.message, log: '' };
      render();
    });
    setInterval(tickTimer, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
