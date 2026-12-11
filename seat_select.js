(function () {
  'use strict';
  if (window.__tatkalSeatSelectInstalled) return;
  window.__tatkalSeatSelectInstalled = true;

  // Hardcoded fallback map (seat id -> BU: code) derived from SingleSeat.js
  var FALLBACK_MAP = {
    "MyMainDiv1Bus": "BU:AA", "MyMainDiv2Bus": "BU:BB", "MyMainDiv3Bus": "BU:CC",
    "MyMainDiv4Bus": "BU:DD", "MyMainDiv5Bus": "BU:EE", "MyMainDiv6Bus": "BU:FF",
    "MyMainDiv7Bus": "BU:GG", "MyMainDiv8Bus": "BU:HH", "MyMainDiv9Bus": "BU:II",
    "MyMainDiv10Bus": "BU:JJ", "MyMainDiv11Bus": "BU:KK", "MyMainDiv12Bus": "BU:LL",
    "MyMainDiv13Bus": "BU:MM", "MyMainDiv14Bus": "BU:NN", "MyMainDiv15Bus": "BU:OO",
    "MyMainDiv16Bus": "BU:PP", "MyMainDiv17Bus": "BU:QQ", "MyMainDiv18Bus": "BU:SS"
  };

  function buildSeatCodeMap() {
    var map = {};
    try {
      if (typeof window.Busds1 === 'function') {
        var src = window.Busds1.toString();
        var re = /id\s*==\s*"MyMainDiv(\d+)Bus"[\s\S]*?addRemoveVisitors\(\s*'Add'\s*,\s*'(BU:[A-Z]+)'\s*\)/g;
        var m;
        while ((m = re.exec(src)) !== null) {
          map['MyMainDiv' + m[1] + 'Bus'] = m[2];
        }
      }
    } catch (e) {}
    if (Object.keys(map).length === 0) {
      map = FALLBACK_MAP;
    }
    return map;
  }

  function isSeatAvailable(el) {
    if (!el || el.disabled) return false;
    var style = (el.getAttribute('style') || '').toLowerCase();
    var bookedColors = ['rgb(255, 0, 0)', '#ff0000', '#FF0000'.toLowerCase()];
    for (var i = 0; i < bookedColors.length; i++) {
      if (style.indexOf(bookedColors[i]) !== -1) return false;
    }
    var selectedColors = ['rgb(29, 192, 29)', '#1dc01d'];
    for (var i = 0; i < selectedColors.length; i++) {
      if (style.indexOf(selectedColors[i]) !== -1) return false;
    }
    if (style.indexOf('gray') !== -1 || style.indexOf('grey') !== -1 || style.indexOf('#d0d1d3') !== -1 || style.indexOf('208, 209, 211') !== -1) return false;
    try {
      var cs = window.getComputedStyle(el).backgroundColor;
      var mm = cs.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
      if (mm) {
        var r = parseInt(mm[1], 10), g = parseInt(mm[2], 10), b = parseInt(mm[3], 10);
        if (r > 200 && g < 100 && b < 100) return false;
        if (g > 150 && r < 100 && b < 100) return false;
        if (Math.abs(r - g) < 10 && Math.abs(g - b) < 10 && r > 120 && r < 240) return false;
      }
    } catch (e) {}
    return true;
  }

  function selectSeats(targetCount) {
    targetCount = parseInt(targetCount, 10) || 0;
    if (targetCount <= 0) return 0;
    var map = buildSeatCodeMap();
    // collect available seat elements
    var allSeats = document.querySelectorAll('.bus-seat, div[id^="MyMainDiv"][id$="Bus"]');
    var available = [];
    var seen = {};
    for (var i = 0; i < allSeats.length; i++) {
      var el = allSeats[i];
      if (!el || !el.id || !map[el.id]) continue;
      if (seen[el.id]) continue;
      seen[el.id] = true;
      if (isSeatAvailable(el)) {
        available.push(el);
      }
    }
    // sort by seat number for consistent ordering
    available.sort(function (a, b) {
      var na = parseInt((a.id.match(/MyMainDiv(\d+)Bus/) || [0, 0])[1], 10);
      var nb = parseInt((b.id.match(/MyMainDiv(\d+)Bus/) || [0, 0])[1], 10);
      return na - nb;
    });

    var toSelect = available.slice(0, targetCount);
    var selected = 0;
    for (var i = 0; i < toSelect.length; i++) {
      var el = toSelect[i];
      var code = map[el.id]; // e.g. BU:AA
      var letterCode = code.replace('BU:', '');
      try {
        var ok = (typeof window.addRemoveVisitors === 'function')
          ? window.addRemoveVisitors('Add', code)
          : false;
        if (ok) {
          el.style.backgroundColor = '#1dc01d';
          var hdn = document.getElementById('hdnV1');
          if (hdn) {
            if (hdn.value.indexOf(letterCode) === -1) {
              hdn.value = hdn.value + ',' + letterCode;
            }
          }
          selected++;
        }
      } catch (e) {
        console.warn('[TATKAL SAFARI] addRemoveVisitors failed for', el.id, e);
      }
    }
    console.log('[TATKAL SAFARI] Selected', selected, 'of', targetCount, 'seats');
    return selected;
  }

  document.addEventListener('tatkal-select-seats', function (e) {
    var count = 0;
    try { count = (e.detail && e.detail.count) ? parseInt(e.detail.count, 10) : 0; } catch (err) {}
    var selected = selectSeats(count);
    document.dispatchEvent(new CustomEvent('tatkal-seats-done', { detail: { selected: selected } }));
  });
})();
