/* 백엔드(Java) REST API 클라이언트.
   API 주소는 config.js 의 window.TP_CONFIG.apiBase 로 지정한다.
   비워 두면 같은 출처(같은 서버)의 /api 를 사용한다. */
(function () {
  'use strict';

  var cfg = window.TP_CONFIG || {};
  var base = (cfg.apiBase || '').replace(/\/+$/, '');
  var adminToken = cfg.adminToken || '';

  function call(method, path, body) {
    var headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (adminToken) headers['X-Admin-Token'] = adminToken;
    return fetch(base + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
        return data;
      });
    });
  }

  window.TPApi = {
    guitars: function () { return call('GET', '/api/guitars'); },
    manufacturers: function () { return call('GET', '/api/manufacturers'); },
    requests: function () { return call('GET', '/api/requests'); },
    usedMarket: function () { return call('GET', '/api/used-market'); },
    addGuitar: function (g) { return call('POST', '/api/guitars', g); },
    addRequest: function (r) { return call('POST', '/api/requests', r); },
    setRequestStatus: function (id, status) {
      return call('PATCH', '/api/requests/' + encodeURIComponent(id), { status: status });
    }
  };
})();
