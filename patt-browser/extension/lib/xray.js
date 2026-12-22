/* Patt Browser — Xray client config builder.
 * Produces an Xray 26 "flat outbound" JSON config (the same schema the PattN
 * fork feeds to its bundled xray.exe) with a local mixed HTTP/SOCKS inbound
 * bound to 127.0.0.1. The native host starts xray.exe with this config and the
 * extension points the browser proxy at the returned loopback port.
 */
(function (global) {
  'use strict';

  var DEFAULT_PORT = 10809;
  var DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  function splitComma(value) {
    if (!value) return [];
    return String(value).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function assignIf(obj, key, value) {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value) && value.length === 0) return;
    obj[key] = value;
  }

  function buildOutbound(profile) {
    var protocol = profile.type === 'ss' ? 'shadowsocks' : profile.type;
    var settings = { address: profile.address, port: profile.port };

    if (profile.type === 'vless') {
      settings.id = profile.uuid;
      settings.encryption = profile.encryption || 'none';
      assignIf(settings, 'flow', profile.flow);
    } else if (profile.type === 'vmess') {
      settings.id = profile.uuid;
      settings.alterId = profile.alterId || 0;
      settings.security = profile.vmessSecurity || 'auto';
    } else if (profile.type === 'trojan') {
      settings.password = profile.password;
    } else if (profile.type === 'ss') {
      settings.password = profile.password;
      settings.method = profile.method;
      if (profile.uot) settings.uot = true;
    } else if (profile.type === 'socks' || profile.type === 'http') {
      assignIf(settings, 'user', profile.username);
      assignIf(settings, 'pass', profile.password);
    }

    return {
      tag: 'proxy',
      protocol: protocol,
      settings: settings,
      streamSettings: buildStreamSettings(profile)
    };
  }

  function buildTlsSettings(profile) {
    var tls = {};
    var hosts = splitComma(profile.host);
    var sni = profile.sni || (hosts.length ? hosts[0] : '');
    assignIf(tls, 'serverName', sni);
    tls.fingerprint = profile.fingerprint || 'chrome';
    assignIf(tls, 'alpn', profile.alpn);
    assignIf(tls, 'cipherSuites', profile.cipherSuites);
    assignIf(tls, 'curvePreferences', profile.curvePreferences);
    if (profile.enableSessionResumption) tls.enableSessionResumption = true;
    assignIf(tls, 'echConfigList', profile.echConfigList);
    assignIf(tls, 'verifyPeerCertByName', profile.verifyPeerCertByName);
    assignIf(tls, 'pinnedPeerCertSha256', profile.pinnedPeerCertSha256);
    // Xray 26 removed "allowInsecure"; insecure links without a pinned cert
    // behave exactly as they do in PattN (warning, normal certificate checks).
    return tls;
  }

  function buildRealitySettings(profile) {
    var reality = {
      fingerprint: profile.fingerprint || 'chrome',
      show: false
    };
    assignIf(reality, 'serverName', profile.sni);
    assignIf(reality, 'publicKey', profile.publicKey);
    assignIf(reality, 'shortId', profile.shortId);
    assignIf(reality, 'spiderX', profile.spiderX);
    assignIf(reality, 'mldsa65Verify', profile.mldsa65Verify);
    return reality;
  }

  function buildRawSettings(profile) {
    var hosts = splitComma(profile.host);
    if (!hosts.length) hosts = [profile.address];
    var paths = splitComma(profile.path);
    if (!paths.length) paths = ['/'];
    return {
      header: {
        type: 'http',
        request: {
          version: '1.1',
          method: 'GET',
          path: paths,
          headers: {
            Host: hosts,
            'User-Agent': [DEFAULT_USER_AGENT],
            'Accept-Encoding': ['gzip, deflate'],
            Connection: ['keep-alive'],
            Pragma: 'no-cache'
          }
        }
      }
    };
  }

  function buildStreamSettings(profile) {
    var network = profile.network || 'raw';
    var ss = { network: network };

    if (profile.security === 'tls') {
      ss.security = 'tls';
      ss.tlsSettings = buildTlsSettings(profile);
    } else if (profile.security === 'reality') {
      ss.security = 'reality';
      ss.realitySettings = buildRealitySettings(profile);
    }

    if (network === 'raw') {
      if (profile.headerType === 'http') ss.rawSettings = buildRawSettings(profile);
    } else if (network === 'ws') {
      var ws = { path: profile.path || '/' };
      assignIf(ws, 'host', profile.host);
      ss.wsSettings = ws;
    } else if (network === 'httpupgrade') {
      var hu = { path: profile.path || '/' };
      assignIf(hu, 'host', profile.host);
      ss.httpupgradeSettings = hu;
    } else if (network === 'xhttp') {
      var xh = { path: profile.path || '/' };
      assignIf(xh, 'host', profile.host);
      assignIf(xh, 'mode', profile.xhttpMode);
      if (profile.xhttpExtra && typeof profile.xhttpExtra === 'object') xh.extra = profile.xhttpExtra;
      ss.xhttpSettings = xh;
    } else if (network === 'grpc') {
      var grpc = { serviceName: profile.grpcServiceName || '', multiMode: profile.grpcMode === 'multi' };
      assignIf(grpc, 'authority', profile.grpcAuthority);
      ss.grpcSettings = grpc;
    }

    if (profile.finalmask && typeof profile.finalmask === 'object') {
      ss.finalmask = profile.finalmask;
    }

    var sockopt = {};
    assignIf(sockopt, 'dialMode', profile.dialMode);
    if (profile.tcpUserTimeout) sockopt.tcpUserTimeout = profile.tcpUserTimeout;
    if (Object.keys(sockopt).length) ss.sockopt = sockopt;

    return ss;
  }

  function buildInbound(port) {
    return {
      tag: 'mixed-in',
      listen: '127.0.0.1',
      port: port || DEFAULT_PORT,
      protocol: 'mixed',
      settings: {
        auth: 'noauth',
        udp: true,
        allowTransparent: false
      },
      sniffing: {
        enabled: true,
        destOverride: ['http', 'tls', 'quic'],
        routeOnly: false
      }
    };
  }

  function buildClientConfig(profile, options) {
    options = options || {};
    var port = Number(options.port) || DEFAULT_PORT;
    return {
      log: { loglevel: options.logLevel || 'warning' },
      inbounds: [buildInbound(port)],
      outbounds: [
        buildOutbound(profile),
        { tag: 'direct', protocol: 'freedom' }
      ]
    };
  }

  global.PattXray = {
    DEFAULT_PORT: DEFAULT_PORT,
    buildClientConfig: buildClientConfig,
    buildOutbound: buildOutbound,
    buildStreamSettings: buildStreamSettings
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
