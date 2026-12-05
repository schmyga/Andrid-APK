/* AndrozonTV — слой адаптации к Android (телефон и ТВ-приставка).
   Подключается ТОЛЬКО в Android-сборке (app/src/main/assets/www/index.html)
   вместо $WEBAPIS/webapis/webapis.js. В браузере и на Tizen окно AndrozonNative
   отсутствует — слой просто выключается, остальной код не замечает подмены.

   Что делает:
   1. Подменяет Tizen webapis.avplay / webapis.network / webapis.productinfo и
      tizen.application мостом window.AndrozonNative (Kotlin: AndroidBridge +
      NativePlayer на Media3/ExoPlayer). js/player.js и js/app.js работают без
      изменений — ровно как на телевизоре: восстановление эфира, варианты
      tracks-v1aN, дорожки, формат кадра, MAC/ID, опрос портала.
   2. Ввод с пульта и экрана:
      • window.__azKey(code) — клавиши, которые WebView сам не переводит в DOM
        (цветные, INFO, MENU, PLAY/PAUSE, FF/RW, CH+/−, BACK) → синтетические
        KeyboardEvent с Tizen-кодами для js/ui.js;
      • window.__azLongPress() — долгое OK на пульте или долгое касание экрана →
        круглое меню цветных кнопок: красная сверху, зелёная справа, жёлтая
        снизу, синяя слева. Кнопка меню шлёт ту же клавишу, что и пульт;
      • на телефоне касание во время просмотра = OK (панель/список каналов).
   3. Экран не 16:9 (телефон 20:9, ТВ 21:9): интерфейс 1920×1080 вписывается и
      центрируется, чёрные поля — по бокам.
   4. Адрес устройства: на экране ожидания подписано «MAC-адрес устройства» или
      «ID устройства», под основным — второй идентификатор, чтобы провайдер мог
      внести любой из них.

   ES5, без зависимостей. */
(function () {
    'use strict';

    var B = window.AndrozonNative;
    if (!B) return;

    function T(key, vars) { return window.I18N ? window.I18N.t(key, vars) : key; }
    function lang() { try { return (window.I18N && window.I18N.lang()) || 'en'; } catch (e) { return 'en'; } }
    function pick(dict) { return dict[lang()] || dict.en; }

    /* ================= платформа ================= */

    var IS_TV = false;
    try { IS_TV = !!B.isTv(); } catch (e) {}
    /* js/config.js грузится после этого файла и создаёт window.ANDROZON заново,
       поэтому версию APK (она же «Сборка» в настройках) и признак платформы
       ставим на DOMContentLoaded — app.js инициализируется позже в том же цикле. */
    document.addEventListener('DOMContentLoaded', function () {
        try {
            var v = B.appVersion();
            if (v && window.ANDROZON) window.ANDROZON.version = v;
            if (window.ANDROZON) window.ANDROZON.platform = 'android';
        } catch (e) {}
    });

    /* ================= бортовой самописец (FlightRecorder JS) ================= */

    function dlog(tag, msg) {
        try {
            if (B && B.diagLog) B.diagLog(String(tag || 'JS'), String(msg == null ? '' : msg));
        } catch (e) {}
    }

    function maskUrl(u) {
        if (!u) return '';
        return String(u)
            .replace(/([?&](?:password|pass|pwd|token)=)[^&#\s]*/gi, '$1***')
            .replace(/(https?:\/\/[^\/:@\s]+:)[^@\/\s]+@/gi, '$1***@');
    }

    var DIAG_TEXT = {
        ru: {
            exporting: 'Сохранение лога диагностики…',
            ok: 'Лог сохранён: {where}',
            err: 'Не удалось сохранить лог',
            hasFreeze: 'Зафиксирован дамп прошлого сбоя/зависания',
            modalTitle: 'Журнал диагностики готов',
            modalSub: 'Скачайте файл .txt на телефон по Wi-Fi или заберите из папки Download',
            wifiHint: 'Наведите камеру телефона на QR-код или откройте этот адрес в браузере телефона / компьютера (в той же сети Wi-Fi):',
            noWifi: 'Локальная сеть Wi-Fi/LAN не обнаружена — используйте путь к файлу ниже.',
            pathLabel: 'Файл сохранён в памяти устройства:',
            srvLabel: 'Копия на сервере: #',
            rhead: 'Сводка ошибок и последние строки сеанса:',
            fhintTv: '▲ ▼ — прокрутка лога · OK или BACK — закрыть окно',
            fhintTouch: 'Прокрутите лог пальцем или отправьте файл кнопкой «Поделиться»',
            shareBtn: 'Поделиться файлом',
            closeBtn: 'Закрыть',
            backBtn: '← Назад'
        },
        de: {
            exporting: 'Diagnoseprotokoll wird gespeichert…',
            ok: 'Protokoll gespeichert: {where}',
            err: 'Protokoll konnte nicht gespeichert werden',
            hasFreeze: 'Absturz-/Hänger-Dump vorhanden',
            modalTitle: 'Diagnoseprotokoll bereit',
            modalSub: 'Laden Sie die .txt-Datei per WLAN aufs Handy oder aus dem Ordner Download',
            wifiHint: 'QR-Code mit der Handykamera scannen oder diese Adresse im Browser öffnen (gleiches WLAN):',
            noWifi: 'Kein lokales WLAN/LAN erkannt — nutzen Sie den Dateipfad unten.',
            pathLabel: 'Gespeicherte Datei auf dem Gerät:',
            srvLabel: 'Server-Kopie: #',
            rhead: 'Fehlerübersicht & letzte Zeilen:',
            fhintTv: '▲ ▼ — Protokoll scrollen · OK oder BACK — schließen',
            fhintTouch: 'Protokoll wischen oder per „Teilen“ senden',
            shareBtn: 'Datei teilen',
            closeBtn: 'Schließen',
            backBtn: '← Zurück'
        },
        en: {
            exporting: 'Saving diagnostic log…',
            ok: 'Log saved: {where}',
            err: 'Could not save diagnostic log',
            hasFreeze: 'Previous freeze/crash dump captured',
            modalTitle: 'Diagnostic log is ready',
            modalSub: 'Download the .txt file to your phone over Wi-Fi or from the Download folder',
            wifiHint: 'Scan the QR code with your phone camera or open this address in your phone/PC browser (same Wi-Fi):',
            noWifi: 'No local Wi-Fi/LAN IP detected — use the file path below.',
            pathLabel: 'Saved on device at:',
            srvLabel: 'Server copy: #',
            rhead: 'Highlights & recent session lines:',
            fhintTv: '▲ ▼ — scroll log · OK or BACK — close',
            fhintTouch: 'Swipe to scroll or tap Share to send the file',
            shareBtn: 'Share file',
            closeBtn: 'Close',
            backBtn: '← Back'
        }
    };

    /* Встроенный автономный генератор QR-кода (ISO/IEC 18004, Byte, ECC-L, до 134 байт → SVG) */
    var qrSvgDataUri = (function () {
        var VERS = [
            null,
            [26, 7, 1, 0],
            [44, 10, 1, 18],
            [70, 15, 1, 22],
            [100, 20, 1, 26],
            [134, 26, 1, 30],
            [172, 18, 2, 34]
        ];
        var FORMAT_L_MASK0 = 0x77C4;
        var EXP = new Array(512), LOG = new Array(256);
        (function () {
            var x = 1, i;
            for (i = 0; i < 255; i++) {
                EXP[i] = x;
                LOG[x] = i;
                x <<= 1;
                if (x & 256) x ^= 0x11d;
            }
            for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
        })();

        function gfMul(a, b) { return (a && b) ? EXP[LOG[a] + LOG[b]] : 0; }

        function rsEncode(data, ecLen) {
            var gen = [1], i, j;
            for (i = 0; i < ecLen; i++) {
                var next = new Array(gen.length + 1);
                for (j = 0; j < next.length; j++) next[j] = 0;
                for (j = 0; j < gen.length; j++) {
                    next[j] ^= gen[j];
                    next[j + 1] ^= gfMul(gen[j], EXP[i]);
                }
                gen = next;
            }
            var rem = new Array(ecLen);
            for (i = 0; i < ecLen; i++) rem[i] = 0;
            for (i = 0; i < data.length; i++) {
                var factor = data[i] ^ rem.shift();
                rem.push(0);
                for (j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
            }
            return rem;
        }

        function utf8Bytes(str) {
            var s = unescape(encodeURIComponent(String(str || '')));
            var out = [];
            for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 255);
            return out;
        }

        return function (text) {
            var bytes = utf8Bytes(text);
            if (!bytes.length) return '';
            var ver = 0, spec = null;
            for (var v = 1; v <= 6; v++) {
                var dataCap = VERS[v][0] - VERS[v][1] * VERS[v][2];
                if (bytes.length + 2 <= dataCap) { ver = v; spec = VERS[v]; break; }
            }
            if (!spec) return '';
            var totalCw = spec[0], ecLen = spec[1], blocks = spec[2], align = spec[3];
            var dataCw = totalCw - ecLen * blocks;

            var bits = [];
            function pushBits(val, len) {
                for (var b = len - 1; b >= 0; b--) bits.push((val >>> b) & 1);
            }
            pushBits(4, 4);
            pushBits(bytes.length, 8);
            for (var bi = 0; bi < bytes.length; bi++) pushBits(bytes[bi], 8);
            var maxBits = dataCw * 8;
            pushBits(0, Math.min(4, maxBits - bits.length));
            while (bits.length % 8 !== 0) bits.push(0);
            var pads = [0xEC, 0x11], pi = 0;
            while (bits.length < maxBits) { pushBits(pads[pi & 1], 8); pi++; }

            var data = [];
            for (var ci = 0; ci < dataCw; ci++) {
                var byteVal = 0;
                for (var bit = 0; bit < 8; bit++) byteVal = (byteVal << 1) | bits[ci * 8 + bit];
                data.push(byteVal);
            }

            var codewords = [];
            if (blocks === 1) {
                codewords = data.concat(rsEncode(data, ecLen));
            } else {
                var half = dataCw / 2;
                var d1 = data.slice(0, half), d2 = data.slice(half);
                var e1 = rsEncode(d1, ecLen), e2 = rsEncode(d2, ecLen);
                for (var k = 0; k < half; k++) codewords.push(d1[k], d2[k]);
                for (var ek = 0; ek < ecLen; ek++) codewords.push(e1[ek], e2[ek]);
            }

            var size = ver * 4 + 17;
            var mod = [], isFunc = [];
            for (var r = 0; r < size; r++) {
                mod[r] = new Array(size);
                isFunc[r] = new Array(size);
            }
            function setF(r2, c2, dark) {
                if (r2 < 0 || c2 < 0 || r2 >= size || c2 >= size) return;
                mod[r2][c2] = !!dark;
                isFunc[r2][c2] = true;
            }
            function finder(r0, c0) {
                for (var dy = -1; dy <= 7; dy++) {
                    for (var dx = -1; dx <= 7; dx++) {
                        var dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
                        setF(r0 + dy, c0 + dx, dist !== 2 && dist !== 4);
                    }
                }
            }
            finder(0, 0);
            finder(0, size - 7);
            finder(size - 7, 0);
            for (var t = 8; t < size - 8; t++) {
                setF(6, t, t % 2 === 0);
                setF(t, 6, t % 2 === 0);
            }
            if (align > 0) {
                for (var ay = -2; ay <= 2; ay++) {
                    for (var ax = -2; ax <= 2; ax++) {
                        setF(align + ay, align + ax, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
                    }
                }
            }
            setF(size - 8, 8, true);

            for (var fi = 0; fi < 15; fi++) {
                var fbit = ((FORMAT_L_MASK0 >>> fi) & 1) === 1;
                if (fi < 6) setF(fi, 8, fbit);
                else if (fi < 8) setF(fi + 1, 8, fbit);
                else if (fi === 8) setF(8, 7, fbit);
                else setF(8, 14 - fi, fbit);
                if (fi < 8) setF(8, size - 1 - fi, fbit);
                else setF(size - 15 + fi, 8, fbit);
            }

            var allBits = [];
            for (var wi = 0; wi < codewords.length; wi++) {
                for (var wb = 7; wb >= 0; wb--) allBits.push((codewords[wi] >>> wb) & 1);
            }
            var bitIdx = 0, upward = true;
            for (var right = size - 1; right >= 1; right -= 2) {
                if (right === 6) right = 5;
                for (var vert = 0; vert < size; vert++) {
                    var row = upward ? (size - 1 - vert) : vert;
                    for (var j2 = 0; j2 < 2; j2++) {
                        var col = right - j2;
                        if (!isFunc[row][col]) {
                            var dk = bitIdx < allBits.length ? (allBits[bitIdx++] === 1) : false;
                            if ((row + col) % 2 === 0) dk = !dk;
                            mod[row][col] = dk;
                        }
                    }
                }
                upward = !upward;
            }

            var pad = 3, dim = size + pad * 2, d = [];
            for (var y = 0; y < size; y++) {
                for (var x = 0; x < size; x++) {
                    if (mod[y][x]) d.push('M' + (x + pad) + ',' + (y + pad) + 'h1v1h-1z');
                }
            }
            var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges">' +
                '<rect width="' + dim + '" height="' + dim + '" fill="#fff"/>' +
                '<path d="' + d.join('') + '" fill="#000"/></svg>';
            return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
        };
    })();

    var logModalEl = null;
    var logModalOpen = false;
    var logModalBtnIdx = 0;
    var logModalBtns = [];
    var logModalPre = null;

    function closeLogModal() {
        if (!logModalOpen) return;
        logModalOpen = false;
        if (logModalEl) logModalEl.className = '';
        try { if (B && B.stopLogServer) B.stopLogServer(); } catch (e) {}
    }

    function focusLogModalBtn(idx) {
        if (!logModalBtns.length) return;
        logModalBtnIdx = Math.max(0, Math.min(logModalBtns.length - 1, idx));
        for (var i = 0; i < logModalBtns.length; i++) {
            logModalBtns[i].el.className = 'az-log-btn' +
                (logModalBtns[i].primary ? ' primary' : '') +
                (i === logModalBtnIdx ? ' focused' : '');
        }
    }

    function openLogModal(info) {
        var dt = pick(DIAG_TEXT);
        var appRoot = document.getElementById('app') || document.body;
        if (!logModalEl) {
            logModalEl = document.createElement('div');
            logModalEl.id = 'az-log-modal';
            logModalEl.addEventListener('click', function (ev) {
                if (ev.target === logModalEl) closeLogModal();
            });
            appRoot.appendChild(logModalEl);
        }
        while (logModalEl.firstChild) logModalEl.removeChild(logModalEl.firstChild);
        logModalBtns = [];

        var panel = document.createElement('div');
        panel.className = 'az-log-panel';

        var head = document.createElement('div');
        head.className = 'az-log-head';
        var hLeft = document.createElement('div');
        var title = document.createElement('div');
        title.className = 'az-log-title';
        title.textContent = dt.modalTitle;
        var sub = document.createElement('div');
        sub.className = 'az-log-sub';
        sub.textContent = dt.modalSub;
        hLeft.appendChild(title);
        hLeft.appendChild(sub);
        head.appendChild(hLeft);
        panel.appendChild(head);

        var body = document.createElement('div');
        body.className = 'az-log-body';

        var left = document.createElement('div');
        left.className = 'az-log-left';

        var qrTarget = (info && (info.dlUrl || info.lanUrl)) || '';
        if (qrTarget) {
            var qrUri = qrSvgDataUri(qrTarget);
            if (qrUri) {
                var qrImg = document.createElement('img');
                qrImg.className = 'az-log-qr';
                qrImg.src = qrUri;
                qrImg.alt = qrTarget;
                left.appendChild(qrImg);
            }
            var urlNode = document.createElement('div');
            urlNode.className = 'az-log-url';
            urlNode.textContent = info.lanUrl || qrTarget;
            left.appendChild(urlNode);

            var wHint = document.createElement('div');
            wHint.className = 'az-log-wifi-hint';
            wHint.textContent = dt.wifiHint;
            left.appendChild(wHint);
        } else {
            var noW = document.createElement('div');
            noW.className = 'az-log-wifi-hint';
            noW.textContent = dt.noWifi;
            left.appendChild(noW);
        }

        var pathBox = document.createElement('div');
        pathBox.className = 'az-log-path-box';
        var pLab = document.createElement('div');
        pLab.className = 'az-log-path-label';
        pLab.textContent = dt.pathLabel + (info && info.sizeKb ? ' (' + info.sizeKb + ' KB)' : '');
        var pVal = document.createElement('div');
        pVal.className = 'az-log-path-val';
        var pText = (info && info.fullPath) || 'Download';
        if (info && info.serverId) pText += '\n' + dt.srvLabel + info.serverId;
        pVal.textContent = pText;
        pathBox.appendChild(pLab);
        pathBox.appendChild(pVal);
        left.appendChild(pathBox);

        var right = document.createElement('div');
        right.className = 'az-log-right';
        var rHead = document.createElement('div');
        rHead.className = 'az-log-rhead';
        rHead.textContent = dt.rhead;
        logModalPre = document.createElement('pre');
        logModalPre.className = 'az-log-pre';
        logModalPre.textContent = (info && info.highlights) || '(OK)';
        right.appendChild(rHead);
        right.appendChild(logModalPre);

        body.appendChild(left);
        body.appendChild(right);
        panel.appendChild(body);

        var foot = document.createElement('div');
        foot.className = 'az-log-foot';
        var fHint = document.createElement('div');
        fHint.className = 'az-log-fhint';
        fHint.textContent = IS_TV ? dt.fhintTv : dt.fhintTouch;
        foot.appendChild(fHint);

        var btns = document.createElement('div');
        btns.className = 'az-log-btns';

        if (!IS_TV && B && B.shareExportedLog) {
            var shareBtn = document.createElement('div');
            shareBtn.className = 'az-log-btn primary';
            shareBtn.textContent = dt.shareBtn;
            shareBtn.addEventListener('click', function () {
                try { B.shareExportedLog(); } catch (e) {}
            });
            btns.appendChild(shareBtn);
            logModalBtns.push({
                el: shareBtn,
                primary: true,
                run: function () { try { B.shareExportedLog(); } catch (e) {} }
            });
        }

        var closeBtn = document.createElement('div');
        closeBtn.className = 'az-log-btn' + (IS_TV ? ' primary' : '');
        closeBtn.textContent = dt.closeBtn;
        closeBtn.addEventListener('click', function () { closeLogModal(); });
        btns.appendChild(closeBtn);
        logModalBtns.push({
            el: closeBtn,
            primary: IS_TV,
            run: function () { closeLogModal(); }
        });

        foot.appendChild(btns);
        panel.appendChild(foot);
        logModalEl.appendChild(panel);
        logModalEl.className = 'show';
        logModalOpen = true;
        focusLogModalBtn(0);
    }

    document.addEventListener('keydown', function (ev) {
        if (!logModalOpen) return;
        var c = ev.keyCode || ev.which || 0;
        if (c === 10009 || c === 27 || c === 8) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            closeLogModal();
            return;
        }
        if (c === 38) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            if (logModalPre) logModalPre.scrollTop = Math.max(0, logModalPre.scrollTop - 120);
            return;
        }
        if (c === 40) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            if (logModalPre) logModalPre.scrollTop += 120;
            return;
        }
        if (c === 37) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            focusLogModalBtn(logModalBtnIdx - 1);
            return;
        }
        if (c === 39) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            focusLogModalBtn(logModalBtnIdx + 1);
            return;
        }
        if (c === 13) {
            ev.preventDefault();
            ev.stopImmediatePropagation();
            var b = logModalBtns[logModalBtnIdx];
            if (b && b.run) b.run();
        }
    }, true);

    window.AZDiag = {
        log: dlog,
        qrSvgDataUri: qrSvgDataUri,
        exportLogs: function () {
            try {
                var portal = (window.ANDROZON && (window.ANDROZON.portal || window.ANDROZON.portalUrl)) || '';
                if (B && B.exportDiagnostics) B.exportDiagnostics(String(portal));
            } catch (e) {
                dlog('JS-ERR', 'exportLogs failed: ' + (e && e.message ? e.message : e));
            }
        },
        closeModal: closeLogModal,
        hasLastFreeze: function () {
            try { return !!(B && B.hasLastFreeze && B.hasLastFreeze()); } catch (e) { return false; }
        }
    };

    window.__azDiagEvent = function (state, value) {
        try {
            var dt = pick(DIAG_TEXT);
            if (state === 'ok_json') {
                var info = {};
                try { info = JSON.parse(String(value || '{}')); } catch (e0) {}
                openLogModal(info);
                return;
            }
            if (!window.UI || !window.UI.toast) return;
            if (state === 'progress') {
                window.UI.toast(dt.exporting);
            } else if (state === 'ok') {
                window.UI.toast(dt.ok.replace('{where}', String(value || 'Download')));
            } else if (state === 'error') {
                window.UI.toast(dt.err + (value ? ' (' + value + ')' : ''), true);
            }
        } catch (e) {}
    };

    /* Глобальные ошибки JS и необработанные промисы */
    window.addEventListener('error', function (ev) {
        try {
            var stack = ev && ev.error && ev.error.stack ? (' | ' + String(ev.error.stack).replace(/\s+/g, ' ').substring(0, 500)) : '';
            dlog('JS-ERR', (ev.message || 'error') + ' @ ' + (ev.filename || '?') + ':' + (ev.lineno || 0) + ':' + (ev.colno || 0) + stack);
        } catch (e) {}
    });
    window.addEventListener('unhandledrejection', function (ev) {
        try {
            var r = ev ? ev.reason : '';
            var msg = (r && r.stack) ? String(r.stack).replace(/\s+/g, ' ').substring(0, 500) : String(r);
            dlog('JS-REJ', msg);
        } catch (e) {}
    });

    /* Перехват всех сетевых запросов XMLHttpRequest: видно зависшие и долгие ответы */
    var xhrSeq = 0;
    var inFlightXhrs = [];
    (function patchXhr() {
        var XHR = window.XMLHttpRequest;
        if (!XHR || !XHR.prototype || !XHR.prototype.open || !XHR.prototype.send || XHR.prototype.__azPatched) return;
        XHR.prototype.__azPatched = true;
        var origOpen = XHR.prototype.open;
        var origSend = XHR.prototype.send;

        function removeInFlight(id) {
            for (var i = inFlightXhrs.length - 1; i >= 0; i--) {
                if (inFlightXhrs[i].id === id) inFlightXhrs.splice(i, 1);
            }
        }

        XHR.prototype.open = function (method, url) {
            this.__azId = ++xhrSeq;
            this.__azMethod = String(method || 'GET').toUpperCase();
            this.__azUrl = maskUrl(url);
            return origOpen.apply(this, arguments);
        };

        XHR.prototype.send = function (body) {
            var self = this;
            var id = self.__azId || (++xhrSeq);
            var method = self.__azMethod || 'GET';
            var url = self.__azUrl || '';
            var t0 = Date.now();
            var finished = false;
            var bodyLen = body ? (typeof body === 'string' ? body.length : (body.byteLength || 0)) : 0;
            inFlightXhrs.push({ id: id, m: method, u: url.substring(0, 120), t0: t0 });
            dlog('XHR', '#' + id + ' -> ' + method + ' ' + url + (bodyLen ? ' (body=' + bodyLen + 'B)' : ''));

            function done(kind) {
                if (finished) return;
                finished = true;
                removeInFlight(id);
                var dur = Date.now() - t0;
                var st = 0;
                var sz = 0;
                try { st = self.status || 0; } catch (e0) {}
                try {
                    if (!self.responseType || self.responseType === 'text') {
                        sz = self.responseText ? self.responseText.length : 0;
                    } else if (self.response && self.response.byteLength != null) {
                        sz = self.response.byteLength;
                    }
                } catch (e1) {}
                dlog('XHR', '#' + id + ' <- ' + kind + ' status=' + st + ' dur=' + dur + 'ms size=' + sz + ' url=' + url);
            }

            if (typeof self.addEventListener === 'function') {
                self.addEventListener('load', function () { done('OK'); });
                self.addEventListener('error', function () { done('ERR'); });
                self.addEventListener('timeout', function () { done('TIMEOUT'); });
                self.addEventListener('abort', function () { done('ABORT'); });
            }
            return origSend.apply(this, arguments);
        };
    })();

    function currentUiSnapshot() {
        var snap = { screen: '', overlay: '', tab: '', ch: '', pState: '', pLive: false, xhr: [], dom: 0 };
        try {
            var st = window.UI && window.UI.state;
            if (st) {
                snap.screen = st.screen || '';
                snap.overlay = st.overlay || '';
                snap.tab = st.homeTab || '';
                if (st.currentChannel) {
                    snap.ch = (st.currentChannel.num || '') + ':' + String(st.currentChannel.name || '').substring(0, 40);
                }
            }
            var P = window.Player;
            if (P) {
                var act = typeof P.isActive === 'function' ? P.isActive() : false;
                var pau = typeof P.isPaused === 'function' ? P.isPaused() : false;
                snap.pState = !act ? 'idle' : (pau ? 'paused' : 'playing');
                snap.pLive = typeof P.isLive === 'function' ? !!P.isLive() : !!P.isLive;
            }
            var now = Date.now();
            for (var i = 0; i < inFlightXhrs.length && i < 5; i++) {
                var x = inFlightXhrs[i];
                snap.xhr.push('#' + x.id + ' ' + x.m + ' ' + (now - x.t0) + 'ms ' + x.u);
            }
            if (document && document.getElementsByTagName) {
                snap.dom = document.getElementsByTagName('*').length;
            }
        } catch (e) {}
        return snap;
    }

    /* Детектор подвисаний цикла событий JS (>400 мс блокировки потока) + пульс для сторожа */
    (function startJsMonitors() {
        var lastTick = Date.now();
        var lastHb = 0;
        function resetLagClock() { lastTick = Date.now(); }
        document.addEventListener('visibilitychange', resetLagClock, false);
        window.addEventListener('focus', resetLagClock, false);
        setInterval(function () {
            var now = Date.now();
            var delta = now - lastTick;
            lastTick = now;
            if (delta > 900 && !document.hidden) {
                var snap = currentUiSnapshot();
                dlog('JS-LAG', 'event-loop blocked for ' + (delta - 500) + 'ms screen=' + snap.screen + ' ov=' + snap.overlay + ' ch=' + snap.ch + ' dom=' + snap.dom);
            }
            if (now - lastHb >= 1500) {
                lastHb = now;
                try {
                    if (B && B.diagHeartbeat) B.diagHeartbeat(JSON.stringify(currentUiSnapshot()));
                } catch (e) {}
            }
        }, 500);
    })();

    /* Запись клавиш и кликов на уровне DOM */
    document.addEventListener('keydown', function (ev) {
        try {
            var st = (window.UI && window.UI.state) || {};
            dlog('DOM-KEY', 'keyCode=' + ev.keyCode + ' key=' + (ev.key || '') + ' screen=' + (st.screen || '') + ' ov=' + (st.overlay || ''));
        } catch (e) {}
    }, true);

    document.addEventListener('click', function (ev) {
        try {
            var el = ev.target;
            if (!el) return;
            var desc = (el.tagName || '') + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
            var txt = String(el.textContent || '').replace(/\s+/g, ' ').trim().substring(0, 40);
            dlog('DOM-CLICK', desc + (txt ? ' "' + txt + '"' : ''));
        } catch (e) {}
    }, true);

    /* ================= плеер: webapis.avplay поверх NativePlayer ================= */

    var av = {
        listener: null,
        preparing: false,
        prepOk: null,
        prepErr: null,
        url: ''
    };

    function jparse(s, def) {
        try { return s ? JSON.parse(s) : def; } catch (e) { return def; }
    }
    function dropPrepare() {
        av.preparing = false;
        av.prepOk = null;
        av.prepErr = null;
    }

    av.open = function (url) {
        av.url = String(url || '');
        dropPrepare();
        B.playerOpen(av.url);
    };
    /* На Tizen prepareAsync зовёт один из колбэков; здесь NativePlayer сообщает
       о готовности/ошибке событием 'prepared' / 'error' (см. __azPlayerEvent). */
    av.prepareAsync = function (ok, err) {
        av.prepOk = ok || null;
        av.prepErr = err || null;
        av.preparing = true;
        B.playerPrepare();
    };
    av.play = function () { B.playerPlay(); B.keepScreenOn(true); refreshAudioInfo(); };
    av.pause = function () { B.playerPause(); };
    av.stop = function () { dropPrepare(); av.listener = null; B.playerStop(); B.keepScreenOn(false); };
    av.close = function () { dropPrepare(); av.listener = null; B.playerClose(); B.keepScreenOn(false); };
    av.seekTo = function (ms) { B.playerSeek(Math.max(0, parseInt(ms, 10) || 0)); };
    av.getCurrentTime = function () { return B.playerPosition() || 0; };
    av.getDuration = function () { return B.playerDuration() || 0; };
    av.getTotalTrackInfo = function () { return jparse(B.playerTotalTracks(), []); };
    av.getCurrentStreamInfo = function () { return jparse(B.playerCurrentStreams(), []); };
    av.getVideoSize = function () { return jparse(B.playerVideoSize(), { width: 0, height: 0 }); };
    av.setSelectTrack = function (type, index) {
        return !!B.playerSelectTrack(String(type), parseInt(index, 10) || 0);
    };
    av.setDisplayMethod = function (mode) { B.playerDisplayMethod(String(mode)); };
    /* буферами и прямоугольником видео заведует ExoPlayer/PlayerView;
       из PLAYER_BUFFER_FOR_PLAY узнаём live (3 с) или архив/VOD (2 с), чтобы
       на архивных HLS без #EXT-X-ENDLIST стартовать с 0 мс, а не с live-края */
    av.setDisplayRect = function () {};
    av.setBufferingParam = function (param, unit, val) {
        if (param === 'PLAYER_BUFFER_FOR_PLAY' && B.playerSetLive) {
            try { B.playerSetLive((parseInt(val, 10) || 0) >= 3); } catch (e) {}
        }
    };
    av.setTimeoutForBuffering = function () {};
    av.setListener = function (l) { av.listener = l || null; };
    av.jumpForward = function () {};
    av.jumpBackward = function () {};

    window.webapis = window.webapis || {};
    window.webapis.avplay = av;

    /* События плеера из Kotlin. Имена — как у AVPlay (onbufferingstart, …),
       чтобы listener из js/player.js подошёл без изменений. */
    /* Кодек и декодер текущей звуковой дорожки — для панели плеера (значок
       «Формат: AC3 5.1 · FFmpeg»): сразу видно, чем декодируется звук. */
    function refreshAudioInfo() {
        try {
            var P = window.Player;
            if (!P || !P.setAudioInfo) return;
            P.setAudioInfo(jparse(B.playerAudioInfo ? B.playerAudioInfo() : '', null));
        } catch (e) {}
    }

    window.__azPlayerEvent = function (name, value) {
        try {
            if (name === 'prepared') {
                var ok = av.prepOk;
                dropPrepare();
                refreshAudioInfo();
                if (ok) ok();
                return;
            }
            if (name === 'bufferingcomplete') refreshAudioInfo();
            if (name === 'error') {
                var err = { name: String(value || ''), message: String(value || '') };
                if (av.preparing) {
                    /* ошибка до готовности = ошибка prepareAsync, как на Tizen */
                    var cb = av.prepErr;
                    dropPrepare();
                    if (cb) cb(err);
                    return;
                }
                if (av.listener && av.listener.onerror) av.listener.onerror(err);
                return;
            }
            var l = av.listener;
            if (!l) return;
            if (name === 'bufferingstart') { if (l.onbufferingstart) l.onbufferingstart(); }
            else if (name === 'bufferingcomplete') { if (l.onbufferingcomplete) l.onbufferingcomplete(); }
            else if (name === 'currentplaytime') { if (l.oncurrentplaytime) l.oncurrentplaytime(value || 0); }
            else if (name === 'completed') { if (l.onstreamcompleted) l.onstreamcompleted(); }
        } catch (e) {}
    };

    /* ================= адрес устройства: MAC / ID ================= */

    var netListeners = [];

    window.webapis.network = {
        getMac: function () { return B.getMac() || ''; },
        addNetworkStateChangeListener: function (cb) { netListeners.push(cb); return netListeners.length; },
        removeNetworkStateChangeListener: function (id) {
            if (id > 0 && id <= netListeners.length) netListeners[id - 1] = null;
        }
    };
    window.webapis.productinfo = {
        getDuid: function () { return B.getDeviceId() || ''; },
        getModel: function () { return B.deviceModel() || ''; }
    };

    /* Сеть поднялась/сменилась после старта — js/app.js (watchNetwork) пробует MAC ещё раз */
    window.__azNetworkChanged = function () {
        for (var i = 0; i < netListeners.length; i++) {
            try { if (netListeners[i]) netListeners[i](); } catch (e) {}
        }
    };

    /* Ушли в фон: js/app.js делает то же по visibilitychange; здесь — надёжно,
       до остановки JS-таймеров, чтобы в фоне не шёл звук. */
    window.__azBackground = function () {
        try {
            var P = window.Player;
            if (P && P.isActive() && !P.isPaused()) P.togglePause();
        } catch (e) {}
    };

    /* События скачивания и установки APK-обновления из ApkUpdater.kt */
    var lastUpdBucket = -1;
    function setUpdateRowBtn(text) {
        try {
            var row = document.querySelector('#settings-list .sitem[data-action="update"] .btn');
            if (row && text) row.textContent = text;
        } catch (e) {}
    }

    window.__azUpdateEvent = function (state, value) {
        try {
            if (!window.UI || !UI.toast) return;
            if (state === 'progress') {
                var pct = Math.max(0, Math.min(100, parseInt(value, 10) || 0));
                setUpdateRowBtn(pct + '%…');
                var bucket = Math.floor(pct / 20);
                if (pct === 0) lastUpdBucket = -1;
                if (bucket !== lastUpdBucket || pct === 100) {
                    lastUpdBucket = bucket;
                    UI.toast(T('update.downloading', { p: pct }));
                }
            } else if (state === 'progress_mb') {
                var mb = String(value || '0');
                setUpdateRowBtn(mb + ' MB…');
                UI.toast(T('update.downloadingMb', { mb: mb }));
            } else if (state === 'installing') {
                lastUpdBucket = -1;
                setUpdateRowBtn('✓');
                UI.toast(T('update.installing'));
            } else if (state === 'permission') {
                lastUpdBucket = -1;
                UI.toast(T('update.permission'));
            } else if (state === 'error') {
                lastUpdBucket = -1;
                var newer = window.App && App.hasUpdate && App.hasUpdate();
                setUpdateRowBtn(T(newer ? 'settings.updateBtn' : 'settings.checkBtn'));
                var detail = value ? ' (' + value + ')' : '';
                UI.toast(T('update.failed') + detail, true);
            }
        } catch (e) {}
    };

    /* ================= tizen.application (выход, открытие ссылок) ================= */

    function ApplicationControl(operation, data) {
        this.operation = operation;
        this.data = data;
        this.uri = typeof data === 'string' ? data : '';
    }

    window.tizen = {
        application: {
            ApplicationControl: ApplicationControl,
            getCurrentApplication: function () {
                return { exit: function () { B.exit(); } };
            },
            launchAppControl: function (ctrl, appId, success, fail) {
                var url = ctrl && (ctrl.uri || (typeof ctrl.data === 'string' ? ctrl.data : ''));
                try {
                    if (url) { B.openUrl(url); if (success) success(); return; }
                } catch (e) {}
                if (fail) fail();
            },
            launch: function () {},
            exit: function () { B.exit(); }
        },
        /* цветные клавиши на Android приходят через MainActivity.dispatchKeyEvent */
        tvinputdevice: {
            registerKey: function () {},
            unregisterKey: function () {},
            registerKeyBatch: function () {}
        }
        /* systeminfo намеренно нет: js/app.js проверяет его наличие и идёт мимо */
    };

    /* ================= клавиши ================= */

    /* Tizen-коды → имена клавиш Tizen (KEY_BY_NAME в js/ui.js) */
    var KEY_NAME = {
        13: 'Enter', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
        27: 'Escape', 8: 'Backspace',
        10009: 'Escape', 10182: 'Exit', 457: 'Info', 458: 'Guide', 10135: 'Tools',
        415: 'MediaPlay', 19: 'MediaPause', 10252: 'MediaPlayPause', 413: 'MediaStop',
        417: 'MediaFastForward', 412: 'MediaRewind', 427: 'ChannelUp', 428: 'ChannelDown',
        403: 'ColorF0Red', 404: 'ColorF1Green', 405: 'ColorF2Yellow', 406: 'ColorF3Blue'
    };
    var NAME_CODE = {};
    (function () {
        for (var k in KEY_NAME) if (Object.prototype.hasOwnProperty.call(KEY_NAME, k)) NAME_CODE[KEY_NAME[k]] = +k;
    })();

    function domCode(e) {
        var code = e.keyCode || e.which || 0;
        if (e.key && NAME_CODE[e.key] !== undefined) code = NAME_CODE[e.key];
        return code;
    }

    /* Синтетическое нажатие: документ слушает keydown в capture (js/ui.js),
       событие на document попадает и туда, и в наш window-capture раньше него. */
    function fireKey(code) {
        var name = KEY_NAME[code] || '';
        var ev;
        try {
            ev = new KeyboardEvent('keydown', {
                key: name, code: name, keyCode: code, which: code,
                bubbles: true, cancelable: true
            });
        } catch (e) {
            ev = document.createEvent('KeyboardEvent');
            ev.initKeyboardEvent('keydown', true, true, window, name, 0, '', false, '', '', false, '');
        }
        /* страховка: часть сборок WebView игнорирует keyCode в конструкторе */
        try {
            if (ev.keyCode !== code) {
                Object.defineProperty(ev, 'keyCode', { value: code });
                Object.defineProperty(ev, 'which', { value: code });
            }
        } catch (e2) {}
        document.dispatchEvent(ev);
    }

    /* ================= круглое меню цветных кнопок ================= */

    var WHEEL = [
        { code: 403, cls: 'red' },     /* вверх    — красная  (избранное / напоминание) */
        { code: 404, cls: 'green' },   /* вправо   — зелёная  (аудио / программа) */
        { code: 405, cls: 'yellow' },  /* вниз     — жёлтая   (формат кадра) */
        { code: 406, cls: 'blue' }     /* влево    — синяя    (настройки) */
    ];
    var WHEEL_TEXT = {
        ru: {
            red: 'Избранное', green: 'Аудио', yellow: 'Формат', blue: 'Настройки',
            close: 'OK / BACK — закрыть',
            hint: 'Долгое нажатие OK или долгое касание экрана — цветные кнопки пульта'
        },
        de: {
            red: 'Favoriten', green: 'Audio', yellow: 'Format', blue: 'Einstellungen',
            close: 'OK / ZURÜCK – schließen',
            hint: 'Langes OK oder langes Tippen auf den Bildschirm – Farbtasten der Fernbedienung'
        },
        en: {
            red: 'Favorites', green: 'Audio', yellow: 'Aspect', blue: 'Settings',
            close: 'OK / BACK — close',
            hint: 'Long OK or long tap on the screen — remote color buttons'
        }
    };

    var wheel = null, wheelDim = null, wheelOpen = false, wheelTimer = null;

    function paintWheel() {
        if (!wheel) return;
        var t = pick(WHEEL_TEXT);
        var btns = wheel.querySelectorAll('.az-wheel-btn');
        for (var i = 0; i < btns.length; i++) {
            var n = btns[i].querySelector('.az-wheel-name');
            if (n) n.textContent = t[WHEEL[i].cls];
        }
        var c = wheel.querySelector('.az-wheel-center');
        if (c) c.textContent = t.close;
    }

    function buildWheel() {
        var root = document.getElementById('app') || document.body;

        wheelDim = document.createElement('div');
        wheelDim.id = 'az-wheel-dim';
        wheelDim.className = 'hidden';
        wheelDim.addEventListener('click', function () { closeWheel(); });
        root.appendChild(wheelDim);

        wheel = document.createElement('div');
        wheel.id = 'az-wheel';
        var disc = document.createElement('div');
        disc.className = 'az-wheel-disc';
        wheel.appendChild(disc);
        for (var i = 0; i < WHEEL.length; i++) {
            (function (seg) {
                var b = document.createElement('div');
                b.className = 'az-wheel-btn ' + seg.cls;
                b.setAttribute('data-code', String(seg.code));
                var dot = document.createElement('span');
                dot.className = 'az-wheel-dot';
                var nm = document.createElement('span');
                nm.className = 'az-wheel-name';
                b.appendChild(dot);
                b.appendChild(nm);
                b.addEventListener('click', function (e) {
                    e.stopPropagation();
                    pressWheel(seg.code);
                });
                wheel.appendChild(b);
            })(WHEEL[i]);
        }
        var center = document.createElement('div');
        center.className = 'az-wheel-center';
        wheel.appendChild(center);
        wheel.addEventListener('click', function (e) {
            if (e.target === wheel || e.target === disc) closeWheel();
        });
        root.appendChild(wheel);
        paintWheel();
    }

    function openWheel() {
        if (wheelOpen) return;
        if (!wheel) buildWheel();
        wheelOpen = true;
        wheelDim.classList.remove('hidden');
        wheel.classList.add('show');
        armWheel();
    }

    function closeWheel() {
        if (!wheelOpen) return;
        wheelOpen = false;
        if (wheelTimer) { clearTimeout(wheelTimer); wheelTimer = null; }
        if (wheel) wheel.classList.remove('show');
        if (wheelDim) wheelDim.classList.add('hidden');
    }

    function armWheel() {
        if (wheelTimer) clearTimeout(wheelTimer);
        wheelTimer = setTimeout(closeWheel, 10000);
    }

    function pressWheel(code) {
        closeWheel();
        fireKey(code);
    }

    /* Долгое OK / долгое касание: открыть или закрыть меню */
    window.__azLongPress = function () {
        if (wheelOpen) closeWheel(); else openWheel();
    };

    /* Пока меню открыто, стрелки нажимают кнопки по расположению, OK/BACK
       закрывают; слушаем на window в capture — раньше js/ui.js на document. */
    window.addEventListener('keydown', function (e) {
        if (!wheelOpen) return;
        var code = domCode(e);
        e.preventDefault();
        e.stopPropagation();
        if (code === 38) pressWheel(403);
        else if (code === 39) pressWheel(404);
        else if (code === 40) pressWheel(405);
        else if (code === 37) pressWheel(406);
        else if (code === 13 || code === 27 || code === 8 || code === 10009) closeWheel();
        else { closeWheel(); fireKey(code); }
    }, true);

    /* Клавиши от MainActivity: цветные, INFO, MENU, медиа, BACK, Enter после
       короткого OK */
    window.__azKey = function (code) {
        code = parseInt(code, 10) || 0;
        if (!code) return;
        fireKey(code);
    };

    /* ================= сенсорный экран телефона =================
       Интерфейс рассчитан на пульт: фокус ходит стрелками, OK активирует.
       На телефоне те же действия делаем жестами — ui.js не меняется:
         • касание строки канала / плитки фильма — переход к элементу стрелками
           (как пультом, с листанием страниц по 100) и нажатие OK; то же для
           программы в EPG, сезона/серии в карточке, строк настроек;
         • касание категории слева — переход к ней, фокус уходит в список;
         • свайп — стрелка той же стороны: вправо → ▶, влево → ◀, вниз → ▼, вверх → ▲
           (программа, сезоны, настройки; в списке каналов ▶ = программа/архив).
           Список, который прокручивается пальцем, едет сам, а фокус идёт за ним;
           стрелки — только у края списка (следующая страница). При просмотре
           свайп вверх/вниз переключает канал, вправо — программа/архив;
         • касание карточки «канал · что идёт» (инфо справа в списке или в панели
           плеера) — программа/архив канала;
         • касание во время просмотра (видео без списка) — OK: список каналов;
         • долгое касание — круглое меню цветных кнопок (см. выше). */
    var SWIPE_STEP = 48;          // пикселей жеста на одно нажатие стрелки
    var SWIPE_SEEK_STEP = 110;    // в фильме/архиве: одно ◀ ▶ на столько пикселей
    var SWIPE_ARCHIVE_PX = 70;    // в эфире: свайп вправо шире этого — программа/архив
    var SWIPE_CLICK_MS = 400;     // click сразу после свайпа игнорируем
    var touch = null, lastSwipeAt = 0;
    var seekDrag = null;          // перемотка пальцем по полосе: { x0, ratio, moved }
    var archiveFired = false;     // свайп вправо в эфире срабатывает один раз за жест
    var lastTouchAt = 0;          // последнее касание (нативный скролл списка — только при касании)
    var suppressSyncUntil = 0;    // после стрелок от свайпа фокус списка не «догоняет» прокрутку

    /* Ближайший прокручиваемый предок — список, который WebView катает сам. */
    function scrollableAt(el) {
        var node = el;
        while (node && node !== document.body && node !== document) {
            if (node.scrollHeight > node.clientHeight + 2) {
                var cs = window.getComputedStyle ? window.getComputedStyle(node) : null;
                if (cs && /auto|scroll/.test(cs.overflowY)) return node;
            }
            node = node.parentNode;
        }
        return null;
    }

    /* dy < 0 — палец вверх (список едет вниз). */
    function canScroll(box, dy) {
        if (!box) return false;
        if (dy < 0) return box.scrollTop + box.clientHeight < box.scrollHeight - 2;
        return box.scrollTop > 2;
    }

    /* Полоса прогресса в панели плеера: на телефоне её ведут пальцем (как
       ползунок). Пока панель спрятана (нет класса ui) или идёт эфир (класс
       live) — касание полосы не перематывает. */
    function seekBarAt(x, y) {
        var st = uiState();
        if (!st || !st.playerOpen || st.browseOver || st.supportOpen || st.pauseOpen ||
            st.exitOpen || st.epgOpen) return null;
        var ov = document.getElementById('ov-player');
        if (!ov || !ov.classList.contains('ui') || ov.classList.contains('live')) return null;
        var bar = document.getElementById('p-progress');
        if (!bar) return null;
        var r = bar.getBoundingClientRect();
        if (!(r.width > 0) || y < r.top - 40 || y > r.bottom + 40) return null;
        return bar;
    }

    function seekRatio(bar, x) {
        var r = bar.getBoundingClientRect();
        if (!(r.width > 0)) return 0;
        return Math.max(0, Math.min(1, (x - r.left) / r.width));
    }

    /* Предпросмотр: полоса и текущее время двигаются за пальцем, перемотка —
       когда палец отпущен (в архиве каждое движение иначе переоткрывает поток). */
    function seekPreview(ratio) {
        var fill = document.getElementById('p-elapsed');
        if (fill) fill.style.width = (ratio * 100).toFixed(2) + '%';
        var st = uiState();
        var dur = (st && st.lastInfo && st.lastInfo.duration) || 0;
        if (dur > 0 && window.U && window.U.fmtTime) {
            var cur = document.getElementById('p-time-cur');
            if (cur) cur.textContent = window.U.fmtTime(dur * ratio);
        }
    }

    function seekCommit(ratio) {
        try {
            if (window.App && window.App.seekToRatio) window.App.seekToRatio(ratio);
        } catch (e) {}
    }

    /* Кнопки ◀ ▶ под полосой (только телефон, только не в эфире): то же, что
       клавиши перемотки на пульте — шаг растёт при частых нажатиях. */
    function buildSeekButtons() {
        var row = document.querySelector('#ov-player .p-times');
        if (!row || document.getElementById('az-seekbtns')) return;
        var box = document.createElement('div');
        box.id = 'az-seekbtns';
        box.className = 'az-seekbtns';
        var mk = function (code, label) {
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.addEventListener('click', function (ev) {
                ev.stopPropagation();
                var st = uiState();
                if (!st || !st.playerOpen || st.browseOver) return;
                fireKey(code);
            });
            return b;
        };
        box.appendChild(mk(37, '−30'));
        box.appendChild(mk(39, '+30'));
        row.insertBefore(box, row.firstChild.nextSibling);
    }

    /* вертикальные списки ui.js без собственных click-обработчиков (у settingsRows
       есть свой click в ui.js — повторно шлёпать Enter нельзя, иначе действие сработает дважды) */
    var LIST_PAIRS = [
        ['epgFocusables', 'epgIdx'], ['detailRows', 'detailIdx']
    ];

    function uiState() { return window.UI ? window.UI.state : null; }

    /* стрелки, чтобы из cur попасть в target: список (cols = 1) или сетка */
    function moveKeys(cur, target, cols) {
        var keys = [], i, d;
        if (!cols || cols <= 1) {
            d = target - cur;
            for (i = 0; i < Math.abs(d); i++) keys.push(d > 0 ? 40 : 38);
            return keys;
        }
        var rows = Math.floor(target / cols) - Math.floor(cur / cols);
        for (i = 0; i < Math.abs(rows); i++) keys.push(rows > 0 ? 40 : 38);
        d = (target % cols) - (cur % cols);
        for (i = 0; i < Math.abs(d); i++) keys.push(d > 0 ? 39 : 37);
        return keys;
    }

    /* фокус стоит не в списке, а элемент уже текущий: «туда-обратно»,
       чтобы ui.js перерисовал рамку (focusZone) */
    function refocusKeys(idx, n, cols) {
        if (idx + cols < n) return [40, 38];
        if (idx - cols >= 0) return [38, 40];
        if (cols > 1 && (idx % cols) + 1 < cols && idx + 1 < n) return [39, 37];
        if (cols > 1 && idx % cols > 0 && idx - 1 >= 0) return [37, 39];
        if (idx + 1 < n) return [40, 38];
        if (idx - 1 >= 0) return [38, 40];
        return [];
    }

    function pressKeys(keys) {
        for (var i = 0; i < keys.length; i++) fireKey(keys[i]);
    }

    document.addEventListener('click', function (e) {
        if (Date.now() - lastSwipeAt < SWIPE_CLICK_MS) {
            e.stopPropagation();
            e.preventDefault();
        }
    }, true);

    document.addEventListener('click', function (e) {
        if (wheelOpen) return;
        if (Date.now() - lastSwipeAt < SWIPE_CLICK_MS) return;
        var st = uiState();
        if (!st) return;
        var t = e.target;

        /* закрытие всплывающих окон на телефоне касанием фона или подсказки «закрыть» */
        if (t && t.closest) {
            if (st.movieOpen && (t.id === 'ov-movie' || t.closest('#movie-hint'))) {
                st.lastBackAt = 0; fireKey(10009); return;
            }
            if (st.detailOpen && !st.movieOpen && t.id === 'ov-detail') {
                st.lastBackAt = 0; fireKey(10009); return;
            }
            if (st.catsOpen && (t.id === 'ov-cats' || t.closest('#ov-cats-close'))) {
                st.lastBackAt = 0; fireKey(10009); return;
            }
            if (st.searchOpen && (t.id === 'ov-search' || t.closest('#search-close'))) {
                st.lastBackAt = 0; fireKey(10009); return;
            }
            if (st.epgOpen && (t.id === 'ov-epg' || t.closest('#epg-close'))) {
                st.lastBackAt = 0; fireKey(10009); return;
            }
        }

        /* строка канала / плитка фильма (и результат поиска) в списке,
           в том числе в списке поверх видео */
        var node = (!st.movieOpen && !st.detailOpen && !st.catsOpen && !st.searchOpen && !st.epgOpen &&
            t && t.closest) ? t.closest('#items [data-i]') : null;
        if (node) {
            var idx = parseInt(node.getAttribute('data-i'), 10);
            var n = (st.view && st.view.length) || 0;
            if (!isNaN(idx) && idx >= 0 && idx < n) {
                var cols = st.tab === 'live' ? 1 : (st.cols || 1);
                var wasZone = st.zone;
                st.zone = 'items';
                var keys = moveKeys(st.itemIdx || 0, idx, cols);
                if (!keys.length && wasZone !== 'items') keys = refocusKeys(idx, n, cols);
                pressKeys(keys);
                fireKey(13);
            }
            return;
        }
        /* категория в левой колонке: «Категории» и «Поиск» открывают окно по OK (13),
           остальные строки переключают список и переводят фокус вправо (39) */
        node = (!st.movieOpen && !st.detailOpen && !st.catsOpen && !st.searchOpen && !st.epgOpen &&
            t && t.closest) ? t.closest('#cat-list [data-i]') : null;
        if (node) {
            var ci = parseInt(node.getAttribute('data-i'), 10);
            if (!isNaN(ci)) {
                st.zone = 'cats';
                var d = ci - (st.catIdx || 0);
                for (var k = 0; k < Math.abs(d); k++) fireKey(d > 0 ? 40 : 38);
                var picked = st.cats && st.cats[ci];
                var pid = picked ? picked.id : '';
                fireKey((pid === '__cats' || pid === '__search') ? 13 : 39);
            }
            return;
        }
        /* прочие вертикальные списки (программа, сезоны, настройки) */
        if (t && t.closest && !st.movieOpen && !st.catsOpen && !st.searchOpen) {
            for (var p = 0; p < LIST_PAIRS.length; p++) {
                var pairKey = LIST_PAIRS[p][0];
                if (pairKey === 'epgFocusables' && !st.epgOpen) continue;
                if (pairKey === 'detailRows' && !st.detailOpen) continue;
                if (pairKey === 'settingsRows' && st.screen !== 'settings') continue;
                var arr = st[pairKey];
                if (!arr || !arr.length) continue;
                var pos = -1;
                for (var a = 0; a < arr.length; a++) {
                    if (arr[a] === t || (arr[a] && arr[a].node === t) ||
                        (arr[a] && arr[a].node && arr[a].node.contains && arr[a].node.contains(t)) ||
                        (arr[a] && arr[a].contains && arr[a].contains(t))) { pos = a; break; }
                }
                if (pos < 0) continue;
                var dd = pos - (st[LIST_PAIRS[p][1]] || 0);
                for (var b = 0; b < Math.abs(dd); b++) fireKey(dd > 0 ? 40 : 38);
                fireKey(13);
                return;
            }
        }
        /* карточка «логотип · канал · что идёт»: касание — программа канала с архивом
           (как PLAY на пульте). В панели плеера и в списке каналов (инфо справа) */
        if (t && t.closest && !st.supportOpen && !st.pauseOpen && !st.exitOpen) {
            if (st.playerOpen && !st.browseOver && t.closest('#ov-player .p-media')) {
                var ovP = document.getElementById('ov-player');
                if (!ovP || !ovP.classList.contains('live')) return;
                fireKey(415);
                return;
            }
            if (!st.playerOpen && st.screen === 'browse' && st.tab === 'live' && !st.movieOpen &&
                !st.detailOpen && !st.epgOpen && !st.searchOpen && !st.catsOpen && t.closest('#info')) {
                fireKey(415);
                return;
            }
        }
        /* во время просмотра (видео без списка): касание = OK — список каналов */
        if (!st.playerOpen || st.browseOver || st.supportOpen || st.pauseOpen || st.exitOpen ||
            st.epgOpen || st.detailOpen || st.movieOpen || st.catsOpen || st.searchOpen) return;
        if (t && t.closest && t.closest('button, a, input, .tile, .item, .sitem, .key, .langbtn, .exit-btn, .tab, .row, #az-wheel')) return;
        fireKey(13);
    }, false);

    /* свайп → стрелки: каждые SWIPE_STEP пикселей — одно нажатие */
    document.addEventListener('touchstart', function (e) {
        seekDrag = null;
        archiveFired = false;
        if (wheelOpen || !e.touches || e.touches.length !== 1) { touch = null; return; }
        var t = e.touches[0];
        touch = { x: t.clientX, y: t.clientY, lx: t.clientX, ly: t.clientY };
        lastTouchAt = Date.now();
        /* кнопки под полосой — не полоса: их слушает click */
        if (e.target && e.target.closest && e.target.closest('button')) return;
        var bar = seekBarAt(t.clientX, t.clientY);
        if (bar) seekDrag = { x0: t.clientX, ratio: -1, moved: false };
        /* список под пальцем WebView прокручивает сам — свайп листает его
           стрелками только у края (см. touchmove) */
        if (!seekDrag) touch.scroll = scrollableAt(e.target);
    }, { passive: true });

    document.addEventListener('touchmove', function (e) {
        if (!e.touches || !e.touches.length) return;
        var t = e.touches[0];
        /* палец на полосе прогресса — перемотка, а не листание */
        if (seekDrag) {
            var bar = seekBarAt(t.clientX, t.clientY) || document.getElementById('p-progress');
            if (bar) {
                var r = seekRatio(bar, t.clientX);
                if (seekDrag.moved || Math.abs(t.clientX - seekDrag.x0) >= 8) {
                    seekDrag.moved = true;
                    seekDrag.ratio = r;
                    seekPreview(r);
                }
            }
            lastSwipeAt = Date.now();
            if (e.cancelable) e.preventDefault();
            return;
        }
        if (!touch) return;
        var dx = t.clientX - touch.lx, dy = t.clientY - touch.ly;
        var adx = Math.abs(dx), ady = Math.abs(dy);
        var steps;
        var st = uiState();

        /* программа/архив («карусель» по передачам и дням, сама не прокручивается):
           свайп = та же стрелка, что на пульте — вправо следующий день, влево предыдущий,
           вниз следующая передача, вверх предыдущая */
        if (st && st.epgOpen && !st.browseOver) {
            if (adx >= SWIPE_STEP && adx > ady) {
                /* день — раз в широкий шаг (список дней короткий, 14 за 2 недели) */
                steps = Math.max(1, Math.floor(adx / SWIPE_SEEK_STEP));
                suppressSyncUntil = Date.now() + 400;
                for (var e1 = 0; e1 < steps; e1++) fireKey(dx > 0 ? 39 : 37);
                touch.lx += (dx > 0 ? 1 : -1) * Math.max(steps * SWIPE_SEEK_STEP, SWIPE_STEP);
                touch.ly = t.clientY;
                lastSwipeAt = Date.now();
            } else if (ady >= SWIPE_STEP && ady >= adx) {
                steps = Math.floor(ady / SWIPE_STEP);
                suppressSyncUntil = Date.now() + 400;
                for (var e2 = 0; e2 < steps; e2++) fireKey(dy > 0 ? 40 : 38);
                touch.ly += (dy > 0 ? 1 : -1) * steps * SWIPE_STEP;
                touch.lx = t.clientX;
                lastSwipeAt = Date.now();
            }
            if (e.cancelable) e.preventDefault();
            return;
        }

        if (ady >= SWIPE_STEP && ady >= adx) {
            /* вверх/вниз: в списке — фокус, в эфире — канал ▲▼.
               Список под пальцем прокручивается сам (нативный скролл), а фокус за
               ним следует (UI.syncScroll); стрелки — только у края списка, иначе он
               и едет, и листается, и «прыгает» к началу */
            if (touch.scroll && canScroll(touch.scroll, dy)) {
                touch.ly = t.clientY;
                touch.lx = t.clientX;
                lastTouchAt = Date.now();
                return;
            }
            steps = Math.floor(ady / SWIPE_STEP);
            suppressSyncUntil = Date.now() + 400;
            if (touch.scroll) {
                /* прокручиваемый список у края: палец вверх → дальше (вниз), как
                   продолжение прокрутки; у нижнего края сразу в конец страницы
                   и на следующую (в сетке — строками) */
                if (dy < 0 && touch.scroll.id === 'items' && st &&
                    st.zone === 'items' && st.view && st.view.length) {
                    steps += Math.ceil(((st.view.length - 1) - st.itemIdx) / (st.cols || 1));
                }
                for (var i = 0; i < steps; i++) fireKey(dy < 0 ? 40 : 38);
            } else {
                /* непрокручиваемый список (настройки, сезоны): свайп = стрелка той же стороны */
                for (var i2 = 0; i2 < steps; i2++) fireKey(dy > 0 ? 40 : 38);
            }
            touch.ly += (dy > 0 ? 1 : -1) * steps * SWIPE_STEP;
            touch.lx = t.clientX;
            lastSwipeAt = Date.now();
        } else if (adx >= SWIPE_STEP && adx > ady) {
            if (st && st.playerOpen && !st.browseOver) {
                touch.ly = t.clientY;
                if (window.Player && window.Player.isLive && window.Player.isLive()) {
                    /* эфир: свайп вправо — программа канала с архивом (как PLAY на пульте);
                       влево — ничего, чтобы случайный жест не переключал каналы.
                       Ширина жеста считается от начала касания (touch.x): события
                       touchmove приходят каждые несколько пикселей, и «lx» здесь
                       двигался бы вместе с пальцем — порог не набрался бы никогда */
                    var dxs = t.clientX - touch.x;
                    if (dxs > SWIPE_ARCHIVE_PX && !archiveFired) {
                        archiveFired = true;
                        lastSwipeAt = Date.now();
                        fireKey(415);
                    }
                    touch.lx = t.clientX;
                    return;
                }
                /* фильм/архив: свайп вправо — вперёд, влево — назад (шаг растёт, как на пульте) */
                steps = Math.floor(adx / SWIPE_SEEK_STEP);
                if (steps > 0) {
                    for (var k = 0; k < steps; k++) fireKey(dx < 0 ? 37 : 39);
                    touch.lx += (dx > 0 ? 1 : -1) * steps * SWIPE_SEEK_STEP;
                    lastSwipeAt = Date.now();
                }
                return;
            }
            /* свайп = стрелка той же стороны: вправо → ▶ (в списке каналов —
               программа/архив), влево → ◀. Как только фокус ушёл из списка
               (категории, вкладки, открылась программа) — жест закончен, чтобы
               длинный свайп не переключил вкладку */
            steps = Math.floor(adx / SWIPE_STEP);
            suppressSyncUntil = Date.now() + 400;
            var swiped = 0;
            for (var j = 0; j < steps; j++) {
                fireKey(dx > 0 ? 39 : 37);
                swiped++;
                if (!st || st.zone !== 'items' || st.epgOpen || st.playerOpen || st.detailOpen) break;
            }
            touch.lx += (dx > 0 ? 1 : -1) * swiped * SWIPE_STEP;
            touch.ly = t.clientY;
            lastSwipeAt = Date.now();
        }
        if (Date.now() - lastSwipeAt < 50 && e.cancelable) e.preventDefault();   // список листает ui.js, а не сам WebView
    }, { passive: false });

    document.addEventListener('touchend', function () {
        if (seekDrag && seekDrag.moved && seekDrag.ratio >= 0) seekCommit(seekDrag.ratio);
        seekDrag = null;
        touch = null;
        lastTouchAt = Date.now();
    }, { passive: true });
    document.addEventListener('touchcancel', function () { seekDrag = null; touch = null; }, { passive: true });

    /* Нативный скролл списка пальцем: фокус идёт за прокруткой (ui.js syncScroll) —
       пока идёт касание или чуть после него, и не сразу после стрелок от свайпа. */
    document.addEventListener('scroll', function (e) {
        var box = e.target;
        if (!box || !box.children || !box.children.length) return;
        if (Date.now() < suppressSyncUntil || Date.now() - lastTouchAt > 800) return;
        if (window.UI && UI.syncScroll) UI.syncScroll(box);
    }, true);

    /* ================= адрес на экране ожидания ================= */

    var ADDR = { mac: '', kind: 'mac', id: '' };
    var ADDR_TEXT = {
        ru: {
            mac: 'MAC-адрес устройства', id: 'ID устройства',
            alsoId: 'ID: {id}', noMac: 'MAC недоступен на этом устройстве — передайте провайдеру ID'
        },
        de: {
            mac: 'MAC-Adresse des Geräts', id: 'Geräte-ID',
            alsoId: 'ID: {id}', noMac: 'MAC auf diesem Gerät nicht verfügbar – geben Sie die ID an Ihren Anbieter weiter'
        },
        en: {
            mac: 'Device MAC address', id: 'Device ID',
            alsoId: 'ID: {id}', noMac: 'MAC is not available on this device — give the ID to your provider'
        }
    };

    function paintAddress() {
        var t = pick(ADDR_TEXT);
        var label = document.getElementById('wait-mac-label');
        var val = document.getElementById('wait-mac');
        if (!label || !val) return;
        var hasMac = ADDR.kind === 'mac' && !!ADDR.mac;
        label.textContent = hasMac ? t.mac : t.id;
        val.textContent = hasMac ? ADDR.mac : (ADDR.id || T('wait.macUnavailable'));
        var card = val.parentNode;
        var hint = document.getElementById('wait-hint');
        if (!card || !hint) return;
        var extra = document.getElementById('az-wait-extra');
        if (!extra) {
            extra = document.createElement('div');
            extra.id = 'az-wait-extra';
            extra.className = 'wait-hint az-extra';
            card.insertBefore(extra, hint);
        }
        extra.textContent = hasMac ? (ADDR.id ? t.alsoId.replace('{id}', ADDR.id) : '') : t.noMac;
    }

    /* Диагностика под списком настроек: откуда взят MAC, ID, версия Android, модель.
       Тот же смысл, что «ID и диагностика MAC» на Tizen: понять, почему на конкретном
       устройстве MAC не отдаётся. */
    function paintDiag() {
        var list = document.getElementById('settings-list');
        if (!list || !list.parentNode) return;
        var d = document.getElementById('az-diag');
        if (!d) {
            d = document.createElement('div');
            d.id = 'az-diag';
            d.className = 'az-diag';
            list.parentNode.insertBefore(d, list.nextSibling);
        }
        var parts = [];
        var mac = '', src = '', id = '', sdk = '', model = '';
        try { mac = B.getMac() || ''; src = B.macSource() || ''; } catch (e) {}
        try { id = B.getDeviceId() || ''; } catch (e1) {}
        try { sdk = String(B.androidVersion() || ''); model = B.deviceModel() || ''; } catch (e2) {}
        parts.push(mac ? ('MAC: ' + mac + (src ? ' (' + src + ')' : '')) : 'MAC: —');
        parts.push('ID: ' + (id ? 'ID-' + id : '—'));
        if (sdk || model) parts.push('Android ' + sdk + (model ? ' · ' + model : ''));
        d.textContent = parts.join('    ·    ');
        paintPlayerDiag(d);
    }

    /* Строка о декодерах: есть ли FFmpeg-модуль, какие звуковые форматы он
       декодирует программно и какие есть аппаратно (MediaCodec). По ней видно,
       почему на конкретном устройстве нет звука у AC3/MP2. */
    function paintPlayerDiag(after) {
        var list = document.getElementById('settings-list');
        if (!list || !list.parentNode || !B.playerDiagnostics) return;
        var d = document.getElementById('az-diag-player');
        if (!d) {
            d = document.createElement('div');
            d.id = 'az-diag-player';
            d.className = 'az-diag';
            if (after && after.parentNode === list.parentNode) list.parentNode.insertBefore(d, after.nextSibling);
            else list.parentNode.insertBefore(d, list.nextSibling);
        }
        var j = null;
        try { j = jparse(B.playerDiagnostics(), null); } catch (e) {}
        if (!j) { d.textContent = ''; return; }
        var parts = [];
        parts.push('FFmpeg: ' + (j.ffmpeg ? ('✓ ' + (j.ffmpegVersion || '')) : '✗'));
        var dec = j.ffmpegDecoders || {};
        var sw = [], i, names = ['ac3', 'eac3', 'mp2', 'dca', 'aac', 'truehd', 'flac'];
        var shown = ['AC3', 'EAC3', 'MP2', 'DTS', 'AAC', 'TrueHD', 'FLAC'];
        for (i = 0; i < names.length; i++) {
            var okSw = names[i] === 'mp2' ? !!(dec.mp2 || dec.mp3) : !!dec[names[i]];
            sw.push(shown[i] + (okSw ? '✓' : '✗'));
        }
        parts.push('звук sw: ' + sw.join(' '));
        var mc = j.mediaCodec || {};
        var hw = [], keys = [['audio/ac3', 'AC3'], ['audio/eac3', 'EAC3'], ['audio/mpeg-L2', 'MP2'], ['audio/vnd.dts', 'DTS'], ['audio/mp4a-latm', 'AAC']];
        for (i = 0; i < keys.length; i++) {
            var list2 = mc[keys[i][0]];
            hw.push(keys[i][1] + ((list2 && list2.length) ? '✓' : '✗'));
        }
        parts.push('звук hw: ' + hw.join(' '));
        if (j.audioPolicy) parts.push('порядок: ' + (j.audioPolicy === 'ffmpeg-first' ? 'сначала FFmpeg, потом MediaCodec' : 'сначала MediaCodec (ТВ), FFmpeg запасной'));
        var ai = j.audioInfo || {};
        if (ai.mime) {
            var meta = (ai.codec || ai.mime) + (ai.channels ? ' ' + ai.channels + 'ch' : '') + (ai.sampleRate ? ' ' + Math.round(ai.sampleRate / 1000) + 'k' : '');
            parts.push('сейчас: ' + meta + (ai.renderer ? ' · ' + (ai.renderer === 'ffmpeg' ? 'FFmpeg' : (ai.decoder || 'MediaCodec')) : (ai.decoder ? ' · ' + ai.decoder : '')) + (j.audioAdvancing ? ' ✓' : '') + (ai.selected === false ? ' · нет декодера' : ''));
        } else if (ai.videoTracks > 0) {
            parts.push('сейчас: видео без звуковой дорожки');
        }
        if (j.audioWatchdog) parts.push('сторож звука: ' + j.audioWatchdog);
        /* что ExoPlayer видит в потоке: MIME/каналы/частота каждой дорожки и поддержал ли её рендерер */
        var trs = (ai && ai.tracks) || [];
        if (trs.length && !(trs.length === 1 && trs[0].support === 'handled')) {
            var SHORT = { 'audio/aac': 'AAC', 'audio/mp4a-latm': 'AAC-LATM', 'audio/ac3': 'AC3', 'audio/eac3': 'EAC3', 'audio/mpeg': 'MP3', 'audio/mpeg-L1': 'MP1', 'audio/mpeg-L2': 'MP2', 'audio/vnd.dts': 'DTS', 'audio/vnd.dts.hd': 'DTS-HD', 'audio/truehd': 'TrueHD', 'audio/flac': 'FLAC', 'audio/opus': 'Opus', 'audio/vorbis': 'Vorbis' };
            var SUP = { handled: '✓', 'unsupported-type': '✗ тип', 'unsupported-subtype': '✗ кодек', 'unsupported-drm': '✗ drm', 'exceeds-capabilities': '✗ выше возможностей' };
            var tl = [];
            for (i = 0; i < trs.length; i++) {
                var tr = trs[i];
                tl.push((SHORT[tr.mime] || tr.mime || '?') + (tr.channels ? ' ' + tr.channels + 'ch' : '') + (tr.sampleRate ? ' ' + Math.round(tr.sampleRate / 1000) + 'k' : '') + ' ' + (SUP[tr.support] || tr.support || '?') + (tr.selected ? ' ●' : ''));
            }
            parts.push('дорожки: ' + tl.join(' · '));
        }
        if (j.lastError) parts.push('ошибка: ' + String(j.lastError).substring(0, 80));
        if (window.AZDiag && window.AZDiag.hasLastFreeze()) {
            parts.push('⚠ ' + pick(DIAG_TEXT).hasFreeze);
        }
        d.textContent = parts.join('    ·    ');
    }

    /* UI (js/ui.js) появляется позже этого файла — перехватываем после загрузки */
    function hookUi() {
        var UI = window.UI;
        if (!UI || UI.__azHooked) return;
        UI.__azHooked = true;
        dlog('UI', 'hookUi attached (isTv=' + IS_TV + ')');

        var st = UI.state || {};
        ADDR = { mac: st.macKind === 'mac' ? (st.mac || '') : '', kind: st.macKind || 'mac', id: st.deviceId || (st.macKind === 'id' ? st.mac : '') || '' };

        /* Логирование переходов экранов, оверлеев, тостов и запусков каналов */
        if (UI.showScreen) {
            var origShowScreen = UI.showScreen;
            UI.showScreen = function (id) {
                dlog('UI', 'showScreen -> ' + id);
                return origShowScreen.apply(UI, arguments);
            };
        }
        if (UI.toast) {
            var origToast = UI.toast;
            UI.toast = function (msg) {
                dlog('TOAST', String(msg || ''));
                return origToast.apply(UI, arguments);
            };
        }
        if (UI.openSettings) {
            var origOpenSettings = UI.openSettings;
            UI.openSettings = function () {
                dlog('UI', 'openSettings');
                return origOpenSettings.apply(UI, arguments);
            };
        }
        if (UI.openVodDetail) {
            var origVodDetail = UI.openVodDetail;
            UI.openVodDetail = function (item) {
                dlog('UI', 'openVodDetail ' + (item && (item.name || item.title || item.id) || ''));
                return origVodDetail.apply(UI, arguments);
            };
        }
        if (UI.openSearch) {
            var origOpenSearch = UI.openSearch;
            UI.openSearch = function () {
                dlog('UI', 'openSearch');
                return origOpenSearch.apply(UI, arguments);
            };
        }
        if (window.Player && !window.Player.__azDiagHooked) {
            window.Player.__azDiagHooked = true;
            var P = window.Player;
            if (P.play) {
                var origPlay = P.play;
                P.play = function (url, opts) {
                    dlog('JS-PLAY', 'Player.play live=' + !!(opts && opts.live) + ' startMs=' + ((opts && opts.startMs) || 0) + ' url=' + maskUrl(url));
                    return origPlay.apply(P, arguments);
                };
            }
            if (P.stop) {
                var origPStop = P.stop;
                P.stop = function () {
                    dlog('JS-PLAY', 'Player.stop()');
                    return origPStop.apply(P, arguments);
                };
            }
        }

        if (IS_TV) {
            try { document.body.classList.add('az-tv'); } catch (eTv0) {}
        }
        if (!IS_TV) {
            try { document.body.classList.add('az-touch'); } catch (e0) {}
            buildSeekButtons();
            (function buildSettingsBackBtn() {
                var wrap = document.querySelector('#scr-settings .settings-wrap');
                if (!wrap || document.getElementById('az-settings-back')) return;
                var b = document.createElement('div');
                b.id = 'az-settings-back';
                b.className = 'az-settings-back';
                b.textContent = pick(DIAG_TEXT).backBtn;
                b.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    if (window.__azKey) window.__azKey(10009);
                });
                wrap.appendChild(b);
                var sh = document.getElementById('settings-hint');
                if (sh) {
                    sh.style.cursor = 'pointer';
                    sh.addEventListener('click', function () {
                        if (window.__azKey) window.__azKey(10009);
                    });
                }
            })();
            /* подсказка в панели плеера: как на телефоне перематывать и открыть архив */
            var HINT_LIVE = {
                ru: 'свайп вправо или касание карточки канала — программа и архив',
                de: 'nach rechts wischen oder Kanalkarte antippen — Programm und Archiv',
                en: 'swipe right or tap the channel card — programme and archive'
            };
            var HINT_VOD = {
                ru: 'полоса внизу — перемотка пальцем',
                de: 'Leiste unten – mit dem Finger spulen',
                en: 'bottom bar — drag to seek'
            };
            if (UI.openPlayer) {
                var origOpenPlayer = UI.openPlayer;
                UI.openPlayer = function (name, sub, media) {
                    var r = origOpenPlayer.apply(UI, arguments);
                    try {
                        var h = document.getElementById('p-hint');
                        if (h) h.innerHTML += ' · ' + pick(media && media.live ? HINT_LIVE : HINT_VOD);
                    } catch (e1) {}
                    return r;
                };
            }
        }

        if (UI.setMac) {
            var origSet = UI.setMac;
            UI.setMac = function (mac, kind, id) {
                var r = origSet.apply(UI, arguments);
                ADDR = {
                    mac: kind === 'mac' ? (mac || '') : '',
                    kind: kind || 'mac',
                    id: id || (kind === 'id' ? mac : '') || ADDR.id
                };
                paintAddress();
                return r;
            };
        }
        if (UI.applyLang) {
            var origLang = UI.applyLang;
            UI.applyLang = function () {
                var r = origLang.apply(UI, arguments);
                paintAddress();
                paintWheel();
                paintDiag();
                var sb = document.getElementById('az-settings-back');
                if (sb) sb.textContent = pick(DIAG_TEXT).backBtn;
                return r;
            };
        }
        /* Список настроек перерисовывается внутренней функцией ui.js (не через
           UI.openSettings) — следим за ним наблюдателем и дописываем диагностику
           под ним после каждой перерисовки. */
        var list = document.getElementById('settings-list');
        if (list && window.MutationObserver) {
            new MutationObserver(function () { paintDiag(); }).observe(list, { childList: true });
        }
        paintAddress();
    }

    /* ================= экран не 16:9: вписать и центрировать ================= */

    function fitCentered() {
        var app = document.getElementById('app');
        if (!app) return;
        var w = window.innerWidth || 1920;
        var h = window.innerHeight || 1080;
        var s = Math.min(w / 1920, h / 1080);
        if (!(s > 0) || s >= 0.999) {
            app.style.transform = '';
            app.style.transformOrigin = '';
            return;
        }
        var tx = Math.round((w - 1920 * s) / 2);
        var ty = Math.round((h - 1080 * s) / 2);
        app.style.transformOrigin = '0 0';
        app.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s.toFixed(4) + ')';
    }

    /* Подсказка про меню один раз — только на устройствах с касанием */
    function maybeHint() {
        if (IS_TV) return;
        try {
            if (!window.U) return;
            if (window.U.storageGet('azHintWheel', false)) return;
            window.U.storageSet('azHintWheel', true);
        } catch (e) { return; }
        setTimeout(function () {
            try { if (window.UI && window.UI.toast) window.UI.toast(pick(WHEEL_TEXT).hint); } catch (e2) {}
        }, 6000);
    }

    /* Регистрируем resize ПОСЛЕ js/ui.js (его fitScreen вызывается первым и
       ставит scale от левого верхнего угла — мы затем центрируем). */
    window.addEventListener('load', function () {
        setTimeout(function () {
            hookUi();
            fitCentered();
            window.addEventListener('resize', function () { setTimeout(fitCentered, 0); });
            window.addEventListener('orientationchange', function () { setTimeout(fitCentered, 300); });
            maybeHint();
        }, 50);
        setTimeout(fitCentered, 600);
    });
    /* если load уже не придёт (страница остановлена) — на всякий случай по таймеру */
    setTimeout(function () { hookUi(); fitCentered(); }, 1500);
})();
