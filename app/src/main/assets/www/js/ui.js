var UI = (function () {
    'use strict';

    var U = window.U;
    var qs = U.qs, qsa = U.qsa, el = U.el;

    function T(key, vars) { return window.I18N.t(key, vars); }

    var K = {
        LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
        /* Guide = 458, Tools = 10135 (Tizen TV key table).
           Раньше 458 считался Tools, из-за чего Guide открывал настройки. */
        BACK: 10009, EXIT: 10182, INFO: 457, GUIDE: 458, TOOLS: 10135,
        PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, REW: 412,
        CHUP: 427, CHDN: 428,
        RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406
    };

    var TABS = ['live', 'movies', 'series'];

    var S = {
        screen: 'boot',
        prevScreen: 'browse',
        tab: 'live',
        zone: 'items',
        tabIdx: 0,
        catIdx: 0,
        lastRealCat: 0,
        itemIdx: 0,
        page: 0,
        cats: [],
        view: [],
        cols: 1,
        focusEl: null,
        mac: '',
        macKind: 'mac',
        waitKey: '',
        epgOpen: false, epgList: [], epgIdx: 0, epgChannel: null, epgFocusables: [],
        epgPastDays: 14, epgArchiveFrom: 0, epgDayCur: 0, epgDayEls: [],
        detailOpen: false, detailRows: [], detailIdx: 0, detailItem: null, detailSeries: null,
        movieOpen: false, movieItem: null, movieEpTitle: '', movieBtns: [], movieIdx: 0, moviePos: 0,
        failSplashTimer: null, failSplashOn: false,
        playerOpen: false, playerUi: false,
        playerMedia: null, osdTimer: null, osdStop: 0, lastInfo: null, transitionTimer: null,
        playerInfoTimer: null,
        browseOver: false,
        supportOpen: false, blocked: false, blockedKind: '', deviceId: '',
        waitMode: 'activation',
        pauseOpen: false, pauseId: '',
        exitOpen: false, exitIdx: 0, lastBackAt: 0,
        settingsRows: [], settingsIdx: 0,
        numBuf: '',
        numTimer: null,
        infoToken: 0,
        infoEnrichTimer: null,
        toastTimer: null,
        seekStep: 0, seekAt: 0,
        reminders: [], reminderTimer: null, reminderHide: null,
        catLoading: false,
        catalogLoading: false,
        moreLoading: false,
        chosen: { movies: null, series: null },
        catsOpen: false, catsIdx: 0, catsTiles: [],
        scan: {},
        searchOpen: false, searchQ: '', searchResults: [], searchIdx: 0,
        searchFlat: [], searchLayout: 'ru', searchLoading: false,
        searchToken: 0, searchTimer: null,
        waitOkCount: 0, waitOkAt: 0
    };

    function app() { return window.App; }

    /* Видимые разделы по профилю: только ТВ — без фильмов/сериалов,
       видеотека ссылкой — фильмы без сериалов, Sharavoz — все три. */
    function visTabs() {
        var api = app();
        if (api && api.vodTabs) {
            var v = api.vodTabs();
            if (v && v.length) return v;
        }
        return ['live'];
    }

    function neighborTab(dir) {
        var vis = visTabs();
        var i = vis.indexOf(S.tab);
        if (i < 0) i = 0;
        var j = i + dir;
        if (j < 0) j = 0;
        if (j >= vis.length) j = vis.length - 1;
        return vis[j];
    }

    function supportInfo() { return window.ANDROZON.support || {}; }

    function siteLabel(site) {
        var s = String(site || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
        return s ? 'https://' + s : '';
    }

    function fillSupport() {
        var s = supportInfo();
        var phone = s.phone || '';
        var mail = s.email || '';

        qs('#support-title').textContent = T('support.title');
        qs('#support-text').textContent = T('support.hint');
        qs('#support-wa').textContent = phone ? T('support.wa', { phone: phone }) : '';
        qs('#support-mail').textContent = mail ? T('support.mail', { mail: mail }) : '';
        qs('#support-site').textContent = s.site ? T('support.site', { site: siteLabel(s.site) }) : '';
        qs('#support-close').textContent = T('support.close');

        paintActivation();

        setQrCaptions();
        fillWaitTexts();
    }

    function fmtDay(ts) {
        var d = new Date(ts * 1000);
        return ('0' + d.getDate()).slice(-2) + '.' +
            ('0' + (d.getMonth() + 1)).slice(-2) + '.' + d.getFullYear();
    }

    function actStatus() {
        var activated = !!(app() && app().isActivated && app().isActivated());
        var deadline = (app() && app().activationDeadline) ? app().activationDeadline() : 0;
        return {
            activated: activated,
            until: deadline ? T('wait.actUntil', { date: fmtDay(deadline) }) : ''
        };
    }

    /* На экране ожидания — «Активация» и красная дата (7 дней с первого
       запуска) либо зелёное «ОК». В настройках это отдельная строка. */
    function paintActivation() {
        var st = actStatus();
        var activated = st.activated;
        var until = st.until;

        var wTitle = qs('#wait-act-title');
        var wDate = qs('#wait-act-date');
        var wBox = qs('.wait-activate');
        var wHint = qs('#wait-act-hint');
        if (wTitle) {
            wTitle.textContent = activated ? T('wait.actOk') : T('wait.actTitle');
            wTitle.classList.toggle('ok', activated);
        }
        if (wDate) wDate.textContent = activated ? '' : until;
        if (wHint) wHint.textContent = activated ? '' : T('wait.actHint');
        if (wBox) wBox.classList.toggle('activated', activated);

        var sHint = qs('#settings-act-hint');
        if (sHint) sHint.textContent = T('wait.actHintSite');

        var actRow = qs('#settings-list .sitem[data-act]');
        if (actRow) {
            var actV = actRow.querySelector('.v');
            var actTxt = actRow.querySelector('.vt');
            if (actTxt) actTxt.textContent = activated ? T('wait.actOk') : until;
            if (actV) {
                actV.classList.toggle('act-ok', activated);
                actV.classList.toggle('act-red', !activated);
            }
        }
    }

    /* подписи под QR-кодами поддержки: WhatsApp, почта, сайт */
    function setQrCaptions() {
        var ids = ['support'];
        for (var i = 0; i < ids.length; i++) {
            var wa = qs('#' + ids[i] + '-qr-wa');
            var ml = qs('#' + ids[i] + '-qr-mail');
            var st = qs('#' + ids[i] + '-qr-site');
            if (wa) wa.textContent = T('qr.whatsapp');
            if (ml) ml.textContent = T('qr.mail');
            if (st) st.textContent = T('qr.site');
        }
    }

    /* Экран старта служит и экраном активации, и экраном паузы/ошибки. */
    function fillWaitTexts() {
        var mode = S.waitMode || 'activation';
        qs('#wait-hint').textContent = mode === 'activation' ? T('wait.hint')
            : (mode === 'blocked'
                ? T(S.blockedKind === 'deleted' ? 'blocked.deletedText' : 'blocked.text')
                : T('pause.text'));
        if (mode === 'activation') {
            if (S.waitKey) qs('#wait-status').textContent = T(S.waitKey);
        } else {
            qs('#wait-status').textContent = mode === 'blocked'
                ? T(S.blockedKind === 'deleted' ? 'blocked.deletedTitle' : 'blocked.title')
                : T('pause.title');
        }
        qs('#wait-status-box').classList.toggle('err', mode !== 'activation');
        if (mode !== 'activation') {
            qs('#wait-retry').textContent = mode === 'blocked' ? T('blocked.retry') : T('pause.retry');
        }
        paintActivation();
    }

    function setWaitMode(mode, id) {
        S.waitMode = mode || 'activation';
        S.blocked = S.waitMode === 'blocked';
        S.pauseOpen = S.waitMode === 'paused';
        if (id) S.deviceId = id;
        showScreen('wait');
        var w = qs('#scr-wait');
        if (w) w.classList.toggle('act-simple', S.waitMode === 'activation');
        fillWaitTexts();
        syncLangButtons();
    }

    function tabName(tab) { return T('tab.' + tab); }

    /* ---------------- общие помощники ---------------- */

    function showScreen(name) {
        if (name !== 'browse') {
            closeChannelList(true);
            if (S.movieOpen) closeMovieCard();
            if (S.detailOpen) closeDetail();
            if (S.epgOpen) {
                S.epgOpen = false;
                qs('#ov-epg').classList.add('hidden');
                clearEpgDom();
            }
            if (S.searchOpen) {
                S.searchOpen = false;
                qs('#ov-search').classList.add('hidden');
            }
            if (S.catsOpen) {
                S.catsOpen = false;
                qs('#ov-cats').classList.add('hidden');
            }
        }
        qsa('.screen').forEach(function (s) { s.classList.remove('show'); });
        var target = qs('#scr-' + name);
        if (target) target.classList.add('show');
        document.body.classList.toggle('boot', name === 'boot');
        document.body.classList.toggle('waiting', name === 'wait');
        S.screen = name;
    }

    var IS_TV_DEVICE = false;
    try {
        IS_TV_DEVICE = !!(window.AndrozonNative && window.AndrozonNative.isTv && window.AndrozonNative.isTv());
    } catch (eTv) {}

    function isTouchMode() {
        if (document.body && document.body.classList) {
            if (document.body.classList.contains('az-touch')) return true;
            if (document.body.classList.contains('az-tv')) return false;
        }
        return !IS_TV_DEVICE;
    }

    function pageSize() {
        if (S.tab === 'live') return isTouchMode() ? 100 : 15;
        return 60;
    }

    /* #app масштабируется через transform: rect-координаты уже уменьшены,
       а scrollTop — нет. Делим смещение на масштаб, иначе на телевизорах
       с окном меньше 1920x1080 список не доскролливается (архив открывался
       не на текущей передаче). */
    function appScale() {
        var app = qs('#app');
        var tr = app && app.style ? app.style.transform : '';
        var m = tr ? /scale\(([\d.]+)\)/.exec(tr) : null;
        var s = m ? parseFloat(m[1]) : 1;
        return s > 0 ? s : 1;
    }

    function scrollInto(cont, node) {
        if (!cont || !node) return;
        var cr = cont.getBoundingClientRect();
        var er = node.getBoundingClientRect();
        var sc = appScale();
        var top = (er.top - cr.top) / sc;
        var bottom = (er.bottom - cr.top) / sc;
        if (top < 4) cont.scrollTop += top - 4;
        else if (bottom > cont.clientHeight - 4) cont.scrollTop += bottom - cont.clientHeight + 4;
    }

    function focusOn(node, cont) {
        if (S.focusEl && S.focusEl !== node) S.focusEl.classList.remove('focused');
        S.focusEl = node;
        if (!node) return;
        node.classList.add('focused');
        if (cont) scrollInto(cont, node);
    }

    /* Телефон: список прокручивается пальцем сам (нативный скролл WebView),
       поэтому фокус идёт за прокруткой — иначе первое же нажатие стрелки или
       касание строки возвращает список к старому фокусу («прыжок к началу»).
       Вызывает js/android.js по событию scroll, пока идёт касание. */
    function firstVisible(box, nodes) {
        var base = box.getBoundingClientRect().top;
        for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            if (n && n.getBoundingClientRect().bottom - base > 8) return i;
        }
        return -1;
    }

    function syncScroll(box) {
        if (!box || S.screen !== 'browse' || S.exitOpen || S.failSplashOn) return;
        if (box.id === 'items') {
            if (S.movieOpen || S.detailOpen || S.epgOpen || S.searchOpen || S.catsOpen || S.supportOpen) return;
            var rows = box.children;
            if (!rows.length || !S.view.length) return;
            var best = firstVisible(box, rows);
            if (best < 0) return;
            var idx = parseInt(rows[best].getAttribute('data-i'), 10);
            if (isNaN(idx) || idx >= S.view.length) return;
            if (S.cols > 1) idx = Math.floor(idx / S.cols) * S.cols;
            if (idx === S.itemIdx && S.zone === 'items') return;
            S.itemIdx = idx;
            S.zone = 'items';
            focusOn(rows[best], null);
            renderInfo();
            updateHint();
            if (S.tab === 'live') focusEpgDebounced();
            return;
        }
        if (box.id === 'cat-list') {
            var cats = qsa('#cat-list .cat');
            var cb = firstVisible(box, cats);
            if (cb < 0) return;
            var ci = parseInt(cats[cb].getAttribute('data-i'), 10);
            if (isNaN(ci) || ci === S.catIdx) return;
            S.catIdx = ci;
            if (S.zone === 'cats') focusOn(cats[cb], null);
            return;
        }
        /* прочие прокручиваемые списки: программа, сезоны, настройки */
        var lists = [['epgFocusables', 'epgIdx'], ['detailRows', 'detailIdx'], ['settingsRows', 'settingsIdx']];
        for (var p = 0; p < lists.length; p++) {
            var arr = S[lists[p][0]];
            if (!arr || !arr.length) continue;
            var nodes = [], idxs = [];
            for (var k = 0; k < arr.length; k++) {
                var nd = arr[k] && arr[k].node ? arr[k].node : arr[k];
                if (nd) { nodes.push(nd); idxs.push(k); }
            }
            if (!nodes[0] || !box.contains(nodes[0])) continue;
            var pos = firstVisible(box, nodes);
            if (pos < 0 || idxs[pos] === S[lists[p][1]]) continue;
            S[lists[p][1]] = idxs[pos];
            focusOn(nodes[pos], null);
            return;
        }
    }

    /* where: true — правый верхний угол, 'top' — по центру сверху
       (место баннера-напоминания), иначе снизу по центру */
    function toast(msg, isErr, where, ms) {
        var t = qs('#toast');
        t.textContent = msg;
        t.classList.remove('hidden');
        t.classList.toggle('err', !!isErr);
        t.classList.toggle('corner', where === true || where === 'corner');
        t.classList.toggle('top', where === 'top');
        if (S.toastTimer) clearTimeout(S.toastTimer);
        S.toastTimer = setTimeout(function () {
            t.classList.add('hidden');
            S.toastTimer = null;
        }, ms || 3500);
    }

    function loading(msg) {
        qs('#loading-msg').textContent = msg || T('boot.starting');
        qs('#ov-loading').style.zIndex = '78';
        qs('#ov-loading').classList.remove('hidden');
    }

    function loadingStop() {
        qs('#ov-loading').classList.add('hidden');
    }

    /* ---------------- язык и статические подписи ---------------- */

    function syncLangButtons() {
        var lang = window.I18N.lang();
        qsa('#lang-row .langbtn').forEach(function (b) {
            var on = b.getAttribute('data-lang') === lang;
            b.classList.toggle('active', on);
            b.classList.toggle('focused', on && S.screen === 'wait');
        });
    }

    function applyLang() {
        qs('#wait-tagline').textContent = T('app.tagline');
        qs('#wait-act-title').textContent = T('wait.actTitle');
        qs('#wait-act-hint').textContent = T('wait.actHint');
        qs('#wait-mac-label').textContent = T('wait.macLabel');
        qsa('#tabs .tab').forEach(function (b) {
            b.textContent = T('tab.' + b.getAttribute('data-tab'));
        });
        qs('#cats-title').textContent = T('cats.title');
        qs('#items-empty').textContent = T('empty');
        qs('#settings-title').textContent = T('settings.title');
        qs('#settings-hint').textContent = T('settings.hint');
        qs('#epg-close').textContent = T('epg.close');
        fillSupport();
        syncLangButtons();

        if (S.screen === 'settings') {
            renderSettings();
            focusSettings(S.settingsIdx);
        }
        if (S.screen === 'browse' && S.cats.length) {
            applyData(S.tab, S.catIdx);
        }
        if (S.epgOpen) renderEpg(true);
        if (S.exitOpen) renderExit();
    }

    /* ---------------- boot ---------------- */

    /* Заставка: точки загораются медленно (~5,5 с), пока грузятся каналы,
       программа и каталоги видеотеки. Без звука. */
    var bootAt = 0;

    function boot() {
        var b = qs('#scr-boot');
        if (!bootAt) {
            bootAt = Date.now();
            if (b) {
                b.classList.add('run');
                /* все точки уже горят, а загрузка ещё идёт — мягко пульсируем */
                setTimeout(function () {
                    if (bootAt && S.screen === 'boot' && b) b.classList.add('wait');
                }, 5600);
            }
        }
        if (S.screen !== 'boot') showScreen('boot');
    }

    function setBootStatus(text) {
        var el = qs('#boot-status');
        if (!el) return;
        el.textContent = text || '';
    }

    /* Внизу заставки мелко и полупрозрачно: версия сборки, а если портал
       сообщил о новой — заметная строка обновления. */
    function setBootInfo(ver, upd) {
        var v = qs('#boot-ver');
        if (v && ver) v.textContent = T('boot.version', { v: ver });
        var u = qs('#boot-upd');
        if (u) {
            u.textContent = upd ? T('boot.update', { v: upd }) : '';
            u.classList.toggle('on', !!upd);
        }
    }

    /* На панелях 1280×720 и других разрешениях интерфейс целиком
       вписывается в экран пропорциональным масштабом. */
    function fitScreen() {
        var app = qs('#app');
        if (!app) return;
        var w = window.innerWidth || 1920;
        var h = window.innerHeight || 1080;
        var s = Math.min(w / 1920, h / 1080);
        if (!(s > 0) || s >= 0.999) {
            app.style.transform = '';
            app.style.transformOrigin = '';
            return;
        }
        app.style.transformOrigin = '0 0';
        app.style.transform = 'scale(' + s.toFixed(4) + ')';
    }

    function bootElapsed() {
        return bootAt ? Date.now() - bootAt : 0;
    }

    function bootFinish(cb) {
        var b = qs('#scr-boot');
        var finish = function () {
            bootAt = 0;
            if (typeof cb === 'function') cb();
        };
        if (!b || S.screen !== 'boot') { finish(); return; }
        b.classList.add('done');
        b.classList.remove('wait');
        setTimeout(function () { b.classList.add('leaving'); }, 300);
        setTimeout(function () {
            b.classList.remove('run', 'done', 'leaving', 'wait');
            setBootStatus('');
            finish();
        }, 720);
    }

    /* ---------------- ожидание MAC / активация ---------------- */

    function showWait() {
        loadingStop();
        S.blockedKind = '';
        S.waitKey = '';
        setWaitMode('activation');
    }

    function showBlocked(kind, id) {
        loadingStop();
        S.playerOpen = false;
        S.playerUi = false;
        S.playerMedia = null;
        hideOsd();
        qs('#ov-player').classList.add('hidden');
        closeChannelList(true);
        closeSupport();
        S.blockedKind = kind === 'deleted' ? 'deleted' : 'paused';
        setWaitMode('blocked', id);
    }

    function isBlocked() { return S.blocked; }

    /* Пауза портала: видео останавливаем и показываем тот же экран старта
       с сообщением провайдера. После снятия паузы приложение вернётся в эфир. */
    function showPause(id) {
        loadingStop();
        S.playerOpen = false;
        S.playerUi = false;
        S.playerMedia = null;
        hideOsd();
        qs('#ov-player').classList.add('hidden');
        closeChannelList(true);
        closeSupport();
        setWaitMode('paused', id || S.pauseId);
    }

    function hidePause() {
        if (!S.pauseOpen) return;
        S.waitMode = 'activation';
        S.pauseOpen = false;
        if (S.screen === 'wait') fillWaitTexts();
    }

    function isPauseOpen() { return S.pauseOpen; }

    function setWaitStatus(key, isErr) {
        S.waitKey = key || '';
        if ((S.waitMode || 'activation') !== 'activation') return;
        qs('#wait-status').textContent = key ? T(key) : '';
        qs('#wait-status-box').classList.toggle('err', !!isErr);
    }

    function setWaitRetry(text) {
        if ((S.waitMode || 'activation') !== 'activation') return;
        qs('#wait-retry').textContent = text || '';
    }

    function setMac(mac, kind, id) {
        S.mac = mac || '';
        S.macKind = kind || 'mac';
        if (id !== undefined) S.deviceId = id || S.deviceId;
        qs('#wait-mac').textContent = mac || T('wait.macUnavailable');
        qs('#wait-mac-label').textContent = T('wait.macLabel');
        fillWaitTexts();
        if (S.screen === 'settings') renderSettings();
    }

    function waitKey(code) {
        if (code === K.BACK) { S.waitOkCount = 0; showExit(); return true; }
        if (code === K.LEFT) { S.waitOkCount = 0; app().setLang(window.I18N.cycle(-1)); return true; }
        if (code === K.RIGHT) { S.waitOkCount = 0; app().setLang(window.I18N.cycle(1)); return true; }
        if (code === K.ENTER) {
            var now = Date.now();
            if (now - (S.waitOkAt || 0) < 2500) S.waitOkCount = (S.waitOkCount || 0) + 1;
            else S.waitOkCount = 1;
            S.waitOkAt = now;
            if (S.waitOkCount >= 5) {
                S.waitOkCount = 0;
                if (window.AZDiag && window.AZDiag.exportLogs) window.AZDiag.exportLogs();
                return true;
            }
            app().checkSettings();
            return true;
        }
        if (code === K.TOOLS || code === K.INFO || code === K.BLUE) { S.waitOkCount = 0; openSettings(); return true; }
        S.waitOkCount = 0;
        return true;
    }

    /* ---------------- browse ---------------- */

    function showBrowse() {
        S.blocked = false;
        S.blockedKind = '';
        S.waitMode = 'activation';
        S.pauseOpen = false;
        S.waitKey = '';
        paintActivation();
        showScreen('browse');
        renderTabs();
        updateHint();
    }

    function renderTabs() {
        var vis = visTabs();
        qsa('#tabs .tab').forEach(function (b) {
            var t = b.getAttribute('data-tab');
            b.style.display = vis.indexOf(t) < 0 ? 'none' : '';
            b.classList.toggle('active', t === S.tab);
        });
    }

    function tabLoadingText(tab) {
        return tab === 'movies' || tab === 'series'
            ? T('loading.library')
            : T('loading.tab', { name: tabName(tab).toLowerCase() });
    }

    function setTab(tab, keepCat) {
        if (visTabs().indexOf(tab) < 0) tab = 'live';
        if (S.searchQ || S.searchOpen) {
            S.searchOpen = false;
            qs('#ov-search').classList.add('hidden');
            searchReset();
        }
        if (S.catsOpen) {
            S.catsOpen = false;
            qs('#ov-cats').classList.add('hidden');
        }
        S.tab = tab;
        S.tabIdx = TABS.indexOf(tab);
        S.zone = 'items';
        S.itemIdx = 0;
        S.page = 0;
        renderTabs();
        if (!app().isLoaded(tab)) loading(tabLoadingText(tab));
        app().ensureTab(tab).then(function () {
            loadingStop();
            applyData(tab, keepCat ? S.catIdx : 0);
            primeTab(tab);
        }, function () {
            /* Сеть на старте или сервер видеотеки бывает перегружен: делаем
               две тихие повторные попытки с паузой, прежде чем показать ошибку. */
            loadingStop();
            applyData(tab, 0);
            function retryTab(attempt) {
                setTimeout(function () {
                    if (S.tab !== tab || S.screen !== 'browse') return;
                    if (!app().isLoaded(tab)) loading(tabLoadingText(tab));
                    app().ensureTab(tab).then(function () {
                        loadingStop();
                        if (S.tab !== tab || S.screen !== 'browse') return;
                        applyData(tab, true);
                        primeTab(tab);
                    }, function (e) {
                        loadingStop();
                        if (S.tab !== tab || S.screen !== 'browse') return;
                        if (attempt < 2) {
                            retryTab(attempt + 1);
                            return;
                        }
                        toast((e && e.message) || T('err.load'), true);
                    });
                }, attempt === 0 ? 1500 : 3000);
            }
            retryTab(0);
        });
    }

    /* Пустая вкладка видеотеки сразу подгружает первую непустую категорию
       с индикатором загрузки, а следом в фоне запускает докачку остального
       каталога: так первый заход в «Фильмы» или «Сериалы» открывает постеры
       за 1–2 секунды вместо пустого экрана или зависшего сканирования. */
    function primeTab(tab) {
        if (tab === 'live' || !app().ensureNew || !app().scanInfo) return;
        if ((app().items(tab) || []).length) return;
        var si = app().scanInfo(tab);
        if (si.running) return;
        var list = app().cats ? (app().cats(tab) || []) : [];
        if (!list.length || !app().isLazy || !app().isLazy(tab) || !app().ensureCat) {
            if (!si.done) app().ensureNew(tab).catch(function () {});
            return;
        }
        loading(tabLoadingText(tab));
        var idx = 0;
        function loadFirstNonEmpty() {
            if (S.tab !== tab || S.screen !== 'browse') {
                loadingStop();
                return;
            }
            if ((app().items(tab) || []).length || idx >= list.length || idx >= 5) {
                loadingStop();
                if ((app().items(tab) || []).length) {
                    applyFilter(true);
                    if (!overlayOpen()) focusZone();
                }
                app().ensureNew(tab).catch(function () {});
                return;
            }
            var c = list[idx++];
            if (!c || !c.id) { loadFirstNonEmpty(); return; }
            app().ensureCat(tab, c.id).then(function () {
                loadFirstNonEmpty();
            }, function () {
                loadFirstNonEmpty();
            });
        }
        loadFirstNonEmpty();
    }

    function reload() {
        renderTabs();
        setTab(S.tab, true);
    }

    /* Любое модальное окно поверх браузера: фоновые обновления каталога
       не должны переводить фокус в список под ним. */
    function overlayOpen() {
        return S.epgOpen || S.detailOpen || S.movieOpen || S.catsOpen ||
            S.searchOpen || S.pauseOpen || S.supportOpen || S.exitOpen ||
            S.failSplashOn;
    }

    function refreshLive() {
        if (S.tab !== 'live') return;
        var current = S.view[S.itemIdx];
        var id = current ? String(current.id) : '';
        applyData('live', true, false);
        if (id) {
            for (var i = 0; i < S.view.length; i++) {
                if (String(S.view[i].id) === id) { S.itemIdx = i; break; }
            }
            renderItems();
            renderInfo();
        }
        if (!S.playerOpen && !overlayOpen()) focusZone();
    }

    /* Слева у фильмов и сериалов фиксированные строки: поиск, избранное и
       выбор категории. Категорий у провайдера бывает очень много, поэтому
       они открываются отдельным окном; выбранная категория (или «Все»)
       появляется четвёртой строкой — с неё можно вернуться к «Все».
       «Новые поступления» тоже живут в окне выбора категорий. */
    function buildCatList(tab) {
        var cats = app().cats(tab).slice();
        if (tab === 'live') {
            cats.unshift({ id: '__all', name: T('cat.all') });
            cats.splice(1, 0, { id: '__fav', name: T('cat.fav') });
            S.cats = cats;
            return;
        }
        /* Видеотека всегда открывается с полного каталога в исходном порядке
           провайдера. Отдельной искусственной категории «Новые» больше нет:
           сегодняшние поступления отмечаются NEW прямо в «Все». */
        S.cats = [
            { id: '__all', name: T('cat.all') },
            { id: '__search', name: T('cat.search') },
            { id: '__fav', name: T('cat.fav') },
            { id: '__cats', name: T('cat.cats') }
        ];
        var ch = S.chosen[tab];
        if (ch && ch.id !== '__all') S.cats.push({ id: ch.id, name: ch.name });
    }

    function applyData(tab, keepCat, focus) {
        var prevId = keepCat && S.cats[S.catIdx] ? S.cats[S.catIdx].id : '';
        buildCatList(tab);
        /* ТВ и видеотека всегда открываются в «Все», а не в первой группе провайдера. */
        S.catIdx = 0;
        if (prevId) {
            for (var i = 0; i < S.cats.length; i++) {
                if (String(S.cats[i].id) === String(prevId)) { S.catIdx = i; break; }
            }
        }
        renderCats();
        applyFilter(true);
        /* В группе «Все» сохраняем позицию последнего/уже играющего канала,
           чтобы после запуска список не прыгал на канал №1. */
        if (tab === 'live' && app().liveContext) {
            var liveCtx = app().liveContext();
            if (liveCtx && liveCtx.id !== undefined && liveCtx.id !== null) {
                for (var li = 0; li < S.view.length; li++) {
                    if (String(S.view[li].id) === String(liveCtx.id)) {
                        S.itemIdx = li;
                        S.page = Math.floor(li / pageSize());
                        renderItems();
                        renderInfo();
                        break;
                    }
                }
            }
        }
        /* фоновые перерисовки не должны уводить фокус из открытого окна
           (карточка сериала/фильма) на сетку под ним */
        if (focus !== false && !overlayOpen()) focusZone();
        updateHint();
    }

    function applyFilter(resetIdx) {
        var cat = S.cats[S.catIdx];
        if (!S.searchQ && app().isLazy && app().isLazy(S.tab) && cat &&
            cat.id !== '__all' && cat.id !== '__fav' && cat.id !== '__search' &&
            cat.id !== '__new' && cat.id !== '__cats' &&
            !app().catReady(S.tab, cat.id)) {
            S.view = [];
            renderItems();
            renderInfo();
            updateHint();
            if (!S.catLoading) {
                S.catLoading = true;
                loading(T('loading.tab', { name: cat.name }));
                app().ensureCat(S.tab, cat.id).then(function () {
                    S.catLoading = false;
                    loadingStop();
                    if (U.log) U.log('I', 'vod', S.tab + ' category loaded · ' + cat.name +
                        ' · items=' + ((app().items(S.tab) || []).length));
                    applyFilter(true);
                    if (!overlayOpen()) focusZone();
                }, function () {
                    S.catLoading = false;
                    loadingStop();
                    toast(T('err.vod'), true);
                    S.view = [];
                    renderItems();
                    renderInfo();
                    updateHint();
                });
            }
            return;
        }

        var all = app().items(S.tab) || [];
        if (!S.searchQ && cat && (cat.id === '__all' || cat.id === '__new') && app().scanInfo && app().ensureNew) {
            var scan = app().scanInfo(S.tab);
            if (!scan.done && !S.catalogLoading) {
                S.catalogLoading = true;
                loading(tabLoadingText(S.tab));
                app().ensureNew(S.tab).then(function () {
                    S.catalogLoading = false;
                    loadingStop();
                    if (S.screen === 'browse') applyFilter(true);
                }, function () {
                    S.catalogLoading = false;
                    loadingStop();
                    toast(T('err.vod'), true);
                });
            }
        }
        if (S.searchQ) {
            S.view = sortNewest(S.searchResults.slice());
        } else if (!cat || cat.id === '__all' || cat.id === '__search') {
            S.view = sortNewest(all.slice());
        } else if (cat.id === '__fav') {
            S.view = sortNewest(app().favoriteItems ? app().favoriteItems(S.tab)
                : all.filter(function (it) { return app().isFavorite(it); }));
        } else if (cat.id === '__new' || cat.id === '__cats') {
            S.view = sortNewest((app().newArrivals ? app().newArrivals(S.tab) : all).slice());
            if (app().ensureNew) app().ensureNew(S.tab).catch(function () {});
        } else {
            S.view = [];
            for (var i = 0; i < all.length; i++) {
                if (String(all[i].cat) === String(cat.id)) S.view.push(all[i]);
            }
            if (!S.view.length && all.length && app().catReady && app().catReady(S.tab, cat.id)) {
                S.view = all.slice();
            }
            /* провайдер добавляет свежее в начало страницы, но при подгрузке
               новых страниц порядок сбивается — свежие всегда держим сверху */
            S.view = sortNewest(S.view);
        }
        if (resetIdx) { S.itemIdx = 0; S.page = 0; }
        renderItems();
        renderInfo();
        updateHint();
    }

    /* Сортируем только по собственной дате элемента. Бездаточный сериал не
       наследует дату соседнего фильма — NEW не размножается, а реально
       обновлённый элемент остаётся наверху. При отсутствии даты сохраняем
       исходный порядок провайдера (Media24 обычно уже отдаёт актуальное первым). */
    function sortNewest(list) {
        if (!list.length) return list;
        var rows = [], dated = false, providerOrdered = false;
        for (var i = 0; i < list.length; i++) {
            var ts = freshTs(list[i]);
            if (ts > 0) dated = true;
            var providerOrder = Number(list[i] && list[i].providerOrder);
            if (isFinite(providerOrder) && providerOrder < 999999999) providerOrdered = true;
            rows.push({ it: list[i], ts: ts, ord: i, providerOrder: providerOrder });
        }
        if (!dated && !providerOrdered) return list;
        rows.sort(function (a, b) {
            if (a.ts && b.ts && a.ts !== b.ts) return b.ts - a.ts;
            if (a.ts && !b.ts) return -1;
            if (!a.ts && b.ts) return 1;
            var ao = isFinite(a.providerOrder) ? a.providerOrder : 999999999;
            var bo = isFinite(b.providerOrder) ? b.providerOrder : 999999999;
            return ao !== bo ? ao - bo : a.ord - b.ord;
        });
        var out = [];
        for (var j = 0; j < rows.length; j++) out.push(rows[j].it);
        return out;
    }

    function renderCats() {
        var box = qs('#cat-list');
        U.clear(box);
        for (var i = 0; i < S.cats.length; i++) {
            var c = S.cats[i];
            var d = el('div', 'cat');
            d.setAttribute('data-i', String(i));
            if (c.id === '__search') d.appendChild(el('span', 'cat-ic'));
            d.appendChild(el('span', 'cat-name', c.name));
            if (c.id === '__new') d.classList.add('lead');
            if (c.id === '__cats') {
                d.classList.add('sep');
                d.appendChild(el('span', 'cat-arrow', '▾'));
            }
            if (c.id !== '__new' && c.id !== '__cats' && c.id !== '__search' &&
                c.id !== '__fav' && c.id !== '__all') {
                d.classList.add('real');
            }
            box.appendChild(d);
        }
    }

    function renderItems() {
        var box = qs('#items');
        U.clear(box);
        box.classList.toggle('grid', S.tab !== 'live');
        var size = pageSize();
        var total = S.view.length;
        var empty = qs('#items-empty');
        var scanning = false;
        var catId = currentCatId();
        if (!total && app().scanInfo && (catId === '__new' || catId === '__cats' ||
            catId === '__search' || catId === '__all')) {
            var si = app().scanInfo(S.tab);
            if (si && si.running && si.total) {
                empty.textContent = T('cat.progress', { done: si.scanned, total: si.total });
                scanning = true;
            }
        }
        if (!scanning) empty.textContent = T('empty');
        empty.classList.toggle('hidden', total > 0);
        if (!total) {
            S.cols = S.tab === 'live' ? 1 : 5;
            S.renderedView = null;
            S.renderedLen = 0;
            return;
        }

        S.page = Math.floor(S.itemIdx / size);
        var start = S.page * size;
        var end = Math.min(total, start + size);
        var frag = document.createDocumentFragment();

        if (S.tab === 'live') {
            S.cols = 1;
            for (var i = start; i < end; i++) frag.appendChild(renderLiveRow(S.view[i], i));
            box.appendChild(frag);
        } else {
            for (var j = start; j < end; j++) frag.appendChild(renderCard(S.view[j], j));
            box.appendChild(frag);
            S.cols = countColumns(box);
        }
        S.renderedTab = S.tab;
        S.renderedPage = S.page;
        S.renderedView = S.view;
        S.renderedLen = total;
        if (S.tab === 'live') prefetchEpgSoon();
    }

    function countColumns(box) {
        if (!box.children.length) return 1;
        var top = box.children[0].offsetTop;
        var c = 0;
        for (var i = 0; i < box.children.length; i++) {
            if (box.children[i].offsetTop !== top) break;
            c++;
        }
        return c || 1;
    }

    function initialOf(name) {
        var s = String(name || '').replace(/^\s+|\s+$/g, '');
        return s ? s.charAt(0) : '•';
    }

    var CHANNEL_FALLBACK_ICON = 'images/icon.png';

    /* Единый fallback для всех изображений телеканала. Если внешний адрес
       отсутствует или сломан, в любом месте интерфейса показываем AndrozonTV. */
    function setChannelLogo(img, url, placeholder) {
        if (!img) return;
        var fallback = placeholder || CHANNEL_FALLBACK_ICON;
        img.setAttribute('data-channel-logo', '1');
        img.onerror = function () {
            if (this.getAttribute('src') !== fallback) this.setAttribute('src', fallback);
            else this.style.display = 'none';
        };
        img.style.display = '';
        img.style.visibility = 'visible';
        img.setAttribute('src', url || fallback);
    }

    /* логотип с плиткой-инициалом: провайдер может не отдавать иконку */
    function logoBox(item, cls) {
        var box = el('span', 'icobox' + (cls ? ' ' + cls : ''));
        box.appendChild(el('span', 'icoph', initialOf(item && item.name)));
        var img = el('img', 'icoimg');
        img.setAttribute('alt', '');
        img.onload = function () { box.firstChild.style.display = 'none'; };
        setChannelLogo(img, item && item.icon);
        box.appendChild(img);
        return box;
    }

    function formatRowEpg(list) {
        if (!list || !list.length) return '';
        var nn = EPG.nowNext(list, Date.now());
        /* в строке канала только текущая передача: следующую видно в EPG.
           Если сейчас ничего не идёт — показываем ближайшую будущую,
           она сама станет текущей, когда начнётся. */
        var text = nn.now ? U.fmtClock(nn.now.start) + ' · ' + nn.now.title : '';
        if (!text && nn.next) {
            text = T('epg.soon', { t: U.fmtClock(nn.next.start) }) + ' · ' + nn.next.title;
        }
        /* Compact endpoint уже присылает актуальную/следующую пару. Даже при
           расхождении часов TV не заменяем валидный заголовок на «нет программы». */
        if (!text && list[0]) text = U.fmtClock(list[0].start) + ' · ' + list[0].title;
        return text;
    }

    function renderLiveRow(item, idx) {
        var row = el('div', 'row');
        row.setAttribute('data-i', String(idx));

        row.appendChild(el('span', 'num', String(item.num || '')));
        row.appendChild(logoBox(item));

        var txt = el('div', 'txt');
        txt.appendChild(channelNameEl('name', item));
        var cachedEpg = app().epgCached ? app().epgCached(item) : null;
        var epg = el('span', 'epg', cachedEpg ? formatRowEpg(cachedEpg) : '');
        epg.setAttribute('data-epg', '1');
        txt.appendChild(epg);
        row.appendChild(txt);

        return row;
    }

    /* Зелёная точка — у канала есть рабочий архив, красная — напоминание. */
    function channelHasReminder(ch) {
        if (!ch || !S.reminders.length) return false;
        var now = Date.now();
        for (var i = 0; i < S.reminders.length; i++) {
            var r = S.reminders[i];
            if (!r || !r.chId || r.start <= now) continue;
            if (String(ch.id || '') === r.chId || String(ch.epgId || '') === r.chId) return true;
        }
        return false;
    }

    function paintReminderDots() {
        var box = qs('#items');
        if (!box) return;
        var rows = box.children;
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var idx = parseInt(row.getAttribute('data-i'), 10);
            var ch = S.view[idx];
            if (!ch) continue;
            var nm = row.getElementsByClassName('name')[0];
            if (!nm) continue;
            var dot = nm.getElementsByClassName('rem-dot')[0];
            if (channelHasReminder(ch)) {
                if (!dot) nm.appendChild(el('span', 'rem-dot', ''));
            } else if (dot) {
                nm.removeChild(dot);
            }
        }
    }

    function channelNameEl(cls, ch) {
        var nm = el('span', cls, ch.name);
        if (app().canCatchup && app().canCatchup(ch)) {
            nm.appendChild(el('span', 'arc-dot', ''));
        }
        if (channelHasReminder(ch)) nm.appendChild(el('span', 'rem-dot', ''));
        return nm;
    }

    /* Архив проверили сервером уже после отрисовки списка (M3U без
       catchup-атрибутов): перекрашиваем зелёные точки без пересборки. */
    function repaintArcDots() {
        var box = qs('#items');
        if (!box) return;
        var rows = box.children;
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            var idx = parseInt(row.getAttribute('data-i'), 10);
            var ch = S.view[idx];
            if (!ch) continue;
            var nm = row.getElementsByClassName('name')[0];
            if (!nm) continue;
            var dot = nm.getElementsByClassName('arc-dot')[0];
            var ok = app().canCatchup && app().canCatchup(ch);
            if (ok && !dot) nm.appendChild(el('span', 'arc-dot', ''));
            else if (!ok && dot) nm.removeChild(dot);
        }
    }

    /* NEW действует только для текущего ежедневного поступления. Провайдер
       публикует обновление около 07:00 по Германии; после следующего рубежа
       вчерашние карточки остаются в каталоге, но теряют значок. */
    function newWindowStart(now) {
        var edge = new Date(now);
        edge.setHours(7, 0, 0, 0);
        if (now < edge.getTime()) edge.setDate(edge.getDate() - 1);
        return edge.getTime();
    }
    function freshTs(item) {
        if (!item) return 0;
        var added = (item.added || 0) * 1000;
        var seen = item.firstSeen || 0;
        return Math.max(added, seen);
    }
    function isFresh(item) {
        if (item && item.newToday) return true;
        var ts = freshTs(item);
        if (!ts) return false;
        var now = Date.now();
        return ts >= newWindowStart(now) && ts <= now + 3600000;
    }

    function renderCard(item, idx) {
        var card = el('div', 'card');
        card.setAttribute('data-i', String(idx));
        var poster = el('div', 'poster');
        poster.appendChild(el('span', 'p-ph', initialOf(item && item.name)));
        if (item.icon) {
            var img = el('img', 'p-img');
            img.setAttribute('alt', '');
            img.setAttribute('src', item.icon);
            img.onerror = function () { this.style.display = 'none'; };
            poster.appendChild(img);
        }
        if (isFresh(item)) poster.appendChild(el('span', 'new-badge', T('badge.new')));
        if (app().isWatched && app().isWatched(item)) {
            poster.appendChild(el('span', 'watched-badge', '✓'));
        }
        card.appendChild(poster);
        card.appendChild(el('div', 'cap', item.name));
        return card;
    }

    function updateHint() {
        var txt;
        if (S.searchQ) txt = T('hint.search', { q: S.searchQ, n: S.view.length });
        else if (S.tab === 'live') txt = isTouchMode() ? T('hint.liveTouch') : T('hint.live');
        else if (S.tab === 'movies') txt = T('hint.movies');
        else txt = T('hint.series');

        var size = pageSize();
        var total = S.view.length;
        if (app().catTotal) {
            var known = app().catTotal(S.tab, currentCatId());
            if (known > total) total = known;
        }
        var catId = currentCatId();
        if (!S.searchQ && (catId === '__new' || catId === '__cats' ||
            catId === '__search' || catId === '__all') && app().scanInfo) {
            var si = app().scanInfo(S.tab);
            if (si && si.running && si.total) {
                txt += ' · ' + T('cat.progress', { done: si.scanned, total: si.total });
            }
        }
        if (total > size) {
            var from = S.page * size + 1;
            var to = Math.min(S.view.length, (S.page + 1) * size);
            txt += ' · ' + T('hint.range', { from: from, to: to, total: total });
        }
        if (S.searchQ) qs('#hint-text').textContent = txt;
        else qs('#hint-text').innerHTML = txt;
    }

    function currentItem() { return S.view[S.itemIdx]; }

    function renderInfo() {
        var box = qs('#info-body');
        U.clear(box);
        var it = currentItem();
        if (!it) return;

        var token = ++S.infoToken;

        var img = el('img', 'iposter');
        img.setAttribute('alt', '');
        if (S.tab === 'live') {
            setChannelLogo(img, it.icon);
        } else if (it.icon) {
            img.setAttribute('src', it.icon);
            img.onerror = function () { this.style.visibility = 'hidden'; };
        } else {
            img.style.visibility = 'hidden';
        }
        box.appendChild(img);
        box.appendChild(el('div', 'ititle', it.name));

        if (S.tab === 'live') {
            var meta = el('div', 'imeta');
            var mtxt = T('info.channel', { num: it.num || '' });
            var archOk = app().canCatchup ? app().canCatchup(it) : !!it.archive;
            if (archOk && it.archive) mtxt += ' · ' + T('info.archiveDays', { n: it.archive });
            meta.textContent = mtxt;
            box.appendChild(meta);

            var boxEpg = el('div', 'ibox');
            boxEpg.appendChild(el('div', 'ilabel', T('info.nowNext')));
            var line1 = el('div', 't', '…');
            var line2 = el('div', 's', '');
            boxEpg.appendChild(line1);
            boxEpg.appendChild(line2);
            box.appendChild(boxEpg);

            function fillInfoEpg(list) {
                var nn = EPG.nowNext(list || [], Date.now());
                if (nn.now) {
                    line1.textContent = nn.now.title;
                    line2.textContent = nn.next ? U.fmtClock(nn.next.start) + ' · ' + nn.next.title : '';
                } else if (nn.next) {
                    line1.textContent = T('epg.soon', { t: U.fmtClock(nn.next.start) }) + ' · ' + nn.next.title;
                    line2.textContent = nn.later ? U.fmtClock(nn.later.start) + ' · ' + nn.later.title : '';
                } else if (list && list[0]) {
                    line1.textContent = U.fmtClock(list[0].start) + ' · ' + list[0].title;
                    line2.textContent = list[1] ? U.fmtClock(list[1].start) + ' · ' + list[1].title : '';
                } else {
                    line1.textContent = T('epg.noData');
                    line2.textContent = '';
                }
                paintRowEpg(it.id, list || []);
            }

            if (S.infoEpgTimer) { clearTimeout(S.infoEpgTimer); S.infoEpgTimer = null; }
            var cachedList = app().epgCached ? app().epgCached(it) : null;
            if (cachedList) {
                fillInfoEpg(cachedList);
                return;
            }
            /* Дебаунсим одиночный запрос при быстром пролистывании списка:
               пока курсор летит по 20–30 каналам, не отправляем 30 отдельных POST к epg.php */
            S.infoEpgTimer = setTimeout(function () {
                S.infoEpgTimer = null;
                if (token !== S.infoToken) return;
                app().epgFor(it).then(function (list) {
                    if (token !== S.infoToken) return;
                    fillInfoEpg(list);
                }, function () {});
            }, 220);
            return;
        }

        var isSeries = S.tab === 'series' || (it && it.kind === 'series');
        var meta2 = el('div', 'imeta');
        meta2.textContent = vodMeta({
            rating: it.rating,
            year: itemYear(it),
            genres: null,
            kind: isSeries ? T('info.series') : T('info.movie')
        });
        box.appendChild(meta2);

        var desc = null;
        if (it.plot) {
            desc = el('div', 'idesc', it.plot);
            box.appendChild(desc);
        }

        var isFav = app().isFavorite(it);
        var favBox = el('div', 'ibox');
        favBox.appendChild(el('div', 't', isFav ? T('info.inFav') : T('info.addFav')));
        favBox.appendChild(el('div', 's', T('info.redHint')));
        box.appendChild(favBox);

        box.appendChild(el('div', 'ilabel', isSeries ? T('info.openSeries') : T('info.watch')));

        /* Не дергаем TMDB и get_vod_info на каждую промежуточную карточку во время
           быстрого пролистывания сетки — запрашиваем только после короткой остановки. */
        if (S.infoEnrichTimer) { clearTimeout(S.infoEnrichTimer); S.infoEnrichTimer = null; }
        S.infoEnrichTimer = setTimeout(function () {
            S.infoEnrichTimer = null;
            if (token !== S.infoToken) return;
            app().tmdbFor(it, isSeries ? 'series' : 'movies').then(function (meta) {
                if (!meta || token !== S.infoToken) return;
                meta2.textContent = vodMeta({
                    rating: it.rating || meta.rating,
                    year: itemYear(it) || meta.year,
                    genres: meta.genres,
                    kind: isSeries ? T('info.series') : T('info.movie')
                });
                if (!desc && meta.plot) {
                    desc = el('div', 'idesc', meta.plot);
                    box.insertBefore(desc, favBox);
                }
                if (!it.icon && meta.poster) {
                    img.setAttribute('src', meta.poster);
                    img.style.visibility = 'visible';
                }
            });

            if (app().details && !isSeries) {
                app().details(it).then(function (d) {
                    if (!d || token !== S.infoToken) return;
                    var min = d.durSecs ? Math.max(1, Math.round(d.durSecs / 60)) : 0;
                    meta2.textContent = vodMeta({
                        rating: it.rating || d.rating,
                        year: itemYear(it) || d.year,
                        genres: d.genre ? [d.genre] : null,
                        kind: isSeries ? T('info.series') : T('info.movie')
                    }) + (min ? ' · ' + T('detail.min', { n: min }) : '');
                    if (!desc && d.plot) {
                        desc = el('div', 'idesc', d.plot);
                        box.insertBefore(desc, favBox);
                    }
                    if (!it.icon && d.poster) {
                        img.setAttribute('src', d.poster);
                        img.style.visibility = 'visible';
                    }
                }, function () {});
            }
        }, 550);
    }

    function itemYear(item) {
        if (item && item.year) return String(item.year);
        var m = /\b(19|20)\d{2}\b/.exec(String((item && item.name) || ''));
        return m ? m[0] : '';
    }

    function vodMeta(o) {
        var parts = [];
        if (o.rating) parts.push('★ ' + o.rating);
        if (o.year) parts.push(o.year);
        if (o.genres && o.genres.length) parts.push(o.genres.slice(0, 3).join(', '));
        if (o.kind) parts.push(o.kind);
        return parts.join(' · ');
    }

    /* логотип может прийти из XMLTV уже после отрисовки строки */
    function applyRowLogo(row, item) {
        if (!row || !item || !item.icon) return;
        var box = row.getElementsByClassName('icobox')[0];
        if (!box) return;
        var existing = box.getElementsByClassName('icoimg')[0];
        if (existing) {
            if (existing.getAttribute('src') === CHANNEL_FALLBACK_ICON && item.icon !== CHANNEL_FALLBACK_ICON) {
                setChannelLogo(existing, item.icon);
            }
            return;
        }
        var img = el('img', 'icoimg');
        img.setAttribute('alt', '');
        img.onload = function () {
            var ph = box.getElementsByClassName('icoph')[0];
            if (ph) ph.style.display = 'none';
        };
        setChannelLogo(img, item.icon);
        box.appendChild(img);
    }

    /* логотипы из XMLTV приходят после отрисовки: обновляем видимые строки */
    function refreshLogos() {
        var rows = qsa('#items .row');
        for (var i = 0; i < rows.length; i++) {
            var it = S.view[parseInt(rows[i].getAttribute('data-i'), 10)];
            if (it) applyRowLogo(rows[i], it);
        }
    }

    var rowEpgQueue = {};
    var rowEpgScheduled = false;

    function flushRowEpg() {
        rowEpgScheduled = false;
        var pending = rowEpgQueue;
        rowEpgQueue = {};
        var box = qs('#items');
        if (!box) return;
        var rows = box.children;
        for (var i = 0; i < rows.length; i++) {
            var row = rows[i];
            if (!row || !row.classList || !row.classList.contains('row')) continue;
            var it = S.view[parseInt(row.getAttribute('data-i'), 10)];
            if (!it) continue;
            var idStr = String(it.id || '');
            if (!Object.prototype.hasOwnProperty.call(pending, idStr)) continue;
            var list = pending[idStr];
            var text = formatRowEpg(list);
            var node = row.getElementsByClassName('epg')[0];
            if (node) node.textContent = text || T('epg.noData');
            applyRowLogo(row, it);
        }
    }

    function paintRowEpg(chId, list) {
        rowEpgQueue[String(chId || '')] = list;
        if (rowEpgScheduled) return;
        rowEpgScheduled = true;
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(flushRowEpg);
        } else {
            setTimeout(flushRowEpg, 16);
        }
    }

    function ensureFocusEpg() {
        if (S.tab !== 'live') return;
        var it = currentItem();
        if (!it) return;
        if (S.focusEpgTimer) { clearTimeout(S.focusEpgTimer); S.focusEpgTimer = null; }
        var hit = app().epgCached ? app().epgCached(it) : null;
        if (hit) {
            paintRowEpg(it.id, hit);
            return;
        }
        S.focusEpgTimer = setTimeout(function () {
            S.focusEpgTimer = null;
            var cur = currentItem();
            if (!cur || String(cur.id) !== String(it.id) || S.tab !== 'live') return;
            app().epgFor(it).then(function (list) {
                paintRowEpg(it.id, list);
            }, function () {
                paintRowEpg(it.id, []);
            });
        }, 220);
    }

    /* программа в строках всех видимых каналов, не дожидаясь выбора
       (фоновые .m3u8-пробы для всего списка убраны: на плейлистах с лимитом
       1 соединения на токен они вызывали антифрод-блокировку потоков провайдера) */
    function prefetchVisibleEpg() {
        if (S.tab !== 'live' || !S.view.length || !app().prefetchEpg) return;
        var rows = qsa('#items .row');
        var list = [];
        for (var i = 0; i < rows.length; i++) {
            var it = S.view[parseInt(rows[i].getAttribute('data-i'), 10)];
            if (it) list.push(it);
        }
        app().prefetchEpg(list, function (ch, epgList) {
            paintRowEpg(ch.id, epgList);
        });
    }

    var prefetchEpgSoon = U.debounce(prefetchVisibleEpg, 350);

    function focusZone() {
        var size = pageSize();
        var local = S.itemIdx % size;
        if (S.zone === 'tabs') {
            var tabs = qsa('#tabs .tab');
            focusOn(tabs[S.tabIdx], null);
        } else if (S.zone === 'cats') {
            var cats = qsa('#cat-list .cat');
            focusOn(cats[S.catIdx], qs('#cat-list'));
        } else {
            var items = qs('#items').children;
            var node = items[local];
            focusOn(node, qs('#items'));
            if (S.tab === 'live' && node) {
                requestAnimationFrame(function () {
                    var epg = node.getElementsByClassName('epg')[0];
                    if (epg && !epg.textContent) ensureFocusEpg();
                });
            }
        }
    }

    var focusEpgDebounced = U.debounce(ensureFocusEpg, 220);
    var lastMoveAt = 0;
    var fastMoveTimer = null;

    function moveLivePage(dir) {
        var size = pageSize();
        var pages = Math.max(1, Math.ceil(S.view.length / size));
        var page = Math.floor(S.itemIdx / size);
        var next = page + dir;
        if (next < 0) {
            if (S.itemIdx !== 0) {
                S.itemIdx = 0;
                renderInfo();
                updateHint();
                focusZone();
            } else {
                S.zone = 'cats';
                focusZone();
            }
            return;
        }
        if (next >= pages) return;
        var local = S.itemIdx % size;
        S.itemIdx = Math.min(S.view.length - 1, next * size + local);
        S.page = next;
        if (fastMoveTimer) { clearTimeout(fastMoveTimer); fastMoveTimer = null; }
        renderItems();
        renderInfo();
        focusEpgDebounced();
        updateHint();
        focusZone();
    }

    function moveItem(delta) {
        var n = S.view.length;
        if (!n) return;
        var i = S.itemIdx + delta;
        if (i < 0) i = 0;
        if (i >= n) i = n - 1;
        if (i === S.itemIdx) return;
        var now = Date.now();
        var rapid = (now - lastMoveAt) < 95;
        lastMoveAt = now;
        var oldPage = S.page;
        S.itemIdx = i;
        if (Math.floor(i / pageSize()) !== oldPage) {
            if (fastMoveTimer) { clearTimeout(fastMoveTimer); fastMoveTimer = null; }
            renderItems();
            renderInfo();
            updateHint();
            focusZone();
        } else if (rapid) {
            /* При удержании кнопки пульта передвигаем только рамку фокуса,
               а тяжёлую пересборку #info-body (постер + описание) выполняем
               один раз после остановки курсора */
            focusZone();
            if (fastMoveTimer) clearTimeout(fastMoveTimer);
            fastMoveTimer = setTimeout(function () {
                fastMoveTimer = null;
                renderInfo();
                if (S.tab === 'live') focusEpgDebounced();
                updateHint();
            }, 90);
        } else {
            focusZone();
            renderInfo();
            if (S.tab === 'live') focusEpgDebounced();
            updateHint();
        }
    }

    function moveCat(delta) {
        var n = S.cats.length;
        if (!n) return;
        var i = S.catIdx + delta;
        if (i < 0) i = 0;
        if (i >= n) i = n - 1;
        if (i === S.catIdx) return;
        var cur = S.cats[S.catIdx];
        if (cur && cur.id !== '__search' && cur.id !== '__fav' &&
            cur.id !== '__new' && cur.id !== '__cats') S.lastRealCat = S.catIdx;
        S.catIdx = i;
        var next = S.cats[i];
        if (next && (next.id === '__search' || next.id === '__cats')) {
            /* это кнопки: список справа не сбрасываем */
            focusZone();
            return;
        }
        focusZone();
        applyFilter(true);
        focusZone();
    }

    function exitSearchView() {
        if (currentCatId() === '__search' && S.lastRealCat !== null &&
            S.lastRealCat < S.cats.length) {
            S.catIdx = S.lastRealCat;
        }
        applyFilter(true);
    }

    function activate() {
        var it = currentItem();
        if (!it) return;
        if (S.tab === 'live') app().playLive(it, S.view);
        else if (it.kind === 'series' || S.tab === 'series') openDetail(it);
        else openMovieCard(it);
    }

    function numericKey(code) {
        if (S.tab !== 'live') return;
        S.numBuf += String(code - 48);
        if (S.numTimer) clearTimeout(S.numTimer);
        S.numTimer = setTimeout(function () {
            var num = parseInt(S.numBuf, 10);
            S.numBuf = '';
            S.numTimer = null;
            if (!num) return;
            for (var i = 0; i < S.view.length; i++) {
                if (parseInt(S.view[i].num, 10) === num) {
                    S.itemIdx = i;
                    renderItems();
                    renderInfo();
                    focusZone();
                    app().playLive(S.view[i], S.view);
                    return;
                }
            }
            toast(T('toast.channelNotFound', { n: num }), true);
        }, 1200);
    }

    function browseKey(code) {
        /* В списке каналов (включая список поверх эфира) кнопка «три полоски» (MENU / TOOLS)
           открывает программу и архив выбранного канала, а не выбрасывает в Настройки. */
        if (code === K.TOOLS && S.tab === 'live') {
            var ch = currentItem();
            if (ch) openEpg(ch);
            return true;
        }
        /* Список каналов поверх видео: BACK возвращает к просмотру,
           остальные клавиши работают как в обычном браузере. */
        if (S.browseOver) {
            if (code === K.BACK) { closeChannelList(); return true; }
            if (code === K.TOOLS || code === K.BLUE) {
                app().stopPlayer();
                openSettings();
                return true;
            }
        }
        if (code === K.TOOLS || code === K.BLUE) { openSettings(); return true; }
        if (S.searchQ && code === K.BACK) {
            searchReset();
            exitSearchView();
            focusZone();
            return true;
        }
        if (code === K.BACK) {
            if (S.zone === 'items') { S.zone = 'cats'; focusZone(); return true; }
            if (S.zone === 'cats') { S.zone = 'tabs'; focusZone(); return true; }
            showExit();
            return true;
        }
        if (code === K.INFO) {
            if (S.tab === 'live') openEpg(currentItem());
            else if (S.tab === 'series' || (currentItem() && currentItem().kind === 'series')) {
                openDetail(currentItem());
            } else openMovieCard(currentItem());
            return true;
        }
        /* P/PLAY или Guide в списке каналов — программа и архив выбранного канала. */
        if ((code === K.PLAY || code === K.PLAYPAUSE || code === K.PAUSE ||
            code === K.GUIDE) && S.tab === 'live') {
            openEpg(currentItem());
            return true;
        }
        if (code === K.RED) {
            app().toggleFavorite(currentItem());
            if (currentCatId() === '__fav') {
                applyFilter(false);
                S.itemIdx = Math.min(S.itemIdx, Math.max(0, S.view.length - 1));
                renderItems();
                focusZone();
            }
            renderInfo();
            return true;
        }
        if (code === K.GREEN) {
            if (S.tab === 'live') { openEpg(currentItem()); return true; }
            openSearch();
            return true;
        }
        if (code === K.YELLOW) {
            if (S.tab === 'live') toast(T('toast.aspectPlayer'));
            return true;
        }
        if (code === K.ENTER) {
            if (S.zone === 'tabs') return true;
            if (S.zone === 'cats' && currentCatId() === '__search') { openSearch(); return true; }
            if (S.zone === 'cats' && currentCatId() === '__cats') { openCats(); return true; }
            activate();
            return true;
        }
        if (code >= 48 && code <= 57) { numericKey(code); return true; }

        if (S.zone === 'tabs') {
            if (code === K.LEFT) setTab(neighborTab(-1));
            else if (code === K.RIGHT) setTab(neighborTab(1));
            else if (code === K.DOWN) {
                S.zone = 'cats';
                focusZone();
            }
            return true;
        }

        if (S.zone === 'cats') {
            if (code === K.UP) {
                if (S.catIdx === 0) { S.zone = 'tabs'; focusZone(); }
                else moveCat(-1);
            } else if (code === K.DOWN) moveCat(1);
            else if (code === K.RIGHT) { S.zone = 'items'; focusZone(); }
            else if (code === K.LEFT) { S.zone = 'tabs'; focusZone(); }
            return true;
        }

        if (S.tab === 'live' && !isTouchMode() && code === K.LEFT) {
            moveLivePage(-1);
            return true;
        }
        if (code === K.LEFT) {
            if (S.itemIdx % S.cols === 0) {
                S.zone = 'cats';
                focusZone();
            } else {
                moveItem(-1);
            }
        } else if (code === K.RIGHT) {
            if (S.tab === 'live') {
                if (isTouchMode()) openEpg(currentItem());
                else moveLivePage(1);
                return true;
            }
            if (S.itemIdx + 1 < S.view.length) moveItem(1);
        } else if (code === K.UP) {
            if (S.tab === 'live' && !isTouchMode() && S.view.length) {
                if (S.itemIdx === 0) moveItem(S.view.length - 1);
                else moveItem(-1);
            } else if (S.itemIdx < S.cols) {
                S.zone = 'tabs';
                focusZone();
            } else {
                moveItem(-S.cols);
            }
        } else if (code === K.DOWN) {
            if (S.tab === 'live' && !isTouchMode() && S.view.length) {
                if (S.itemIdx >= S.view.length - 1) moveItem(-(S.view.length - 1));
                else moveItem(1);
                return true;
            }
            if (S.tab !== 'live' && S.itemIdx >= S.view.length - 1 && loadMoreItems()) return true;
            moveItem(S.cols);
        }
        return true;
    }

    /* медиатека может отдавать категории страницами (Media24) */
    function loadMoreItems() {
        if (!app().canLoadMore || !app().canLoadMore(S.tab, currentCatId())) return false;
        if (S.moreLoading) return true;
        S.moreLoading = true;
        toast(T('loading.more'));
        app().loadMore(S.tab, currentCatId()).then(function (res) {
            S.moreLoading = false;
            if (res && res.items && res.items.length) {
                applyFilter(false);
                S.itemIdx = Math.min(S.itemIdx + 1, S.view.length - 1);
                renderItems();
                renderInfo();
                focusZone();
                updateHint();
            } else {
                toast(T('empty'));
            }
        }, function () {
            S.moreLoading = false;
            toast(T('err.load'), true);
        });
        return true;
    }

    function currentCatId() {
        var cat = S.cats[S.catIdx];
        return cat ? cat.id : '';
    }

    /* ---------------- выбор категории ----------------

       Каталог провайдера длинный (бывает 10–20 экранов), поэтому категория
       выбирается отдельным окном с плитками. Длинные названия переносятся
       на вторую строку. */

    var CATS_COLS = 4;

    function openCats() {
        if (S.tab === 'live') return;
        var list = app().cats(S.tab) || [];
        /* «Все» возвращает к полному каталогу без категории; дальше — категории провайдера. */
        var tiles = [
            { id: '__all', name: T('cat.all') }
        ];
        for (var i = 0; i < list.length; i++) tiles.push(list[i]);
        S.catList = tiles;
        S.catsOpen = true;
        S.catsTiles = [];
        var grid = qs('#ov-cats-grid');
        U.clear(grid);
        qs('#ov-cats-title').textContent = T('cat.cats');
        qs('#ov-cats-sub').textContent = list.length ? T('cats.count', { n: list.length }) : '';
        qs('#ov-cats-close').textContent = T('epg.hint');
        qs('#ov-cats-hint').textContent = T('cats.hint');
        var ch = S.chosen[S.tab];
        var sel = -1;
        for (var j = 0; j < tiles.length; j++) {
            (function (idx) {
                var tile = el('div', 'cattile');
                tile.appendChild(el('div', 'cattile-name', tiles[idx].name));
                if (tiles[idx].id === '__all') {
                    tile.classList.add('lead');
                }
                if ((ch && String(ch.id) === String(tiles[idx].id)) ||
                    (!ch && tiles[idx].id === '__all')) {
                    tile.classList.add('sel');
                    sel = idx;
                }
                tile.addEventListener('click', function () {
                    S.catsIdx = idx;
                    pickCatsTile();
                });
                grid.appendChild(tile);
                S.catsTiles.push(tile);
            })(j);
        }
        qs('#ov-cats').classList.remove('hidden');
        S.catsIdx = sel >= 0 ? sel : 0;
        focusCatsTile();
    }

    function focusCatsTile() {
        if (!S.catsTiles.length) return;
        S.catsIdx = Math.max(0, Math.min(S.catsTiles.length - 1, S.catsIdx));
        for (var i = 0; i < S.catsTiles.length; i++) {
            S.catsTiles[i].classList.toggle('focused', i === S.catsIdx);
        }
        scrollInto(qs('#ov-cats-grid'), S.catsTiles[S.catsIdx]);
    }

    function closeCats() {
        S.catsOpen = false;
        qs('#ov-cats').classList.add('hidden');
        focusZone();
    }

    function pickCatsTile() {
        var tiles = S.catList || [];
        var cat = tiles[S.catsIdx];
        S.catsOpen = false;
        qs('#ov-cats').classList.add('hidden');
        if (!cat) { focusZone(); return; }
        S.chosen[S.tab] = cat.id === '__all' ? null : { id: cat.id, name: cat.name };
        buildCatList(S.tab);
        S.catIdx = 0;
        for (var i = 0; i < S.cats.length; i++) {
            if (String(S.cats[i].id) === String(cat.id)) { S.catIdx = i; break; }
        }
        S.zone = 'items';
        S.itemIdx = 0;
        S.page = 0;
        var cur = S.cats[S.catIdx];
        if (cur) S.lastRealCat = S.catIdx;
        renderCats();
        applyFilter(true);
        focusZone();
        updateHint();
    }

    function catsKey(code) {
        if (code === K.BACK) { closeCats(); return true; }
        var n = S.catsTiles.length;
        if (!n) return true;
        if (code === K.LEFT) {
            if (S.catsIdx % CATS_COLS > 0) S.catsIdx--;
            focusCatsTile();
        } else if (code === K.RIGHT) {
            if (S.catsIdx % CATS_COLS < CATS_COLS - 1 && S.catsIdx + 1 < n) S.catsIdx++;
            focusCatsTile();
        } else if (code === K.UP) {
            S.catsIdx = Math.max(0, S.catsIdx - CATS_COLS);
            focusCatsTile();
        } else if (code === K.DOWN) {
            S.catsIdx = Math.min(n - 1, S.catsIdx + CATS_COLS);
            focusCatsTile();
        } else if (code === K.ENTER) {
            pickCatsTile();
        }
        return true;
    }

    /* ---------------- обновления каталога ----------------

       Пока категории докачиваются, «Новые поступления» и результаты поиска
       дополняются на месте, не дожидаясь конца обхода. */

    function catalogUpdate(tab, info) {
        if (!info) return;
        S.scan[tab] = info;
        if (S.screen !== 'browse' || S.tab !== tab || S.exitOpen) return;
        var catId = currentCatId();
        if (!S.searchQ && (catId === '__new' || catId === '__cats' ||
            catId === '__search' || catId === '__all')) {
            /* Пока каталог обходится, не пересобираем сетку: иначе карточки
               прыгают и меняют порядок на глазах. По завершении — один раз. */
            if (info.running) {
                if (!S.view.length) {
                    /* первые докачанные позиции показываем сразу, не ждём
                       конца обхода: пустой экран «фильмов нет» в первые
                       минуты после включения выглядел как поломка */
                    if ((app().items(S.tab) || []).length) {
                        applyFilter(false);
                        if (!overlayOpen()) focusZone();
                    } else {
                        renderItems();
                    }
                }
                updateHint();
                return;
            }
            refreshNewView();
            return;
        }
        if (S.searchOpen && S.searchQ.replace(/\s+/g, '').length >= SEARCH_MIN) {
            /* Пересборка выдачи на каждый тик скана (400 мс) вешает слабый
               ТВ-процессор и виснет видео: повторяем только когда реально
               что-то докачалось или прошло полторы секунды. */
            var now = Date.now();
            var changed = S.lastSearchScanned === undefined || S.lastSearchScanned !== info.scanned;
            if ((changed && !info.running) || now - (S.lastSearchRun || 0) > 1500) {
                S.lastSearchRun = now;
                S.lastSearchScanned = info.scanned;
                rerunSearch();
            } else {
                renderSearchState();
            }
            return;
        }
        updateHint();
    }

    function refreshNewView() {
        var cur = currentItem();
        var curId = cur && cur.id;
        S.view = sortNewest((app().newArrivals ? app().newArrivals(S.tab) : []).slice());
        if (curId) {
            for (var i = 0; i < S.view.length; i++) {
                if (String(S.view[i].id) === String(curId)) { S.itemIdx = i; break; }
            }
        }
        S.itemIdx = Math.max(0, Math.min(S.itemIdx, S.view.length - 1));
        S.page = Math.floor(S.itemIdx / pageSize());
        renderItems();
        renderInfo();
        if (!overlayOpen()) focusZone();
        updateHint();
    }

    /* ---------------- поиск по видеотеке ---------------- */

    var SEARCH_MIN = 2;

    /* Раскладка экранной клавиатуры: без неё пульт не введёт ни одной буквы. */
    var KB_CHARS = {
        ru: ['ЙЦУКЕНГШЩЗХЪ', 'ФЫВАПРОЛДЖЭЁ', 'ЯЧСМИТЬБЮ-.', '1234567890'],
        lat: ['ABCDEFGHIJKL', 'MNOPQRSTUVWX', 'YZ1234567890']
    };

    function searchReset() {
        S.searchQ = '';
        S.searchResults = [];
        S.searchIdx = 0;
        S.searchFlat = [];
        S.searchLoading = false;
        S.searchToken++;
        if (S.searchTimer) {
            clearTimeout(S.searchTimer);
            S.searchTimer = null;
        }
    }

    function openSearch() {
        if (S.tab === 'live') return;
        S.searchOpen = true;
        /* поиск по ленивому каталогу: сразу запускаем докачку, результаты
           будут дополняться по мере загрузки категорий */
        if (app().ensureNew) app().ensureNew(S.tab).catch(function () {});
        if (!S.searchQ) {
            S.searchLayout = window.I18N.lang() === 'ru' ? 'ru' : 'lat';
            S.searchIdx = 0;
        }
        qs('#search-title').textContent = T('search.title');
        qs('#search-close').textContent = T('epg.hint');
        qs('#search-hint').textContent = T('search.hint');
        qs('#ov-search').classList.remove('hidden');
        buildSearchKb();
        renderSearchState();
        focusSearchKey(S.searchIdx);
    }

    function buildSearchKb() {
        var kb = qs('#search-kb');
        U.clear(kb);
        S.searchFlat = [];
        S.searchIdx = 0;
        var rows = KB_CHARS[S.searchLayout] || KB_CHARS.ru;
        for (var r = 0; r < rows.length; r++) {
            var row = el('div', 'skrow');
            for (var c = 0; c < rows[r].length; c++) {
                addSearchKey(row, rows[r].charAt(c), 'char', rows[r].charAt(c).toLowerCase(), false, r, c);
            }
            kb.appendChild(row);
        }
        var acts = [
            { act: 'space', label: T('search.space'), wide: true },
            { act: 'back', label: T('search.backspace') },
            { act: 'clear', label: T('search.clear') },
            { act: 'layout', label: T('search.layout') },
            { act: 'done', label: T('search.done') }
        ];
        var arow = el('div', 'skrow');
        for (var a = 0; a < acts.length; a++) {
            addSearchKey(arow, acts[a].label, acts[a].act, '', acts[a].wide, rows.length, a);
        }
        kb.appendChild(arow);
    }

    function addSearchKey(row, label, act, val, wide, r, c) {
        var key = el('div', 'skey' + (wide ? ' wide' : ''), label);
        key.addEventListener('click', function () {
            if (act === 'char') searchType(val);
            else searchAct(act);
        });
        row.appendChild(key);
        S.searchFlat.push({ node: key, act: act, val: val, r: r, c: c });
    }

    function focusSearchKey(i) {
        if (!S.searchFlat.length) return;
        S.searchIdx = Math.max(0, Math.min(S.searchFlat.length - 1, i));
        for (var j = 0; j < S.searchFlat.length; j++) {
            S.searchFlat[j].node.classList.toggle('focused', j === S.searchIdx);
        }
    }

    function searchRowLen(r) {
        var n = 0;
        for (var i = 0; i < S.searchFlat.length; i++) {
            if (S.searchFlat[i].r === r) n++;
        }
        return n;
    }

    function searchMove(dx, dy) {
        var cur = S.searchFlat[S.searchIdx];
        if (!cur) return;
        var rows = [];
        for (var i = 0; i < S.searchFlat.length; i++) {
            if (rows.indexOf(S.searchFlat[i].r) < 0) rows.push(S.searchFlat[i].r);
        }
        var ri = rows.indexOf(cur.r);
        var r = cur.r, c = cur.c;
        if (dy) {
            var ni = ri + dy;
            if (ni < 0 || ni >= rows.length) return;
            r = rows[ni];
            var len = searchRowLen(r);
            if (c > len - 1) c = len - 1;
        } else {
            c += dx;
            if (c < 0) {
                if (ri < 1) return;
                r = rows[ri - 1];
                c = searchRowLen(r) - 1;
            } else if (c > searchRowLen(r) - 1) {
                if (ri + 1 >= rows.length) return;
                r = rows[ri + 1];
                c = 0;
            }
        }
        for (var j = 0; j < S.searchFlat.length; j++) {
            if (S.searchFlat[j].r === r && S.searchFlat[j].c === c) {
                focusSearchKey(j);
                return;
            }
        }
    }

    function searchType(ch) {
        S.searchQ += ch;
        searchChanged();
    }

    function searchBack() {
        if (!S.searchQ) return;
        S.searchQ = S.searchQ.substring(0, S.searchQ.length - 1);
        searchChanged();
    }

    function searchClear() {
        if (!S.searchQ) return;
        S.searchQ = '';
        searchChanged();
    }

    function searchAct(act) {
        if (act === 'space') searchType(' ');
        else if (act === 'back') searchBack();
        else if (act === 'clear') searchClear();
        else if (act === 'layout') {
            S.searchLayout = S.searchLayout === 'ru' ? 'lat' : 'ru';
            buildSearchKb();
            focusSearchKey(0);
        } else if (act === 'done') applySearch();
    }

    function activateSearchKey() {
        var k = S.searchFlat[S.searchIdx];
        if (!k) return;
        if (k.act === 'char') searchType(k.val);
        else searchAct(k.act);
    }

    function searchChanged() {
        renderSearchState();
        queueSearch();
    }

    function queueSearch() {
        var q = S.searchQ.replace(/^\s+|\s+$/g, '');
        if (S.searchTimer) {
            clearTimeout(S.searchTimer);
            S.searchTimer = null;
        }
        if (q.replace(/\s+/g, '').length < SEARCH_MIN) {
            S.searchToken++;
            S.searchResults = [];
            S.searchLoading = false;
            S.view = [];
            renderItems();
            renderInfo();
            updateHint();
            renderSearchState();
            return;
        }
        S.searchLoading = true;
        var token = ++S.searchToken;
        renderSearchState();
        /* пауза, чтобы не гонять поиск на каждую букву */
        S.searchTimer = setTimeout(function () {
            S.searchTimer = null;
            runSearch(q, token, true);
        }, 450);
    }

    /* Результаты дополняются по мере докачки каталога, поэтому выдача
       не сбрасывается на каждой итерации (resetIdx только для нового слова). */
    function runSearch(q, token, resetIdx) {
        app().searchVod(q, S.tab).then(function (list) {
            if (token !== S.searchToken) return;
            S.searchLoading = false;
            S.searchResults = list || [];
            S.view = sortNewest(S.searchResults.slice());
            if (resetIdx) { S.itemIdx = 0; S.page = 0; }
            else {
                S.itemIdx = Math.max(0, Math.min(S.itemIdx, S.view.length - 1));
                S.page = Math.floor(S.itemIdx / pageSize());
            }
            renderItems();
            renderInfo();
            updateHint();
            renderSearchState();
            /* пока клавиатура поиска открыта — фокус не трогаем */
            if (!overlayOpen()) focusZone();
        }, function () {
            if (token !== S.searchToken) return;
            S.searchLoading = false;
            S.searchResults = [];
            S.view = [];
            renderItems();
            renderInfo();
            updateHint();
            renderSearchState();
        });
    }

    function rerunSearch() {
        var q = S.searchQ.replace(/^\s+|\s+$/g, '');
        if (q.replace(/\s+/g, '').length < SEARCH_MIN) return;
        runSearch(q, S.searchToken, false);
    }

    function renderSearchState() {
        var q = qs('#search-q');
        if (q) {
            q.textContent = S.searchQ;
            q.classList.toggle('empty', !S.searchQ);
        }
        var sub = qs('#search-sub');
        if (!sub) return;
        var si = app().scanInfo ? app().scanInfo(S.tab) : null;
        if (S.searchLoading) sub.textContent = T('search.loading');
        else if (S.searchQ.replace(/\s+/g, '').length < SEARCH_MIN) sub.textContent = T('search.empty');
        else if (S.searchResults.length) sub.textContent = T('search.found', { n: S.searchResults.length });
        else if (si && si.running && si.total) {
            sub.textContent = T('search.scanning', { done: si.scanned, total: si.total });
        } else sub.textContent = T('search.none');
    }

    function applySearch() {
        if (S.searchQ.replace(/\s+/g, '').length < SEARCH_MIN) {
            toast(T('search.empty'), true);
            return;
        }
        closeSearch(true);
    }

    function closeSearch(keep) {
        S.searchOpen = false;
        qs('#ov-search').classList.add('hidden');
        if (!keep) {
            if (S.searchQ) {
                searchReset();
                exitSearchView();
            }
        } else {
            applyFilter(true);
        }
        focusZone();
    }

    function searchKey(code) {
        if (code === K.BACK) { closeSearch(false); return true; }
        if (code === K.LEFT) { searchMove(-1, 0); return true; }
        if (code === K.RIGHT) { searchMove(1, 0); return true; }
        if (code === K.UP) { searchMove(0, -1); return true; }
        if (code === K.DOWN) { searchMove(0, 1); return true; }
        if (code === K.ENTER) { activateSearchKey(); return true; }
        return true;
    }

    /* физическая клавиатура (эмулятор/пульт с буквами) — до маппинга цветных */
    function searchChar(e) {
        if (e.ctrlKey || e.altKey || e.metaKey) return '';
        var k = e.key;
        if (!k || k.length !== 1) return '';
        if (/^[0-9A-Za-zА-Яа-яЁёÄÖÜäöüß\-. ]$/.test(k)) return k.toLowerCase();
        return '';
    }

    /* ---------------- EPG ---------------- */

    /* Напоминания: красная кнопка в программе, сообщение в момент начала. */
    function reminderKey(ch, p) {
        return String((ch && (ch.id || ch.epgId)) || '') + '|' + p.start;
    }

    function loadReminders() {
        var list = U.storageGet('reminders', []);
        S.reminders = list && list.length ? list : [];
        /* после перезагрузки не сигналим о том, что прошло, пока ТВ был
           выключен: показываем сообщение молча */
        checkReminders(true);
    }

    function saveReminders() {
        U.storageSet('reminders', S.reminders.slice(0, 60));
    }

    function hasReminder(ch, p) {
        if (!ch || !p) return false;
        var key = reminderKey(ch, p);
        for (var i = 0; i < S.reminders.length; i++) {
            if (S.reminders[i].key === key) return true;
        }
        return false;
    }

    function toggleReminder(ch, p) {
        if (!ch || !p) return;
        var key = reminderKey(ch, p);
        for (var i = 0; i < S.reminders.length; i++) {
            if (S.reminders[i].key !== key) continue;
            S.reminders.splice(i, 1);
            saveReminders();
            paintReminderDots();
            toast(T('epg.remindOff'));
            return;
        }
        if (p.start <= Date.now()) { toast(T('epg.remindNoFuture'), true, true); return; }
        S.reminders.push({
            key: key,
            chId: String(ch.id || ch.epgId || ''),
            chName: ch.name || '',
            title: p.title || '',
            start: p.start,
            stop: p.stop || 0
        });
        saveReminders();
        paintReminderDots();
        toast(T('epg.remindSet', { title: p.title || '' }), false, true);
    }

    /* Короткий двойной сигнал напоминания. Web Audio не требует файлов
       и работает поверх видео; если API нет — просто молчим. */
    var reminderAudio = null;
    function reminderBeep() {
        try {
            var Ctor = window.AudioContext || window.webkitAudioContext;
            if (!Ctor) return;
            if (!reminderAudio) reminderAudio = new Ctor();
            if (reminderAudio.state === 'suspended') reminderAudio.resume();
            var t0 = reminderAudio.currentTime;
            for (var i = 0; i < 2; i++) {
                var osc = reminderAudio.createOscillator();
                var gain = reminderAudio.createGain();
                osc.type = 'sine';
                osc.frequency.value = 880;
                gain.gain.setValueAtTime(0.0001, t0 + i * 0.28);
                gain.gain.exponentialRampToValueAtTime(0.3, t0 + i * 0.28 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.28 + 0.2);
                osc.connect(gain);
                gain.connect(reminderAudio.destination);
                osc.start(t0 + i * 0.28);
                osc.stop(t0 + i * 0.28 + 0.22);
            }
        } catch (e) {}
    }

    function showReminder(r, silent) {
        var box = qs('#ov-reminder');
        if (!box) return;
        if (!silent) reminderBeep();
        qs('#reminder-title').textContent = T('reminder.title');
        qs('#reminder-text').textContent = T('reminder.line', {
            title: r.title || '',
            channel: r.chName || '',
            time: U.fmtClock(r.start)
        });
        box.classList.remove('hidden');
        if (S.reminderHide) clearTimeout(S.reminderHide);
        S.reminderHide = setTimeout(function () {
            box.classList.add('hidden');
            S.reminderHide = null;
        }, 10000);
    }

    function checkReminders(silent) {
        if (!S.reminders.length) return;
        var now = Date.now();
        var keep = [], fired = null;
        for (var i = 0; i < S.reminders.length; i++) {
            var r = S.reminders[i];
            if (!r || !r.start) continue;
            if (r.start <= now && now < r.start + 20 * 60000) {
                if (!fired) fired = r;
                else keep.push(r);
            } else if (r.start + 20 * 60000 > now) {
                keep.push(r);
            }
        }
        S.reminders = keep;
        if (fired) {
            saveReminders();
            paintReminderDots();
            showReminder(fired, !!silent);
        }
    }

    function openEpg(channel) {
        if (!channel) return;
        S.epgOpen = true;
        S.epgChannel = channel;
        S.epgIdx = 0;
        S.epgList = [];
        S.epgFocusables = [];
        function archNow() {
            return app().canCatchup ? app().canCatchup(channel) : !!channel.archive;
        }
        function archDaysNow() {
            return Math.max(1, Math.min(14, parseInt(channel.archive, 10) || 7));
        }
        /* Программа показывается за 14 дней всегда: сервер накапливает EPG.
           Архив (воспроизведение) может быть короче — это отдельная граница. */
        var arch = archNow();
        var archDays = archDaysNow();
        var days = 14;
        S.epgPastDays = days;
        S.epgArchiveFrom = Date.now() - archDays * 86400000;
        qs('#epg-title').textContent = channel.name;
        var hintEl = qs('#epg-hint');
        if (hintEl) hintEl.textContent = arch ? T('epg.hintArchive') : T('epg.hint');
        qs('#epg-sub').textContent = arch
            ? T('epg.archiveDays', { n: archDays })
            : T('epg.loading');
        U.clear(qs('#epg-list'));
        U.clear(qs('#epg-days'));
        var dayhead = qs('#epg-dayhead');
        if (dayhead) dayhead.textContent = '';
        S.epgDayCur = 0;
        S.epgDayEls = [];
        qs('#ov-epg').classList.remove('hidden');
        var token = S.epgReq = (S.epgReq || 0) + 1;
        var deepDone = false;
        function noGuideSlots() {
            if (!archNow()) return [];
            var out = [], step = 30 * 60000, now = Date.now();
            var from = Math.max(S.epgArchiveFrom || (now - archDaysNow() * 86400000), now - days * 86400000);
            from = Math.floor(from / step) * step;
            var to = Math.ceil(now / step) * step;
            for (var at = from; at < to; at += step) {
                out.push({ start: at, stop: at + step, title: T('epg.noData'), desc: '', synthetic: true });
            }
            return out;
        }
        function paintEpg(list, deep) {
            if (!S.epgOpen || token !== S.epgReq) return;
            if (deep) deepDone = true;
            else if (deepDone) return;
            var sliced = EPG.slice(list || [], Date.now() - days * 86400000, Date.now() + 3 * 86400000);
            /* Если архив есть, но провайдер не дал EPG, создаём нейтральные
               интервалы по 30 минут. Каждый такой интервал можно запускать. */
            if (!sliced.length) sliced = noGuideSlots();
            /* лёгкий ответ не должен затирать уже показанный архив */
            if (!deep && S.epgList.length && sliced.length < S.epgList.length) return;
            S.epgList = sliced;
            var hasArch = archNow();
            qs('#epg-sub').textContent = hasArch
                ? T('epg.archiveCount', { n: archDaysNow(), m: S.epgList.length })
                : T('epg.count', { n: S.epgList.length });
            renderEpg();
        }
        /* Чтобы в первые секунды в окне EPG не мелькал огрызок «только сегодня
           и завтра» из лёгкого кэша списка каналов, сразу запрашиваем полное
           14-дневное расписание канала (оно уже прогрето при переключении,
           либо приходит от портала за долю секунды для одного канала). */
        var deepFor = app().epgDeepFor || app().epgFor;
        var lightFallbackTimer = setTimeout(function () {
            if (!S.epgOpen || token !== S.epgReq || deepDone) return;
            app().epgFor(channel).then(function (list) {
                if (list && list.length) paintEpg(list, false);
            }, function () {});
        }, 1200);
        deepFor(channel).then(function (list) {
            clearTimeout(lightFallbackTimer);
            paintEpg(list, true);
        }, function () {
            clearTimeout(lightFallbackTimer);
            if (!S.epgOpen || token !== S.epgReq) return;
            if (!S.epgList.length) S.epgList = noGuideSlots();
            if (!S.epgList.length) qs('#epg-sub').textContent = T('epg.unavailable');
            renderEpg();
        });
        /* Плейлист мог умолчать про архив — спрашиваем сервер сами и,
           если архив есть, обновляем шапку и точки каналов. */
        if (app().probeCatchup) {
            app().probeCatchup(channel).then(function (ok) {
                if (!ok || !S.epgOpen || S.epgChannel !== channel) return;
                var n = archDaysNow();
                S.epgArchiveFrom = Date.now() - n * 86400000;
                if (!S.epgList.length) S.epgList = noGuideSlots();
                var h2 = qs('#epg-hint');
                if (h2) h2.textContent = T('epg.hintArchive');
                qs('#epg-sub').textContent = S.epgList.length
                    ? T('epg.archiveCount', { n: n, m: S.epgList.length })
                    : T('epg.archiveDays', { n: n });
                renderEpg();
            }, function () {});
        }
    }

    /* Левая колонка дней: при прокрутке всегда видно, какая это дата.
       Передачи справа идут без разделителей — день задаёт колонка. */
    function renderEpgDays(activeDay) {
        var box = qs('#epg-days');
        if (!box) return;
        U.clear(box);
        S.epgDayEls = [];
        var last = 0;
        for (var i = 0; i < S.epgList.length; i++) {
            var day = U.dayStart(S.epgList[i].start);
            if (day === last) continue;
            last = day;
            var cell = el('div', 'epg-day', U.dayLabel(day));
            cell.setAttribute('data-day', String(day));
            if (day === activeDay) cell.classList.add('active');
            box.appendChild(cell);
            S.epgDayEls.push(cell);
        }
        var head = qs('#epg-dayhead');
        if (head) {
            head.textContent = activeDay
                ? U.dayLabelFull(activeDay)
                : '';
        }
        for (var j = 0; j < S.epgDayEls.length; j++) {
            if (!S.epgDayEls[j].classList.contains('active')) continue;
            scrollInto(box, S.epgDayEls[j]);
            break;
        }
    }

    function paintEpgDay(force) {
        var p = S.epgList[S.epgIdx];
        var day = p ? U.dayStart(p.start) : 0;
        if (!force && day === S.epgDayCur) return;
        S.epgDayCur = day;
        renderEpgDays(day);
    }

    var EPG_WIN_HALF = 45;

    function clearEpgDom() {
        var bl = qs('#epg-list');
        var bd = qs('#epg-days');
        if (bl) U.clear(bl);
        if (bd) U.clear(bd);
        S.epgFocusables = [];
        S.epgDayEls = [];
        S.epgWinStart = 0;
        S.epgWinEnd = 0;
    }

    function renderEpgWindow() {
        var box = qs('#epg-list');
        U.clear(box);
        var total = S.epgList.length;
        S.epgFocusables = new Array(total);
        if (!total) {
            S.epgFocusables = [];
            box.appendChild(el('div', 'prog', T('epg.noData')));
            renderEpgDays(0);
            return;
        }
        S.epgIdx = Math.max(0, Math.min(S.epgIdx, total - 1));
        var winStart = Math.max(0, S.epgIdx - EPG_WIN_HALF);
        var winEnd = Math.min(total, S.epgIdx + EPG_WIN_HALF + 1);
        S.epgWinStart = winStart;
        S.epgWinEnd = winEnd;

        var now = Date.now();
        var arch = app().canCatchup && app().canCatchup(S.epgChannel);
        var frag = document.createDocumentFragment();
        for (var i = winStart; i < winEnd; i++) {
            var p = S.epgList[i];
            var cls = 'prog';
            if (p.stop <= now) cls += ' past';
            else if (p.start <= now) cls += ' live';
            var row = el('div', cls);
            row.setAttribute('data-i', String(i));
            var head = el('div', 'phead');
            head.appendChild(el('div', 'pt', U.fmtClock(p.start) + ' – ' + U.fmtClock(p.stop)));
            head.appendChild(el('div', 'pn', p.title));
            var right = '';
            if (hasReminder(S.epgChannel, p)) right = T('epg.remindTag');
            else if (p.stop <= now) right = arch ? T('epg.archiveTag') : '';
            else if (p.start <= now) right = arch ? T('epg.nowArchiveTag') : '';
            head.appendChild(el('div', 'pd', right));
            row.appendChild(head);
            if (p.desc) row.appendChild(el('div', 'pdesc', p.desc));
            frag.appendChild(row);
            S.epgFocusables[i] = row;
        }
        box.appendChild(frag);
        focusOn(S.epgFocusables[S.epgIdx], box);
    }

    function ensureEpgWindow() {
        var total = S.epgList.length;
        if (!total) return;
        S.epgIdx = Math.max(0, Math.min(S.epgIdx, total - 1));
        var needShift = !S.epgFocusables[S.epgIdx] ||
            (S.epgWinStart > 0 && S.epgIdx < S.epgWinStart + 8) ||
            (S.epgWinEnd < total && S.epgIdx >= S.epgWinEnd - 8);
        if (needShift) {
            renderEpgWindow();
        } else {
            focusOn(S.epgFocusables[S.epgIdx], qs('#epg-list'));
        }
    }

    function renderEpg(keepFocus) {
        var total = S.epgList.length;
        if (!total) {
            renderEpgWindow();
            return;
        }
        if (!keepFocus) {
            var now = Date.now();
            var matched = false;
            var lastPast = -1;
            for (var i = 0; i < total; i++) {
                var p = S.epgList[i];
                if (p.start <= now) lastPast = i;
                if (p.start <= now && p.stop > now) { S.epgIdx = i; matched = true; break; }
            }
            if (!matched && lastPast >= 0) S.epgIdx = lastPast;
        }
        S.epgIdx = Math.max(0, Math.min(S.epgIdx, total - 1));
        renderEpgWindow();
        paintEpgDay(true);
    }

    /* P+ / P− и стрелки влево-вправо листают программу по дням. */
    function epgJumpDay(dir) {
        if (!S.epgList.length) return;
        var cur = S.epgList[S.epgIdx];
        if (!cur) return;
        var base = U.dayStart(cur.start);
        var targetDay = base + dir * 86400000;
        var targetTs = targetDay + (cur.start - base);
        var pick = -1, i, p;
        for (i = 0; i < S.epgList.length; i++) {
            p = S.epgList[i];
            if (p.start <= targetTs && p.stop > targetTs) { pick = i; break; }
        }
        if (pick < 0) {
            for (i = 0; i < S.epgList.length; i++) {
                if (S.epgList[i].start >= targetDay) { pick = i; break; }
            }
        }
        if (pick < 0) {
            for (i = S.epgList.length - 1; i >= 0; i--) {
                if (S.epgList[i].start < targetDay) { pick = i; break; }
            }
        }
        if (pick < 0) return;
        S.epgIdx = pick;
        ensureEpgWindow();
        paintEpgDay();
        toast(U.dayLabel(S.epgList[pick].start));
    }

    function epgKey(code) {
        if (code === K.BACK || code === K.TOOLS) { closeEpg(); return true; }
        if (code === K.CHUP || code === K.LEFT) { epgJumpDay(-1); return true; }
        if (code === K.CHDN || code === K.RIGHT) { epgJumpDay(1); return true; }
        if (code === K.UP) {
            if (!S.epgList.length) return true;
            S.epgIdx = Math.max(0, S.epgIdx - 1);
            ensureEpgWindow();
            paintEpgDay();
            return true;
        }
        if (code === K.DOWN) {
            if (!S.epgList.length) return true;
            S.epgIdx = Math.min(S.epgList.length - 1, S.epgIdx + 1);
            ensureEpgWindow();
            paintEpgDay();
            return true;
        }
        /* Красная — напомнить о передаче, P — запустить, как OK. */
        if (code === K.RED) {
            var rp = S.epgList[S.epgIdx];
            if (rp) { toggleReminder(S.epgChannel, rp); renderEpg(true); }
            return true;
        }
        if (code === K.PLAY || code === K.PLAYPAUSE) code = K.ENTER;
        if (code === K.ENTER) {
            var p = S.epgList[S.epgIdx];
            if (!p) return true;
            var now = Date.now();
            if (p.start <= now && p.stop > now) {
                closeEpg();
                /* начатую передачу тоже можно смотреть с начала, если есть архив */
                if (app().canCatchup && app().canCatchup(S.epgChannel)) {
                    app().playCatchup(S.epgChannel, p, 0, null, false, S.epgList);
                } else app().playLive(S.epgChannel, null);
            } else if (p.stop <= now) {
                if (!(app().canCatchup && app().canCatchup(S.epgChannel))) {
                    toast(T('epg.noArchive'), true);
                    return true;
                }
                /* программа видна, но провайдер уже не отдаёт её в архиве */
                if (S.epgArchiveFrom && p.stop < S.epgArchiveFrom) {
                    toast(T('epg.archiveOlder'), true);
                    return true;
                }
                closeEpg();
                app().playCatchup(S.epgChannel, p, 0, null, false, S.epgList);
            } else {
                /* OK на будущей передаче — поставить или снять напоминание */
                toggleReminder(S.epgChannel, p);
                renderEpg(true);
            }
            return true;
        }
        return true;
    }

    function closeEpg() {
        S.epgOpen = false;
        qs('#ov-epg').classList.add('hidden');
        clearEpgDom();
        if (S.playerOpen && !S.browseOver) showOsd();
        else focusZone();
    }

    /* ---------------- detail (сериал) ---------------- */

    function openDetail(item) {
        if (!item) return;
        S.detailOpen = true;
        S.detailItem = item;
        S.detailSeries = item;
        S.detailRows = [];
        S.detailIdx = 0;
        qs('#detail-title').textContent = item.name;
        qs('#detail-sub').textContent = T('detail.loading');
        qs('#detail-desc').textContent = item.plot || '';
        var poster = qs('#detail-poster');
        if (item.icon) { poster.src = item.icon; poster.style.visibility = 'visible'; }
        else poster.style.visibility = 'hidden';
        U.clear(qs('#detail-body'));
        qs('#ov-detail').classList.remove('hidden');
        /* снимаем «фокус» с карточки сетки: иначе рамка выбранного постера
           видна сквозь панель, пока список серий ещё грузится */
        if (S.focusEl) S.focusEl.classList.remove('focused');
        S.focusEl = null;

        app().tmdbFor(item, 'series').then(function (meta) {
            if (!meta || !S.detailOpen || S.detailItem !== item) return;
            if (!item.plot && meta.plot) qs('#detail-desc').textContent = meta.plot;
            if (!item.icon && meta.poster) {
                poster.src = meta.poster;
                poster.style.visibility = 'visible';
            }
        });

        app().seriesInfo(item).then(function (data) {
            if (!S.detailOpen || S.detailItem !== item) return;
            /* описание и постер сериала приходят вместе с сезонами, а в списке
               категорий их часто нет — дополняем карточку */
            var info = (data && data.info) || {};
            if (info.plot && !qs('#detail-desc').textContent) qs('#detail-desc').textContent = info.plot;
            if (info.plot && !item.plot) item.plot = info.plot;
            if (info.icon && !item.icon) {
                item.icon = info.icon;
                poster.src = info.icon;
                poster.style.visibility = 'visible';
            }
            for (var si = 0; data.seasons && si < data.seasons.length; si++) {
                var eps = data.seasons[si].episodes || [];
                for (var ei = 0; ei < eps.length; ei++) {
                    if (!eps[ei].plot && info.plot) eps[ei].plot = info.plot;
                    if (!eps[ei].icon && item.icon) eps[ei].icon = item.icon;
                }
            }
            qs('#detail-sub').textContent = T('detail.seasons', { n: data.seasons.length });
            renderDetail(data);
        }, function () {
            if (!S.detailOpen || S.detailItem !== item) return;
            qs('#detail-sub').textContent = T('detail.unavailable');
        });
    }

    function renderDetail(data) {
        var box = qs('#detail-body');
        U.clear(box);
        S.detailRows = [];
        /* смотрели этот сериал — первой строкой «Продолжить»: карточка серии
           с кнопками «Продолжить» / «Смотреть сначала», как у фильма */
        var go = app().seriesResume ? app().seriesResume(data) : null;
        if (go && go.ep) {
            var row0 = el('div', 'ep ep-resume');
            row0.appendChild(el('div', 'en', '▶'));
            row0.appendChild(el('div', 'et', T('detail.resume', {
                v: 'S' + go.season + 'E' + go.ep.num + (go.ep.title ? ' · ' + go.ep.title : '')
            })));
            box.appendChild(row0);
            S.detailRows.push({ node: row0, ep: go.ep, season: go.season });
            S.detailIdx = 0;
        } else {
            S.detailIdx = -1;
        }
        for (var i = 0; i < data.seasons.length; i++) {
            var s = data.seasons[i];
            box.appendChild(el('div', 'season', T('detail.season', { n: s.num })));
            for (var j = 0; j < s.episodes.length; j++) {
                var ep = s.episodes[j];
                var row = el('div', 'ep');
                row.appendChild(el('div', 'en', 'S' + s.num + 'E' + ep.num));
                row.appendChild(el('div', 'et', ep.title));
                row.appendChild(el('div', 'ed', ep.dur ? T('detail.min', { n: ep.dur }) : ''));
                if (app().isWatched && app().isWatched(ep)) {
                    row.appendChild(el('div', 'watch-mark', '✓'));
                }
                row.setAttribute('data-s', String(i));
                row.setAttribute('data-e', String(j));
                box.appendChild(row);
                S.detailRows.push({ node: row, ep: ep, season: s.num });
            }
        }
        if (S.detailIdx < 0) S.detailIdx = 0;
        focusOn(S.detailRows.length ? S.detailRows[S.detailIdx].node : null, box);
    }

    function detailKey(code) {
        if (code === K.BACK) {
            closeDetail();
            if (S.screen === 'browse' && !overlayOpen()) focusZone();
            return true;
        }
        if (code === K.UP) {
            S.detailIdx = Math.max(0, S.detailIdx - 1);
            var up = S.detailRows[S.detailIdx];
            if (up) focusOn(up.node, qs('#detail-body'));
            return true;
        }
        if (code === K.DOWN) {
            S.detailIdx = Math.min(S.detailRows.length - 1, S.detailIdx + 1);
            var dn = S.detailRows[S.detailIdx];
            if (dn) focusOn(dn.node, qs('#detail-body'));
            return true;
        }
        if (code === K.ENTER) {
            var r = S.detailRows[S.detailIdx];
            if (!r || !r.ep) return true;
            var epTitle = S.detailItem.name + ' · S' + r.season + 'E' + r.ep.num;
            /* серия, как и фильм, открывается карточкой поверх списка серий:
               при отмене (BACK) возвращаемся на ту же серию в #ov-detail */
            openMovieCard(r.ep, epTitle);
            return true;
        }
        return true;
    }

    function closeDetail() {
        S.detailOpen = false;
        qs('#ov-detail').classList.add('hidden');
    }

    /* ---------------- карточка фильма/серии ----------------

       Фильм не стартует сразу: сначала карточка — постер справа, слева
       описание и все данные провайдера (get_vod_info). Если фильм уже
       смотрели — две кнопки: «Смотреть сначала» и «Продолжить».
       Серия с сохранённой позицией открывает ту же карточку. */

    var MOVIE_RESUME_MIN = 30000;

    function openMovieCard(item, epTitle) {
        if (!item) return;
        S.movieOpen = true;
        S.movieItem = item;
        S.movieEpTitle = epTitle || '';
        S.moviePos = app().resumeFor ? app().resumeFor(item) : 0;
        /* серия: название сериала + S1E3, в описании — название серии, если
           оно не просто «Серия 3»; данные (год, жанр, рейтинг) — от сериала */
        var series = epTitle ? S.detailSeries : null;
        var epName = epTitle ? String(item.title || '') : '';
        if (/^(?:Серия|Серія|Episode|Folge)\s*\d+\s*$/i.test(epName) ||
            /^S\d+E\d+$/i.test(epName)) epName = '';
        qs('#movie-title').textContent = epTitle || item.name;
        qs('#movie-meta').textContent = vodMeta({
            rating: (series && series.rating) || item.rating,
            year: series ? itemYear(series) : itemYear(item),
            genres: ((series && series.genre) || item.genre) ? [((series && series.genre) || item.genre)] : null,
            kind: epTitle ? (T('info.episode') + (epName ? ' · ' + epName : '')) : T('info.movie')
        });
        var desc = qs('#movie-desc');
        var plot = item.plot || (series && series.plot) || '';
        desc.textContent = plot;
        desc.style.display = plot ? '' : 'none';
        U.clear(qs('#movie-more'));
        var poster = qs('#movie-poster');
        var pic = item.icon || (series && series.icon) || '';
        if (pic) { poster.src = pic; poster.style.visibility = 'visible'; }
        else poster.style.visibility = 'hidden';
        qs('#movie-hint').textContent = T('movie.hint');
        buildMovieBtns();
        qs('#ov-movie').classList.remove('hidden');

        /* get_vod_info — только для фильмов: для серии сервер так не отвечает */
        if (app().details && !epTitle) {
            app().details(item).then(function (d) {
                if (!d || !S.movieOpen || S.movieItem !== item) return;
                fillMovieData(d);
            }, function () {});
        }
        var tmdb = epTitle ? Promise.resolve(null) : app().tmdbFor(item, 'movies');
        tmdb.then(function (meta) {
            if (!meta || !S.movieOpen || S.movieItem !== item) return;
            var d2 = qs('#movie-desc');
            if (!d2.textContent && meta.plot) {
                d2.textContent = meta.plot;
                d2.style.display = '';
            }
            if (!item.icon && meta.poster) {
                poster.src = meta.poster;
                poster.style.visibility = 'visible';
            }
        });
    }

    function fillMovieData(d) {
        var meta = qs('#movie-meta');
        var min = d.durSecs ? Math.max(1, Math.round(d.durSecs / 60)) : 0;
        var parts = [];
        var rating = d.rating || (S.movieItem && S.movieItem.rating);
        var year = d.year || itemYear(S.movieItem);
        if (rating) parts.push('★ ' + rating);
        if (year) parts.push(year);
        if (d.genre) parts.push(d.genre);
        if (d.country) parts.push(d.country);
        if (d.age) parts.push(d.age + '+');
        if (min) parts.push(T('detail.min', { n: min }));
        parts.push(S.movieEpTitle ? T('info.episode') : T('info.movie'));
        meta.textContent = parts.join(' · ');

        var desc = qs('#movie-desc');
        if (!desc.textContent && d.plot) {
            desc.textContent = d.plot;
            desc.style.display = '';
        }

        var more = qs('#movie-more');
        U.clear(more);
        if (d.director) {
            var r1 = el('div', 'mrow');
            r1.appendChild(el('span', 'mlabel', T('movie.director') + ':'));
            r1.appendChild(el('span', 'mval', d.director));
            more.appendChild(r1);
        }
        if (d.cast) {
            var r2 = el('div', 'mrow');
            r2.appendChild(el('span', 'mlabel', T('movie.cast') + ':'));
            r2.appendChild(el('span', 'mval', d.cast));
            more.appendChild(r2);
        }

        if (!S.movieItem.icon && d.poster) {
            var poster = qs('#movie-poster');
            poster.src = d.poster;
            poster.style.visibility = 'visible';
        }
    }

    function buildMovieBtns() {
        var box = qs('#movie-actions');
        U.clear(box);
        S.movieBtns = [];
        var defs = S.moviePos >= MOVIE_RESUME_MIN
            ? [{ id: 'restart', label: T('movie.restart') },
               { id: 'resume', label: T('movie.resume') }]
            : [{ id: 'watch', label: T('movie.watch') }];
        for (var i = 0; i < defs.length; i++) {
            (function (idx, def) {
                var b = el('div', 'movie-btn', def.label);
                b.addEventListener('click', function () {
                    S.movieIdx = idx;
                    movieActivate();
                });
                box.appendChild(b);
                S.movieBtns.push({ node: b, id: def.id });
            })(i, defs[i]);
        }
        /* если фильм смотрели — по умолчанию «Продолжить» */
        S.movieIdx = S.moviePos >= MOVIE_RESUME_MIN ? 1 : 0;
        focusMovieBtns();
    }

    function focusMovieBtns() {
        for (var i = 0; i < S.movieBtns.length; i++) {
            S.movieBtns[i].node.classList.toggle('focused', i === S.movieIdx);
        }
    }

    function movieActivate() {
        var b = S.movieBtns[S.movieIdx];
        var item = S.movieItem;
        var epTitle = S.movieEpTitle;
        if (epTitle && S.detailOpen) closeDetail();
        closeMovieCard();
        if (!b || !item) return;
        if (epTitle) app().playEpisode(item, epTitle, b.id !== 'resume');
        else app().playMovie(item, b.id !== 'resume');
    }

    function movieKey(code) {
        if (code === K.BACK) { closeMovieCard(); return true; }
        if (code === K.LEFT) {
            S.movieIdx = Math.max(0, S.movieIdx - 1);
            focusMovieBtns();
            return true;
        }
        if (code === K.RIGHT) {
            S.movieIdx = Math.min(S.movieBtns.length - 1, S.movieIdx + 1);
            focusMovieBtns();
            return true;
        }
        if (code === K.UP || code === K.DOWN) { return true; }
        if (code === K.ENTER) { movieActivate(); return true; }
        return true;
    }

    function closeMovieCard() {
        S.movieOpen = false;
        S.movieItem = null;
        S.movieEpTitle = '';
        S.movieBtns = [];
        qs('#ov-movie').classList.add('hidden');
        if (S.detailOpen) {
            var dr = S.detailRows[S.detailIdx];
            if (dr && dr.node) focusOn(dr.node, qs('#detail-body'));
        } else if (S.screen === 'browse' && !overlayOpen()) {
            focusZone();
        }
    }

    /* ---------------- заставка при недоступном сервере ----------------

       Провайдера атакуют или сервер не отвечает — поток не открывается.
       Вместо чёрного экрана показываем заставку с сообщением; любая кнопка
       или таймаут возвращает в список каналов. */

    function showFailSplash(text) {
        stopFailSplash();
        var b = qs('#scr-boot');
        if (!b) return;
        S.failSplashOn = true;
        b.classList.remove('done', 'leaving', 'wait');
        b.classList.add('run');
        setBootStatus(text || T('err.serverDown'));
        showScreen('boot');
        S.failSplashTimer = setTimeout(stopFailSplash, 5500);
    }

    function stopFailSplash() {
        if (S.failSplashTimer) {
            clearTimeout(S.failSplashTimer);
            S.failSplashTimer = null;
        }
        if (!S.failSplashOn) return;
        S.failSplashOn = false;
        bootFinish(function () {
            showScreen('browse');
            if (!overlayOpen()) focusZone();
        });
    }

    function failSplashKey(code) {
        if (code === K.BACK || code === K.ENTER || code === K.RED ||
            code === K.INFO || code === K.TOOLS || code === K.BLUE) {
            stopFailSplash();
        }
        return true;
    }

    /* ---------------- радио: объёмное название канала ---------------- */

    var radio = {
        on: false, raf: null, x: 0, y: 0, w: 0, h: 0,
        vx: 0, vy: 0, rx: 0, ry: 0, vrx: 0, vry: 0,
        last: 0, nextKick: 0
    };

    var radioRaf = window.requestAnimationFrame
        ? function (cb) { return window.requestAnimationFrame(cb); }
        : function (cb) { return setTimeout(cb, 33); };
    var radioCancel = window.cancelAnimationFrame
        ? function (id) { window.cancelAnimationFrame(id); }
        : function (id) { clearTimeout(id); };

    function radioFrame() {
        var now = Date.now();
        var dt = Math.min(0.06, Math.max(0.001, (now - radio.last) / 1000));
        radio.last = now;
        var W = 1920, H = 1080;
        var minX = 46, maxX = W - radio.w - 46;
        var minY = 70, maxY = H - radio.h - 170;

        if (now > radio.nextKick) {
            var ang = Math.random() * Math.PI * 2;
            var sp = 110 + Math.random() * 150;
            radio.vx = Math.cos(ang) * sp;
            radio.vy = Math.sin(ang) * sp;
            radio.nextKick = now + 1400 + Math.random() * 2100;
            radio.vrx = (Math.random() * 2 - 1) * 10;
            radio.vry = (Math.random() * 2 - 1) * 26;
        }

        radio.x += radio.vx * dt;
        radio.y += radio.vy * dt;
        if (radio.x < minX) { radio.x = minX; radio.vx = Math.abs(radio.vx) * (0.7 + Math.random() * 0.5); }
        else if (radio.x > maxX) { radio.x = maxX; radio.vx = -Math.abs(radio.vx) * (0.7 + Math.random() * 0.5); }
        if (radio.y < minY) { radio.y = minY; radio.vy = Math.abs(radio.vy) * (0.7 + Math.random() * 0.5); }
        else if (radio.y > maxY) { radio.y = maxY; radio.vy = -Math.abs(radio.vy) * (0.7 + Math.random() * 0.5); }

        radio.rx += radio.vrx * dt;
        radio.ry += radio.vry * dt;
        if (radio.rx > 22) { radio.rx = 22; radio.vrx = -Math.abs(radio.vrx); }
        if (radio.rx < -22) { radio.rx = -22; radio.vrx = Math.abs(radio.vrx); }
        if (radio.ry > 34) { radio.ry = 34; radio.vry = -Math.abs(radio.vry); }
        if (radio.ry < -34) { radio.ry = -34; radio.vry = Math.abs(radio.vry); }

        var wrap = qs('.radio-3d-wrap');
        var txt = qs('#radio-text');
        var bob = Math.sin(now / 900) * 7;
        if (wrap) wrap.style.transform = 'translate3d(' + Math.round(radio.x) + 'px,' + Math.round(radio.y + bob) + 'px,0)';
        if (txt) txt.style.transform = 'rotateX(' + radio.rx.toFixed(2) + 'deg) rotateY(' + radio.ry.toFixed(2) + 'deg)';
    }

    function radioTick() {
        if (!radio.on) return;
        radioFrame();
        radio.raf = radioRaf(radioTick);
    }

    function radioStart(name) {
        radioStop();
        var stage = qs('#radio-stage');
        var txt = qs('#radio-text');
        var wrap = stage ? stage.querySelector('.radio-3d-wrap') : null;
        if (!stage || !txt || !wrap) return;
        var label = String(name || '').replace(/^\s+|\s+$/g, '') || 'AndrozonTV';
        stage.className = 'radio-stage' + (label === 'AndrozonTV' ? ' solo' : '');
        txt.textContent = label;
        var fs = 132;
        txt.style.fontSize = fs + 'px';
        while (fs > 54 && txt.offsetWidth > 1490) {
            fs -= 6;
            txt.style.fontSize = fs + 'px';
        }
        wrap.style.transform = 'translate3d(' + Math.round((1920 - (wrap.offsetWidth || 800)) / 2) + 'px,420px,0)';
        txt.style.transform = 'rotateX(0deg) rotateY(0deg)';

        radio.w = wrap.offsetWidth || 800;
        radio.h = wrap.offsetHeight || 170;
        radio.x = (1920 - radio.w) / 2;
        radio.y = (1080 - radio.h) / 2 - 40;
        var ang = Math.random() * Math.PI * 2;
        var sp = 130 + Math.random() * 90;
        radio.vx = Math.cos(ang) * sp;
        radio.vy = Math.sin(ang) * sp;
        radio.rx = 0;
        radio.ry = 0;
        radio.vrx = (Math.random() * 2 - 1) * 10;
        radio.vry = (Math.random() * 2 - 1) * 26;
        radio.last = Date.now();
        radio.nextKick = radio.last + 900 + Math.random() * 1400;
        radio.on = true;
        radioTick();
    }

    function radioStop() {
        radio.on = false;
        if (radio.raf) { radioCancel(radio.raf); radio.raf = null; }
        var stage = qs('#radio-stage');
        if (stage) stage.classList.add('hidden');
    }

    /* ---------------- player ---------------- */

    var OSD_MS = 10000;

    function mediaLive() { return !!(S.playerMedia && S.playerMedia.live); }

    function streamWaiting(on) {
        var cover = qs('#stream-transition');
        if (!cover) return;
        if (S.transitionTimer) { clearTimeout(S.transitionTimer); S.transitionTimer = null; }
        if (on) {
            qs('#stream-transition-text').textContent = T('player.connecting');
            cover.classList.remove('hidden');
        } else {
            /* Let the first decoded frame reach the screen before uncovering. */
            S.transitionTimer = setTimeout(function () {
                S.transitionTimer = null;
                cover.classList.add('hidden');
            }, 250);
        }
    }

    function hidePlayerInfo() {
        if (S.playerInfoTimer) { clearTimeout(S.playerInfoTimer); S.playerInfoTimer = null; }
        var card = qs('#player-info-card');
        if (card) card.classList.add('hidden');
    }

    function showPlayerInfo() {
        if (!S.playerOpen) return;
        hideOsd();
        hidePlayerInfo();
        var m = S.playerMedia || {};
        qs('#player-info-title').textContent = qs('#p-name').textContent || '';
        qs('#player-info-desc').textContent = qs('#p-sub').textContent || T('osd.noEpg');
        var logo = qs('#player-info-logo');
        if (m.icon) { logo.src = m.icon; logo.style.visibility = 'visible'; }
        else logo.style.visibility = 'hidden';
        qs('#player-info-card').classList.remove('hidden');
        S.playerInfoTimer = setTimeout(hidePlayerInfo, 10000);
    }

    function openPlayer(name, sub, media) {
        S.detailOpen = false;
        S.detailItem = null;
        S.detailRows = [];
        S.movieOpen = false;
        S.movieItem = null;
        S.movieBtns = [];
        qs('#ov-detail').classList.add('hidden');
        qs('#ov-movie').classList.add('hidden');
        hidePlayerInfo();
        S.playerOpen = true;
        S.playerUi = false;
        S.playerMedia = media || {};
        S.lastInfo = { live: !!media.live, position: 0, duration: 0 };
        S.seekStep = 0;
        S.seekAt = 0;
        closeChannelList(true);
        S.pauseOpen = false;
        S.supportOpen = false;
        qs('#ov-support').classList.add('hidden');
        qs('#p-name').textContent = name || '';
        qs('#p-sub').textContent = sub || '';
        qs('#p-hint').textContent = '';
        qs('#p-time-cur').textContent = '00:00';
        qs('#p-time-total').textContent = '';
        qs('#p-left').textContent = '';
        /* разрешение предыдущего канала не должно висеть до первого опроса */
        qs('#p-res').textContent = '';
        qs('#p-badges').innerHTML = '';
        qs('#p-elapsed').style.width = '0%';

        var logo = qs('#p-logo');
        if (media && (media.live || media.catchup)) {
            setChannelLogo(logo, media.icon);
        } else if (media && media.icon) {
            logo.style.display = '';
            logo.onerror = function () { this.style.display = 'none'; };
            logo.setAttribute('src', media.icon);
        } else {
            logo.removeAttribute('src');
            logo.style.display = 'none';
        }
        setPlayerHint(media && media.live ? T('player.hintLive') : T('player.hintVod'));

        /* класс live: панель в эфире без ручки перемотки (css/android.css) */
        qs('#ov-player').classList.toggle('live', !!(media && media.live));
        qs('#ov-player').classList.remove('hidden');
        streamWaiting(true);
        qs('#scr-browse').classList.remove('show');
        qs('#ov-loading').classList.add('hidden');
        if (media && media.audio) radioStart(name);
        else radioStop();
        showOsd();
    }

    function closePlayer() {
        hidePlayerInfo();
        if (S.transitionTimer) { clearTimeout(S.transitionTimer); S.transitionTimer = null; }
        var cover = qs('#stream-transition');
        if (cover) cover.classList.add('hidden');
        S.playerOpen = false;
        S.playerUi = false;
        S.playerMedia = null;
        radioStop();
        closeChannelList(true);
        hideOsd();
        qs('#ov-player').classList.add('hidden');
        showScreen('browse');
        focusZone();
    }

    function setPlayerHint(text) {
        qs('#p-hint').innerHTML = text || '';
    }

    function setPlayerSub(text) {
        qs('#p-sub').textContent = text || '';
        if (!qs('#player-info-card').classList.contains('hidden')) {
            qs('#player-info-desc').textContent = text || T('osd.noEpg');
        }
    }

    function showOsd() {
        if (!S.playerOpen || S.pauseOpen) return;
        S.playerUi = true;
        qs('#ov-player').classList.add('ui');
        updateOsdBages();
        updateOsdRes();
        updateOsdLeft();
        armOsd();
    }

    function hideOsd() {
        S.playerUi = false;
        qs('#ov-player').classList.remove('ui');
        if (S.osdTimer) { clearTimeout(S.osdTimer); S.osdTimer = null; }
    }

    function armOsd() {
        if (S.osdTimer) clearTimeout(S.osdTimer);
        S.osdTimer = setTimeout(function () {
            S.osdTimer = null;
            if (S.browseOver || S.supportOpen) return;
            hideOsd();
        }, OSD_MS);
    }

    function updateOsdBages() {
        var box = qs('#p-badges');
        U.clear(box);
        if (mediaLive()) box.appendChild(el('span', 'p-badge', T('osd.live')));
        var audio = window.Player.audioLabel ? window.Player.audioLabel() : '';
        if (audio) box.appendChild(el('span', 'p-badge', T('osd.audio', { name: audio })));
        var asp = window.Player.aspect ? window.Player.aspect() : null;
        if (asp && asp.label) box.appendChild(el('span', 'p-badge', T('osd.aspect', { name: T(asp.label) })));
        /* кодек и декодер звуковой дорожки (только Android: js/android.js) —
           сразу видно, чем декодируется звук и есть ли декодер вообще */
        var ai = window.Player.audioInfo ? window.Player.audioInfo() : null;
        if (ai && ai.codec) {
            var dec = ai.renderer === 'ffmpeg' ? 'FFmpeg' : String(ai.decoder || '');
            dec = dec.replace(/^OMX\.[^.]+\./i, '').replace(/^c2\.android\./i, 'c2.');
            var ch = ai.channels ? (ai.channels === 8 ? '7.1' : (ai.channels === 6 ? '5.1' : (ai.channels > 2 ? ai.channels + 'ch' : ''))) : '';
            var txt = ai.codec + (ch ? ' ' + ch : '') + (dec ? ' · ' + dec : '') +
                (ai.selected === false ? ' · ' + T('osd.noDecoder') : '');
            box.appendChild(el('span', 'p-badge', T('osd.codec', { v: txt })));
        }
    }

    function updateOsdRes() {
        var r = window.Player.resolution ? window.Player.resolution() : null;
        qs('#p-res').textContent = r && r.width && r.height ? (r.width + '×' + r.height) : '';
    }

    /* «сейчас идёт» и сколько минут до конца передачи */
    function setPlayerNow(title, stopTs, startTs) {
        if (!S.playerOpen) return;
        var m = S.playerMedia || (S.playerMedia = {});
        m.now = title ? { title: title, stop: stopTs || 0, start: startTs || 0 } : null;
        if (title) qs('#p-sub').textContent = title;
        else if (m.live) qs('#p-sub').textContent = T('osd.noEpg');
        if (!qs('#player-info-card').classList.contains('hidden')) {
            qs('#player-info-desc').textContent = qs('#p-sub').textContent || T('osd.noEpg');
        }
        updateOsdLeft();
        updatePlayerProgress(S.lastInfo || { live: !!m.live });
    }

    /* Сейчас ничего не идёт — показываем, что будет дальше (без отсчёта). */
    function setPlayerSoon(text) {
        if (!S.playerOpen) return;
        var m = S.playerMedia || (S.playerMedia = {});
        m.now = null;
        qs('#p-sub').textContent = text || T('osd.noEpg');
        if (!qs('#player-info-card').classList.contains('hidden')) {
            qs('#player-info-desc').textContent = qs('#p-sub').textContent;
        }
        updateOsdLeft();
        updatePlayerProgress(S.lastInfo || { live: !!m.live });
    }

    function updateOsdLeft() {
        var m = S.playerMedia || {};
        var left = null;
        if (m.live) {
            if (m.now && m.now.stop) {
                left = Math.max(0, Math.round((m.now.stop - Date.now()) / 60000));
            }
        } else {
            var d = (S.lastInfo && S.lastInfo.duration) || 0;
            var p = (S.lastInfo && S.lastInfo.position) || 0;
            if (d > 0) left = Math.max(0, Math.round((d - p) / 60000));
        }
        qs('#p-left').textContent = left === null ? '' : T('osd.leftShort', { n: left });
    }

    function updatePlayerProgress(info) {
        if (!S.playerOpen) return;
        S.lastInfo = info || S.lastInfo || { live: mediaLive() };
        if (S.playerUi) updateOsdRes();
        if (mediaLive()) {
            var now = S.playerMedia && S.playerMedia.now;
            qs('#p-time-cur').textContent = U.fmtClock(Date.now());
            if (now && now.start && now.stop) {
                var pct = (Date.now() - now.start) / Math.max(1000, now.stop - now.start) * 100;
                qs('#p-elapsed').style.width = Math.max(0, Math.min(100, pct)).toFixed(2) + '%';
                qs('#p-time-total').textContent = U.fmtClock(now.stop);
            } else {
                qs('#p-elapsed').style.width = '0%';
                qs('#p-time-total').textContent = '';
            }
            updateOsdLeft();
            return;
        }
        var d = info.duration || 0;
        var p = info.position || 0;
        var pctVod = d > 0 ? Math.max(0, Math.min(100, p / d * 100)) : 0;
        qs('#p-elapsed').style.width = d > 0 ? pctVod.toFixed(2) + '%' : '0%';
        qs('#p-time-cur').textContent = U.fmtTime(p);
        qs('#p-time-total').textContent = d > 0 ? U.fmtTime(d) : '';
        updateOsdLeft();
    }

    function switchAudio() {
        var res = window.Player.cycleAudio ? window.Player.cycleAudio() : null;
        function done(r) {
            if (r && r.reason === 'busy') return;
            if (!r || !r.ok) {
                if (r && r.count > 1) {
                    toast(T('toast.audioNoSwitch', { count: r.count }), true, true);
                } else {
                    toast(T('toast.audioOne'), true, true);
                }
                return;
            }
            toast(T('toast.audio', { name: r.label || '' }), false, true);
            if (!S.browseOver) showOsd();
        }
        if (res && typeof res.then === 'function') {
            res.then(done, function () { done(null); });
        } else {
            done(res);
        }
    }

    function switchAspect() {
        var res = window.Player.cycleAspect ? window.Player.cycleAspect() : null;
        if (!res) return;
        toast(T('toast.aspect', { name: T(res.label) }), false, true);
        if (!S.browseOver) showOsd();
    }

    /* ---------------- список каналов поверх видео ---------------- */

    /* OK в плеере показывает обычный экран с каналами — тот же, что после
       BACK, — но полупрозрачным поверх идущего видео. */
    function openChannelList() {
        var ctx = app().liveContext ? app().liveContext() : null;
        if (!ctx || !ctx.id) return;
        hideOsd();
        S.browseOver = true;
        S.zone = 'items';
        for (var i = 0; i < S.view.length; i++) {
            if (String(S.view[i].id) === String(ctx.id)) { S.itemIdx = i; break; }
        }
        var targetPage = Math.floor(S.itemIdx / pageSize());
        var itemsBox = qs('#items');
        var canReuseDom = S.tab === 'live' &&
            S.renderedTab === 'live' &&
            S.renderedPage === targetPage &&
            S.renderedView === S.view &&
            S.renderedLen === S.view.length &&
            itemsBox && itemsBox.children.length > 0;
        S.page = targetPage;
        if (!canReuseDom) {
            renderTabs();
            renderItems();
        }
        renderInfo();
        updateHint();
        showScreen('browse');
        qs('#scr-browse').classList.add('over');
        focusZone();
    }

    function closeChannelList(silent) {
        if (!S.browseOver) return;
        S.browseOver = false;
        qs('#scr-browse').classList.remove('over');
        qs('#scr-browse').classList.remove('show');
        if (!silent && S.playerOpen) showOsd();
    }

    /* ---------------- поддержка ---------------- */

    function showSupport(titleKey, textKey) {
        S.supportOpen = true;
        fillSupport();
        qs('#support-title').textContent = T(titleKey || 'support.title');
        qs('#support-text').textContent = T(textKey || 'support.hint');
        qs('#ov-support').classList.remove('hidden');
        if (S.playerOpen) hideOsd();
    }

    function closeSupport() {
        if (!S.supportOpen) return;
        S.supportOpen = false;
        qs('#ov-support').classList.add('hidden');
        if (S.playerOpen) showOsd();
    }

    function supportKey(code) {
        if (code === K.BACK || code === K.ENTER || code === K.BLUE) { closeSupport(); return true; }
        return true;
    }

    /* ---------------- подтверждение выхода ---------------- */

    function showExit() {
        S.exitOpen = true;
        S.exitIdx = 0;
        renderExit();
        qs('#ov-exit').classList.remove('hidden');
    }

    function renderExit() {
        qs('#exit-title').textContent = T('exit.title');
        qs('#exit-yes').textContent = T('exit.yes');
        qs('#exit-no').textContent = T('exit.no');
        qs('#exit-yes').classList.toggle('focused', S.exitIdx === 0);
        qs('#exit-no').classList.toggle('focused', S.exitIdx === 1);
    }

    function closeExit() {
        if (!S.exitOpen) return;
        S.exitOpen = false;
        qs('#ov-exit').classList.add('hidden');
        if (S.playerOpen && !S.pauseOpen && !S.browseOver) showOsd();
    }

    function exitKey(code) {
        if (code === K.BACK) { closeExit(); return true; }
        if (code === K.LEFT || code === K.RIGHT || code === K.UP || code === K.DOWN) {
            S.exitIdx = S.exitIdx === 0 ? 1 : 0;
            renderExit();
            return true;
        }
        if (code === K.ENTER) {
            if (S.exitIdx === 0) {
                S.exitOpen = false;
                qs('#ov-exit').classList.add('hidden');
                app().exit();
            } else {
                closeExit();
            }
            return true;
        }
        return true;
    }

    /* ---------------- клавиши в плеере ---------------- */

    /* Повторные нажатия влево/вправо увеличивают шаг: 30 с → 1 → 2 → 3 мин.
       Пауза больше секунды сбрасывает шаг к 30 секундам. */
    function seekStepMs() {
        var now = Date.now();
        if (now - S.seekAt > 1000) S.seekStep = 0;
        S.seekAt = now;
        var steps = [30000, 60000, 120000, 180000];
        var ms = steps[Math.min(S.seekStep, steps.length - 1)];
        if (S.seekStep < steps.length - 1) S.seekStep++;
        return ms;
    }

    function seekRelative(dir) {
        var ms = seekStepMs();
        var delta = dir < 0 ? -ms : ms;
        if (S.playerMedia && S.playerMedia.catchup && app().seekCatchupBy && app().seekCatchupBy(delta)) {
            showOsd();
            setPlayerHint((dir < 0 ? '−' : '+') + U.fmtTime(ms));
            return;
        }
        var pos = window.Player.position();
        var target = dir < 0 ? Math.max(0, pos - ms) : pos + ms;
        window.Player.seek(target);
        showOsd();
        setPlayerHint((dir < 0 ? '−' : '+') + U.fmtTime(ms));
    }

    /* P/Play/Pause в прямом эфире открывает программу канала (архив),
       в архиве и видеотеке — ставит и снимает паузу. */
    function playerPlayKey() {
        if (window.Player.isLive()) {
            var ch = app().liveChannel ? app().liveChannel() : null;
            if (ch) { openEpg(ch); return; }
            toast(T('epg.noArchive'), true, true);
            return;
        }
        window.Player.togglePause();
        showOsd();
        setPlayerHint(window.Player.isPaused() ? T('player.paused') : '');
    }

    /* Цифры в плеере: номер канала набирается с задержкой 1,2 с. */
    function playerNumericKey(code) {
        var ctx = app().liveContext ? app().liveContext() : null;
        if (!ctx || !ctx.list || !ctx.list.length) return;
        S.numBuf += String(code - 48);
        if (S.numBuf.length > 3) S.numBuf = S.numBuf.slice(-3);
        if (S.numTimer) clearTimeout(S.numTimer);
        showOsd();
        setPlayerHint(T('osd.channelNum', { n: S.numBuf }));
        S.numTimer = setTimeout(function () {
            var num = parseInt(S.numBuf, 10);
            S.numBuf = '';
            S.numTimer = null;
            setPlayerHint('');
            if (!num) return;
            for (var i = 0; i < ctx.list.length; i++) {
                if (parseInt(ctx.list[i].num, 10) === num) {
                    app().playLive(ctx.list[i], ctx.list);
                    return;
                }
            }
            toast(T('toast.channelNotFound', { n: num }), true);
        }, 1200);
    }

    function playerKey(code) {
        if (S.supportOpen) return supportKey(code);
        if (code === K.BACK) { app().stopPlayer(); return true; }
        if (code >= 48 && code <= 57) { playerNumericKey(code); return true; }
        /* Кнопка «три полоски» (MENU / TOOLS) при просмотре телеканала (в эфире или архиве)
           вызывает программу передач и архив текущего канала, не останавливая воспроизведение. */
        if (code === K.TOOLS && (mediaLive() || (S.playerMedia && S.playerMedia.catchup) || window.Player.isLive())) {
            var ch = app().liveChannel ? app().liveChannel() : null;
            if (ch) openEpg(ch);
            else toast(T('epg.noArchive'), true, true);
            return true;
        }
        if (code === K.BLUE || code === K.TOOLS) {
            app().stopPlayer();
            openSettings();
            return true;
        }
        if (code === K.ENTER) {
            if (mediaLive() || (S.playerMedia && S.playerMedia.catchup)) { openChannelList(); return true; }
            if (S.playerUi) hideOsd(); else showOsd();
            return true;
        }
        if (code === K.GREEN) { switchAudio(); return true; }
        if (code === K.YELLOW) { switchAspect(); return true; }
        if (code === K.INFO) { showPlayerInfo(); return true; }
        if (code === K.PLAY || code === K.PAUSE || code === K.PLAYPAUSE ||
            code === K.GUIDE) {
            playerPlayKey();
            return true;
        }
        if (code === K.LEFT || code === K.RIGHT || code === K.REW || code === K.FF ||
            code === K.UP || code === K.DOWN || code === K.CHUP || code === K.CHDN) {
            if (S.playerUi) armOsd();
        }
        if (window.Player.isLive()) {
            if (code === K.UP || code === K.CHUP) { app().liveAdjacent(-1); return true; }
            if (code === K.DOWN || code === K.CHDN) { app().liveAdjacent(1); return true; }
            return true;
        }
        if (code === K.LEFT) { seekRelative(-1); return true; }
        if (code === K.RIGHT) { seekRelative(1); return true; }
        var pos = window.Player.position();
        if (code === K.REW) {
            if (S.playerMedia && S.playerMedia.catchup && app().seekCatchupBy && app().seekCatchupBy(-300000)) {
                showOsd();
                setPlayerHint('−05:00');
                return true;
            }
            window.Player.seek(Math.max(0, pos - 300000));
            return true;
        }
        if (code === K.FF) {
            if (S.playerMedia && S.playerMedia.catchup && app().seekCatchupBy && app().seekCatchupBy(300000)) {
                showOsd();
                setPlayerHint('+05:00');
                return true;
            }
            window.Player.seek(pos + 300000);
            return true;
        }
        return true;
    }

    /* ---------------- settings ---------------- */

    function openSettings() {
        if (S.screen === 'browse') S.prevScreen = 'browse';
        else if (S.screen === 'wait') S.prevScreen = 'wait';
        renderSettings();
        paintActivation();
        showScreen('settings');
        focusSettings(0);
        if (app().checkUpdate) app().checkUpdate(false);
    }

    var diagSecretBuf = '';
    var diagSecretTimer = null;
    var diagMacTaps = 0;
    var diagMacTimer = null;

    function resetDiagSecret() {
        diagSecretBuf = '';
        diagMacTaps = 0;
        if (diagSecretTimer) { clearTimeout(diagSecretTimer); diagSecretTimer = null; }
        if (diagMacTimer) { clearTimeout(diagMacTimer); diagMacTimer = null; }
    }

    function syncPlayerClock() {
        var pc = qs('#player-clock');
        if (!pc) return;
        pc.classList.toggle('hidden', U.storageGet('showClock', true) === false);
    }

    function settingsItems() {
        var newer = app().hasUpdate ? app().hasUpdate() : false;
        var latest = app().updateVersion ? app().updateVersion() : '';
        var build = T('settings.build', { v: window.ANDROZON.version });
        if (newer && latest) build += '  →  ' + latest;
        var st = actStatus();
        return [
            { k: T('settings.language'), v: window.I18N.name(), action: 'lang' },
            { k: T('settings.clock'), v: U.storageGet('showClock', true) !== false ? T('settings.on') : T('settings.off'), action: 'clock' },
            {
                k: S.macKind === 'mac' ? T('settings.mac') : 'ID',
                v: S.mac || T('wait.macUnavailable'),
                action: 'mac'
            },
            { k: T('settings.refresh'), v: '', btn: T('settings.refreshBtn'), action: 'refresh' },
            {
                k: T('settings.updateCheck'), v: build, action: 'update', upd: newer,
                btn: newer ? T('settings.updateBtn') : T('settings.checkBtn')
            },
            {
                k: T('wait.actTitle'),
                v: st.activated ? T('wait.actOk') : st.until,
                act: true
            }
        ];
    }

    function renderSettings() {
        var box = qs('#settings-list');
        U.clear(box);
        S.settingsRows = [];
        var items = settingsItems();
        for (var i = 0; i < items.length; i++) {
            var row = el('div', 'sitem');
            row.appendChild(el('div', 'k', items[i].k));
            var v = el('div', 'v' + (items[i].upd ? ' upd' : ''));
            if (items[i].v || items[i].act) v.appendChild(el('span', 'vt', items[i].v || ''));
            if (items[i].btn) v.appendChild(el('span', 'btn', items[i].btn));
            if (items[i].act) {
                v.className += actStatus().activated ? ' act-ok' : ' act-red';
                row.setAttribute('data-act', '1');
            }
            row.appendChild(v);
            row.style.animationDelay = (i * 45) + 'ms';
            row.setAttribute('data-i', String(i));
            if (items[i].action) row.setAttribute('data-action', items[i].action);
            (function (idx) {
                row.addEventListener('click', function () {
                    S.settingsIdx = idx;
                    focusSettings(idx);
                    activateSettings();
                });
            })(i);
            box.appendChild(row);
            S.settingsRows.push(row);
        }
    }

    function refreshSettings() {
        if (S.screen !== 'settings') return;
        var prev = S.settingsIdx;
        renderSettings();
        focusSettings(prev);
    }

    function focusSettings(i) {
        if (!S.settingsRows.length) return;
        var next = Math.max(0, Math.min(S.settingsRows.length - 1, i));
        if (next !== S.settingsIdx) {
            diagMacTaps = 0;
            if (diagMacTimer) { clearTimeout(diagMacTimer); diagMacTimer = null; }
        }
        S.settingsIdx = next;
        focusOn(S.settingsRows[S.settingsIdx], qs('#settings-list'));
    }

    function closeSettings() {
        resetDiagSecret();
        if (S.prevScreen === 'wait') showWait();
        else { showScreen('browse'); focusZone(); }
    }

    function activateSettings() {
        var items = settingsItems();
        var item = items[S.settingsIdx];
        var act = item && item.action;
        if (act === 'lang') { app().setLang(window.I18N.cycle(1)); return; }
        if (act === 'clock') {
            U.storageSet('showClock', !(U.storageGet('showClock', true) !== false));
            syncPlayerClock();
            renderSettings();
            focusSettings(S.settingsIdx);
            return;
        }
        if (act === 'mac') {
            if (diagMacTimer) clearTimeout(diagMacTimer);
            diagMacTaps++;
            if (diagMacTaps >= 5) {
                resetDiagSecret();
                if (window.AZDiag && window.AZDiag.exportLogs) window.AZDiag.exportLogs();
                return;
            }
            diagMacTimer = setTimeout(function () { diagMacTaps = 0; diagMacTimer = null; }, 2500);
            return;
        }
        if (act === 'refresh') { app().restart(); return; }
        if (act === 'update') {
            if (app().hasUpdate && app().hasUpdate() && app().openUpdate) {
                app().openUpdate();
            } else if (app().checkUpdate) {
                app().checkUpdate(true);
            } else {
                app().restart();
            }
            return;
        }
    }

    function settingsKey(code) {
        var digit = -1;
        if (code >= 48 && code <= 57) digit = code - 48;
        else if (code >= 96 && code <= 105) digit = code - 96;
        if (digit >= 0) {
            if (diagSecretTimer) clearTimeout(diagSecretTimer);
            diagSecretBuf = (diagSecretBuf + String(digit)).slice(-5);
            if (diagSecretBuf === '55555') {
                resetDiagSecret();
                if (window.AZDiag && window.AZDiag.exportLogs) window.AZDiag.exportLogs();
                return true;
            }
            diagSecretTimer = setTimeout(function () { diagSecretBuf = ''; diagSecretTimer = null; }, 4000);
            return true;
        }
        diagSecretBuf = '';
        if (code === K.INFO) {
            resetDiagSecret();
            if (window.AZDiag && window.AZDiag.exportLogs) window.AZDiag.exportLogs();
            return true;
        }
        if (code === K.BACK || code === K.TOOLS || code === K.BLUE) { closeSettings(); return true; }
        if (code === K.UP) { focusSettings(S.settingsIdx - 1); return true; }
        if (code === K.DOWN) { focusSettings(S.settingsIdx + 1); return true; }
        if (code === K.LEFT || code === K.RIGHT) {
            var item = settingsItems()[S.settingsIdx] || {};
            var dir = code === K.LEFT ? -1 : 1;
            if (item.action === 'lang') app().setLang(window.I18N.cycle(dir));
            else if (item.action === 'clock') activateSettings();
            return true;
        }
        if (code === K.ENTER) { activateSettings(); return true; }
        return true;
    }

    /* ---------------- роутинг клавиш ---------------- */

    /* Tizen отдаёт цветные и медиаклавиши как e.key, если они зарегистрированы. */
    var KEY_BY_NAME = {
        'ColorF0Red': K.RED, 'ColorF1Green': K.GREEN, 'ColorF2Yellow': K.YELLOW, 'ColorF3Blue': K.BLUE,
        'Info': K.INFO, 'Guide': K.GUIDE, 'Tools': K.TOOLS,
        'MediaPlay': K.PLAY, 'MediaPause': K.PAUSE, 'MediaPlayPause': K.PLAYPAUSE, 'MediaStop': K.STOP,
        'Play': K.PLAY, 'Pause': K.PAUSE,
        'MediaFastForward': K.FF, 'MediaRewind': K.REW,
        'ChannelUp': K.CHUP, 'ChannelDown': K.CHDN,
        'Escape': K.BACK, 'XF86Back': K.BACK
    };

    /* На части прошивок (например, 2017 года) registerKeyBatch с одной
       невалидной клавишей не регистрирует ничего, поэтому только по одной.
       Цифры тоже регистрируем: на части пультов без этого keydown не приходит. */
    var TV_KEYS = ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
        'Info', 'Guide', 'Tools', 'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop',
        'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown',
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

    function registerTvKeys() {
        var ti = null;
        try { ti = window.tizen && window.tizen.tvinputdevice; } catch (e) {}
        if (!ti || !ti.registerKey) return;
        for (var i = 0; i < TV_KEYS.length; i++) {
            try { ti.registerKey(TV_KEYS[i]); } catch (e) {}
        }
    }

    /* Два BACK подряд — подтверждение выхода вместо мгновенного закрытия. */
    var EXIT_CONFIRM_MS = 1600;

    function onKeyDown(e) {
        var code = e.keyCode || e.which || 0;
        if (e.key && KEY_BY_NAME[e.key] !== undefined) code = KEY_BY_NAME[e.key];
        /* цифры приходят и как keyCode 48–57, и как e.key "0"–"9" */
        if (!code && e.key && e.key.length === 1 && e.key >= '0' && e.key <= '9') {
            code = e.key.charCodeAt(0);
        }
        var tag = (e.target && e.target.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
            if (code === 8 || code === 27) code = K.BACK;
            else if (code === 73) code = K.INFO;
            else if (code === 70) code = K.RED;
            else if (code === 66) code = K.BLUE;
            else if (code === 84) code = K.TOOLS;
            else if (code === 71) code = K.GUIDE;
            /* часть пультов/приставок присылает Play/Pause без e.key */
            else if (code === 179 || code === K.PLAYPAUSE) code = K.PLAYPAUSE;
        }

        if (S.searchOpen && !S.movieOpen && !S.exitOpen) {
            var typed = searchChar(e);
            if (typed) {
                searchType(typed);
                e.preventDefault();
                e.stopPropagation();
                return;
            }
        }

        var handled = false;

        if (S.exitOpen) {
            if (code !== K.BACK) S.lastBackAt = 0;
            handled = exitKey(code);
        } else {
            if (code === K.BACK) {
                if (S.movieOpen || S.detailOpen || S.catsOpen || S.searchOpen ||
                    S.epgOpen || S.supportOpen) {
                    S.lastBackAt = 0;
                } else {
                    var now = Date.now();
                    if (S.lastBackAt && now - S.lastBackAt < EXIT_CONFIRM_MS) {
                        S.lastBackAt = 0;
                        showExit();
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    S.lastBackAt = now;
                }
            } else {
                S.lastBackAt = 0;
            }

            if (S.movieOpen) handled = movieKey(code);
            else if (S.detailOpen) handled = detailKey(code);
            else if (S.searchOpen) handled = searchKey(code);
            else if (S.catsOpen) handled = catsKey(code);
            else if (S.pauseOpen) handled = waitKey(code);
            else if (S.supportOpen) handled = supportKey(code);
            else if (S.epgOpen) handled = epgKey(code);
            else if (S.browseOver) handled = browseKey(code);
            else if (S.playerOpen) handled = playerKey(code);
            else if (S.failSplashOn) handled = failSplashKey(code);
            else if (S.screen === 'settings') handled = settingsKey(code);
            else if (S.screen === 'wait') handled = waitKey(code);
            else if (S.screen === 'browse') handled = browseKey(code);
        }

        if (handled) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    /* ---------------- инициализация ---------------- */

    function init() {
        fitScreen();
        window.addEventListener('resize', fitScreen);
        document.addEventListener('keydown', onKeyDown, true);
        loadReminders();
        setInterval(checkReminders, 15000);
        registerTvKeys();
        setTimeout(registerTvKeys, 1500);
        setTimeout(registerTvKeys, 5000);
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) registerTvKeys();
        });

        qsa('#tabs .tab').forEach(function (b) {
            b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
        });

        var savedSort = U.storageGet('sort', '');
        if (savedSort) U.storageDel('sort');
        var sclose = qs('#search-close');
        if (sclose) sclose.addEventListener('click', function () { closeSearch(false); });

        qsa('#lang-row .langbtn').forEach(function (b) {
            b.addEventListener('click', function () { app().setLang(b.getAttribute('data-lang')); });
        });

        qs('#exit-yes').addEventListener('click', function () {
            S.exitIdx = 0;
            exitKey(K.ENTER);
        });
        qs('#exit-no').addEventListener('click', function () {
            S.exitIdx = 1;
            closeExit();
        });

        setInterval(function () {
            var d = new Date();
            var clockText = U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
            qs('#clock').textContent = clockText;
            qs('#player-clock').textContent = clockText;
            syncPlayerClock();
        }, 10000);
        var now = new Date();
        var initialClock = U.pad2(now.getHours()) + ':' + U.pad2(now.getMinutes());
        qs('#clock').textContent = initialClock;
        qs('#player-clock').textContent = initialClock;
        syncPlayerClock();
    }

    function setProfileName(name) {
        /* Provider type/name is intentionally not shown in the top bar. */
    }

    return {
        init: init,
        applyLang: applyLang,
        boot: boot,
        bootElapsed: bootElapsed,
        bootFinish: bootFinish,
        setBootStatus: setBootStatus,
        setBootInfo: setBootInfo,
        fitScreen: fitScreen,
        showWait: showWait,
        showBrowse: showBrowse,
        setTab: setTab,
        reload: reload,
        refreshLive: refreshLive,
        refreshLogos: refreshLogos,
        setMac: setMac,
        setWaitStatus: setWaitStatus,
        setWaitRetry: setWaitRetry,
        openPlayer: openPlayer,
        closePlayer: closePlayer,
        streamWaiting: streamWaiting,
        osdShow: showOsd,
        updatePlayerProgress: updatePlayerProgress,
        setPlayerHint: setPlayerHint,
        setPlayerSub: setPlayerSub,
        setPlayerNow: setPlayerNow,
        setPlayerSoon: setPlayerSoon,
        showFailSplash: showFailSplash,
        showBlocked: showBlocked,
        isBlocked: isBlocked,
        showPause: showPause,
        hidePause: hidePause,
        isPauseOpen: isPauseOpen,
        showSupport: showSupport,
        closeSupport: closeSupport,
        toast: toast,
        loading: loading,
        loadingStop: loadingStop,
        openSettings: openSettings,
        refreshSettings: refreshSettings,
        paintActivation: paintActivation,
        setProfileName: setProfileName,
        catalogUpdate: catalogUpdate,
        repaintArcDots: repaintArcDots,
        paintChannelRowEpg: paintRowEpg,
        syncScroll: syncScroll,
        sortNewest: sortNewest,
        refresh: function () { reload(); },
        state: S
    };
})();
