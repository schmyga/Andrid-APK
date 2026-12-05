var U = (function () {
    'use strict';

    function qs(sel, root) { return (root || document).querySelector(sel); }
    function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined && text !== null) n.textContent = text;
        return n;
    }

    function clear(node) {
        while (node.firstChild) node.removeChild(node.firstChild);
    }

    function pad2(n) { return n < 10 ? '0' + n : '' + n; }

    function fmtClock(ts) {
        var d = new Date(ts);
        return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }

    function fmtTime(ms) {
        var s = Math.max(0, Math.floor(ms / 1000));
        var h = Math.floor(s / 3600);
        var m = Math.floor((s % 3600) / 60);
        var ss = s % 60;
        return h > 0 ? h + ':' + pad2(m) + ':' + pad2(ss) : pad2(m) + ':' + pad2(ss);
    }

    function dayStart(ts) {
        var d = new Date(ts);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }

    function dayLabel(ts) {
        if (window.I18N) return window.I18N.dayLabel(ts);
        var t0 = dayStart(Date.now());
        var d0 = dayStart(ts);
        if (d0 === t0) return 'Сегодня';
        if (d0 === t0 + 86400000) return 'Завтра';
        if (d0 === t0 - 86400000) return 'Вчера';
        var d = new Date(ts);
        return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1);
    }

    function dayLabelFull(ts) {
        if (window.I18N && window.I18N.dayLabelFull) return window.I18N.dayLabelFull(ts);
        return dayLabel(ts);
    }

    function tr(key, vars) {        return window.I18N ? window.I18N.t(key, vars) : key;
    }

    function isoUtc(ts) {
        return new Date(ts).toISOString().replace(/\.\d{3}Z$/, 'Z');
    }

    /* формат Xtream/XC: 2026-10-29:12-00 (локальное время) */
    function xcDate(ts) {
        var d = new Date(ts);
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
            ':' + pad2(d.getHours()) + '-' + pad2(d.getMinutes());
    }

    function xcDateUtc(ts) {
        var d = new Date(ts);
        return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
            ':' + pad2(d.getUTCHours()) + '-' + pad2(d.getUTCMinutes());
    }

    function flussonicDate(ts) {
        var d = new Date(ts);
        return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) + 'T' +
            pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds());
    }

    function decodeB64Utf8(s) {
        if (!s) return '';
        try {
            var bin = atob(String(s).replace(/[\r\n\s]/g, ''));
            var out = '';
            for (var i = 0; i < bin.length; i++) out += String.fromCharCode(bin.charCodeAt(i));
            try { return decodeURIComponent(escape(out)); } catch (e2) { return out; }
        } catch (e) { return String(s); }
    }

    function unescXml(s) {
        return String(s === undefined || s === null ? '' : s)
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
            .replace(/&#x([0-9a-f]+);/gi, function (m, d) { return String.fromCharCode(parseInt(d, 16)); })
            .replace(/&amp;/g, '&');
    }

    function storageSet(key, value) {
        try {
            localStorage.setItem('androzontv.' + key, JSON.stringify(value));
            return true;
        } catch (e) { return false; }
    }

    function storageGet(key, def) {
        try {
            var raw = localStorage.getItem('androzontv.' + key);
            if (raw === null) return def;
            return JSON.parse(raw);
        } catch (e) { return def; }
    }

    function storageDel(key) {
        try { localStorage.removeItem('androzontv.' + key); } catch (e) {}
    }

    function request(url, opts) {
        opts = opts || {};
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            var finished = false;

            function fail(msg) {
                if (finished) return;
                finished = true;
                reject(new Error(msg));
            }

            try { xhr.open(opts.method || 'GET', url, true); }
            catch (e) { fail(tr('err.badUrl')); return; }

            xhr.timeout = opts.timeout || 30000;
            if (opts.type === 'arraybuffer') xhr.responseType = 'arraybuffer';
            if (opts.headers) {
                for (var k in opts.headers) {
                    if (Object.prototype.hasOwnProperty.call(opts.headers, k)) xhr.setRequestHeader(k, opts.headers[k]);
                }
            }

            xhr.onload = function () {
                if (finished) return;
                if (xhr.status < 200 || xhr.status >= 300) { fail(tr('err.http', { code: xhr.status })); return; }
                if (opts.type === 'json') {
                    var raw = xhr.responseText;
                    /* Большой JSON (каталог фильмов/сериалов на 5–15 МБ) разбираем
                       в следующем кадре, чтобы не зажимать поток нативного сетевого
                       колбэка Tizen. */
                    if (raw && raw.length > 524288) {
                        setTimeout(function () {
                            if (finished) return;
                            try {
                                var parsed = JSON.parse(raw);
                                finished = true;
                                resolve(parsed);
                            } catch (e) { fail(tr('err.json')); }
                        }, 0);
                        return;
                    }
                    try {
                        var data = JSON.parse(raw);
                        finished = true;
                        resolve(data);
                    } catch (e) { fail(tr('err.json')); }
                    return;
                }
                var out = opts.type === 'arraybuffer' ? xhr.response : xhr.responseText;
                finished = true;
                resolve(out);
            };
            xhr.onerror = function () { fail(tr('err.network')); };
            xhr.ontimeout = function () { fail(tr('err.timeout')); };
            xhr.onabort = function () { fail(tr('err.network')); };

            try { xhr.send(opts.body || null); } catch (e) { fail(tr('err.network')); }
        });
    }

    function encodeParams(obj) {
        var parts = [];
        for (var k in obj) {
            if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && obj[k] !== null) {
                parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]));
            }
        }
        return parts.join('&');
    }

    function debounce(fn, ms) {
        var timer = null;
        return function () {
            var self = this, args = arguments;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () { timer = null; fn.apply(self, args); }, ms);
        };
    }

    function hash(s) {
        var h = 5381, i = s.length;
        while (i) h = (h * 33) ^ s.charCodeAt(--i);
        return (h >>> 0).toString(36);
    }

    function isHttpUrl(s) { return /^https?:\/\//i.test(String(s || '')); }

    return {
        qs: qs, qsa: qsa, el: el, clear: clear,
        pad2: pad2, fmtClock: fmtClock, fmtTime: fmtTime,
        dayStart: dayStart, dayLabel: dayLabel, dayLabelFull: dayLabelFull,
        tr: tr,
        isoUtc: isoUtc, xcDate: xcDate, xcDateUtc: xcDateUtc, flussonicDate: flussonicDate,
        decodeB64Utf8: decodeB64Utf8, unescXml: unescXml,
        storageSet: storageSet, storageGet: storageGet, storageDel: storageDel,
        request: request, encodeParams: encodeParams, debounce: debounce, hash: hash,
        isHttpUrl: isHttpUrl
    };
})();
