/* 백엔드(Java) REST API 클라이언트 + 정적 스냅샷 자동 폴백(Cloudflare Pages 대응).
   API 주소는 config.js 의 window.TP_CONFIG.apiBase 로 지정한다.
   /api 호출 실패 시 staticFallback === true 이면 staticDataBase/*.json 으로 자동 폴백한다. */
(function () {
  'use strict';

  var cfg = window.TP_CONFIG || {};
  var base = (cfg.apiBase || '').replace(/\/+$/, '');
  var staticBase = (cfg.staticDataBase || './data').replace(/\/+$/, '');
  var allowFallback = cfg.staticFallback !== false;
  var staticMode = false;
  var requestsAccess = 'unknown'; // 'ok' | 'forbidden' | 'static' | 'unknown' — GET /api/requests 결과(관리자 전용)
  var STATIC_READ_ONLY_MSG = '정적 테스트 배포 모드에서는 읽기 전용입니다';

  function createReadOnlyError() {
    var err = new Error(STATIC_READ_ONLY_MSG);
    err.code = 'STATIC_READ_ONLY';
    return err;
  }

  function parseJsonResponse(res) {
    var ct = (res.headers && res.headers.get('content-type')) || '';
    return res.text().then(function (text) {
      var trimmed = (text || '').trim();
      if (!trimmed) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return null;
      }
      var data;
      try {
        data = JSON.parse(trimmed);
      } catch (e) {
        var parseErr = new Error('Non-JSON response (' + (ct || 'unknown') + ', HTTP ' + res.status + ')');
        parseErr.isNonJson = true;
        parseErr.status = res.status;
        throw parseErr;
      }
      if (!res.ok) {
        var httpErr = new Error((data && data.error) || ('HTTP ' + res.status));
        httpErr.status = res.status;
        httpErr.isApiError = !!(data && data.error);
        throw httpErr;
      }
      return data;
    });
  }

  function callApi(method, path, body) {
    var headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(base + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(parseJsonResponse);
  }

  function fetchStaticJson(filename) {
    return fetch(staticBase + '/' + filename, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    }).then(parseJsonResponse).then(function (data) {
      staticMode = true;
      return data;
    });
  }

  function getWithFallback(apiPath, staticFilename) {
    if (staticMode && allowFallback) {
      return fetchStaticJson(staticFilename);
    }
    return callApi('GET', apiPath).catch(function (err) {
      if (!allowFallback) throw err;
      return fetchStaticJson(staticFilename);
    });
  }

  function writeCall(method, path, body) {
    if (staticMode && allowFallback) {
      return Promise.reject(createReadOnlyError());
    }
    return callApi(method, path, body).catch(function (err) {
      if (allowFallback && !err.isApiError && (err.isNonJson || err.status === 404 || err.status === 405 || !err.status)) {
        staticMode = true;
        throw createReadOnlyError();
      }
      throw err;
    });
  }

  window.TPApi = {
    isStaticMode: function () { return staticMode; },
    guitars: function (brand) {
      var apiPath = brand ? ('/api/guitars?brand=' + encodeURIComponent(brand)) : '/api/guitars';
      return getWithFallback(apiPath, 'guitars.json').then(function (list) {
        if (!Array.isArray(list)) return [];
        if (!brand) return list;
        var target = String(brand).toLowerCase();
        return list.filter(function (g) { return String(g && g.brand || '').toLowerCase() === target; });
      });
    },
    manufacturers: function () {
      return getWithFallback('/api/manufacturers', 'manufacturers.json').then(function (list) {
        return Array.isArray(list) ? list : [];
      });
    },
    usedMarket: function () {
      return getWithFallback('/api/used-market', 'used-market.json');
    },
    requests: function () {
      if (staticMode && allowFallback) { requestsAccess = 'static'; return Promise.resolve([]); }
      return callApi('GET', '/api/requests').then(function (list) {
        requestsAccess = 'ok';
        return Array.isArray(list) ? list : [];
      }).catch(function (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          requestsAccess = 'forbidden';
          return [];
        }
        if (!allowFallback) throw err;
        staticMode = true;
        requestsAccess = 'static';
        return [];
      });
    },
    requestsAccess: function () { return requestsAccess; },
    addGuitar: function (g) { return writeCall('POST', '/api/guitars', g); },
    addRequest: function (r) { return writeCall('POST', '/api/requests', r); },
    setRequestStatus: function (id, status) {
      return writeCall('PATCH', '/api/requests/' + encodeURIComponent(id), { status: status });
    }
  };
})();
