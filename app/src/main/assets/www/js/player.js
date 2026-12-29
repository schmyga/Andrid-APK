var Player = (function () {
    'use strict';

    var MODE_AV = 'av';
    var MODE_HTML = 'html';

    var st = {
        active: false,
        mode: null,
        url: '',
        live: false,
        duration: 0,
        position: 0,
        lastPos: 0,
        paused: false,
        onTick: null,
        onEnd: null,
        onError: null,
        timer: null,
        video: null,
        av: null,
        audioIndex: -1,
        audioLabel: '',
        audioAuto: true,
        audioInfo: null,
        switching: false,
        switchAt: 0,
        tracks: [],
        tracksAt: 0,
        trackTimers: [],
        videoSize: null,
        videoProbe: false,
        startedAt: 0,
        sizeTick: 0,
        progressAt: 0,
        lastPollPos: -1,
        lastEventAt: 0,
        durationAt: 0,
        bufferSince: 0,
        recovering: false,
        recoveries: 0,
        recoverAt: 0,
        aspect: 0,
        gen: 0,
        hlsBusy: false,
        hlsP: null,
        hls: null
    };

    var ASPECTS = [
        { key: 'letterbox', api: 'PLAYER_DISPLAY_MODE_LETTER_BOX', label: 'osd.aspectLetterbox' },
        { key: 'full', api: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', label: 'osd.aspectFull' },
        { key: 'auto', api: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', label: 'osd.aspectAuto' }
    ];

    function loadAspect() {
        var n = parseInt(window.U.storageGet('aspect', 0), 10);
        if (!(n >= 0 && n < ASPECTS.length)) n = 0;
        st.aspect = n;
    }

    function aspectInfo() { return ASPECTS[st.aspect] || ASPECTS[0]; }

    function hasAV() {
        return !!(window.webapis && window.webapis.avplay);
    }

    /* HTML5 <video> остаётся только аварийным путём для отладки в браузере:
       на телевизоре всегда AVPlay, отдельного выбора плеера нет. */
    function wantMode() {
        return hasAV() ? MODE_AV : MODE_HTML;
    }

    function onTickSafe() {
        if (typeof st.onTick === 'function') {
            st.onTick({
                position: st.position,
                duration: st.duration,
                live: st.live,
                paused: st.paused
            });
        }
    }

    function startTimer() {
        stopTimer();
        st.sizeTick = 0;
        st.lastPollPos = -1;
        st.lastEventAt = 0;
        st.durationAt = 0;
        st.progressAt = Date.now();
        st.timer = setInterval(function () {
            if (!st.active) return;
            var now = Date.now();
            /* Время берём из oncurrentplaytime. На старых прошивках частые
               getCurrentTime/getDuration сами роняют декодер в чёрный экран,
               поэтому опрашиваем API только когда событий давно нет. */
            try {
                if (st.mode === MODE_AV && st.av) {
                    if (!st.lastEventAt || now - st.lastEventAt > 1500) {
                        st.position = st.av.getCurrentTime() || 0;
                    }
                    if (!st.live && (!st.duration || now - st.durationAt > 10000)) {
                        st.duration = st.av.getDuration() || st.duration || 0;
                        st.durationAt = now;
                    }
                } else if (st.mode === MODE_HTML && st.video) {
                    st.position = (st.video.currentTime || 0) * 1000;
                    if (!st.live) st.duration = (st.video.duration || 0) * 1000;
                }
            } catch (e) {}
            if (st.lastPollPos < 0 || Math.abs(st.position - st.lastPollPos) > 250) {
                st.lastPollPos = st.position;
                st.progressAt = now;
            }
            /* картинка идёт стабильно — прошлые перезапуски больше не считаем */
            if (st.recoveries && now - st.recoverAt > 90000 && now - st.progressAt < 5000) {
                st.recoveries = 0;
            }
            var age = now - st.startedAt;
            /* размер нужен только на старте; бесконечные запросы к нативному
               API на старых прошивках через минуту роняют декодер в чёрный экран */
            if (++st.sizeTick % 6 === 0 && (!st.videoSize || age < 15000)) refreshVideoSize();
            /* пока прошивка переключает дорожку, лишние обращения к
               нативному API могут подвесить плеер на старых моделях */
            if (st.sizeTick % 3 === 0 && !st.switching && age < 9000) refreshTracks(false);
            if (st.live && !st.paused && !st.switching && !st.recovering && age > 10000) {
                var buffered = st.bufferSince && now - st.bufferSince > 6000;
                var stuck = st.position > 0 && now - st.progressAt > 10000;
                if ((buffered || stuck) && st.recoveries < 3) recoverLive();
            }
            onTickSafe();
        }, 500);
    }

    function stopTimer() {
        if (st.timer) { clearInterval(st.timer); st.timer = null; }
    }

    /* Картинка пропала, но AVPlay не прислал onerror (частая беда старых
       прошивок). Переоткрываем тот же поток на месте, не трогая интерфейс.
       Неудачный перезапуск — не повод выключать канал: пробуем снова. */
    function recoverLive() {
        if (!st.active || !st.live || !st.url) return;
        scheduleRecover(500);
    }

    function scheduleRecover(delay) {
        if (st.recovering) return;
        st.recovering = true;
        var gen = st.gen;
        var url = st.url;
        setTimeout(function () {
            st.recovering = false;
            if (!st.active || gen !== st.gen || url !== st.url) return;
            st.recoveries++;
            st.recoverAt = Date.now();
            st.bufferSince = 0;
            reopenStream(url, 0).then(function (ok) {
                if (ok === true && st.active && st.url === url) {
                    st.progressAt = Date.now();
                    st.lastPollPos = -1;
                }
            }, function () {
                /* не открылось — попробуем ещё, пока лимит не вышел */
                if (st.active && st.url === url) {
                    if (st.recoveries < 3) scheduleRecover(2500);
                    else fail(window.U.tr('err.playback'));
                }
            });
        }, delay || 500);
    }

    /* Ошибка AVPlay во время эфира: сначала тихое восстановление,
       канал выключаем только когда попытки кончились. */
    function softFail(msg) {
        if (!st.active || !st.live) { fail(msg); return; }
        if (st.recoveries >= 3) { fail(msg); return; }
        scheduleRecover(800);
    }

    function finish() {
        if (window.U && window.U.log) window.U.log('I', 'player', 'completed · pos=' +
            Math.round((st.position || 0) / 1000) + 's · dur=' + Math.round((st.duration || 0) / 1000) + 's');
        var cb = st.onEnd;
        /* на конце плейлиста последнее событие времени может отставать на
           пару секунд; далеко за позицию не уходим, иначе склейка перескочит */
        var endPos = st.position;
        if (!st.live && st.duration > endPos && st.duration - endPos < 8000) {
            endPos = st.duration;
        }
        hardStop();
        st.lastPos = endPos;
        if (typeof cb === 'function') cb();
    }

    function fail(msg) {
        if (window.U && window.U.log) window.U.log('E', 'player', String(msg || 'playback failed') +
            ' · pos=' + Math.round((st.position || 0) / 1000) + 's · dur=' + Math.round((st.duration || 0) / 1000) + 's');
        var cb = st.onError;
        hardStop();
        if (typeof cb === 'function') cb(msg);
    }

    /* видео AVPlay рисуется на отдельной плоскости ПОД веб-страницей:
       пока корневой фон непрозрачный, виден только звук */
    function setTransparent(on) {
        try {
            document.documentElement.classList.toggle('playing', !!on);
            document.body.classList.toggle('playing', !!on);
        } catch (e) {}
    }

    function hardStop() {
        stopTimer();
        st.lastPos = st.position;
        if (st.mode === MODE_AV && st.av) {
            try { st.av.stop(); } catch (e) {}
            try { st.av.close(); } catch (e2) {}
        }
        if (st.video) {
            try { st.video.pause(); } catch (e3) {}
            try { st.video.removeAttribute('src'); st.video.load(); } catch (e4) {}
            st.video.style.display = 'none';
        }
        st.av = null;
        st.mode = null;
        st.active = false;
        st.position = 0;
        st.duration = 0;
        st.paused = false;
        st.audioIndex = -1;
        st.audioLabel = '';
        st.audioAuto = true;
        st.audioInfo = null;
        st.switching = false;
        st.switchAt = 0;
        st.tracks = [];
        st.tracksAt = 0;
        if (st.trackTimers.length) {
            for (var i2 = 0; i2 < st.trackTimers.length; i2++) clearTimeout(st.trackTimers[i2]);
            st.trackTimers = [];
        }
        st.videoSize = null;
        st.videoProbe = false;
        st.startedAt = 0;
        st.progressAt = 0;
        st.lastPollPos = -1;
        st.lastEventAt = 0;
        st.durationAt = 0;
        st.bufferSince = 0;
        st.recovering = false;
        st.recoveries = 0;
        st.recoverAt = 0;
        st.hlsBusy = false;
        st.hlsP = null;
        st.hls = null;
        setTransparent(false);
    }

    function screenSize() {
        var w = window.innerWidth || 1920;
        var h = window.innerHeight || 1080;
        if (!(w > 0) || !(h > 0)) { w = 1920; h = 1080; }
        return { width: w, height: h };
    }

    function avLayout(av) {
        try { av.setDisplayMethod(aspectInfo().api); } catch (e) {}
        var s = screenSize();
        try { av.setDisplayRect(0, 0, s.width, s.height); } catch (e2) {}
    }

    function avBuffers(av, live) {
        try {
            av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', live ? 3 : 2);
            av.setBufferingParam('PLAYER_BUFFER_FOR_RESUME', 'PLAYER_BUFFER_SIZE_IN_SECOND', live ? 12 : 6);
        } catch (e) {}
        try { av.setTimeoutForBuffering(30); } catch (e2) {}
    }

    /* Ошибки AVPlay переводим в понятный текст, как в AquaPlay: клиенту
       важно понимать, это формат, отсутствие канала или сеть. */
    function avErrorText(err) {
        var name = String((err && (err.name || err.message)) || '').toUpperCase();
        if (name.indexOf('NOT_SUPPORTED_FORMAT') >= 0 || name.indexOf('CODEC') >= 0) {
            return window.U.tr('err.format');
        }
        if (name.indexOf('NO_SUCH_FILE') >= 0 || name.indexOf('NOT_FOUND') >= 0) {
            return window.U.tr('err.offline');
        }
        if (name.indexOf('CONNECTION_FAILED') >= 0 || name.indexOf('NETWORK') >= 0) {
            return window.U.tr('err.network');
        }
        if (name.indexOf('INVALID_URI') >= 0) return window.U.tr('err.badUrl');
        return window.U.tr('err.playback');
    }

    function avListener(gen) {
        return {
            onbufferingstart: function () {
                if (gen !== st.gen) return;
                st.bufferSince = Date.now();
            },
            onbufferingprogress: function () {},
            onbufferingcomplete: function () {
                if (gen !== st.gen) return;
                st.bufferSince = 0;
                st.lastEventAt = Date.now();
                st.progressAt = Date.now();
            },
            oncurrentplaytime: function (ms) {
                if (gen !== st.gen) return;
                ms = ms || 0;
                st.lastEventAt = Date.now();
                if (ms !== st.position) {
                    st.progressAt = st.lastEventAt;
                    st.lastPollPos = ms;
                }
                st.position = ms;
            },
            onstreamcompleted: function () {
                if (gen !== st.gen) return;
                finish();
            },
            onerror: function (err) {
                if (gen !== st.gen) return;
                /* Живой эфир по ошибке декодера не выключаем: HD↔UHD каналы
                   на переключении часто роняют AVPlay без вины провайдера.
                   Тихо переоткрываем поток, пока лимит попыток не вышел. */
                softFail(avErrorText(err));
            },
            onsubtitlechange: function () {},
            ondrmevent: function () {},
            onevent: function () {}
        };
    }

    function playAV(url, opts) {
        return new Promise(function (resolve, reject) {
            var av = window.webapis.avplay;
            var gen = st.gen;
            st.av = av;
            try {
                av.open(url);
            } catch (e) {
                reject(new Error(window.U.tr('err.stream')));
                return;
            }
            avLayout(av);
            avBuffers(av, !!(opts && opts.live));
            try { av.setListener(avListener(gen)); } catch (e3) {}

            var done = false;
            var timer = setTimeout(function () {
                if (done) return;
                done = true;
                reject(new Error(window.U.tr('err.timeout')));
            }, 25000);

            av.prepareAsync(function () {
                if (done) return;
                done = true;
                clearTimeout(timer);
                avLayout(av);
                try {
                    av.play();
                    if (opts && opts.startAt > 3000) {
                        setTimeout(function () {
                            try { av.seekTo(opts.startAt); } catch (eSeek) {}
                        }, 700);
                    }
                } catch (e) {
                    reject(new Error(window.U.tr('err.stream')));
                    return;
                }
                resolve();
            }, function () {
                if (done) return;
                done = true;
                clearTimeout(timer);
                reject(new Error(window.U.tr('err.stream')));
            });
        });
    }

    function ensureVideo() {
        if (st.video) return st.video;
        var v = document.createElement('video');
        v.setAttribute('playsinline', '');
        v.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;' +
            'background:#000;object-fit:contain;z-index:0;display:none';
        v.addEventListener('ended', function () { finish(); });
        v.addEventListener('error', function () {
            var code = 0;
            try { code = v.error && v.error.code; } catch (e) {}
            fail(window.U.tr(code === 4 ? 'err.format' : 'err.playback'));
        });
        document.body.appendChild(v);
        st.video = v;
        return v;
    }

    function playHTML(url, opts) {
        return new Promise(function (resolve, reject) {
            var v = ensureVideo();
            st.video = v;
            v.style.display = 'block';
            var timer = setTimeout(function () {
                reject(new Error(window.U.tr('err.timeout')));
            }, 20000);
            var onReady = function () {
                clearTimeout(timer);
                v.removeEventListener('loadedmetadata', onReady);
                if (opts && opts.startAt > 3000) v.currentTime = opts.startAt / 1000;
                var pr = v.play();
                if (pr && pr.then) pr.then(function () { resolve(); }, function () { resolve(); });
                else resolve();
            };
            v.addEventListener('loadedmetadata', onReady);
            v.src = url;
            v.load();
        });
    }

    /* ---------------- запасной путь звука: варианты tracks-v1aN ----------------
       Основное переключение — нативный setSelectTrack (как в 1.5.8). Но на
       части прошивок он «применяется», а звук не меняется; тогда надёжно
       работает отдельный вариант потока: tracks-v1a2 — это видео + вторая
       дорожка. Мастер читаем сами, строим вариант и перезапускаем AVPlay. */

    function isHlsUrl(url) {
        var s = String(url || '');
        if (/\.m3u8?(?:[?#]|$)/i.test(s)) return true;
        /* адрес без расширения, но с явным признаком HLS-плейлиста */
        return /[?&](?:type|format|output|extension|ext|player)=(?:m3u8?|hls)(?:[&#]|$)/i.test(s);
    }

    function resolveRel(base, rel) {
        rel = String(rel || '');
        if (/^https?:\/\//i.test(rel)) return rel;
        try {
            if (window.URL) return new window.URL(rel, base).href;
        } catch (e) {}
        var m = /^(https?:\/\/[^\/?#]+)([^?#]*)/i.exec(String(base || ''));
        if (!m) return rel;
        var origin = m[1], path = m[2] || '/';
        if (rel.charAt(0) === '/') return origin + rel;
        return origin + path.replace(/[^\/]*$/, '') + rel;
    }

    function attrMap(s) {
        var out = {};
        var re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
        var m;
        while ((m = re.exec(String(s || ''))) !== null) {
            out[m[1].toUpperCase()] = m[2] !== undefined ? m[2] :
                (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
        }
        return out;
    }

    function trackTitle(name, lang, num) {
        var n = String(name || '').replace(/^\s+|\s+$/g, '');
        if (!n || /^undefined\b/i.test(n)) n = '';
        if (n) return n.length > 40 ? n.slice(0, 40) : n;
        var l = String(lang || '').replace(/^\s+|\s+$/g, '').toUpperCase();
        return (l ? l + ' · ' : '') + 'Audio ' + num;
    }

    function parseMaster(text, base) {
        var lines = String(text || '').split(/\r?\n/);
        var audios = [], variant = '', i, line, at;
        for (i = 0; i < lines.length; i++) {
            line = lines[i].replace(/^\s+|\s+$/g, '');
            if (!line) continue;
            if (line.indexOf('#EXT-X-MEDIA:') === 0) {
                at = attrMap(line.substring(line.indexOf(':') + 1));
                if (String(at.TYPE || '').toUpperCase() !== 'AUDIO') continue;
                if (!at.URI) continue;
                audios.push({
                    uri: at.URI,
                    name: at.NAME || '',
                    lang: at.LANGUAGE || '',
                    def: /^yes$/i.test(at.DEFAULT || '') || /^yes$/i.test(at.AUTOSELECT || '')
                });
            }
        }
        /* вариант видео+звука tracks-v1aN может быть не первым в списке —
           ищем по всем строкам мастера, а не только по первому варианту */
        for (i = 0; i < lines.length; i++) {
            line = lines[i].replace(/^\s+|\s+$/g, '');
            if (!line || line.charAt(0) === '#') continue;
            if (/tracks-v1a\d+/i.test(line)) { variant = line; break; }
        }
        if (!audios.length) return null;
        var tracks = [];
        for (i = 0; i < audios.length; i++) {
            var a = audios[i];
            var m = /tracks-a(\d+)/i.exec(a.uri);
            var num = m ? parseInt(m[1], 10) : (i + 1);
            if (!(num > 0)) num = i + 1;
            tracks.push({
                num: num,
                label: trackTitle(a.name, a.lang, num),
                lang: a.lang,
                def: a.def
            });
        }
        var sel = 0;
        for (i = 0; i < tracks.length; i++) {
            if (tracks[i].def) { sel = i; break; }
        }
        return {
            tracks: tracks,
            num: tracks[sel].num,
            tpl: variant || '',
            base: base || ''
        };
    }

    function fetchMaster(url) {
        return new Promise(function (resolve) {
            var xhr = null, done = false;
            function finish(text, finalUrl) {
                if (done) return;
                done = true;
                resolve({ text: text || '', url: finalUrl || url });
            }
            try {
                xhr = new XMLHttpRequest();
                xhr.open('GET', url, true);
                xhr.timeout = 8000;
                xhr.onload = function () {
                    finish(xhr.status >= 200 && xhr.status < 300 ? xhr.responseText : '',
                        xhr.responseURL || url);
                };
                xhr.onerror = xhr.ontimeout = function () { finish('', url); };
                xhr.send();
            } catch (e) { finish('', url); }
        });
    }

    /* Одинаковые подписи («rus», «rus») в интерфейсе неразличимы, а дорожки
       реально отличаются номером — поэтому при совпадении показываем номер. */
    function hlsLabels(tracks) {
        var out = [], same = true, i;
        for (i = 0; i < tracks.length; i++) {
            var lb = String(tracks[i].label || '').replace(/^\s+|\s+$/g, '');
            out.push({ num: tracks[i].num, label: lb || ('Audio ' + tracks[i].num), lang: tracks[i].lang || '' });
            if (i > 0 && out[i].label.toLowerCase() !== out[0].label.toLowerCase()) same = false;
        }
        if (same) {
            for (i = 0; i < out.length; i++) out[i].label = 'Audio ' + out[i].num;
        }
        return out;
    }

    function ensureHls(allowAuto) {
        if (!isHlsUrl(st.url)) return Promise.resolve(null);
        if (st.hls) {
            if (st.hls.state === 'ready' || st.hls.state === 'none') {
                if (allowAuto && st.hls.state === 'ready') autoHlsAudio(st.hls);
                return Promise.resolve(st.hls);
            }
            if (st.hls.state === 'failed' && Date.now() - st.hls.at < 15000) return Promise.resolve(st.hls);
        }
        if (st.hlsP) return st.hlsP;
        var h = {
            state: 'loading', at: Date.now(), url: st.url, masterUrl: st.url,
            tracks: [], labels: [], tpl: '', base: st.url, num: 0
        };
        st.hls = h;
        var p = fetchMaster(st.url).then(function (res) {
            if (st.hlsP === p) st.hlsP = null;
            if (!st.active || st.url !== h.url) return null;
            var parsed = res.text ? parseMaster(res.text, res.url) : null;
            if (!parsed) {
                h.state = 'failed';
                h.at = Date.now();
                return h;
            }
            h.tracks = parsed.tracks;
            h.labels = hlsLabels(parsed.tracks);
            h.tpl = parsed.tpl;
            h.base = parsed.base;
            h.num = parsed.num;
            h.state = (parsed.tracks.length >= 2 && parsed.tpl) ? 'ready' : 'none';
            for (var i = 0; i < h.labels.length; i++) {
                if (h.labels[i].num === h.num) {
                    st.audioLabel = h.labels[i].label;
                    st.audioIndex = h.num;
                    break;
                }
            }
            if (allowAuto && h.state === 'ready') autoHlsAudio(h);
            return h;
        }, function () {
            if (st.hlsP === p) st.hlsP = null;
            h.state = 'failed';
            h.at = Date.now();
            return h;
        });
        st.hlsP = p;
        return p;
    }

    function variantUrl(h, num) {
        if (!h || !h.tpl) return '';
        var rel = h.tpl.replace(/(tracks-v1a)\d+/i, '$1' + num);
        if (rel === h.tpl) {
            var m = /(a)\d+(\/)/i.exec(h.tpl);
            if (!m) return '';
            rel = h.tpl.replace(/(a)\d+(\/)/i, '$1' + num + '$2');
        }
        return resolveRel(h.base, rel);
    }

    function labelFor(h, track) {
        var list = (h && h.labels) || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i].num === track.num) return list[i].label;
        }
        return track.label || ('Audio ' + track.num);
    }

    /* Перезапуск потока без потери колбэков приложения и позиции. */
    function reopenStream(url, startAt) {
        var live = st.live;
        var pos = st.position || 0;
        var wasPaused = st.paused;
        stopTimer();
        if (st.mode === MODE_AV && st.av) {
            try { st.av.stop(); } catch (e) {}
            try { st.av.close(); } catch (e2) {}
        }
        st.av = null;
        st.paused = false;
        st.active = true;
        st.videoSize = null;
        st.startedAt = Date.now();
        st.progressAt = st.startedAt;
        st.lastPollPos = -1;
        st.lastEventAt = 0;
        st.durationAt = 0;
        st.bufferSince = 0;
        st.gen++;
        var gen = st.gen;
        var mode = wantMode();
        st.mode = mode;
        var p = mode === MODE_AV ? playAV(url, { live: live, startAt: startAt || 0 })
            : playHTML(url, { live: live, startAt: startAt || 0 });
        return p.then(function () {
            if (gen !== st.gen) return false;
            st.position = pos;
            startTimer();
            refreshVideoSize();
            if (wasPaused) {
                try {
                    if (st.mode === MODE_AV) st.av.pause();
                    else st.video.pause();
                    st.paused = true;
                } catch (e3) {}
            }
            onTickSafe();
            return true;
        }, function (err) {
            if (gen !== st.gen) return false;
            throw err;
        });
    }

    /* Переключение звука на HLS-канале: перезапуск на варианте tracks-v1aN.
       При ошибке возвращаемся на прежний вариант, чтобы канал не пропал. */
    function switchHls(h, track) {
        var list = h.tracks || [];
        if (!h.tpl || !track) return Promise.resolve({ ok: false, count: list.length, reason: 'switch' });
        var url = variantUrl(h, track.num);
        if (!url) return Promise.resolve({ ok: false, count: list.length, reason: 'switch' });
        if (st.switching || st.hlsBusy || Date.now() - st.switchAt < 1200) {
            return Promise.resolve({ ok: false, count: list.length, reason: 'busy' });
        }
        var oldUrl = st.url;
        var oldNum = h.num;
        var pos = st.position || 0;
        st.switching = true;
        st.hlsBusy = true;
        st.audioAuto = false;
        var p = reopenStream(url, st.live ? 0 : pos);
        var gen = st.gen;
        return p.then(function (started) {
            if (gen !== st.gen || st.url !== oldUrl || !st.active) {
                st.switching = false;
                st.hlsBusy = false;
                st.switchAt = Date.now();
                return { ok: false, count: list.length, reason: 'busy' };
            }
            if (started !== true) {
                st.switching = false;
                st.hlsBusy = false;
                st.switchAt = Date.now();
                return { ok: false, count: list.length, reason: 'switch' };
            }
            st.url = url;
            h.num = track.num;
            st.hls = h;
            st.audioIndex = track.num;
            st.audioLabel = labelFor(h, track);
            st.tracks = [];
            st.tracksAt = 0;
            st.switching = false;
            st.hlsBusy = false;
            st.switchAt = Date.now();
            return { ok: true, label: st.audioLabel, count: list.length };
        }, function () {
            st.switching = false;
            st.hlsBusy = false;
            st.switchAt = Date.now();
            if (gen !== st.gen || !st.active) return { ok: false, count: list.length, reason: 'busy' };
            h.num = oldNum;
            var rp = reopenStream(oldUrl, st.live ? 0 : pos);
            var rgen = st.gen;
            return rp.then(function (back) {
                if (back !== true || rgen !== st.gen) {
                    st.switching = false;
                    st.hlsBusy = false;
                    return { ok: false, count: list.length, reason: 'busy' };
                }
                st.url = oldUrl;
                st.hls = h;
                st.audioIndex = oldNum;
                st.audioLabel = labelFor(h, { num: oldNum });
                st.switching = false;
                st.hlsBusy = false;
                return { ok: false, count: list.length, reason: 'switch' };
            }, function (err) {
                st.switching = false;
                st.hlsBusy = false;
                softFail(err && err.message ? err.message : window.U.tr('err.stream'));
                return { ok: false, count: list.length, reason: 'player' };
            });
        });
    }

    function switchHlsNext(h) {
        var list = h.tracks || [];
        if (list.length < 2) return { ok: false, count: list.length, reason: 'one' };
        if (st.hlsBusy || st.switching || Date.now() - st.switchAt < 1200) {
            return { ok: false, count: list.length, reason: 'busy' };
        }
        var pos = -1;
        for (var i = 0; i < list.length; i++) {
            if (list[i].num === h.num) { pos = i; break; }
        }
        if (pos < 0) pos = 0;
        pos = (pos + 1) % list.length;
        return switchHls(h, list[pos]);
    }

    /* Многие каналы стартуют не с русской дорожки, хотя она есть в мастере
       (DEFAULT стоит не на ней или вовсе отсутствует). После чтения мастера
       один раз за включение тихо переходим на русский вариант tracks-v1aN;
       если канал уже на русском — поток не трогаем. */
    function autoHlsAudio(h) {
        if (!st.audioAuto || !st.active || st.switching || st.hlsBusy) return;
        if (st.mode !== MODE_AV) return;
        if (!h || h.state !== 'ready' || h.tracks.length < 2 || !h.tpl) return;
        var cur = h.num, curTrack = null, i;
        for (i = 0; i < h.tracks.length; i++) {
            if (h.tracks[i].num === cur) { curTrack = h.tracks[i]; break; }
        }
        if (curTrack && isRusTrack(curTrack)) { st.audioAuto = false; return; }
        var pick = null;
        for (i = 0; i < h.tracks.length; i++) {
            if (isRusTrack(h.tracks[i])) { pick = h.tracks[i]; break; }
        }
        if (!pick || pick.num === cur) { st.audioAuto = false; return; }
        st.audioAuto = false;
        switchHls(h, pick);
    }

    function isRusTrack(t) {
        if (!t) return false;
        var l = (String(t.label || '') + ' ' + String(t.lang || '')).toLowerCase();
        return /(^|[^a-z])(rus|ru|russian|рус)([^a-z]|$)/.test(l);
    }

    function play(url, opts) {
        opts = opts || {};
        hardStop();
        st.active = true;
        st.url = url;
        st.live = !!opts.live;
        st.onEnd = opts.onEnd || null;
        st.onError = opts.onError || null;
        st.onTick = opts.onTick || null;
        st.paused = false;
        st.position = 0;
        st.videoSize = null;
        st.startedAt = Date.now();
        st.progressAt = st.startedAt;
        st.lastPollPos = -1;
        st.lastEventAt = 0;
        st.durationAt = 0;
        st.bufferSince = 0;
        st.recovering = false;
        st.recoveries = 0;
        st.recoverAt = 0;
        st.gen++;
        setTransparent(true);

        var mode = wantMode();
        st.mode = mode;
        var p = mode === MODE_AV ? playAV(url, { live: st.live, startAt: opts.startAt || 0 })
            : playHTML(url, { live: st.live, startAt: opts.startAt || 0 });

        return p.then(function () {
            startTimer();
            refreshVideoSize();
            if (isHlsUrl(url)) {
                /* HLS переключаем вариантами tracks-v1aN (см. ниже): нативный
                   setSelectTrack на этих каналах не срабатывает и лишь
                   блокирует кнопку. Мастер читаем заранее, пока идёт эфир,
                   и если канал стартовал не с русской дорожки — тихо
                   переходим на неё. */
                st.trackTimers.push(setTimeout(warmAudio, 1200));
            } else {
                /* MKV/TS и прочие контейнеры — штатный нативный выбор */
                refreshTracks(true);
                autoAudio();
                st.trackTimers.push(setTimeout(function () { if (st.active) { refreshTracks(true); autoAudio(); } }, 1200));
                st.trackTimers.push(setTimeout(function () { if (st.active) { refreshTracks(true); autoAudio(); } }, 3500));
                st.trackTimers.push(setTimeout(function () { if (st.active) { refreshTracks(true); autoAudio(); } }, 6000));
            }
            onTickSafe();
            return true;
        }, function (err) {
            hardStop();
            throw err;
        });
    }

    function warmAudio() {
        if (!st.active || st.switching || !isHlsUrl(st.url)) return;
        ensureHls(true);
    }

    function stop() { hardStop(); }

    function togglePause() {
        if (!st.active) return;
        try {
            if (st.paused) {
                if (st.mode === MODE_AV) st.av.play();
                else st.video.play();
                st.paused = false;
            } else {
                if (st.mode === MODE_AV) st.av.pause();
                else st.video.pause();
                st.paused = true;
            }
        } catch (e) {}
        onTickSafe();
    }

    function seek(ms) {
        if (!st.active) return;
        try {
            if (st.mode === MODE_AV) st.av.seekTo(ms);
            else st.video.currentTime = ms / 1000;
        } catch (e) {}
    }

    /* ---------------- дорожки, размер, формат ---------------- */

    function parseExtra(raw) {
        if (!raw) return null;
        if (typeof raw === 'object') return raw;
        try { return JSON.parse(raw); } catch (e) { return null; }
    }

    function infoNum(info, names) {
        if (!info) return 0;
        for (var i = 0; i < names.length; i++) {
            var v = info[names[i]];
            if (v !== undefined && v !== null && parseInt(v, 10) > 0) return parseInt(v, 10);
        }
        return 0;
    }

    /* Разрешение берём сначала из данных текущего потока. getVideoSize
       на части прошивок ещё какое-то время отдаёт размер предыдущего
       канала — поэтому к нему прибегаем только после старта и только
       если плеер уже видит видеодорожку нового потока. */
    function refreshVideoSize() {
        var size = null;
        var hasVideo = false;
        if (st.mode === MODE_AV && st.av) {
            /* AVPlay на Tizen кратковременно возвращает размер прошлого канала
               после open; нативный ExoPlayer на Android сбрасывает его сразу. */
            if (!(window.ANDROZON && window.ANDROZON.platform === 'android') &&
                Date.now() - (st.startedAt || 0) < 1800) return null;
            try {
                if (typeof st.av.getCurrentStreamInfo === 'function') {
                    st.videoProbe = true;
                    var cur = st.av.getCurrentStreamInfo() || [];
                    for (var i = 0; i < cur.length; i++) {
                        var t = cur[i];
                        if (!t || String(t.type).toUpperCase() !== 'VIDEO') continue;
                        hasVideo = true;
                        var info = parseExtra(t.extra_info);
                        var w = infoNum(info, ['Width', 'width']);
                        var h = infoNum(info, ['Height', 'height']);
                        if (w && h) { size = { width: w, height: h }; break; }
                    }
                }
            } catch (e) {}
            if (!size && hasVideo && Date.now() - (st.startedAt || 0) > 700) {
                try {
                    if (typeof st.av.getVideoSize === 'function') {
                        st.videoProbe = true;
                        var vs = st.av.getVideoSize();
                        if (vs && vs.width > 0 && vs.height > 0) {
                            size = { width: vs.width, height: vs.height };
                        }
                    }
                } catch (e2) {}
            }
        } else if (st.video) {
            st.videoProbe = true;
            if (st.video.videoWidth > 0) size = { width: st.video.videoWidth, height: st.video.videoHeight };
        }
        if (size) st.videoSize = size;
        return st.videoSize;
    }

    function resolution() { return st.videoSize; }

    /* --- аудиодорожки ---
       Tizen отдаёт полный список не сразу после prepare: у HLS-каналов
       (напр. HOME 4K) и MKV вторая дорожка появляется с задержкой.
       Поэтому собираем список из getTotalTrackInfo + getCurrentStreamInfo,
       держим самую длинную версию и перепроверяем при каждом обращении. */

    function trackLabel(info, fallback) {
        var lang = info.language || info.Language || info.lang || '';
        var codec = info.fourCC || info.codec || '';
        if (lang) return String(lang).toUpperCase();
        if (codec) return String(codec);
        return fallback;
    }

    function collectTracks() {
        var out = [];
        var ord = 0;
        if (st.mode !== MODE_AV || !st.av) return out;
        function label(t, pos) {
            var info = parseExtra(t.extra_info) || {};
            return trackLabel(info, 'Audio ' + (out.length + 1));
        }
        function langOf(t) {
            var info = parseExtra(t.extra_info) || {};
            return String(t.language || t.Language || t.lang ||
                info.language || info.Language || info.lang || '');
        }
        function has(idx) {
            for (var i = 0; i < out.length; i++) {
                if (String(out[i].index) === String(idx)) return true;
            }
            return false;
        }
        try {
            if (typeof st.av.getTotalTrackInfo === 'function') {
                var list = st.av.getTotalTrackInfo() || [];
                for (var i = 0; i < list.length; i++) {
                    var t = list[i];
                    if (!t || String(t.type).toUpperCase() !== 'AUDIO') continue;
                    var idx = (t.index === undefined || t.index === null) ? i : t.index;
                    /* индекс может повторяться у разных дорожек — не схлопываем;
                       ord — позиция среди аудио: старые прошивки ждут её в
                       setSelectTrack вместо index */
                    out.push({ index: idx, label: label(t, i), lang: langOf(t), ord: ord++, pos: i });
                }
            }
        } catch (e) {}
        try {
            if (typeof st.av.getCurrentStreamInfo === 'function') {
                var cur = st.av.getCurrentStreamInfo() || [];
                for (var j = 0; j < cur.length; j++) {
                    var c = cur[j];
                    if (!c || String(c.type).toUpperCase() !== 'AUDIO') continue;
                    if (c.index === undefined || c.index === null || has(c.index)) continue;
                    out.push({ index: c.index, label: label(c, j), lang: langOf(c), ord: ord++, pos: j });
                }
            }
        } catch (e2) {}
        return out;
    }

    function currentAudioIndex() {
        try {
            if (typeof st.av.getCurrentStreamInfo === 'function') {
                var cur = st.av.getCurrentStreamInfo() || [];
                for (var i = 0; i < cur.length; i++) {
                    var c = cur[i];
                    if (c && String(c.type).toUpperCase() === 'AUDIO' &&
                        c.index !== undefined && c.index !== null) return c.index;
                }
            }
        } catch (e) {}
        return -1;
    }

    function refreshTracks(force) {
        /* на время переключения не дёргаем нативный API */
        if (st.switching) return st.tracks;
        var now = Date.now();
        if (!force && now - st.tracksAt < 900) return st.tracks;
        st.tracksAt = now;
        var found = collectTracks();
        if (found.length >= st.tracks.length) {
            /* сохраняем ранее найденные названия языков, если новый ответ пустой */
            for (var i = 0; i < found.length; i++) {
                if (!found[i].label || /^Audio \d+$/.test(found[i].label)) {
                    for (var j = 0; j < st.tracks.length; j++) {
                        if (String(st.tracks[j].index) === String(found[i].index) && st.tracks[j].label) {
                            found[i].label = st.tracks[j].label;
                            break;
                        }
                    }
                }
            }
            st.tracks = found;
        }
        /* запоминаем, какая дорожка играет сейчас: первый GREEN сразу
           переключит на другую, а не выберет текущую повторно */
        if (st.audioIndex < 0) {
            var cur = currentAudioIndex();
            if (cur !== -1) st.audioIndex = cur;
        }
        if (!st.audioLabel && st.tracks.length) {
            var pick = st.tracks[0];
            for (var k = 0; k < st.tracks.length; k++) {
                if (String(st.tracks[k].index) === String(st.audioIndex)) { pick = st.tracks[k]; break; }
            }
            st.audioLabel = pick.label;
        }
        return st.tracks;
    }

    function audioTracks() {
        /* На HLS номер дорожки в варианте потока — единственный надёжный
           ориентир: подписи у провайдера часто одинаковые («rus», «rus»). */
        var h = st.hls;
        if (h && h.state === 'ready' && h.labels && h.labels.length >= 2) {
            var out = [];
            for (var i = 0; i < h.labels.length; i++) {
                out.push({
                    index: h.labels[i].num,
                    label: h.labels[i].label,
                    lang: h.labels[i].lang || '',
                    num: h.labels[i].num,
                    hls: true
                });
            }
            return out;
        }
        return refreshTracks(false).slice();
    }

    function wait(ms) {
        return new Promise(function (res) { setTimeout(res, ms); });
    }

    /* setSelectTrack принимает только корректный индекс дорожки. Если
       подставить -1 или несуществующее значение, некоторые прошивки
       намертво вешают плеер — поэтому пробуем ровно один вариант и
       никогда не вызываем API в цикле. */
    function selectAudio(track) {
        if (!st.av || !track) return false;
        var idx = track.index;
        if (idx === undefined || idx === null || idx === '') idx = track.ord;
        if (idx === undefined || idx === null || idx === '') return false;
        idx = parseInt(idx, 10);
        if (isNaN(idx) || idx < 0) return false;
        try {
            st.av.setSelectTrack('AUDIO', idx);
        } catch (e) {
            return false;
        }
        return true;
    }

    function tryCycle(tracks) {
        if (!st.av) return { ok: false, count: tracks.length, reason: 'player' };
        if (tracks.length < 2) return { ok: false, count: tracks.length, reason: 'one' };
        /* повторное нажатие во время переключения игнорируем: очередь
           нативных вызовов и вешает старые модели */
        if (st.switching || Date.now() - st.switchAt < 1500) {
            return { ok: false, count: tracks.length, reason: 'busy' };
        }
        var cur = currentAudioIndex();
        var pos = -1;
        for (var i = 0; i < tracks.length; i++) {
            if (String(tracks[i].index) === String(cur)) { pos = i; break; }
        }
        if (pos < 0) {
            for (var j = 0; j < tracks.length; j++) {
                if (String(tracks[j].index) === String(st.audioIndex)) { pos = j; break; }
            }
        }
        /* текущую дорожку прошивка не назвала — начинаем со второй:
           обычно плеер стартует с первой */
        if (pos < 0) pos = 0;
        pos = (pos + 1) % tracks.length;
        st.audioAuto = false;
        st.switching = true;
        st.switchAt = Date.now();
        var ok = selectAudio(tracks[pos]);
        setTimeout(function () { st.switching = false; }, 1200);
        if (!ok) return { ok: false, count: tracks.length, reason: 'switch' };
        st.audioIndex = tracks[pos].index;
        st.audioLabel = tracks[pos].label;
        return { ok: true, label: st.audioLabel, count: tracks.length, index: tracks[pos].index };
    }

    /* Русскую дорожку у MKV/TS включаем нативным setSelectTrack, как в 1.5.8.
       У HLS дорожка задаётся вариантом потока, нативный выбор там не нужен. */
    function autoAudio() {
        if (!st.audioAuto || !st.active || st.switching) return;
        if (st.mode !== MODE_AV || !st.av) return;
        if (isHlsUrl(st.url)) { st.audioAuto = false; return; }
        var list = refreshTracks(true);
        if (list.length < 2) return;
        var pick = -1;
        for (var i = 0; i < list.length; i++) {
            var l = (String(list[i].lang || '') + ' ' + String(list[i].label || '')).toLowerCase();
            if (/(^|[^a-z])(rus|ru|russian|рус)([^a-z]|$)/.test(l)) { pick = i; break; }
        }
        if (pick < 0) { st.audioAuto = false; return; }
        var cur = currentAudioIndex();
        if (String(list[pick].index) === String(cur)) { st.audioAuto = false; return; }
        st.audioAuto = false;
        st.switching = true;
        st.switchAt = Date.now();
        var ok = selectAudio(list[pick]);
        setTimeout(function () { st.switching = false; }, 1200);
        if (ok) {
            st.audioIndex = list[pick].index;
            st.audioLabel = list[pick].label;
        }
    }

    function nativeCycle() {
        var now = refreshTracks(true).slice();
        if (now.length >= 2) return Promise.resolve(tryCycle(now));
        return wait(450).then(function () {
            var again = refreshTracks(true).slice();
            if (again.length >= 2) return tryCycle(again);
            return wait(1200).then(function () {
                return tryCycle(refreshTracks(true).slice());
            });
        });
    }

    /* HLS: дорожку меняем вариантом потока tracks-v1aN и открываем его
       с той же секунды. Экран не трогаем, OSD остаётся прежним. */
    function cycleAudio() {
        if (!st.active) return Promise.resolve({ ok: false, count: 0, reason: 'player' });
        if (st.switching || st.hlsBusy || Date.now() - st.switchAt < 1200) {
            return Promise.resolve({ ok: false, count: audioTracks().length, reason: 'busy' });
        }
        if (!isHlsUrl(st.url) && !(st.hls && isHlsUrl(st.hls.masterUrl))) {
            return nativeCycle();
        }
        return ensureHls().then(function (h) {
            if (!st.active) return { ok: false, count: 0, reason: 'player' };
            if (h && h.state === 'ready' && h.tpl && h.tracks.length >= 2) {
                return switchHlsNext(h);
            }
            /* мастер без вариантов дорожек — последняя попытка нативным API */
            return nativeCycle();
        });
    }

    function audioLabel() { return st.audioLabel; }

    /* Кодек/декодер текущей звуковой дорожки. Заполняет только Android-слой
       (js/android.js → AndrozonNative.playerAudioInfo); на Tizen пусто. */
    function audioInfo() { return st.audioInfo; }
    function setAudioInfo(info) { st.audioInfo = info || null; }

    function cycleAspect() {
        st.aspect = (st.aspect + 1) % ASPECTS.length;
        window.U.storageSet('aspect', st.aspect);
        if (st.mode === MODE_AV && st.av) avLayout(st.av);
        return { index: st.aspect, key: aspectInfo().key, label: aspectInfo().label };
    }

    function aspect() { return { index: st.aspect, key: aspectInfo().key, label: aspectInfo().label }; }

    loadAspect();

    return {
        play: play,
        stop: stop,
        togglePause: togglePause,
        seek: seek,
        isActive: function () { return st.active; },
        isPaused: function () { return st.paused; },
        isLive: function () { return st.live; },
        position: function () { return st.position; },
        lastPosition: function () { return st.lastPos; },
        duration: function () { return st.duration; },
        resolution: resolution,
        videoProbe: function () { return st.videoProbe; },
        audioTracks: audioTracks,
        cycleAudio: cycleAudio,
        audioLabel: audioLabel,
        audioInfo: audioInfo,
        setAudioInfo: setAudioInfo,
        cycleAspect: cycleAspect,
        aspect: aspect,
        hasAV: hasAV
    };
})();
