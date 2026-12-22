/* Patt Browser — share-link parser.
 * Converts vless://, vmess://, trojan://, ss:// and socks:// links into a
 * normalized profile object that lib/xray.js turns into an Xray 26 outbound.
 * Runs in the popup and in the background service worker (classic script).
 */
(function (global) {
  'use strict';

  var SUPPORTED_SCHEMES = ['vless', 'vmess', 'trojan', 'ss', 'socks', 'socks5'];
  var VMESS_SECURITIES = ['aes-128-gcm', 'chacha20-poly1305', 'auto', 'none', 'zero'];
  var XHTTP_MODES = ['auto', 'packet-up', 'stream-up', 'stream-one'];
  var NETWORKS = ['raw', 'ws', 'grpc', 'httpupgrade', 'xhttp'];

  function fail(message) {
    var err = new Error(message);
    err.userMessage = message;
    throw err;
  }

  function decodeB64Utf8(input) {
    var s = String(input == null ? '' : input).trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    s = s.replace(/=+$/, '');
    if (!s || s.length % 4 === 1) throw new Error('invalid base64');
    while (s.length % 4 !== 0) s += '=';
    var bin = atob(s);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  function safeDecode(value) {
    if (value == null) return '';
    try {
      return decodeURIComponent(String(value));
    } catch (e) {
      return String(value);
    }
  }

  function stripHostBrackets(host) {
    var h = String(host || '').trim();
    if (h.charAt(0) === '[' && h.charAt(h.length - 1) === ']') h = h.slice(1, -1);
    return h;
  }

  // Some generators emit IPv6 literals without brackets (vless://id@2001:db8::1:443).
  // WHATWG URL rejects those, so wrap the IPv6 host in brackets and retry.
  function fixUnbracketedIpv6(link) {
    var m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/i.exec(link);
    if (!m) return link;
    var auth = m[2];
    var at = auth.lastIndexOf('@');
    if (at < 0) return link;
    var user = auth.slice(0, at);
    var hostport = auth.slice(at + 1);
    if (hostport.indexOf('[') === 0) return link;
    if (hostport.split(':').length - 1 < 2) return link;
    var lastColon = hostport.lastIndexOf(':');
    if (lastColon <= 0) return link;
    var host = hostport.slice(0, lastColon);
    var port = hostport.slice(lastColon + 1);
    if (!/^\d+$/.test(port)) return link;
    return m[1] + user + '@[' + host + ']:' + port + m[3];
  }

  function parseUrl(link) {
    try {
      return new URL(link);
    } catch (e) {
      try {
        return new URL(fixUnbracketedIpv6(link));
      } catch (e2) {
        fail('ساختار لینک معتبر نیست');
      }
    }
  }

  // Query strings in share links are not always encoded consistently. We decode
  // percent escapes ourselves and keep a literal "+" intact (base64 public keys
  // rely on it; URLSearchParams would turn it into a space).
  function parseQuery(query) {
    var out = Object.create(null);
    if (!query) return out;
    var parts = String(query).split('&');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf('=');
      var key = safeDecode(eq < 0 ? part : part.slice(0, eq)).toLowerCase();
      var val = eq < 0 ? '' : safeDecode(part.slice(eq + 1));
      if (key && !(key in out)) out[key] = val;
    }
    return out;
  }

  function splitList(value) {
    if (!value) return [];
    return String(value).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function parsePosInt(value) {
    var n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
  }

  function parseJsonObject(value, fieldName) {
    if (value == null || value === '') return null;
    if (typeof value === 'object') return value;
    try {
      var parsed = JSON.parse(String(value));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
      return parsed;
    } catch (e) {
      fail('JSON فیلد ' + fieldName + ' نامعتبر است');
    }
  }

  function getPort(url) {
    var port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('پورت کانفیگ نامعتبر است');
    return port;
  }

  function nameFromFragment(url, address, port) {
    var frag = '';
    if (url.hash && url.hash.length > 1) frag = safeDecode(url.hash.slice(1)).trim();
    return frag || (address + ':' + port);
  }

  function normalizeNetwork(net) {
    var n = String(net || 'raw').trim().toLowerCase();
    if (n === '' || n === 'tcp') n = 'raw';
    if (n === 'splithttp') n = 'xhttp';
    if (NETWORKS.indexOf(n) < 0) fail('ترنسپورت ' + n + ' پشتیبانی نمیشود (پشتیبانیشده: raw/tcp, ws, grpc, httpupgrade, xhttp)');
    return n;
  }

  function normalizeSecurity(sec, defaultSecurity) {
    var s = String(sec == null ? (defaultSecurity || '') : sec).trim().toLowerCase();
    if (s === 'none' || s === 'false' || s === '0') s = '';
    if (s === 'true' || s === '1') s = 'tls';
    if (['', 'tls', 'reality'].indexOf(s) < 0) fail('نوع امنیت ' + s + ' پشتیبانی نمیشود');
    return s;
  }

  // Applies transport + TLS/REALITY query options shared by VLESS, Trojan and
  // standard-URI VMess links. Field names mirror v2rayN's BaseFmt.ResolveUriQuery
  // so the generated Xray config matches what PattN produces.
  function applyCommon(profile, q, opts) {
    opts = opts || {};
    var net = normalizeNetwork(q.type || opts.defaultNetwork || 'raw');
    profile.network = net;
    profile.headerType = 'none';
    profile.host = '';
    profile.path = '';
    profile.xhttpMode = '';
    profile.xhttpExtra = null;
    profile.grpcAuthority = '';
    profile.grpcServiceName = '';
    profile.grpcMode = 'gun';

    var host = q.host || '';
    var path = q.path || '';
    if (net === 'raw') {
      profile.host = host;
      profile.path = path;
      var ht = String(q.headertype || 'none').toLowerCase();
      profile.headerType = ht === 'http' ? 'http' : 'none';
    } else if (net === 'ws' || net === 'httpupgrade') {
      profile.host = host;
      profile.path = path || '/';
    } else if (net === 'xhttp') {
      profile.host = host;
      profile.path = path || '/';
      var mode = String(q.mode || '').toLowerCase();
      profile.xhttpMode = XHTTP_MODES.indexOf(mode) >= 0 ? mode : '';
      profile.xhttpExtra = parseJsonObject(q.extra, 'extra');
    } else if (net === 'grpc') {
      profile.grpcAuthority = q.authority || '';
      profile.grpcServiceName = q.servicename || q.path || '';
      profile.grpcMode = String(q.mode || 'gun').toLowerCase() === 'multi' ? 'multi' : 'gun';
    }

    var sec = normalizeSecurity(q.security, opts.defaultSecurity);
    profile.security = sec;
    profile.sni = q.sni || '';
    profile.fingerprint = q.fp || (sec ? 'chrome' : '');
    profile.alpn = splitList(q.alpn);
    profile.cipherSuites = q.cs || '';
    profile.curvePreferences = splitList(q.cp);
    profile.enableSessionResumption = q.esr === '1' || q.esr === 'true';
    profile.echConfigList = q.ech || '';
    profile.verifyPeerCertByName = q.vcn || '';
    profile.pinnedPeerCertSha256 = q.pcs || '';
    profile.allowInsecure = q.allowinsecure === '1' || q.allowinsecure === 'true' || q.insecure === '1' || q.insecure === 'true';
    profile.publicKey = q.pbk || '';
    profile.shortId = q.sid || '';
    profile.spiderX = q.spx || '';
    profile.mldsa65Verify = q.pqv || '';
    profile.dialMode = q.dialmode || '';
    profile.tcpUserTimeout = parsePosInt(q.tut);
    profile.finalmask = parseJsonObject(q.fm, 'fm');
    return profile;
  }

  function parseVless(link) {
    var url = parseUrl(link);
    var address = stripHostBrackets(url.hostname);
    if (!address) fail('آدرس سرور در لینک VLESS پیدا نشد');
    var port = getPort(url);
    var uuid = safeDecode(url.username);
    if (!uuid) fail('UUID در لینک VLESS پیدا نشد');
    var q = parseQuery(url.search.replace(/^\?/, ''));
    var profile = {
      type: 'vless',
      name: nameFromFragment(url, address, port),
      address: address,
      port: port,
      uuid: uuid,
      encryption: q.encryption || 'none',
      flow: q.flow || ''
    };
    applyCommon(profile, q, { defaultSecurity: '' });
    return profile;
  }

  function parseTrojan(link) {
    var url = parseUrl(link);
    var address = stripHostBrackets(url.hostname);
    if (!address) fail('آدرس سرور در لینک Trojan پیدا نشد');
    var port = getPort(url);
    var rawUser = url.username + (url.password ? ':' + url.password : '');
    var password = safeDecode(rawUser);
    if (!password) fail('رمز در لینک Trojan پیدا نشد');
    var q = parseQuery(url.search.replace(/^\?/, ''));
    var profile = {
      type: 'trojan',
      name: nameFromFragment(url, address, port),
      address: address,
      port: port,
      password: password
    };
    applyCommon(profile, q, { defaultSecurity: 'tls' });
    return profile;
  }

  function parseVmess(link) {
    var body = link.slice('vmess://'.length);

    // Standard VMess URI form: vmess://uuid@host:port?type=ws&security=tls#name
    var beforeTail = body.split(/[?#]/)[0];
    if (beforeTail.indexOf('@') >= 0) {
      var url = parseUrl(link);
      var address = stripHostBrackets(url.hostname);
      if (!address) fail('آدرس سرور در لینک VMess پیدا نشد');
      var port = getPort(url);
      var uuid = safeDecode(url.username);
      if (!uuid) fail('UUID در لینک VMess پیدا نشد');
      var q = parseQuery(url.search.replace(/^\?/, ''));
      var scy = String(q.encryption || '').toLowerCase();
      var profile = {
        type: 'vmess',
        name: nameFromFragment(url, address, port),
        address: address,
        port: port,
        uuid: uuid,
        alterId: 0,
        vmessSecurity: VMESS_SECURITIES.indexOf(scy) >= 0 ? scy : 'auto'
      };
      applyCommon(profile, q, { defaultSecurity: '' });
      return profile;
    }

    // Classic form: vmess://base64(JSON)
    var fragmentName = '';
    var hashAt = body.indexOf('#');
    if (hashAt >= 0) {
      fragmentName = safeDecode(body.slice(hashAt + 1)).trim();
      body = body.slice(0, hashAt);
    }
    var jsonText;
    try {
      jsonText = decodeB64Utf8(body);
    } catch (e) {
      fail('لینک VMess قابل خواندن نیست (Base64 نامعتبر)');
    }
    var obj;
    try {
      obj = JSON.parse(jsonText);
    } catch (e) {
      fail('JSON لینک VMess نامعتبر است');
    }
    if (!obj || typeof obj !== 'object') fail('JSON لینک VMess نامعتبر است');

    var address = String(obj.add || '').trim();
    var port = Number(obj.port);
    var uuid = String(obj.id || '').trim();
    if (!address) fail('آدرس سرور در لینک VMess پیدا نشد');
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('پورت کانفیگ نامعتبر است');
    if (!uuid) fail('UUID در لینک VMess پیدا نشد');

    var name = String(obj.ps || '').trim() || fragmentName || (address + ':' + port);
    var net = normalizeNetwork(obj.net || 'raw');
    var host = String(obj.host || '').trim();
    var path = String(obj.path || '').trim();
    var type = String(obj.type || '').trim();
    var tls = String(obj.tls || '').trim().toLowerCase();
    var scy = String(obj.scy || '').trim().toLowerCase();
    var aid = Number(obj.aid);

    var q = {
      type: net,
      security: tls,
      sni: obj.sni || '',
      fp: obj.fp || '',
      alpn: obj.alpn || '',
      cs: obj.cs || '',
      cp: obj.cp || '',
      esr: obj.esr || '',
      vcn: obj.vcn || '',
      pcs: obj.pcs || '',
      dialmode: obj.dialMode || '',
      tut: obj.tut || ''
    };
    if (net === 'grpc') {
      // In the VMess JSON code, "host" is gRPC authority and "path" is the service name.
      q.authority = host;
      q.servicename = path;
      q.mode = type || 'gun';
    } else if (net === 'xhttp') {
      q.host = host;
      q.path = path;
      q.mode = type;
    } else {
      q.host = host;
      q.path = path;
      q.headertype = type || 'none';
    }

    var profile = {
      type: 'vmess',
      name: name,
      address: address,
      port: port,
      uuid: uuid,
      alterId: Number.isInteger(aid) && aid >= 0 ? aid : 0,
      vmessSecurity: VMESS_SECURITIES.indexOf(scy) >= 0 ? scy : 'auto'
    };
    applyCommon(profile, q, { defaultSecurity: '' });
    profile.allowInsecure = String(obj.insecure || '') === '1' || profile.allowInsecure;
    return profile;
  }

  function applySsPlugin(profile, pluginStr) {
    if (!pluginStr) return;
    var parts = String(pluginStr).split(';').filter(Boolean);
    if (!parts.length) fail('پلاگین Shadowsocks نامعتبر است');
    var pluginName = parts.shift();
    if (pluginName === 'simple-obfs') pluginName = 'obfs-local';
    var kv = Object.create(null);
    var flags = Object.create(null);
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq < 0) flags[parts[i]] = true;
      else kv[parts[i].slice(0, eq)] = parts[i].slice(eq + 1);
    }

    if (pluginName === 'obfs-local') {
      var obfs = String(kv.obfs || '').toLowerCase();
      if (obfs !== 'http') fail('پلاگین obfs-local فقط با obfs=http پشتیبانی میشود');
      if (!kv['obfs-host']) fail('پلاگین obfs-local بدون obfs-host پشتیبانی نمیشود');
      profile.network = 'raw';
      profile.headerType = 'http';
      profile.host = kv['obfs-host'];
      profile.path = '/';
      return;
    }

    if (pluginName === 'v2ray-plugin') {
      var mode = String(kv.mode || 'websocket').toLowerCase();
      if (mode !== 'websocket') fail('پلاگین v2ray-plugin فقط در حالت websocket پشتیبانی میشود');
      if (kv.mux && String(kv.mux) !== '0') fail('پلاگین v2ray-plugin با mux پشتیبانی نمیشود');
      profile.network = 'ws';
      if (kv.host) {
        profile.host = kv.host;
        profile.sni = kv.host;
      }
      if (kv.path) {
        profile.path = String(kv.path).replace(/\\=/g, '=').replace(/\\,/g, ',').replace(/\\\\/g, '\\');
      } else {
        profile.path = '/';
      }
      if (flags.tls) {
        profile.security = 'tls';
        profile.fingerprint = profile.fingerprint || 'chrome';
      }
      return;
    }

    fail('پلاگین Shadowsocks پشتیبانی نمیشود: ' + pluginName);
  }

  function splitUserPass(value) {
    var idx = value.indexOf(':');
    if (idx < 0) return null;
    return { user: value.slice(0, idx), pass: value.slice(idx + 1) };
  }

  function parseSs(link) {
    var rest = link.slice('ss://'.length);
    var name = '';
    var hashAt = rest.indexOf('#');
    if (hashAt >= 0) {
      name = safeDecode(rest.slice(hashAt + 1)).trim();
      rest = rest.slice(0, hashAt);
    }

    var address = '';
    var port = 0;
    var method = '';
    var password = '';
    var plugin = '';
    var ssQuery = Object.create(null);
    var parsedUrl = null;

    if (rest.indexOf('@') >= 0) {
      try {
        parsedUrl = parseUrl('ss://' + rest);
      } catch (e) {
        parsedUrl = null;
      }
    }

    if (parsedUrl && parsedUrl.port) {
      address = stripHostBrackets(parsedUrl.hostname);
      port = getPort(parsedUrl);
      var rawUserInfo = safeDecode(parsedUrl.username + (parsedUrl.password ? ':' + parsedUrl.password : ''));
      var creds = null;
      if (rawUserInfo.indexOf(':') >= 0) {
        creds = splitUserPass(rawUserInfo);
      } else {
        try {
          creds = splitUserPass(decodeB64Utf8(rawUserInfo));
        } catch (e) {
          creds = null;
        }
      }
      if (!creds) fail('اطلاعات کاربری لینک Shadowsocks نامعتبر است');
      method = creds.user.trim();
      password = creds.pass;
      ssQuery = parseQuery(parsedUrl.search.replace(/^\?/, ''));
      plugin = ssQuery.plugin || '';
    } else {
      // Legacy ss://base64(method:password@host:port)
      var decoded;
      try {
        decoded = decodeB64Utf8(rest.replace(/\/$/, ''));
      } catch (e) {
        fail('لینک Shadowsocks قابل خواندن نیست');
      }
      var at = decoded.lastIndexOf('@');
      if (at < 0) fail('لینک Shadowsocks نامعتبر است');
      var credsPart = decoded.slice(0, at);
      var hostPart = decoded.slice(at + 1);
      var colon = credsPart.indexOf(':');
      if (colon < 0) fail('لینک Shadowsocks نامعتبر است');
      method = credsPart.slice(0, colon).trim();
      password = credsPart.slice(colon + 1);
      var portSep = hostPart.lastIndexOf(':');
      if (portSep < 0) fail('پورت کانفیگ نامعتبر است');
      address = stripHostBrackets(hostPart.slice(0, portSep));
      port = Number(hostPart.slice(portSep + 1));
      if (!address) fail('آدرس سرور در لینک Shadowsocks پیدا نشد');
      if (!Number.isInteger(port) || port < 1 || port > 65535) fail('پورت کانفیگ نامعتبر است');
    }

    if (!address) fail('آدرس سرور در لینک Shadowsocks پیدا نشد');
    if (!method) fail('متد رمزنگاری Shadowsocks پیدا نشد');
    if (!password) fail('رمز Shadowsocks پیدا نشد');

    var profile = {
      type: 'ss',
      name: name || (address + ':' + port),
      address: address,
      port: port,
      method: method,
      password: password,
      network: 'raw',
      headerType: 'none',
      host: '',
      path: '',
      security: '',
      sni: '',
      fingerprint: '',
      alpn: [],
      cipherSuites: '',
      curvePreferences: [],
      enableSessionResumption: false,
      echConfigList: '',
      verifyPeerCertByName: '',
      pinnedPeerCertSha256: '',
      allowInsecure: false,
      publicKey: '',
      shortId: '',
      spiderX: '',
      mldsa65Verify: '',
      dialMode: '',
      tcpUserTimeout: null,
      finalmask: null
    };

    // 2022-blake3 methods may carry a comma separated key list; keep the password as is.
    var uot = ssQuery.uot;
    profile.uot = uot === '1' || uot === 'true';
    applySsPlugin(profile, plugin);
    return profile;
  }

  function parseSocks(link) {
    var scheme = link.slice(0, link.indexOf('://'));
    var rest = link.slice(link.indexOf('://') + 3);
    var name = '';
    var hashAt = rest.indexOf('#');
    if (hashAt >= 0) {
      name = safeDecode(rest.slice(hashAt + 1)).trim();
      rest = rest.slice(0, hashAt);
    }

    var address = '';
    var port = 0;
    var username = '';
    var password = '';
    var url = null;
    try {
      url = parseUrl(scheme + '://' + rest);
    } catch (e) {
      url = null;
    }

    if (url && url.port) {
      address = stripHostBrackets(url.hostname);
      port = getPort(url);
      var rawUi = safeDecode(url.username + (url.password ? ':' + url.password : ''));
      if (rawUi) {
        var creds = rawUi.indexOf(':') >= 0 ? splitUserPass(rawUi) : null;
        if (!creds) {
          try {
            creds = splitUserPass(decodeB64Utf8(rawUi));
          } catch (e) {
            creds = null;
          }
        }
        if (creds) {
          username = creds.user;
          password = creds.pass;
        }
      }
    } else {
      // Legacy socks://base64(user:pass@host:port)
      var decoded;
      try {
        decoded = decodeB64Utf8(rest.replace(/\/$/, ''));
      } catch (e) {
        fail('لینک SOCKS قابل خواندن نیست');
      }
      var at = decoded.lastIndexOf('@');
      if (at < 0) fail('لینک SOCKS نامعتبر است');
      var credsPart = decoded.slice(0, at);
      var hostPart = decoded.slice(at + 1);
      var colon = credsPart.indexOf(':');
      if (colon >= 0) {
        username = credsPart.slice(0, colon);
        password = credsPart.slice(colon + 1);
      }
      var portSep = hostPart.lastIndexOf(':');
      if (portSep < 0) fail('پورت کانفیگ نامعتبر است');
      address = stripHostBrackets(hostPart.slice(0, portSep));
      port = Number(hostPart.slice(portSep + 1));
    }

    if (!address) fail('آدرس سرور در لینک SOCKS پیدا نشد');
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('پورت کانفیگ نامعتبر است');

    return {
      type: 'socks',
      name: name || (address + ':' + port),
      address: address,
      port: port,
      username: username,
      password: password,
      network: 'raw',
      headerType: 'none',
      host: '',
      path: '',
      security: '',
      sni: '',
      fingerprint: '',
      alpn: [],
      cipherSuites: '',
      curvePreferences: [],
      enableSessionResumption: false,
      echConfigList: '',
      verifyPeerCertByName: '',
      pinnedPeerCertSha256: '',
      allowInsecure: false,
      publicKey: '',
      shortId: '',
      spiderX: '',
      mldsa65Verify: '',
      dialMode: '',
      tcpUserTimeout: null,
      finalmask: null
    };
  }

  function parseLink(input) {
    var raw = String(input == null ? '' : input).replace(/^[\s\uFEFF\u200B-\u200F]+|[\s\uFEFF\u200B-\u200F]+$/g, '');
    if (!raw) return { ok: false, error: 'لینک خالی است' };
    var m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(raw);
    if (!m) return { ok: false, error: 'لینک معتبر نیست؛ باید با یکی از پروتکل‌های vless، vmess، trojan، ss یا socks شروع شود' };
    var scheme = m[1].toLowerCase();
    try {
      var profile;
      if (scheme === 'vless') profile = parseVless(raw);
      else if (scheme === 'vmess') profile = parseVmess(raw);
      else if (scheme === 'trojan') profile = parseTrojan(raw);
      else if (scheme === 'ss') profile = parseSs(raw);
      else if (scheme === 'socks' || scheme === 'socks5') profile = parseSocks(raw);
      else return { ok: false, error: 'پروتکل ' + scheme + ' پشتیبانی نمیشود' };
      validateProfile(profile);
      profile.rawLink = raw;
      return { ok: true, profile: profile };
    } catch (e) {
      return { ok: false, error: (e && (e.userMessage || e.message)) || 'خطا در خواندن لینک' };
    }
  }

  function validateProfile(p) {
    if (!p.address) fail('آدرس سرور پیدا نشد');
    if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) fail('پورت کانفیگ نامعتبر است');
    if (p.type === 'vless' && !p.uuid) fail('UUID پیدا نشد');
    if (p.type === 'vmess' && !p.uuid) fail('UUID پیدا نشد');
    if (p.type === 'trojan' && !p.password) fail('رمز پیدا نشد');
    if (p.security === 'reality' && !p.publicKey) fail('کلید عمومی (pbk) برای Reality پیدا نشد');
  }

  function parseLinks(text) {
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    var results = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var r = parseLink(line);
      results.push({ line: i + 1, ok: r.ok, error: r.error || null, profile: r.profile || null, raw: line });
    }
    return results;
  }

  function labelForType(type) {
    switch (type) {
      case 'vless': return 'VLESS';
      case 'vmess': return 'VMess';
      case 'trojan': return 'Trojan';
      case 'ss': return 'Shadowsocks';
      case 'socks': return 'SOCKS';
      default: return String(type || '').toUpperCase();
    }
  }

  global.PattParser = {
    parseLink: parseLink,
    parseLinks: parseLinks,
    labelForType: labelForType,
    SUPPORTED_SCHEMES: SUPPORTED_SCHEMES
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
