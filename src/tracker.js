(function () {
  var script = document.currentScript;
  if (!script) return;
  var endpoint = script.getAttribute('data-endpoint') || '/api/ingest';
  var siteId = script.getAttribute('data-site') || 'default';
  var sessionsOff = script.getAttribute('data-sessions') === 'off';
  var traceMeta = document.querySelector('meta[name="agentpulse-trace"]');
  var traceId = traceMeta ? traceMeta.getAttribute('content') : undefined;

  var SESSION_KEY = 'agentpulse_session:' + siteId;
  var SESSION_IDLE_MS = 30 * 60 * 1000;
  var memorySession = null;

  var points = [];
  var scrollCount = 0;
  var startTime = Date.now();
  var currentPath = location.pathname + location.search;
  var sentInitial = false;
  var exitSent = false;

  function randomId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  // A session ends after 30 idle minutes; localStorage shares it across tabs, memory is the fallback when storage is blocked
  function sessionId() {
    if (sessionsOff) return undefined;
    var now = Date.now();
    var session = memorySession;
    try {
      session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') || memorySession;
    } catch (e) { /* storage blocked */ }
    if (!session || !session.id || now - session.last > SESSION_IDLE_MS) session = { id: randomId(), started: now };
    session.last = now;
    memorySession = session;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) { /* storage blocked */ }
    return session.id;
  }

  function onPointer(e) {
    if (points.length < 24) points.push([e.clientX, e.clientY, Date.now()]);
  }
  function onScroll() {
    scrollCount += 1;
  }
  window.addEventListener('pointermove', onPointer, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });

  function pointerEntropy() {
    if (points.length < 3) return undefined;
    var angleChanges = 0;
    for (var i = 2; i < points.length; i++) {
      var dx1 = points[i - 1][0] - points[i - 2][0];
      var dy1 = points[i - 1][1] - points[i - 2][1];
      var dx2 = points[i][0] - points[i - 1][0];
      var dy2 = points[i][1] - points[i - 1][1];
      var cross = Math.abs(dx1 * dy2 - dy1 * dx2);
      if (cross > 2) angleChanges += 1;
    }
    return Number((angleChanges / (points.length - 2)).toFixed(2));
  }

  // Moving between pages of the same site isn't where a visit came from
  function externalReferrer() {
    try {
      return document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : undefined;
    } catch (e) {
      return undefined;
    }
  }

  function send(eventName, extraProps) {
    var payload = {
      siteId: siteId,
      sessionId: sessionId(),
      traceId: eventName === 'pageview' && !sentInitial ? traceId : undefined,
      surface: 'web_js',
      eventName: eventName,
      path: currentPath,
      referrer: externalReferrer(),
      durationMs: Date.now() - startTime,
      behavior: {
        webdriver: Boolean(navigator.webdriver),
        viewportMissing: !window.innerWidth || !window.innerHeight,
        scrollEvents: scrollCount,
        pointerEntropy: pointerEntropy(),
      },
      props: extraProps || {},
    };
    var body = JSON.stringify(payload);
    // text/plain is CORS-safelisted, so cross-origin sites send without a preflight
    if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: 'text/plain' }))) return;
    fetch(endpoint, { method: 'POST', body: body, headers: { 'content-type': 'text/plain' }, keepalive: true, mode: 'no-cors' });
  }

  window.agentpulse = {
    track: function (name, props) {
      send(name, props);
    },
  };

  function flushInitial() {
    if (sentInitial) return;
    send('pageview');
    sentInitial = true;
  }

  // durationMs on page_exit is the time spent on that page
  function sendExit() {
    if (exitSent || !sentInitial) return;
    exitSent = true;
    send('page_exit');
  }

  // Single-page apps change pages without reloading: close the old page, open the new one
  function onRouteChange() {
    var path = location.pathname + location.search;
    if (path === currentPath) return;
    flushInitial();
    sendExit();
    currentPath = path;
    startTime = Date.now();
    scrollCount = 0;
    exitSent = false;
    send('pageview');
  }
  var pushState = history.pushState;
  history.pushState = function () {
    var result = pushState.apply(this, arguments);
    onRouteChange();
    return result;
  };
  window.addEventListener('popstate', onRouteChange);

  setTimeout(flushInitial, 250);
  window.addEventListener('pagehide', function () {
    flushInitial();
    sendExit();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'hidden') return;
    flushInitial();
    sendExit();
  });
})();
