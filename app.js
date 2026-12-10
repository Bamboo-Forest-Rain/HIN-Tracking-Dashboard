(function () {
  'use strict';

  // The data file is looked for in these places, in order (replace it each year, see README.md)
  var DATA_URLS = ['data/streets_slim.geojson', 'streets_slim.geojson', 'st_centerline_projects.geojson'];
  var $ = function (id) { return document.getElementById(id); };
  var css = function (v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); };

  // Display names for treatment columns (anything not listed shows its column name)
  var NAMES = {
    hqbn: 'High Quality Bike Network',
    gsi_bumpout: 'GSI Bumpouts',
    VD: 'Vertical Deflection',
    RD: 'Road Diet',
    HC: 'Hardened Centerline',
    CS: 'Complete Street',
    roundabout: 'Roundabout'
  };
  var label = function (k) { return NAMES[k] || k; };

  // One color per treatment (red/green are reserved for HIN / treated HIN, cyan for the selected segment)
  var PALETTE = ['#FFCF12', '#4dabf7', '#b0c926', '#fff9a8', '#5e5f12', '#ce0cfa', '#d9a066', '#c6d7e9', '#13b47f', '#3e3bfa'];
  var MULTI = '#ffffff', HILITE = '#00e5ff';

  // ---------- Map ----------
  var map = L.map('map', { preferCanvas: true, zoomControl: false }).setView([39.99, -75.14], 11);
  L.control.zoom({ position: 'topright' }).addTo(map);   // keeps top-left free for the year slider
  L.DomEvent.disableClickPropagation($('timebar'));
  L.DomEvent.disableScrollPropagation($('timebar'));
  // Re-fit the map whenever its box changes size (window resize, layout breakpoints)
  if (window.ResizeObserver) new ResizeObserver(function () { map.invalidateSize(); }).observe($('map'));
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  var canvas = L.canvas({ padding: 0.5 });

  proj4.defs('EPSG:2272', '+proj=lcc +lat_1=40.96666666666667 +lat_2=39.93333333333333 ' +
    '+lat_0=39.33333333333334 +lon_0=-77.75 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs');

  var rows = [], keys = [], bin = [], dateCol = {}, sel = new Set();
  var selF = null, hlL = null, rebuilding = false;   // selected map segment and its highlight
  var yearSel = null;               // set by clicking a bar: show only segments first treated that year
  var streetsL = null, unL = null, trL = null, c1 = null, c2 = null, timer = null, pending = false;

  // ---------- Helpers ----------
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : null; }
  function isOn(v) { return v === 1 || v === true || v === '1'; }
  function isBin(v) { return v === 0 || v === 1 || v === true || v === false || v === '0' || v === '1'; }
  function year(v) { var n = num(v); return n && n > 1900 ? Math.round(n) : null; }
  function reproject(c) {
    if (typeof c[0] === 'number') return proj4('EPSG:2272', 'EPSG:4326', [c[0], c[1]]);
    return c.map(reproject);
  }
  function firstCoord(c) { return typeof c[0] === 'number' ? c : firstCoord(c[0]); }
  function tColor(k) { return PALETTE[bin.indexOf(k) % PALETTE.length]; }
  function curYear() { return +$('yr').value; }

  // ---------- Load data ----------
  function load(gj) {
    var feats = (gj.features || []).filter(function (f) { return f.geometry && f.geometry.coordinates && f.geometry.coordinates.length; });
    if (Math.abs(firstCoord(feats[0].geometry.coordinates)[0]) > 180) {
      feats.forEach(function (f) { f.geometry.coordinates = reproject(f.geometry.coordinates); });
    }
    var probe = feats[0].properties || {};
    var hinKey = Object.keys(probe).filter(function (k) { return /^hin$/i.test(k); })[0];
    var hinFeats = [], others = [];
    feats.forEach(function (f) { (isOn((f.properties || {})[hinKey]) ? hinFeats : others).push(f); });

    keys = Object.keys(hinFeats[0].properties);
    var find = function (re) { return keys.filter(function (k) { return re.test(k); })[0]; };
    var lenKey = find(/^length/i) || find(/len/i);
    var yrKey = find(/earliest/i) || find(/(year|yr)/i);

    bin = keys.filter(function (k) {
      if (k === hinKey || k === yrKey || /^treated$/i.test(k)) return false;
      var seen = 0;
      for (var i = 0; i < hinFeats.length; i++) {
        var v = hinFeats[i].properties[k];
        if (v == null || v === '') continue;
        if (!isBin(v)) return false;
        seen++;
      }
      return seen > 0;
    });

    // Match each treatment to its date column: ARLE -> ARLE_date, roundabout -> RA_date, ...
    dateCol = {};
    bin.forEach(function (k) {
      var kl = k.toLowerCase();
      dateCol[k] = keys.filter(function (x) { return x.toLowerCase() === kl + '_date'; })[0] ||
        keys.filter(function (x) {
          var m = /^(.+)_date$/i.exec(x);
          return m && m[1].toLowerCase() !== 'earliest' && kl.indexOf(m[1].toLowerCase()) === 0;
        })[0];
    });

    var yMin = 9999, yMax = 0;
    rows = hinFeats.map(function (f) {
      var p = f.properties, a = {}, d = {}, yr = year(p[yrKey]);
      bin.forEach(function (k) { a[k] = isOn(p[k]) ? 1 : 0; d[k] = year(p[dateCol[k]]); });
      [yr].concat(bin.map(function (k) { return d[k]; })).forEach(function (y) {
        if (y) { if (y < yMin) yMin = y; if (y > yMax) yMax = y; }
      });
      return { f: f, len: num(p[lenKey]) || 0, yr: yr, a: a, d: d };
    });

    var s = $('yr'); s.min = yMin; s.max = yMax; s.value = yMax;

    streetsL = L.geoJSON(others, { renderer: canvas, style: { color: '#6b7487', weight: 1, opacity: 0.8 }, interactive: false });
    drawChips();
    update();
    map.fitBounds(L.geoJSON(hinFeats).getBounds());
    $('status').textContent = rows.length.toLocaleString() + ' HIN segments · ' + others.length.toLocaleString() + ' other streets';
  }

  // ---------- Filter logic ----------
  // Year a segment counts as treated under the current treatment filter (or null)
  function treatedYear(r) {
    if (!sel.size) return r.yr;
    var s = Array.from(sel), all = $('mode').value === 'all';
    var on = s.filter(function (k) { return r.a[k]; });
    if (all ? on.length < s.length : !on.length) return null;
    var ys = on.map(function (k) { return r.d[k] || r.yr; }).filter(Boolean);
    if (!ys.length) return null;
    return all ? Math.max.apply(null, ys) : Math.min.apply(null, ys);
  }
  // Is the segment shown as "treated" given the slider / selected bar?
  function isTreated(r) {
    if (r._y == null) return false;
    return yearSel != null ? r._y === yearSel : r._y <= curYear();
  }

  function drawChips() {
    var el = $('chips'); el.innerHTML = '';
    bin.forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (sel.has(k) ? ' on' : '');
      b.innerHTML = '<span class="dot" style="background:' + tColor(k) + '"></span>';
      b.appendChild(document.createTextNode(label(k)));
      b.onclick = function () { if (sel.has(k)) sel.delete(k); else sel.add(k); drawChips(); update(); };
      el.appendChild(b);
    });
  }
  // Color of a treated segment: its treatment's color when a filter is on, white if it has several of them
  function segColor(r) {
    if (!sel.size) return null;
    var on = Array.from(sel).filter(function (k) { return r.a[k]; });
    return on.length === 1 ? tColor(on[0]) : MULTI;
  }

  // ---------- Map layers ----------
  function popup(f) {
    var p = f.properties;
    var t = bin.filter(function (k) { return isOn(p[k]); })
      .map(function (k) { return label(k) + ' (' + (year(p[dateCol[k]]) || 'n/a') + ')'; });
    var segId = p.SEG_ID != null && p.SEG_ID !== '' ? p.SEG_ID : 'n/a';
    return '<b>' + (p.STNAME || 'Segment') + '</b><br>' +
      'Segment ID: ' + segId + '<br>' +
      Math.round(num(p.LENGTH) || 0).toLocaleString() + ' ft<br>' +
      (t.length ? 'Treatments: ' + t.join(', ') : 'No treatment installed');
  }
  function hinLayer(list, color) {
    return L.geoJSON(list, {
      renderer: canvas,
      style: function (f) { return { color: f._c || color, weight: 3.5, opacity: 0.95 }; },
      onEachFeature: function (f, l) {
        l.bindPopup(function () { return popup(f); });
        l.on('click', function () { selF = f; drawHL(); });   // registered after bindPopup so it runs last
      }
    });
  }

  // Highlight of the clicked segment: dark outline + bright cyan line, drawn on top of the other map layers
  function drawHL() {
    if (hlL) { map.removeLayer(hlL); hlL = null; }
    if (!selF) return;
    var mk = function (color, w, o) {
      return L.geoJSON(selF, { renderer: canvas, interactive: false, style: { color: color, weight: w, opacity: o, lineCap: 'round' } });
    };
    hlL = L.layerGroup([mk('#000', 13, 0.65), mk(HILITE, 7, 1)]).addTo(map);
  }
  // Clear the highlight only when the popup of the highlighted segment closes
  map.on('popupclose', function (e) {
    if (rebuilding) return;
    var src = e.popup && e.popup._source;
    if (src && src.feature === selF) { selF = null; drawHL(); }
  });

  function syncLayers() {
    [[streetsL, 'lyStreets'], [unL, 'lyUn'], [trL, 'lyTr']].forEach(function (p) {
      if (!p[0]) return;
      var on = $(p[1]).checked;
      if (on && !map.hasLayer(p[0])) map.addLayer(p[0]);
      if (!on && map.hasLayer(p[0])) map.removeLayer(p[0]);
    });
    if (streetsL && map.hasLayer(streetsL)) streetsL.bringToBack();
    if (trL && map.hasLayer(trL)) trL.bringToFront();
    if (selF) drawHL();                 // keep the highlight above re-added layers
  }

  // ---------- Update everything ----------
  function update() {
    rows.forEach(function (r) { r._y = treatedYear(r); });
    var total = 0, tl = 0, trList = [], unList = [];
    rows.forEach(function (r) {
      total += r.len;
      if (isTreated(r)) { tl += r.len; r.f._c = segColor(r); trList.push(r.f); } else { r.f._c = null; unList.push(r.f); }
    });
    var pct = total ? tl / total * 100 : 0;
    $('k1').textContent = (total / 5280).toFixed(1);
    $('k2').textContent = (tl / 5280).toFixed(1);
    $('k3').textContent = pct.toFixed(1) + '%';

    $('yrLabel').textContent = yearSel != null ? 'Only segments first treated in ' + yearSel : 'Treated through ' + curYear();
    $('clearYear').hidden = yearSel == null;

    rebuilding = true;                 // removing layers closes popups; keep the highlight meanwhile
    if (unL) map.removeLayer(unL);
    if (trL) map.removeLayer(trL);
    unL = hinLayer(unList, '#ff6b6b');
    trL = hinLayer(trList, '#51cf66');
    syncLayers();
    rebuilding = false;
    drawHL();
    $('multiNote').hidden = sel.size < 2;
    drawCharts(pct, total);
  }
  function scheduleUpdate() {            // keeps slider dragging smooth
    if (pending) return; pending = true;
    requestAnimationFrame(function () { pending = false; update(); });
  }

  // ---------- Charts ----------
  function drawCharts(pct, total) {
    var ys = rows.filter(function (r) { return r._y != null; }).map(function (r) { return r._y; });
    var y0 = +$('yr').min, y1 = +$('yr').max;
    var labels = [], ann = [], cum = [], colors = [], run = 0;
    for (var y = y0; y <= y1; y++) {
      var l = 0;
      rows.forEach(function (r) { if (r._y === y) l += r.len; });
      run += l; labels.push(String(y));
      ann.push(total ? +(l / total * 100).toFixed(2) : 0);
      cum.push(total ? +(run / total * 100).toFixed(2) : 0);
      var active = yearSel != null ? y === yearSel : y <= curYear();
      colors.push(active ? css('--bar') : css('--line'));
    }
    Chart.defaults.font.family = "'Open Sans', system-ui, sans-serif";
    Chart.defaults.color = css('--muted'); Chart.defaults.borderColor = css('--line');
    var d1 = { labels: labels, datasets: [
      { type: 'line', label: 'Cumulative % treated', data: cum, borderColor: css('--ok'), backgroundColor: css('--ok'), tension: 0.25, order: 1 },
      { type: 'bar', label: 'Treated in year (%)', data: ann, backgroundColor: colors, order: 2 }
    ] };
    if (c1) { c1.data = d1; c1.update('none'); }
    else c1 = new Chart($('c1'), { data: d1, options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: { y: { beginAtZero: true, ticks: { callback: function (v) { return v + '%'; } } } },
      plugins: { legend: { labels: { boxWidth: 12 } } },
      onHover: function (e, els) { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
      // Click a year column: show only the segments first treated that year (click again to clear)
      onClick: function (e) {
        var els = c1.getElementsAtEventForMode(e, 'index', { intersect: false }, true);
        if (!els.length) return;
        var y = +c1.data.labels[els[0].index];
        yearSel = (yearSel === y) ? null : y;
        if (yearSel != null) $('yr').value = y;
        update();
      }
    } });

    var d2 = { labels: ['Treated', 'Not treated'],
      datasets: [{ data: [+pct.toFixed(2), +(100 - pct).toFixed(2)], backgroundColor: [css('--ok'), css('--line')], borderWidth: 0 }] };
    if (c2) { c2.data = d2; c2.update('none'); }
    else c2 = new Chart($('c2'), { type: 'doughnut', data: d2,
      options: { responsive: true, maintainAspectRatio: false, cutout: '65%' },
      plugins: [{ id: 'center', afterDraw: function (ch) {
        var a = ch.chartArea, x = ch.ctx; x.save(); x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillStyle = css('--text'); x.font = '700 26px Montserrat, system-ui, sans-serif';
        x.fillText(ch.data.datasets[0].data[0].toFixed(1) + '%', (a.left + a.right) / 2, (a.top + a.bottom) / 2); x.restore();
      } }] });
  }

  // ---------- Slider / play ----------
  function stopPlay() { if (timer) { clearInterval(timer); timer = null; } $('play').textContent = '▶ Play'; }
  $('yr').oninput = function () { yearSel = null; stopPlay(); scheduleUpdate(); };
  $('clearYear').onclick = function () { yearSel = null; update(); };
  $('play').onclick = function () {
    if (timer) { stopPlay(); return; }
    var s = $('yr'); yearSel = null;
    if (+s.value >= +s.max) s.value = s.min;
    $('play').textContent = '❚❚ Pause';
    update();
    timer = setInterval(function () {
      if (+s.value >= +s.max) { stopPlay(); return; }
      s.value = +s.value + 1; update();
    }, 900);
  };

  // ---------- Other events ----------
  ['lyStreets', 'lyUn', 'lyTr'].forEach(function (id) { $(id).onchange = syncLayers; });
  $('mode').onchange = update;
  $('clear').onclick = function () { sel.clear(); drawChips(); update(); };

  function fetchData(i) {
    return fetch(DATA_URLS[i], { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch(function (err) {
        if (i + 1 < DATA_URLS.length) return fetchData(i + 1);   // try the next location
        throw err;
      });
  }
  fetchData(0).then(load).catch(function (err) {
    $('status').textContent = 'Could not load the data file (' + err.message + '). Put streets_slim.geojson next to index.html or in a data folder, with this exact lower-case name.';
    console.error('Data file failed to load. Tried:', DATA_URLS, err);
  });
})();