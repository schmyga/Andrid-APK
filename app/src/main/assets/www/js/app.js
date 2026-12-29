var App = (function () {
    'use strict';

    var U = window.U;

    function T(key, vars) { return window.I18N.t(key, vars); }

    var state = {
        profile: null,
        provider: null,
        data: { live: null, movies: null, series: null },
        pending: {},
        catState: {},
        scan: {},
        epgCache: {},
        epgPending: {},
        epgDeepCache: {},
        epgDeepPending: {},
        epgBad: {},
        epgNowPending: null,
        epgNowReady: false,
        epgNowSources: {},
        epgNowById: {},
        sharavozVisiblePending: {},
        sharavozVisibleTried: {},
        favs: {},
        mac: '',
        macKind: 'mac',
        address: { mac: '', id: '' },
        addressPending: null,
        epgDiscovery: null,
        epgRefreshTimer: null,
        epgRefreshAt: 0,
        epgRefreshTryAt: 0,
        macTimer: null,
        liveCtx: null,
        catchupCtx: null,
        now: null,
        playToken: 0,
        lastResumeSave: 0,
        status: 'waiting',
        booting: true,
        checking: false,
        applying: false,
        nextCheck: 0,
        pollTimer: null,
        latestVersion: '',
        updateUrl: '',
        updateChecking: null,
        loadedAt: 0,
        libAt: {},
        vodGen: 0,
        firstRun: 0,
        activated: true,
        loggedActivation: null
    };

    /* ---------------- профиль и источник ---------------- */

    function trim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }

    function playlistList(p) {
        var out = [];
        var src = p && p.playlists;
        if (src && src.length) {
            for (var i = 0; i < src.length; i++) {
                var it = src[i];
                if (!it) continue;
                var url = typeof it === 'string' ? trim(it) : trim(it.url || '');
                if (!url) continue;
                out.push({
                    name: typeof it === 'string' ? '' : trim(it.name || ''),
                    url: url
                });
            }
        }
        if (!out.length) {
            var single = trim(p && (p.liveUrl || p.m3u || p.playlist || p.url));
            if (single) out.push({ name: '', url: single });
        }
        return out;
    }

    function validProfile(p) {
        if (!p) return false;
        if (p.kind === 'm3u') {
            /* достаточно и одной видеотеки: клиент может завести только
               плейлист с фильмами, без ТВ-каналов */
            return !!((p.playlists && p.playlists.length) || p.vodUrl);
        }
        return !!(p.host && p.user);
    }

    /* Какие разделы показывать: фильмы — если есть видеотека (ссылка или
       Media24), сериалы — только у Sharavoz (Media24). Только ТВ — один
       раздел «ТВ». */
    function vodTabs() {
        var p = state.profile;
        var tabs = ['live'];
        if (!p) return tabs;
        var m24 = p.vodKind === 'media24';
        var hasVod = m24 || !!(p.vodUrl) || (p.kind === 'xtream' && p.host);
        if (hasVod) tabs.push('movies');
        if (m24) tabs.push('series');
        return tabs;
    }

    function profileId(p) {
        var urls = [];
        if (p.playlists) {
            for (var i = 0; i < p.playlists.length; i++) urls.push(p.playlists[i].url);
        }
        return U.hash([p.kind, p.host, p.user, urls.join(','), p.vodKind, p.vodUrl, p.vodKey].join('|'));
    }

    function providerIdentity(p) {
        if (!p) return '';
        if (p.provider) return String(p.provider).toLowerCase();
        var vod = String(p.vodUrl || '').toLowerCase();
        if (/media24\.cc|\/json\/c/.test(vod)) return 'sharavoz';
        if (/\/api\/v1\/?$/.test(vod)) return 'edem';
        if (p.kind === 'xtream') return 'xtream:' + String(p.host || '').toLowerCase();
        return 'm3u:' + U.hash(vod || String(p.liveUrl || ''));
    }

    function profileKey(p) {
        if (!p) return '';
        return [p.kind, p.provider, p.host, p.user, p.pass, JSON.stringify(p.playlists || []),
            p.vodKind, p.vodUrl, p.vodUser, p.vodPass, p.vodKey, p.vodAuth,
            p.epgUrl, p.catchupTemplate, p.posterBase].join('|');
    }

    function profileLabel(p) {
        if (!p) return '';
        if (p.name) return p.name;
        if (p.kind === 'm3u') {
            if (p.playlists && p.playlists.length && p.playlists[0].name) return p.playlists[0].name;
            return 'M3U';
        }
        return String(p.host || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    }

    function normalizeProfile(p, device) {
        if (!p) return null;
        var kind = String(p.kind || '').toLowerCase() === 'm3u' ? 'm3u' : 'xtream';
        var auth = String(p.vodAuth || 'basic').toLowerCase();
        if (auth !== 'basic' && auth !== 'query' && auth !== 'none') auth = 'basic';
        var vodKind = String(p.vodKind || '').toLowerCase();
        if (vodKind !== 'm3u' && vodKind !== 'media24') vodKind = '';
        var vodUrl = trim(p.vodUrl || p.vod || '');
        var vodKey = trim(p.vodKey || '');
        var link = /^portal::\s*\[key:([^\]]+)\]\s*(.+)$/i.exec(vodUrl);
        if (link) {
            vodKey = vodKey || trim(link[1]);
            vodUrl = trim(link[2]);
            if (!vodKind) vodKind = 'media24';
        }
        var prof = {
            kind: kind,
            host: trim(p.host || p.server),
            user: trim(p.user || p.username),
            pass: p.pass === undefined ? trim(p.password) : String(p.pass),
            playlists: playlistList(p),
            liveUrl: trim(p.liveUrl || p.m3u || p.playlist || p.url),
            vodKind: vodKind,
            vodUrl: vodUrl,
            vodUser: trim(p.vodUser || p.vodUsername || ''),
            vodPass: p.vodPass === undefined ? trim(p.vodPassword) : String(p.vodPass),
            vodKey: vodKey,
            vodAuth: auth,
            epgUrl: trim(p.epgUrl || p.epg || ''),
            catchupTemplate: trim(p.catchupTemplate || p.catchup || ''),
            posterBase: trim(p.posterBase || ''),
            deviceMac: normMacValue((device && (device.macAddress || device.mac)) || p.deviceMac || p.mac || ''),
            name: trim((device && device.name) || p.name || ''),
            provider: trim(p.provider || ''),
            portal: window.ANDROZON.portal
        };
        if (!prof.liveUrl && prof.playlists.length) prof.liveUrl = prof.playlists[0].url;
        return validProfile(prof) ? prof : null;
    }

    function parseDevice(res) {
        if (!res) return { state: 'empty' };
        var device = res.device || res.data || null;
        if (!device && !res.profile && !res.kind) return { state: 'empty' };

        var status = device && device.status !== undefined ? String(device.status).toLowerCase() : 'active';
        if (status && status !== 'active' && status !== '1' && status !== 'enabled') {
            return { state: 'disabled', update: res.update || null };
        }
        var act = device ? device.activated : undefined;
        var activated = !(act === false || act === 0 || act === '0' || act === 'false');
        var prof = normalizeProfile((device && device.profile) || res.profile || (res.kind ? res : null), device);
        /* Активация не зависит от плейлиста: пустая карточка после Telegram
           всё равно должна сразу показать на ТВ зелёное «ОК». */
        if (!prof) return { state: 'empty', known: !!device, activated: activated, update: res.update || null };
        return { state: 'ok', known: !!device, profile: prof, activated: activated, update: res.update || null };
    }

    function adoptProfile(p) {
        state.profile = p;
        migrateFavs(profileId(p));
        U.storageSet('profile', p);
        state.provider = API.create(p);
        UI.setProfileName(profileLabel(p));
    }

    /* Избранное хранится с ключом профиля. Если провайдер сменил ссылку
       или настройки, ключ меняется — переносим старые записи на новый. */
    function migrateFavs(pid) {
        if (!pid) return;
        var keys = Object.keys(state.favs);
        var changed = false;
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            var pos = k.indexOf('|any|');
            if (pos < 0) continue;
            var want = pid + k.substr(pos);
            if (k === want) continue;
            state.favs[want] = state.favs[k];
            delete state.favs[k];
            changed = true;
        }
        if (changed) U.storageSet('favs', state.favs);
    }

    /* ---------------- портал по MAC ---------------- */

    function configUrl() {
        var base = String(window.ANDROZON.portal || '').replace(/\/+$/, '');
        var q = [];
        if (state.address.mac) q.push('mac=' + encodeURIComponent(state.address.mac));
        if (state.address.id) q.push('id=' + encodeURIComponent(state.address.id));
        if (!q.length) q.push('mac=' + encodeURIComponent(addressId()));
        q.push('v=' + encodeURIComponent(window.ANDROZON.version));
        return base + '/api.php?' + q.join('&');
    }

    function fetchConfig() {
        return ensureAddress().then(function () {
            /* Успешный 15-секундный опрос не засоряет кольцевой журнал;
               ошибки request всё равно записывает. */
            return U.request(configUrl(), { type: 'json', timeout: 15000, quiet: true });
        });
    }

    function startPolling() {
        stopPolling();
        var active = !!(state.provider && state.status === 'ok');
        state.nextCheck = Date.now() + (active ? 15000 : 1000);
        state.pollTimer = setInterval(function () {
            var screen = UI.state.screen;
            var wait = screen === 'wait';
            var blocked = screen === 'blocked';
            var paused = UI.isPauseOpen ? UI.isPauseOpen() : false;
            var now = Date.now();
            if (now < state.nextCheck) {
                if (wait) {
                    UI.setWaitRetry(T('wait.retry', { n: Math.max(1, Math.ceil((state.nextCheck - now) / 1000)) }));
                }
                return;
            }
            /* Портал обещает синхронизацию примерно за 20 секунд: активный
               телевизор тоже опрашиваем каждые 15 секунд, а не раз в 45. */
            state.nextCheck = now + (wait || blocked || paused ? 10000 : 15000);
            checkConfig(false);
        }, 1000);
    }

    function stopPolling() {
        if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    }

    function checkConfig(manual) {
        if (manual && !state.address.mac) {
            tryMac().then(function (m) {
                if (m) {
                    state.address.mac = m;
                    applyAddress(state.address);
                }
                runCheck(manual);
            }, function () { runCheck(manual); });
            return;
        }
        runCheck(manual);
    }

    function blockDevice(kind) {
        state.status = 'disabled';
        state.checking = false;
        if (window.Player.isActive() || state.now) stopPlayer();
        if (state.provider || state.profile) {
            state.provider = null;
            state.profile = null;
            resetData();
        }
        U.storageDel('profile');
        UI.loadingStop();
        UI.showBlocked(kind === 'deleted' ? 'deleted' : 'paused', addressId());
        state.nextCheck = Date.now() + 10000;
    }

    /* Портал очистил настройки устройства: гасим источник и все списки,
       возвращаемся к экрану активации. Лицензия на портале не тронута. */
    function clearSource() {
        if (window.Player.isActive() || (UI.state && UI.state.playerOpen)) stopPlayer();
        state.provider = null;
        state.profile = null;
        resetData();
        U.storageDel('profile');
        state.status = 'waiting';
        UI.showWait();
        UI.setWaitStatus('wait.notFound');
        state.nextCheck = Date.now() + 10000;
    }

    /* Пауза провайдера: останавливаем эфир и показываем экран старта
       с сообщением провайдера. После снятия паузы канал включится сам. */
    function pauseDevice() {
        state.status = 'disabled';
        state.checking = false;
        if (UI.isPauseOpen && UI.isPauseOpen()) {
            state.nextCheck = Date.now() + 10000;
            return;
        }
        if (window.Player.isActive() || (UI.state && UI.state.playerOpen)) stopPlayer();
        UI.showPause(addressId());
        state.nextCheck = Date.now() + 10000;
    }

    function runCheck(manual) {
        if (state.checking) return;
        state.checking = true;
        var wait = UI.state.screen === 'wait';
        var paused = UI.isPauseOpen && UI.isPauseOpen();
        var blocked = UI.isBlocked && UI.isBlocked();
        var activation = wait && !paused && !blocked;
        if (activation) {
            UI.setWaitStatus('wait.checking');
            UI.setWaitRetry('');
        }

        fetchConfig().then(function (res) {
            state.checking = false;
            if (res && res.update) {
                var isAndr = window.ANDROZON && window.ANDROZON.platform === 'android';
                if (!isAndr || res.update.platform === 'android' ||
                    /\.apk(\?|$)/i.test(String(res.update.url || ''))) {
                    noteUpdate(res.update);
                }
            }
            if (res && res.ok === false && String(res.error || '') === 'not_found') {
                if (state.provider || U.storageGet('profile', null)) { blockDevice('deleted'); return; }
                state.status = 'waiting';
                if (activation) UI.setWaitStatus('wait.notFound');
                else if (manual && !wait) UI.toast(T('wait.notFound'), true);
                return;
            }
            var parsed = parseDevice(res);
            if (parsed.known && parsed.activated !== undefined) {
                state.activated = parsed.activated;
                if (UI.paintActivation) UI.paintActivation();
                if (U.log && state.loggedActivation !== parsed.activated) {
                    state.loggedActivation = parsed.activated;
                    U.log('I', 'config', 'activation=' + (parsed.activated ? 'yes' : 'no'));
                }
            }
            if (parsed.state === 'ok') {
                state.activated = parsed.activated;
                adoptPortalMac(parsed.profile.deviceMac);
                if (manual && state.provider) UI.toast(T('toast.settingsUpdated'));
                applyFromConfig(parsed.profile);
                return;
            }
            if (parsed.state === 'disabled') {
                if (state.provider) pauseDevice();
                else blockDevice('paused');
                return;
            }
            if (parsed.state === 'empty' && parsed.known &&
                (state.provider || U.storageGet('profile', null))) {
                /* Портал очистил плейлисты (кнопка «удалить»): убираем
                   источник и все списки, возвращаемся к экрану активации. */
                clearSource();
                return;
            }
            if (state.provider) return;
            state.status = 'waiting';
            if (activation) UI.setWaitStatus('wait.notFound');
            else if (manual && !wait) UI.toast(T('wait.notFound'), true);
        }, function () {
            state.checking = false;
            if (!state.provider) state.status = 'error';
            if (activation) UI.setWaitStatus('wait.offline', true);
            else if (manual && !wait) UI.toast(T('wait.offline'), true);
        });
    }

    function applyFromConfig(prof) {
        if (UI.isPauseOpen && UI.isPauseOpen()) UI.hidePause();
        var changed = profileKey(prof) !== profileKey(state.profile);
        if (changed) {
            var oldProvider = providerIdentity(state.profile);
            var newProvider = providerIdentity(prof);
            if (state.profile && oldProvider !== newProvider) {
                /* IDs are provider-local and often collide. Keeping snapshots
                   from the previous source shows foreign films/channels that
                   can no longer play, so a provider switch starts clean. */
                state.favs = {};
                U.storageSet('favs', {});
                if (U.log) U.log('I', 'config', 'favorites cleared · provider changed');
            }
            if (U.log) U.log('I', 'config', 'profile changed · ' + (prof.kind || 'unknown'));
            vodSeenReset();
            archMapReset();
            /* Настройки изменились на клиентском портале во время просмотра.
               Простая подмена provider оставляла AVPlay со старым потоком и
               телевизор зависал. Сначала сохраняем новый профиль, затем делаем
               полный контролируемый перезапуск приложения. */
            if (state.profile && state.provider) {
                adoptPortalMac(prof.deviceMac);
                adoptProfile(prof);
                state.applying = false;
                restart();
                return;
            }
        }
        /* Данные уже загружены по этому профилю — опрос портала не должен
           перезагружать плейлист каждые 20 секунд. */
        if (!changed && state.status === 'ok') {
            if (UI.paintActivation) UI.paintActivation();
            if (UI.state.screen === 'wait') enterBrowse();
            return;
        }
        if (state.applying) return;
        state.applying = true;
        adoptProfile(prof);
        resetData();
        state.status = 'waiting';

        var browsing = UI.state.screen === 'browse' || UI.state.screen === 'settings';
        var tab = UI.state.tab || 'live';
        UI.loading(T('boot.connecting'));

        ensureTab(browsing ? tab : 'live').then(function () {
            state.applying = false;
            state.status = 'ok';
            state.loadedAt = Date.now();
            if (browsing) {
                UI.loadingStop();
                UI.reload();
                if (UI.state.screen === 'settings') UI.applyLang();
            } else {
                /* Первый запуск или новый профиль на заставке: держим экран
                   загрузки, пока придут программа передач, иконки и медиатека,
                   чтобы каналы не появлялись «голыми». */
                warmStart().then(function () {
                    bootReady(function () {
                        UI.loadingStop();
                        UI.bootFinish(function () { enterBrowse(); });
                    });
                });
            }
        }, function () {
            state.applying = false;
            state.status = 'error';
            UI.loadingStop();
            if (browsing) {
                UI.toast(T('wait.sourceError'), true);
            } else {
                bootReady(function () {
                    UI.bootFinish(function () {
                        UI.showWait();
                        UI.setWaitStatus('wait.sourceError', true);
                    });
                });
            }
        });
    }

    function enterBrowse() {
        state.booting = false;
        UI.setWaitRetry('');
        UI.showBrowse();
        UI.setTab('live');
        autoStartChannel();
        /* Эфир уже играет: обновляем только EPG. Видеотека остаётся полностью
           спящей до явного открытия вкладки Фильмы или Сериалы. */
        warmEpgData();
    }

    /* После заставки включаем последний просмотренный канал, а если его
       ещё не было — первый в списке. */
    function autoStartChannel() {
        var list = items('live') || [];
        if (!list.length) return;
        var saved = U.storageGet('lastLive', null) || {};
        var start = 0;
        var i;
        if (saved.id !== undefined && saved.id !== null && saved.id !== '') {
            for (i = 0; i < list.length; i++) {
                if (String(list[i].id) === String(saved.id)) { start = i; break; }
            }
        }
        if (!start && saved.name) {
            for (i = 0; i < list.length; i++) {
                if (String(list[i].name) === String(saved.name)) { start = i; break; }
            }
        }

        /* Канал стартует сразу после заставки, как и раньше: без сторожевых
           таймеров и автопереключений — лишние переподключения провайдер
           считает вторым устройством. */
        playLive(list[start], list);
    }

    /* Заставка держится только на минимальную длительность и загрузку
       каналов: ждать программу и каталоги перед включением эфира нельзя,
       телевизор и без этого показывает картинку. */
    var BOOT_MIN = 6600;
    /* Каналы, логотипы и актуальная программа загружаются на заставке.
       Через одну минуту запуск продолжается даже без EPG. */
    var BOOT_MAX = 60000;

    function bootReady(cb) {
        var elapsed = UI.bootElapsed ? UI.bootElapsed() : 0;
        if (!elapsed) { setTimeout(cb, 0); return; }
        setTimeout(function finishWhenWarm() {
            var nowElapsed = UI.bootElapsed ? UI.bootElapsed() : BOOT_MAX;
            if (state.epgNowPending && nowElapsed < BOOT_MAX) {
                setTimeout(finishWhenWarm, Math.min(250, BOOT_MAX - nowElapsed));
                return;
            }
            cb();
        }, Math.max(0, BOOT_MIN - elapsed));
    }

    /* Прогреваем программу и логотипы первых каналов ещё на заставке:
       обязательно дожидаемся MAC/ID устройства, чтобы запрос ушёл через
       серверный прокси epg.php с накопленной историей, а не упёрся в
       урезанный 1–2-дневный XMLTV провайдера. */
    var epgWarmP = null;
    function epgNowStorageKey() {
        return 'epgNow.' + U.hash(state.profile ? profileId(state.profile) : 'none');
    }

    function applyEpgNow(data, liveItems) {
        if (!data || !data.channels) return false;
        if (data.updated && Date.now() - Number(data.updated) * 1000 > 14 * 86400000) return false;
        var changed = false, applied = 0, byId = {};
        for (var dk in data.channels) if (Object.prototype.hasOwnProperty.call(data.channels, dk)) {
            var dr = data.channels[dk], did = String(dr && dr.channel || '');
            if (did && !byId[did]) byId[did] = dr;
        }
        for (var i = 0; i < liveItems.length; i++) {
            var ch = liveItems[i];
            /* После асинхронного объединения провайдеров объект канала может
               быть пересоздан. Точный tvg-id остаётся стабильным. */
            var row = data.channels[U.hash(channelKey(ch))] || byId[String(ch.epgId || '')];
            if (!row || !row.programmes || !row.programmes.length) continue;
            var list = [];
            for (var j = 0; j < row.programmes.length; j++) {
                var p = row.programmes[j];
                var startMs = Number(p.start || 0) * 1000;
                var stopMs = Number(p.stop || 0) * 1000;
                /* Вчерашний локальный snapshot остаётся аварийным кэшем, но
                   завершившиеся передачи никогда не выдаём как актуальные. */
                if (!stopMs || stopMs <= Date.now()) continue;
                list.push({ start: startMs, stop: stopMs,
                    title: String(p.title || ''), desc: '' });
            }
            if (!list.length) continue;
            state.epgCache[channelKey(ch)] = { at: Date.now(), list: list };
            /* Храним now/next и на самом объекте: UI использует его даже если
               составной ключ изменился после асинхронного объединения списков. */
            ch.compactEpg = list;
            ch.compactEpgAt = Date.now();
            var stableId = String(ch.epgId || row.channel || '');
            if (stableId) state.epgNowById[stableId] = { at: Date.now(), list: list };
            if (!ch.icon && row.icon) ch.icon = row.icon;
            changed = true;
            applied++;
        }
        if (U.log && applied) U.log('I', 'epg', 'compact applied=' + applied + '/' + liveItems.length);
        if (changed && window.UI) {
            if (UI.refreshLogos) UI.refreshLogos();
            if (UI.refresh) UI.refresh();
        }
        return changed;
    }

    function refreshEpgNow(liveItems) {
        if (state.epgNowPending) return state.epgNowPending;
        var base = String(window.ANDROZON.portal || '').replace(/\/+$/, '');
        if (!base || !liveItems.length) return Promise.resolve(false);

        /* Каждый M3U сохраняет собственный источник. Запрашиваем группы
           последовательно: Sharavoz и обычные листы никогда не попадают в
           один SQLite guide, а старый Tizen не получает сетевой шторм. */
        var groups = {}, order = [], sharavoz = {};
        for (var i = 0; i < liveItems.length; i++) {
            var ch = liveItems[i];
            var source = String(ch.sourceUrl || '');
            /* Один playlist source обновляем только один раз за сеанс. Если
               Media24 догрузился позже, Sharavoz повторно не запрашивается. */
            if (state.epgNowSources[source]) continue;
            if (/link-pile\.ch\/iptv\/p\//i.test(source)) {
                if (!sharavoz[source]) sharavoz[source] = [];
                sharavoz[source].push(ch);
                continue;
            }
            if (!groups[source]) { groups[source] = []; order.push(source); }
            groups[source].push(ch);
        }
        /* Большие листы (2000–3000 каналов) режем на стабильные пакеты.
           Каждый пакет получает отдельный маленький snapshot и cron recipe. */
        var batches = [], groupIds = {};
        for (var oi = 0; oi < order.length; oi++) {
            state.epgNowSources[order[oi]] = true;
            var grouped = groups[order[oi]], allSeen = {}, allIds = [];
            for (var gi = 0; gi < grouped.length; gi++) {
                var gc = [grouped[gi].epgId, grouped[gi].streamId];
                for (var gx = 0; gx < gc.length; gx++) {
                    var gv = String(gc[gx] || '');
                    if (gv && /^[A-Za-z0-9_.:-]{1,64}$/.test(gv) && !allSeen[gv]) {
                        allSeen[gv] = true; allIds.push(gv);
                    }
                }
            }
            groupIds[order[oi]] = allIds.join(',');
            for (var at = 0; at < grouped.length; at += 400) {
                batches.push({ source: order[oi], items: grouped.slice(at, at + 400) });
            }
        }
        /* Cold server miss не стирает последний рабочий локальный EPG. */
        var previous = U.storageGet(epgNowStorageKey(), null);
        var merged = { ok: true, updated: previous && previous.updated || Math.floor(Date.now() / 1000), channels: {} };
        if (previous && previous.channels) {
            for (var oldKey in previous.channels) if (Object.prototype.hasOwnProperty.call(previous.channels, oldKey)) {
                merged.channels[oldKey] = previous.channels[oldKey];
            }
        }
        var pos = 0;
        function loadSharavoz() {
            /* Один стартовый запрос на весь список: URL гида берётся из M3U,
               сервер возвращает только актуальное окно. Никаких cron,
               snapshots и запросов по 15 строк после открытия интерфейса. */
            var sources = Object.keys(sharavoz), si = 0;
            function bootstrap() {
                if (si >= sources.length) return Promise.resolve();
                var src = sources[si++], list = sharavoz[src];
                state.epgNowSources[src] = true;
                return prefetchSharavozStartup(list).then(bootstrap, bootstrap);
            }
            return bootstrap();
            /* Старый static endpoint оставлен недостижимым для старых сборок. */
            var sourcesOld = Object.keys(sharavoz), oldSi = 0;
            function one() {
                if (si >= sources.length) return Promise.resolve();
                var src = sources[si++], list = sharavoz[src];
                state.epgNowSources[src] = true;
                var body = U.encodeParams({ mac: state.address.mac || '', id: state.address.id || '', source: src });
                return U.request(base + '/epg-now.php', {
                    method: 'POST', type: 'json', timeout: 15000,
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body
                }).then(function (data) {
                    var matched = 0;
                    if (data && data.ok && data.channels) {
                        for (var x = 0; x < list.length; x++) {
                            var item = list[x], schedule = data.channels[String(item.epgId || '')];
                            if (!schedule || !schedule.length) continue;
                            merged.channels[U.hash(channelKey(item))] = {
                                channel: String(item.epgId || ''), icon: '', programmes: schedule
                            };
                            matched++;
                        }
                        applyEpgNow({ updated: data.updated, channels: merged.channels },
                            (state.data.live && state.data.live.items) || liveItems);
                    }
                    if (U.log) U.log('I', 'epg', 'Sharavoz static · matched=' + matched + '/' + list.length);
                }, function (err) {
                    if (U.log) U.log('E', 'epg', 'Sharavoz static failed · ' +
                        String(err && err.message || err || 'error'));
                }).then(one);
            }
            return one();
        }
        function next() {
            if (pos >= batches.length) return Promise.resolve(merged);
            var batch = batches[pos++], source = batch.source, items = batch.items;
            var rows = [], ids = [], seen = {};
            for (var n = 0; n < items.length; n++) {
                /* item.id вида p0-i123 — внутренний индекс приложения, не
                   tvg-id. В XMLTV его нет, поэтому не отправляем на сервер. */
                var item = items[n], cids = [item.epgId, item.streamId], clean = [];
                for (var j = 0; j < cids.length; j++) {
                    var id = String(cids[j] || '');
                    if (!id || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) continue;
                    clean.push(id);
                    if (!seen[id]) { seen[id] = true; ids.push(id); }
                }
                rows.push({ key: U.hash(channelKey(item)), name: String(item.name || '').substring(0, 120), ids: clean });
            }
            var body = U.encodeParams({ mode: 'now', mac: state.address.mac || '', id: state.address.id || '',
                source: source, ids: groupIds[source] || ids.join(','), channels: JSON.stringify(rows) });
            return U.request(base + '/epg.php', {
                method: 'POST', type: 'json', timeout: 180000,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body
            }).then(function (data) {
                if (data && data.ok && data.channels) {
                    var matched = 0;
                    for (var key in data.channels) if (Object.prototype.hasOwnProperty.call(data.channels, key)) {
                        merged.channels[key] = data.channels[key];
                        matched++;
                    }
                    /* Первый пакет сразу красит видимые каналы; не ждём все
                       4–7 источников перед отображением текущей передачи. */
                    applyEpgNow({ updated: data.updated || Math.floor(Date.now() / 1000),
                        channels: data.channels }, (state.data.live && state.data.live.items) || liveItems);
                    if (U.log) U.log('I', 'epg', 'compact batch ' + pos + '/' + batches.length +
                        ' · channels=' + items.length + ' · matched=' + matched +
                        ' · ' + String(data.storage || 'live'));
                    if (data.updated) merged.updated = Math.max(merged.updated, Number(data.updated));
                }
            }, function (err) {
                if (U.log) U.log('E', 'epg', 'compact batch ' + pos + '/' + batches.length +
                    ' failed · ' + String(err && err.message || err || 'error'));
            }).then(next);
        }
        state.epgNowPending = loadSharavoz().then(next).then(function (data) {
            state.epgNowPending = null;
            state.epgNowReady = true;
            U.storageSet(epgNowStorageKey(), data);
            return applyEpgNow(data, (state.data.live && state.data.live.items) || liveItems);
        }, function () {
            state.epgNowPending = null;
            state.epgNowReady = true;
            return false;
        });
        return state.epgNowPending;
    }

    /* Smart-IPTV-путь: один compact multi-запрос на все tvg-id каждого
       родного url-tvg. XMLTV скачивает и индексирует постоянный VPS worker;
       телевизор никогда не получает большой XML-файл. */
    function epgServiceUrl() {
        return String(window.ANDROZON.epgApi || '').replace(/\/+$/, '');
    }

    function epgServiceCacheKey(guide) {
        /* v2 invalidates snapshots created while the worker erased XML child text. */
        return 'epgService2.' + U.hash(String(guide || ''));
    }

    function applyServiceRows(list, rows, logos) {
        rows = rows || {};
        logos = logos || {};
        var matched = 0, now = Date.now();
        for (var i = 0; i < list.length; i++) {
            var ch = list[i], resultKey = U.hash(channelKey(ch));
            var raw = rows[resultKey] || rows[String(ch.epgId || '')];
            if (!ch.icon && logos[resultKey]) ch.icon = logos[resultKey];
            if (!raw || !raw.length) continue;
            var schedule = [];
            for (var p = 0; p < raw.length; p++) {
                var start = Number(raw[p].start || 0) * 1000;
                var stop = Number(raw[p].stop || 0) * 1000;
                if (!stop || stop <= now) continue;
                schedule.push({ start: start, stop: stop,
                    title: String(raw[p].title || ''), desc: String(raw[p].subtitle || '') });
            }
            if (!schedule.length) continue;
            state.epgCache[channelKey(ch)] = { at: now, list: schedule };
            ch.compactEpg = schedule;
            ch.compactEpgAt = now;
            if (ch.epgId) state.epgNowById[String(ch.epgId)] = { at: now, list: schedule };
            matched++;
        }
        return matched;
    }

    function loadNativeM3uEpg(liveItems) {
        var api = epgServiceUrl();
        if (!api) return Promise.resolve();
        var groups = {}, order = [];
        for (var i = 0; i < liveItems.length; i++) {
            var ch = liveItems[i], url = String(ch && ch.epgUrl || '');
            if (!url) continue;
            if (!groups[url]) { groups[url] = []; order.push(url); }
            groups[url].push(ch);
        }
        var jobs = [];
        for (var g = 0; g < order.length; g++) {
            (function (guide, list) {
                var saved = U.storageGet(epgServiceCacheKey(guide), null);
                if (saved && saved.channels) applyServiceRows(list, saved.channels, saved.logos);
                var ids = [];
                for (var n = 0; n < list.length; n++) ids.push({
                    key: U.hash(channelKey(list[n])), id: String(list[n].epgId || ''),
                    name: String(list[n].name || '')
                });
                function requestMulti(warmAttempt, networkAttempt) {
                    /* Большой EPG-файл при холодном старте на сервере качается и
                       индексируется целиком прямо внутри первого /v1/multi. */
                    var timeout = list.length > 1500 ? 60000 : 30000;
                    return U.request(api + '/v1/multi', {
                        method: 'POST', type: 'json', timeout: timeout,
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ guide: guide, channels: ids })
                    }).then(function (data) {
                        if (data && !data.ready && warmAttempt < 10) {
                            return new Promise(function (resolve) { setTimeout(resolve, 1000); })
                                .then(function () { return requestMulti(warmAttempt + 1, networkAttempt); });
                        }
                        var matched = applyServiceRows(list, data && data.channels, data && data.logos);
                        if (data && data.ready && data.channels) {
                            U.storageSet(epgServiceCacheKey(guide), {
                                updated: Number(data.updated || 0), channels: data.channels,
                                logos: data.logos || {}
                            });
                        }
                        if (data && data.ready) state.epgRefreshAt = Date.now();
                        var fallbackCount = data && data.fallbacks ? Object.keys(data.fallbacks).length : 0;
                        if (U.log) U.log('I', 'epg', 'API multi · matched=' + matched + '/' + list.length +
                            ' · fallback=' + fallbackCount + ' · ' + String(data && data.status || 'error'));
                    }).catch(function (err) {
                        if (networkAttempt >= 3) throw err;
                        var delays = [2500, 8000, 20000];
                        if (U.log) U.log('I', 'epg', 'API multi retry ' + (networkAttempt + 1) + '/3');
                        return new Promise(function (resolve) {
                            setTimeout(resolve, delays[networkAttempt] || 20000);
                        }).then(function () { return requestMulti(warmAttempt, networkAttempt + 1); });
                    });
                }
                jobs.push(requestMulti(0, 0).catch(function (err) {
                    if (U.log) U.log('E', 'epg', 'API multi failed · ' + String(err && err.message || err));
                }));
            })(order[g], groups[order[g]]);
        }
        return Promise.all(jobs);
    }

    function refreshEpgIfStale(force) {
        var now = Date.now();
        /* Channel zapping must not create a request storm. It only repairs a
           suspended/woken TV when the last successful EPG is genuinely old. */
        if (!force && state.epgRefreshAt && now - state.epgRefreshAt < 10 * 60000) return;
        if (state.epgRefreshTryAt && now - state.epgRefreshTryAt < 90 * 1000) return;
        var live = (state.data.live && state.data.live.items) || [];
        if (!live.length || epgWarmP) return;
        state.epgRefreshTryAt = now;
        warmEpgData();
    }

    function scheduleEpgRefresh() {
        if (state.epgRefreshTimer) clearTimeout(state.epgRefreshTimer);
        state.epgRefreshTimer = setTimeout(function refreshCurrentEpg() {
            state.epgRefreshTimer = null;
            refreshEpgIfStale(true);
            scheduleEpgRefresh();
        }, 10 * 60000);
    }

    function warmEpgData() {
        if (epgWarmP) return epgWarmP;
        var liveItems = (state.data.live && state.data.live.items) || [];
        if (!liveItems.length) return Promise.resolve();
        /* Логотипы уже пришли из tvg-logo родного M3U. Никакие старые
           portal/snapshot данные не применяем, чтобы источники не смешивались. */
        preloadLogos(liveItems.slice(0, 20));
        state.epgNowReady = true;
        epgWarmP = loadNativeM3uEpg(liveItems).catch(function () {
        }).then(function () {
            epgWarmP = null;
            scheduleEpgRefresh();
        });
        return epgWarmP;
    }

    /* На старте работает только телевидение. Категории, фильмы, сериалы и
       постеры не запрашиваются, пока пользователь не откроет видеотеку. */
    var warmStartP = null;
    function warmStart() {
        if (warmStartP) return warmStartP;
        warmStartP = warmEpgData().catch(function () {}).then(function () {
            warmStartP = null;
        });
        return warmStartP;
    }

    function currentLiveChannel() {
        if (!state.now || !state.now.live || !state.liveCtx) return null;
        var list = items('live') || [];
        for (var i = 0; i < list.length; i++) {
            if (String(list[i].id) === String(state.liveCtx.id)) return list[i];
        }
        return null;
    }

    function preloadLogos(items) {
        for (var i = 0; i < items.length; i++) {
            var src = items[i] && items[i].icon;
            if (!src) continue;
            try { var img = new Image(); img.src = src; } catch (e) {}
        }
    }

    function start() {
        if (U.log) U.log('I', 'app', 'start v' + window.ANDROZON.version);
        var cached = normalizeProfile(U.storageGet('profile', null), null);
        state.booting = true;
        UI.boot();
        bootUpdateInfo();
        beginUpdateCheck();
        if (cached && validProfile(cached)) {
            cached.portal = window.ANDROZON.portal;
            adoptPortalMac(cached.deviceMac);
            adoptProfile(cached);
            state.status = 'waiting';
            ensureTab('live').then(function () {
                state.status = 'ok';
                state.loadedAt = Date.now();
                /* Локальный кэш EPG читается синхронно, но если его ещё нет,
                   держим полосу загрузки до прихода программы передач. */
                warmStart().then(function () {
                    bootReady(function () {
                        UI.bootFinish(function () {
                            enterBrowse();
                            startPolling();
                        });
                    });
                });
            }, function () {
                state.status = 'error';
                bootReady(function () {
                    UI.bootFinish(function () {
                        UI.showWait();
                        UI.setWaitStatus('wait.sourceError', true);
                        startPolling();
                    });
                });
            });
            return;
        }
        startPolling();
        bootReady(function () {
            if (state.provider) return;
            UI.bootFinish(function () {
                UI.showWait();
                UI.setWaitStatus('wait.waiting');
            });
        });
    }

    /* ---------------- данные ---------------- */

    function norm(res) {
        return {
            loaded: true,
            lazy: !!(res && res.lazy),
            cats: (res && res.cats) || [],
            items: (res && res.items) || [],
            epgUrl: (res && res.epgUrl) || ''
        };
    }

    function scheduleLiveEpg(provider) {
        if (!provider || provider.kind !== 'm3u' || !provider.discoverEpg || state.epgDiscovery) return;
        var lists = playlistList(state.profile);
        if (!lists.length || xmltvUrlFor(null)) return;
        var p = provider.discoverEpg(lists[0].url);
        state.epgDiscovery = p;
        p.then(function (url) {
            if (state.epgDiscovery === p) state.epgDiscovery = null;
            if (state.provider !== provider || !url || !state.data.live || state.data.live.epgUrl) return;
            state.data.live.epgUrl = url;
            loadGuideLogos();
        });
    }

    /* Каталог видеотеки живёт в памяти источника. Телевизор может не
       перезапускаться днями, поэтому по открытию вкладки старые данные
       выбрасываем — так новые фильмы провайдера появляются без перезапуска.
       Компактный API-кэш делает повтор дешёвым; 10 минут гарантируют, что
       ежедневное обновление около 07:00 быстро появится без перезапуска. */
    var VOD_TTL_MS = 10 * 60000;

    function dropVod(tab) {
        state.data[tab] = null;
        state.libAt[tab] = 0;
        delete state.pending[tab];
        delete state.scan[tab];
        var keys = Object.keys(state.catState);
        for (var i = 0; i < keys.length; i++) {
            if (keys[i].indexOf(tab + '|') === 0) delete state.catState[keys[i]];
        }
        /* Сбрасываем кэш только этой вкладки у текущего провайдера,
           не пересоздавая state.provider целиком (иначе сбивался другой раздел). */
        if (state.provider) {
            var m24 = state.provider.media24 || state.provider;
            if (m24) {
                if (m24.cats && m24.cats[tab] !== undefined) m24.cats[tab] = null;
                if (m24.catsP) delete m24.catsP[tab];
                if (m24.allCache) delete m24.allCache[tab];
                if (m24.allP) delete m24.allP[tab];
                if (m24.allBad && typeof m24.allBad === 'object') delete m24.allBad[tab];
                if (m24.catCache) {
                    var ck = Object.keys(m24.catCache);
                    for (var c = 0; c < ck.length; c++) {
                        if (ck[c].indexOf(tab + '|') === 0) delete m24.catCache[ck[c]];
                    }
                }
                if (m24.catP) {
                    var cp = Object.keys(m24.catP);
                    for (var p = 0; p < cp.length; p++) {
                        if (cp[p].indexOf(tab + '|') === 0) delete m24.catP[cp[p]];
                    }
                }
                if (m24.catalogP !== undefined) m24.catalogP = null;
            }
            if (state.provider.vodP !== undefined) state.provider.vodP = null;
        }
    }

    function ensureTab(tab) {
        if (!state.provider) return Promise.reject(new Error(T('err.source')));
        var d = state.data[tab];
        if (tab !== 'live' && d && d.loaded && state.libAt[tab] &&
            Date.now() - state.libAt[tab] > VOD_TTL_MS) {
            dropVod(tab);
            d = null;
        }
        if (d && d.loaded) return Promise.resolve(d);
        if (state.pending[tab]) return state.pending[tab];

        var provider = state.provider;
        var gen = state.vodGen || 0;
        var p;
        if (tab === 'live') {
            p = provider.loadLive(function (res) {
                if (state.provider !== provider || (state.vodGen || 0) !== gen) return;
                var previous = state.data.live;
                var next = norm(res);
                if (!next.epgUrl && previous) next.epgUrl = previous.epgUrl || '';
                applyArchMap(next.items);
                state.data.live = next;
                if (state.now && state.now.live && state.liveCtx) state.liveCtx.list = next.items;
                if (window.UI && UI.refreshLive) UI.refreshLive();
            });
        } else if (tab === 'movies') p = provider.loadVod();
        else p = provider.loadSeries();

        var pending = p.then(function (res) {
            if (state.pending[tab] === pending) state.pending[tab] = null;
            var normalized = norm(res);
            if (state.provider !== provider || (state.vodGen || 0) !== gen) return normalized;
            state.data[tab] = normalized;
            if (tab !== 'live') state.libAt[tab] = Date.now();
            if (tab === 'live') applyArchMap(normalized.items);
            stampVod(tab, normalized.items);
            if (tab === 'live') {
                setTimeout(function () {
                    if (!state.booting && state.provider === provider) loadGuideLogos();
                }, 300);
                /* Compact snapshots обслуживают EPG; второй discovery/full
                   проход здесь создавал повторные запросы после загрузки M3U. */
            }
            return normalized;
        }, function (err) {
            if (state.pending[tab] === pending) state.pending[tab] = null;
            throw err;
        });
        state.pending[tab] = pending;
        return pending;
    }

    function isLoaded(tab) {
        return !!(state.data[tab] && state.data[tab].loaded);
    }

    function cats(tab) {
        var d = state.data[tab];
        return d ? d.cats : [];
    }

    function items(tab) {
        var d = state.data[tab];
        return d ? d.items : [];
    }

    /* ---------------- ленивые категории (Media24) ---------------- */

    var CAT_PAGE = 100;

    function isLazy(tab) {
        var d = state.data[tab];
        if (d) return !!d.lazy;
        return !!(state.provider && state.provider.hasLazyVod && state.provider.hasLazyVod());
    }

    function catState(tab, catId) {
        var k = tab + '|' + catId;
        if (!state.catState[k]) {
            state.catState[k] = { loaded: false, loading: false, offset: 0, total: 0, promise: null, error: false };
        }
        return state.catState[k];
    }

    function catReady(tab, catId) {
        return !!catState(tab, catId).loaded;
    }

    function mergeItems(tab, list) {
        var d = state.data[tab];
        if (!d || !list || !list.length) return;
        var seen = {};
        for (var i = 0; i < d.items.length; i++) seen[d.items[i].id] = 1;
        for (var j = 0; j < list.length; j++) {
            if (seen[list[j].id]) continue;
            seen[list[j].id] = 1;
            d.items.push(list[j]);
        }
        stampVod(tab, list);
    }

    /* Локальный учёт «новинок»: провайдерские даты добавления бывают
       битыми или отсутствуют. Первый заход за раздел фиксирует базовый
       состав; всё, что появится позже, получает firstSeen и значок NEW.
       Профиль сменился — учёт начинается заново. */
    var VOD_SEEN_SCHEMA = 2;
    var vodSeenMap = null;
    function vodSeen() {
        if (vodSeenMap) return vodSeenMap;
        var m = U.storageGet('vodSeen', null);
        /* Схема v2 очищает старый частичный кэш ленивых версий (<=1.5.38)
           и массовые ложные отметки firstSeen при переходе на полный каталог. */
        if (!m || typeof m !== 'object' || m.v !== VOD_SEEN_SCHEMA) {
            m = { v: VOD_SEEN_SCHEMA, base: {}, rows: {} };
            U.storageSet('vodSeen', m);
        }
        if (!m.base || typeof m.base !== 'object') m.base = {};
        if (!m.rows || typeof m.rows !== 'object') m.rows = {};
        vodSeenMap = m;
        return m;
    }
    function vodSeenReset() {
        vodSeenMap = null;
        U.storageDel('vodSeen');
    }
    var vodSeenSaveTimer = null;
    function vodSeenSave() {
        if (vodSeenSaveTimer) return;
        vodSeenSaveTimer = setTimeout(function () {
            vodSeenSaveTimer = null;
            if (vodSeenMap) U.storageSet('vodSeen', vodSeenMap);
        }, 3000);
    }
    /* Первые GRACE_MS после первого захода каталог докачивается страницами:
       всё увиденное в это окно — базовый состав, а не новинки. */
    var VOD_SEEN_GRACE_MS = 30 * 60 * 1000;
    function stampVod(tab, list) {
        if ((tab !== 'movies' && tab !== 'series') || !list || !list.length) return;
        /* Каталог с выделенного сервера epg.androzon.de/v1/vod уже содержит
           централизованные метки ежедневных поступлений (_androzon_fresh /
           _androzon_changed) и авторитетный порядок providerOrder. Локальный
           firstSeen здесь всегда 0, чтобы старый каталог при первом открытии
           или обновлении не помечался весь значком NEW и не всплывал наверх. */
        var serverTracked = false;
        for (var s = 0; s < list.length; s++) {
            var po = list[s] && Number(list[s].providerOrder);
            if (isFinite(po) && po < 999999999) { serverTracked = true; break; }
        }
        if (serverTracked) {
            vodSeen();
            for (var j = 0; j < list.length; j++) {
                if (list[j]) list[j].firstSeen = 0;
            }
            return;
        }
        var map = vodSeen();
        var base = map.base[tab] || 0;
        var now = Date.now();
        var inGrace;
        if (!base) {
            base = now;
            map.base[tab] = base;
            inGrace = true;
        } else {
            inGrace = now - base <= VOD_SEEN_GRACE_MS;
        }
        if (!inGrace && list.length >= 200) {
            var unseen = 0;
            for (var u = 0; u < list.length; u++) {
                var uit = list[u];
                if (!uit || uit.id === undefined || uit.id === null) continue;
                if (map.rows[tab + '|' + uit.id] === undefined) unseen++;
            }
            if (unseen > 120 && unseen * 4 >= list.length) {
                map.base[tab] = now;
                inGrace = true;
            }
        }
        var changed = false;
        for (var i = 0; i < list.length; i++) {
            var it = list[i];
            if (!it || it.id === undefined || it.id === null) continue;
            var k = tab + '|' + it.id;
            var row = map.rows[k];
            if (row === undefined) {
                row = inGrace ? 0 : now;
                map.rows[k] = row;
                changed = true;
            }
            it.firstSeen = row || 0;
        }
        if (changed) vodSeenSave();
    }

    /* Результаты пробы архива (канал → дней) переживают перезапуск:
       точки появляются сразу, а не после новой проверки сервера. */
    var archMapCache = null;
    function archMap() {
        if (archMapCache) return archMapCache;
        var m = U.storageGet('archMap', null);
        if (!m || typeof m !== 'object') m = {};
        archMapCache = m;
        return m;
    }
    function archMapReset() {
        archMapCache = null;
        U.storageDel('archMap');
    }
    function archMapSave(channel) {
        if (!channel || channel.id === undefined || channel.id === null) return;
        var days = parseInt(channel.archive, 10);
        if (!(days > 0)) return;
        var map = archMap();
        var k = String(channel.id);
        if (map[k] !== days) {
            map[k] = days;
            U.storageSet('archMap', map);
        }
    }
    function applyArchMap(list) {
        if (!list || !list.length) return;
        var map = archMap();
        var hit = false;
        for (var k in map) {
            if (parseInt(map[k], 10) > 0) { hit = true; break; }
        }
        if (!hit) return;
        for (var i = 0; i < list.length; i++) {
            var ch = list[i];
            if (!ch || ch.catchupSource || ch.catchup || parseInt(ch.archive, 10) > 0) continue;
            var days = parseInt(map[String(ch.id)], 10);
            if (days > 0) {
                ch.archive = days;
                ch.catchup = ch.catchup || 'default';
            }
        }
    }

    function ensureCat(tab, catId) {
        if (!state.provider || !state.provider.loadCat) return Promise.resolve();
        var st = catState(tab, catId);
        if (st.loaded) return Promise.resolve();
        if (st.promise) return st.promise;
        var provider = state.provider;
        var gen = state.vodGen || 0;
        st.loading = true;
        st.promise = provider.loadCat(tab, catId, 0, CAT_PAGE).then(function (res) {
            st.loading = false;
            st.promise = null;
            if (state.provider !== provider || (state.vodGen || 0) !== gen) return res;
            st.loaded = true;
            st.error = false;
            st.offset = res.items.length;
            st.total = res.total || res.items.length;
            mergeItems(tab, res.items);
            return res;
        }, function (e) {
            st.loading = false;
            st.promise = null;
            if (state.provider !== provider || (state.vodGen || 0) !== gen) {
                return { items: [], total: 0 };
            }
            st.error = true;
            st.loaded = false;
            throw e;
        });
        return st.promise;
    }

    function canLoadMore(tab, catId) {
        if (!catId || !isLazy(tab)) return false;
        var st = catState(tab, catId);
        return !!(st.loaded && !st.error && !st.loading && st.offset < st.total);
    }

    function catTotal(tab, catId) {
        if (!catId || !isLazy(tab)) return 0;
        return catState(tab, catId).total || 0;
    }

    function loadMore(tab, catId) {
        var st = catState(tab, catId);
        if (st.loading) return st.promise || Promise.resolve({ items: [], total: st.total });
        if (!canLoadMore(tab, catId)) return Promise.resolve({ items: [], total: st.total });
        var d = state.data[tab];
        var before = d ? d.items.length : 0;
        var provider = state.provider;
        var gen = state.vodGen || 0;
        st.loading = true;
        st.promise = provider.loadCat(tab, catId, st.offset, CAT_PAGE).then(function (res) {
            st.loading = false;
            st.promise = null;
            if (state.provider !== provider || (state.vodGen || 0) !== gen) return res;
            st.offset += res.items.length;
            if (res.total > st.total) st.total = res.total;
            if (!res.items.length) st.total = st.offset;
            mergeItems(tab, res.items);
            /* сервер может игнорировать offset и отдавать ту же страницу —
               без этой проверки «дальше» крутилось бы бесконечно */
            if (d && res.items.length && d.items.length === before) st.total = st.offset;
            return res;
        }, function (e) {
            st.loading = false;
            st.promise = null;
            throw e;
        });
        return st.promise;
    }

    /* Поиск по фильмам и сериалам текущей вкладки. Отвечаем сразу по уже
       загруженным позициям, а каталог докачивается в фоне — иначе на большом
       каталоге поиск ждал бы сотни запросов и выглядел сломанным. */
    function searchVod(query, tab) {
        var q = normSearch(query);
        if (!q) return Promise.resolve([]);
        var words = q.split(' ');
        var tabs = (tab === 'movies' || tab === 'series') ? [tab] : ['movies', 'series'];
        return Promise.all(tabs.map(function (t) {
            return ensureTab(t).catch(function () { return null; });
        })).then(function () {
            for (var i = 0; i < tabs.length; i++) startScan(tabs[i]);
            var out = [];
            var seen = {};
            for (var t = 0; t < tabs.length; t++) {
                var arr = items(tabs[t]);
                for (var n = 0; n < arr.length; n++) {
                    if (!searchHit(arr[n], words)) continue;
                    if (seen[arr[n].id]) continue;
                    seen[arr[n].id] = 1;
                    out.push(arr[n]);
                }
            }
            return out;
        });
    }

    function normSearch(s) {
        return String(s || '').toLowerCase().replace(/ё/g, 'е')
            .replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ')
            .replace(/^\s+|\s+$/g, '');
    }

    /* ---------------- каталог и «новые поступления» ----------------

       Ленивая видеотека отдаёт фильмы только по одной категории, а категорий
       у провайдера бывает очень много. Раньше «Новые поступления» ждали,
       пока загрузятся все категории целиком, и на реальном каталоге экран
       оставался пустым. Теперь категории докачиваются в фоне (по одной
       странице на категорию), а список и поиск обновляются по мере
       поступления данных. */

    /* Один поток: категории идут по одной, с паузой между запросами —
       слабому ТВ-процессору и каналу (AVPlay) не мешаем. */
    var SCAN_WORKERS = 1;
    var SCAN_NOTIFY_MS = 400;
    var SCAN_GAP_MS = 250;

    function scanState(tab) {
        if (!state.scan[tab]) {
            state.scan[tab] = { started: false, running: false, done: false,
                scanned: 0, total: 0, lastNotify: 0, promise: null };
        }
        return state.scan[tab];
    }

    function scanInfo(tab) {
        var st = scanState(tab);
        return {
            running: !!st.running,
            done: !!st.done,
            scanned: st.scanned,
            total: st.total,
            count: (items(tab) || []).length
        };
    }

    function notifyCatalog(tab, force) {
        var st = scanState(tab);
        var now = Date.now();
        if (!force && st.running && now - st.lastNotify < SCAN_NOTIFY_MS) return;
        st.lastNotify = now;
        if (window.UI && window.UI.catalogUpdate) window.UI.catalogUpdate(tab, scanInfo(tab));
    }

    function scanCount(tab) {
        var list = cats(tab) || [];
        var n = 0;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id && catState(tab, list[i].id).loaded) n++;
        }
        return n;
    }

    function startScan(tab) {
        var st = scanState(tab);
        if (st.promise) return st.promise;
        st.started = true;
        st.total = (cats(tab) || []).length;
        if (!isLazy(tab) || !st.total) {
            st.running = false;
            st.done = true;
            notifyCatalog(tab, true);
            return Promise.resolve();
        }
        st.running = true;
        st.scanned = scanCount(tab);
        notifyCatalog(tab, true);

        var provider = state.provider;
        var gen = state.vodGen || 0;

        /* Одна категория — один запрос. Сначала быстро загружаем первые 2
           категории, чтобы на экране мгновенно появились постеры, затем если
           провайдер умеет отдавать весь каталог одним запросом (M24Json),
           забираем его сразу и не дёргаем сервер десятками мелких запросов. */
        function pass(list) {
            var idx = 0;
            var failed = [];
            st.total = Math.max(st.total, list.length);
            function worker() {
                if (idx >= list.length || state.provider !== provider || (state.vodGen || 0) !== gen) {
                    return Promise.resolve();
                }
                var cat = list[idx++];
                if (!cat || !cat.id) return worker();
                var job = ensureCat(tab, cat.id).then(function () {
                    st.scanned = scanCount(tab);
                    notifyCatalog(tab, false);
                }, function () {
                    failed.push(cat.id);
                });
                /* пауза между категориями: поиск в открытом виде не должен
                   забирать весь процессор у видео */
                return job.then(function () {
                    return new Promise(function (resolve) {
                        setTimeout(resolve, SCAN_GAP_MS);
                    });
                }).then(worker);
            }
            var workers = [];
            for (var i = 0; i < SCAN_WORKERS; i++) workers.push(worker());
            return Promise.all(workers).then(function () {
                st.scanned = scanCount(tab);
                notifyCatalog(tab, true);
                return failed;
            });
        }

        function retry(ids, round) {
            if (!ids.length || round > 2 || state.provider !== provider || (state.vodGen || 0) !== gen) {
                return Promise.resolve();
            }
            return new Promise(function (resolve) {
                setTimeout(resolve, 3000 + round * 6000);
            }).then(function () {
                if (state.provider !== provider || (state.vodGen || 0) !== gen) return null;
                var list = [];
                var known = cats(tab) || [];
                for (var i = 0; i < known.length; i++) {
                    if (ids.indexOf(known[i].id) >= 0) list.push(known[i]);
                }
                if (!list.length) return null;
                return pass(list).then(function (still) {
                    return retry(still, round + 1);
                });
            });
        }

        var allCats = cats(tab).slice();
        var headCats = allCats.slice(0, 2);
        var tailCats = allCats.slice(2);

        st.promise = pass(headCats).then(function (headFailed) {
            if (!tailCats.length) return headFailed;
            if (provider && typeof provider.loadAll === 'function') {
                return provider.loadAll(tab).then(function (allItems) {
                    if (state.provider !== provider || (state.vodGen || 0) !== gen) return [];
                    if (allItems && allItems.length) {
                        mergeItems(tab, allItems);
                        for (var c = 0; c < allCats.length; c++) {
                            var cid = allCats[c] && allCats[c].id;
                            if (!cid) continue;
                            var cst = catState(tab, cid);
                            if (!cst.loaded) {
                                var count = 0;
                                for (var k = 0; k < allItems.length; k++) {
                                    if (String(allItems[k].cat) === String(cid) || allItems[k].cat === '') count++;
                                }
                                cst.loaded = true;
                                cst.error = false;
                                cst.offset = count;
                                cst.total = count;
                            }
                        }
                        st.scanned = scanCount(tab);
                        notifyCatalog(tab, true);
                        return [];
                    }
                    return pass(tailCats).then(function (tailFailed) {
                        return headFailed.concat(tailFailed);
                    });
                }, function () {
                    return pass(tailCats).then(function (tailFailed) {
                        return headFailed.concat(tailFailed);
                    });
                });
            }
            return pass(tailCats).then(function (tailFailed) {
                return headFailed.concat(tailFailed);
            });
        }).then(function (failed) {
            return retry(failed || [], 0);
        }).then(function () {
            st.promise = null;
            st.running = false;
            st.done = true;
            notifyCatalog(tab, true);
        }, function () {
            st.promise = null;
            st.running = false;
            st.done = true;
            notifyCatalog(tab, true);
        });
        return st.promise;
    }

    function newArrivals(tab) {
        var all = items(tab) || [];
        var now = Date.now(), edge = new Date(now);
        edge.setHours(7, 0, 0, 0);
        if (now < edge.getTime()) edge.setDate(edge.getDate() - 1);
        var cutoff = edge.getTime(), out = [];
        for (var i = 0; i < all.length; i++) {
            var it = all[i] || {};
            if (it.newToday) { out.push(it); continue; }
            var ts = Math.max((Number(it.added) || 0) * 1000, Number(it.firstSeen) || 0);
            if (ts >= cutoff && ts <= now + 86400000) out.push(it);
        }
        return out;
    }

    function ensureNew(tab) {
        return ensureTab(tab).then(function () {
            return startScan(tab).then(function () { return newArrivals(tab); });
        });
    }

    function searchHit(item, words) {
        var hay = normSearch((item && item.name) + ' ' + ((item && item.original) || ''));
        if (!hay) return false;
        for (var i = 0; i < words.length; i++) {
            if (words[i] && hay.indexOf(words[i]) < 0) return false;
        }
        return true;
    }

    function resetData() {
        state.epgDiscovery = null;
        if (state.epgRefreshTimer) clearTimeout(state.epgRefreshTimer);
        state.epgRefreshTimer = null;
        state.data = { live: null, movies: null, series: null };
        state.pending = {};
        state.catState = {};
        state.scan = {};
        state.libAt = {};
        state.epgCache = {};
        state.epgPending = {};
        state.epgDeepCache = {};
        state.epgDeepPending = {};
        state.epgBad = {};
        state.epgNowPending = null;
        state.epgNowReady = false;
        state.epgNowSources = {};
        state.epgNowById = {};
        state.liveCtx = null;
        logoP = null;
        EPG.clearCache();
    }

    function refreshAll(manual) {
        if (!state.provider) { checkConfig(true); return; }
        resetData();
        var tab = UI.state.tab || 'live';
        if (UI.state.screen === 'settings') {
            if (manual) UI.toast(T('toast.refreshing'));
            var jobs = [ensureTab('live')];
            if (tab !== 'live') jobs.push(ensureTab(tab));
            Promise.all(jobs).then(function () {
                UI.reload();
                if (manual) UI.toast(T('toast.refreshed'));
            }, function () {
                if (manual) UI.toast(T('err.load'), true);
            });
            return;
        }
        UI.toast(T('toast.refreshing'));
        ensureTab('live').catch(function () {});
        UI.showBrowse();
        UI.setTab(tab);
    }

    function checkSettings() {
        checkConfig(true);
    }

    function setLang(lang) {
        var applied = window.I18N.set(lang);
        U.storageSet('lang', applied);
        UI.applyLang();
    }

    /* ---------------- EPG ---------------- */

    var logoP = null;

    function normName(s) {
        return String(s || '').toLowerCase().replace(/[^0-9a-zа-яёäöüß]+/g, '');
    }

    /* «Рен ТВ» и «Рен ТВ HD» — один канал: логотип берём у любой версии.
       Имена сравниваем ещё и латиницей: гид часто пишет «Zvezda». */
    function looseNameId(names, nk) {
        var want = {};
        var keys = (window.EPG && EPG.nameKeys) ? EPG.nameKeys(nk) : [normName(nk)];
        var i;
        for (i = 0; i < keys.length; i++) {
            var w = keys[i].replace(/(?:fhd|uhd|hd|sd|4k)$/, '');
            if (w) want[w] = 1;
        }
        for (var k in names) {
            if (!Object.prototype.hasOwnProperty.call(names, k) || !names[k]) continue;
            if (want[k.replace(/(?:fhd|uhd|hd|sd|4k)$/, '')]) return names[k];
        }
        return '';
    }

    /* Берём только первые килобайты gzip-гайда: шапка <channel> с логотипами
       лежит в начале файла, качать 30 МБ ради иконок не нужно. Если сервер
       не поддерживает Range, запрос сразу обрываем. */
    function fetchGuidePrefix(url, maxBytes) {
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            var settled = false;
            function finish(bytes) {
                if (settled) return;
                settled = true;
                if (bytes && bytes.length) resolve(bytes);
                else reject(new Error('range'));
            }
            try { xhr.open('GET', url, true); } catch (e) { reject(e); return; }
            try { xhr.setRequestHeader('Range', 'bytes=0-' + (maxBytes - 1)); } catch (e) {}
            xhr.responseType = 'arraybuffer';
            xhr.timeout = 20000;
            xhr.onreadystatechange = function () {
                if (xhr.readyState === 2 && xhr.status && xhr.status !== 206) {
                    try { xhr.abort(); } catch (e) {}
                    finish(null);
                }
            };
            xhr.onload = function () {
                if (xhr.status === 206 || xhr.status === 200) {
                    finish(xhr.response ? new Uint8Array(xhr.response) : null);
                } else {
                    finish(null);
                }
            };
            xhr.onerror = xhr.ontimeout = xhr.onabort = function () { finish(null); };
            try { xhr.send(); } catch (e) { finish(null); }
        });
    }

    function applyGuideIcons(store) {
        var items = (state.data.live && state.data.live.items) || [];
        var icons = (store && store.icons) || {};
        var names = (store && store.names) || {};
        var changed = false;
        for (var i = 0; i < items.length; i++) {
            var ch = items[i];
            if (!ch || ch.icon) continue;
            var key = ch.epgId && icons[ch.epgId] ? ch.epgId : '';
            if (!key) {
                var nm = normName(ch.name);
                var keys = (window.EPG && EPG.nameKeys) ? EPG.nameKeys(ch.name) : (nm ? [nm] : []);
                for (var q = 0; q < keys.length && !key; q++) {
                    if (names[keys[q]] && icons[names[keys[q]]]) key = names[keys[q]];
                }
                if (!key && nm) {
                    var lid = looseNameId(names, nm);
                    if (lid && icons[lid]) key = lid;
                }
            }
            /* номер потока числовой и легко совпадает с чужим логотипом */
            if (!key && ch.streamId && !/^\d+$/.test(String(ch.streamId)) && icons[ch.streamId]) key = ch.streamId;
            if (key && icons[key]) { ch.icon = icons[key]; changed = true; }
        }
        if (changed && window.UI && UI.refreshLogos) UI.refreshLogos();
    }

    function applyMapIcons(map) {
        if (!map) return;
        applyGuideIcons({ icons: map.__icons || {}, names: map.__names || {} });
    }

    function loadGuideLogos() {
        /* Если работает серверный прокси epg.php, иконки каналов приходят
           вместе с программой — качать 512 КБ сырого XMLTV на телевизор не нужно. */
        if (epgProxyUrl()) return Promise.resolve();
        if (logoP) return logoP;
        var guide = xmltvUrlFor(null);
        if (!guide) return Promise.resolve();
        var key = 'guideIcons.' + U.hash(guide);
        var cached = U.storageGet(key, null);
        if (cached && cached.at && cached.icons && Date.now() - cached.at < 7 * 86400000) {
            applyGuideIcons(cached);
            return Promise.resolve();
        }
        logoP = fetchGuidePrefix(guide, 524288).then(function (bytes) {
            var meta = EPG.parseChannelPrefix(bytes);
            if (!meta || !meta.icons || !Object.keys(meta.icons).length) return;
            var store = { at: Date.now(), icons: meta.icons, names: meta.names || {} };
            U.storageSet(key, store);
            applyGuideIcons(store);
        }, function () { logoP = null; });
        return logoP;
    }

    function channelKey(ch) {
        var pid = state.profile ? profileId(state.profile) : '';
        return pid + ':' + (ch.sourceUrl || '') + ':' + (ch.epgUrl || '') + ':' + (ch.epgId || ch.id);
    }

    /* Адрес XMLTV: сначала из плейлиста/профиля, затем встроенный у провайдера
       (Xtream: /xmltv.php, M3U: из get.php-ссылки). */
    function xmltvUrlFor(ch) {
        if (ch && ch.epgUrl) return ch.epgUrl;
        if (state.profile && state.profile.epgUrl) return state.profile.epgUrl;
        if (state.data.live && state.data.live.epgUrl) return state.data.live.epgUrl;
        if (state.provider && state.provider.xmltvUrl) {
            var u = state.provider.xmltvUrl();
            if (u) return u;
        }
        return '';
    }

    function epgProxyUrl() {
        var base = String(window.ANDROZON.portal || '').replace(/\/+$/, '');
        return base ? base + '/epg.php' : '';
    }

    /* Единая очередь для ВСЕХ запросов к EPG-прокси. Одной последовательности
       внутри prefetch недостаточно: UI может одновременно вызвать epgFor для
       десятков строк, и каждая создаст свой POST. Tizen 3.0 от такого шторма
       завершает WebApp по памяти. */
    var epgProxyQueue = Promise.resolve();
    function epgProxyLoad(url, opts) {
        var run = function () { return EPG.load(url, opts); };
        var job = epgProxyQueue.then(run, run);
        epgProxyQueue = job.then(function () {}, function () {});
        return job;
    }

    /* id каналов для серверного фильтра: потоковые номера и tvg-id/EPG-id.
       Ограничение выше числа каналов (699×2), иначе хвост списка остаётся
       без программы. */
    function epgIdsParam() {
        var items = (state.data.live && state.data.live.items) || [];
        var seen = {}, out = [];
        var order = ['streamId', 'epgId', 'id'];
        for (var j = 0; j < order.length; j++) {
            for (var i = 0; i < items.length && out.length < 2000; i++) {
                var ch = items[i];
                if (!ch) continue;
                var id = String(ch[order[j]] || '');
                if (!id || seen[id] || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) continue;
                seen[id] = 1;
                out.push(id);
            }
        }
        return out.join(',');
    }

    var guideSizes = {};

    /* Сервер должен отдавать Range; по длине понимаем, стоит ли качать гайд
       целиком. Для 200 без Range читаем Content-Length и сразу обрываем. */
    function guideTooLarge(url) {
        if (guideSizes[url] !== undefined) return Promise.resolve(guideSizes[url]);
        return new Promise(function (resolve) {
            var xhr = new XMLHttpRequest();
            var settled = false;
            function done(v) {
                if (settled) return;
                settled = true;
                guideSizes[url] = !!v;
                resolve(!!v);
            }
            try { xhr.open('GET', url, true); } catch (e) { done(false); return; }
            try { xhr.setRequestHeader('Range', 'bytes=0-0'); } catch (e) {}
            xhr.responseType = 'arraybuffer';
            xhr.timeout = 15000;
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 2) return;
                if (xhr.status === 200) {
                    var cl = parseInt(xhr.getResponseHeader('Content-Length') || '0', 10);
                    try { xhr.abort(); } catch (e) {}
                    done(cl > 6291456);
                } else if (xhr.status && xhr.status !== 206) {
                    try { xhr.abort(); } catch (e) {}
                    done(false);
                }
            };
            xhr.onload = function () {
                if (xhr.status === 206) {
                    var cr = xhr.getResponseHeader('Content-Range') || '';
                    var m = /\/(\d+)\s*$/.exec(cr);
                    done(!!(m && parseInt(m[1], 10) > 6291456));
                } else {
                    done(false);
                }
            };
            xhr.onerror = xhr.ontimeout = xhr.onabort = function () { done(false); };
            try { xhr.send(); } catch (e) { done(false); }
        });
    }

    /* Имена каналов для серверного сопоставления: у SD-версий часто нет
       tvg-id, и портал находит id гида по display-name. */
    function epgNamesParam(items) {
        var out = [], seen = {};
        for (var i = 0; i < items.length && out.length < 2000; i++) {
            var ch = items[i];
            if (!ch) continue;
            var name = String(ch.name || '').replace(/[\r\n]+/g, ' ').substring(0, 120);
            if (!name || seen[name]) continue;
            seen[name] = 1;
            out.push(name);
        }
        return out.join('\n');
    }

    function epgFor(ch) {
        if (!ch) return Promise.resolve([]);
        /* Возраст получения не делает расписание неверным. Пока в compact
           есть ещё не закончившаяся передача, наведение не должно заменять
           уже нарисованную строку на «Нет программы». */
        if (ch.compactEpg && ch.compactEpg.length &&
            ch.compactEpg[ch.compactEpg.length - 1].stop > Date.now()) {
            return Promise.resolve(ch.compactEpg);
        }
        var stable = state.epgNowById[String(ch.epgId || '')];
        if (stable && stable.list && stable.list.length &&
            stable.list[stable.list.length - 1].stop > Date.now()) {
            return Promise.resolve(stable.list);
        }
        var key = channelKey(ch);
        var cached = state.epgCache[key];
        if (cached && cached.list && cached.list.length &&
            cached.list[cached.list.length - 1].stop > Date.now()) return Promise.resolve(cached.list);
        if (state.epgPending[key]) return state.epgPending[key];

        /* Списку каналов служит единый compact now/next. Пока он прогревается
           и после его ответа не запускаем сотни поштучных XMLTV fallback.
           Полный архив остаётся доступен отдельно через epgDeepFor(). */
        if (epgProxyUrl() && ((state.provider && state.provider.kind === 'm3u') ||
            state.epgNowPending || state.epgNowReady)) {
            state.epgCache[key] = { at: Date.now(), list: [] };
            return Promise.resolve([]);
        }

        var xtream = !!(state.provider && state.provider.kind === 'xtream');
        var direct = xmltvUrlFor(ch);
        if (direct && state.epgBad[direct] && Date.now() - state.epgBad[direct] < 10 * 60000) direct = '';

        var apiFallback = function () {
            if (!xtream || !state.provider) return Promise.resolve([]);
            return state.provider.epg(ch).catch(function () { return []; });
        };

        var ids = [ch.epgId, ch.streamId, ch.id];
        var want = (state.data.live && state.data.live.items) || [];

        function listFrom(map) {
            /* epgId из плейлиста — доверенный ключ; streamId числовой,
               без совпадения имени может дать программу чужого канала */
            var list = EPG.forChannel(map, ch.epgId, ch.name, !!ch.epgId);
            if (!list.length && ch.streamId) list = EPG.forChannel(map, ch.streamId, ch.name);
            if (!list.length && ch.id) list = EPG.forChannel(map, ch.id, ch.name);
            if (!ch.icon) {
                var icon = EPG.iconFor(map, ids, ch.name);
                if (icon) {
                    ch.icon = icon;
                    if (window.UI && UI.refreshLogos) UI.refreshLogos();
                }
            }
            if (list.length && direct) state.epgBad[direct] = 0;
            return list;
        }

        function loadDirect() {
            if (!direct) return apiFallback();
            return guideTooLarge(direct).then(function (large) {
                if (large) {
                    /* 100+ МБ XMLTV на телевизоре не разбираем: без портала
                       программа просто не грузится, но интерфейс не виснет */
                    state.epgBad[direct] = Date.now();
                    return apiFallback();
                }
                return EPG.load(direct, { want: want, maxBytes: 15728640 }).then(function (map) {
                    applyMapIcons(map);
                    var list = listFrom(map);
                    return list.length ? list : apiFallback();
                }, function () {
                    state.epgBad[direct] = Date.now();
                    return apiFallback();
                });
            });
        }

        var proxy = epgProxyUrl();
        var proxyBad = proxy && state.epgBad[proxy] && Date.now() - state.epgBad[proxy] < 2 * 60000;
        var p;
        if (proxy && !proxyBad) {
            p = ensureAddress().catch(function () { return state.address; }).then(function (addr) {
                if (!addr || !(addr.mac || addr.id)) return loadDirect();
                var singleIds = epgIdsForList([ch]);
                if (!singleIds) return loadDirect();
                /* Запрашиваем у портала конкретный канал (а не все 700 каналов
                   разом!): это занимает ~2 КБ и никогда не затыкается по размеру,
                   лимиту POST или таймауту. А массовую страницу грузит prefetchEpgBatch. */
                return epgProxyLoad(proxy, {
                    key: 'proxy-ch|' + key,
                    nocache: true,
                    method: 'POST',
                    timeout: 30000,
                    maxBytes: 8388608,
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: U.encodeParams({
                        mac: addr.mac || '',
                        id: addr.id || '',
                        source: ch.sourceUrl || '',
                        ids: singleIds,
                        names: String(ch.name || '').replace(/[\r\n]+/g, ' ').substring(0, 120),
                        past: 1,
                        future: 2
                    })
                }).then(function (map) {
                    applyMapIcons(map);
                    var list = listFrom(map);
                    if (list.length) return list;
                    if (direct) return loadDirect();
                    return apiFallback();
                }, function () {
                    return loadDirect();
                });
            });
        } else {
            p = loadDirect();
        }

        state.epgPending[key] = p.then(function (list) {
            /* пустой ответ не кэшируем на 25 минут: если сеть моргнула или
               портал ещё прогревал гид, следующая попытка должна сработать */
            if (list && list.length) {
                state.epgCache[key] = { at: Date.now(), list: list };
            } else {
                state.epgCache[key] = { at: Date.now() - 24 * 60000, list: [] };
            }
            state.epgPending[key] = null;
            return list;
        }, function (e) {
            state.epgPending[key] = null;
            throw e;
        });
        return state.epgPending[key];
    }

    var EPG_TTL = 25 * 60000;
    var EPG_DEEP_TTL = 6 * 3600000;
    var EPG_DEEP_MAX = 160;

    /* Кэш архива держим по одному каналу: после просмотра десятков каналов
       старые списки можно выбрасывать, иначе на ТВ копится память. */
    function trimDeepCache() {
        var keys = Object.keys(state.epgDeepCache);
        if (keys.length <= EPG_DEEP_MAX) return;
        keys.sort(function (a, b) {
            return (state.epgDeepCache[a].at || 0) - (state.epgDeepCache[b].at || 0);
        });
        for (var i = 0; i < keys.length - EPG_DEEP_MAX; i++) delete state.epgDeepCache[keys[i]];
    }

    /* Если родной EPG временно не содержит канал, это не отменяет архив,
       обещанный самим M3U. Показываем нейтральные часовые интервалы: зритель
       может открыть нужный час, но приложение не выдумывает названия передач. */
    function hourlyArchiveFallback(ch) {
        if (!canCatchup(ch)) return [];
        var days = parseInt(ch.archive || ch.catchupDays || 1, 10);
        days = Math.max(1, Math.min(8, isNaN(days) ? 1 : days));
        var now = Date.now(), edge = new Date(now);
        edge.setMinutes(0, 0, 0);
        var first = edge.getTime() - days * 86400000;
        var out = [];
        for (var start = first; start <= edge.getTime(); start += 3600000) {
            out.push({ start: start, stop: start + 3600000,
                title: T('epg.noData'), desc: '', hourlyFallback: true });
        }
        return out;
    }

    /* Архив одного канала: тот же портал, но с past=14 — вся накопленная
       история. Список каналов грузит только текущую и следующая передачу,
       поэтому старт быстрый. */
    function epgDeepFor(ch) {
        if (!ch) return Promise.resolve([]);
        var key = channelKey(ch);
        /* Расписание выбранного канала читается из готового VPS-индекса.
           Наличие EPG не зависит от поддержки воспроизведения архива. */
        var guide = xmltvUrlFor(ch);
        var proxy = epgServiceUrl();
        if (!proxy || !guide) return epgFor(ch);
        var hit = state.epgDeepCache[key];
        if (hit && Date.now() - hit.at < EPG_DEEP_TTL) return Promise.resolve(hit.list);
        /* v2 ignores archive rows cached before XMLTV titles were fixed. */
        /* v3 invalidates schedules that may point at an obsolete duplicate ID. */
        var diskKey = 'epgArchive10.' + U.hash(key);
        var diskHit = U.storageGet(diskKey, null);
        if (diskHit && diskHit.at && diskHit.list && Date.now() - diskHit.at < EPG_DEEP_TTL) {
            state.epgDeepCache[key] = diskHit;
            return Promise.resolve(diskHit.list);
        }
        if (state.epgDeepPending[key]) return state.epgDeepPending[key];

        var p = U.request(proxy + '/v1/schedule?guide=' + encodeURIComponent(guide) +
            '&channel=' + encodeURIComponent(String(ch.epgId || '')) +
            '&name=' + encodeURIComponent(String(ch.name || '')) + '&days=7', {
            type: 'json', timeout: 8000
        }).then(function (data) {
            var raw = data && data.programmes || [], list = [];
            for (var ri = 0; ri < raw.length; ri++) list.push({
                start: Number(raw[ri].start || 0) * 1000,
                stop: Number(raw[ri].stop || 0) * 1000,
                title: String(raw[ri].title || ''),
                desc: String(raw[ri].descr || raw[ri].subtitle || '')
            });
            if (!list.length) {
                return epgFor(ch).then(function (light) {
                    var hourly = (!light || !light.length) ? hourlyArchiveFallback(ch) : [];
                    return { list: (light && light.length) ? light : hourly,
                        deep: !!hourly.length, partial: !!hourly.length };
                });
            }
            return { list: list, deep: true, partial: false };
        }).catch(function () {
            return epgFor(ch).then(function (light) {
                var hourly = (!light || !light.length) ? hourlyArchiveFallback(ch) : [];
                return { list: (light && light.length) ? light : hourly,
                    deep: !!hourly.length, partial: !!hourly.length };
            });
        });

        state.epgDeepPending[key] = p.then(function (res) {
            if (res.deep) {
                var cachedAt = res.partial ? (Date.now() - EPG_DEEP_TTL + 45000) : Date.now();
                state.epgDeepCache[key] = { at: cachedAt, list: res.list };
                /* arcEPGData-аналог: повторное открытие того же канала не
                   ждёт сеть и переживает перезапуск приложения. */
                var diskList = [];
                for (var di = 0; di < res.list.length; di++) diskList.push({
                    start: res.list[di].start, stop: res.list[di].stop,
                    title: String(res.list[di].title || ''), desc: ''
                });
                U.storageSet(diskKey, { at: cachedAt, list: diskList });
                trimDeepCache();
            }
            state.epgDeepPending[key] = null;
            return res.list;
        }, function (e) {
            state.epgDeepPending[key] = null;
            throw e;
        });
        return state.epgDeepPending[key];
    }

    /* Пакетная загрузка EPG для видимой страницы каналов (~40–100 каналов за раз):
       запрос на 600+ каналов разом весит мегабайты и может отваливаться по сети
       или таймауту (после чего весь список рисует «Нет программы», хотя архив
       одного канала работает!). Пакет по 80 каналов весит 20–50 КБ и прилетает
       за долю секунды, точно так же как архив одного канала. */
    function epgIdsForList(items) {
        var seen = {}, out = [];
        var order = ['epgId', 'streamId', 'id'];
        for (var j = 0; j < order.length; j++) {
            for (var i = 0; i < items.length && out.length < 2000; i++) {
                var ch = items[i];
                if (!ch) continue;
                var id = String(ch[order[j]] || '');
                if (!id || seen[id] || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) continue;
                seen[id] = 1;
                out.push(id);
            }
        }
        return out.join(',');
    }

    function prefetchEpgBatch(batch, onChannel, fallback) {
        var proxy = epgProxyUrl();
        var idsParam = epgIdsForList(batch);
        if (!proxy || !idsParam) return Promise.resolve(false);
        return ensureAddress().catch(function () { return state.address; }).then(function (addr) {
            if (!addr || !(addr.mac || addr.id)) return false;
            var bkey = 'proxy-batch|' + (fallback ? 'fallback|' : 'native|') +
                U.hash(idsParam + '|' + epgNamesParam(batch));
            /* ВАЖНО: want здесь НЕ передаём! Сервер epg.php уже отфильтровал ровно
               запрошенную пачку из 50 каналов (ответ крошечный, ~15–30 КБ). Если
               передать want, клиентский фильтр отбросит передачи каналов, которые
               на сервере сопоставились по транслиту/алиасу display-name или без шапки. */
            return epgProxyLoad(proxy, {
                key: bkey,
                method: 'POST',
                timeout: 45000,
                maxBytes: 12582912,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: U.encodeParams({
                    mac: addr.mac || '',
                    id: addr.id || '',
                    source: batch[0] ? (batch[0].sourceUrl || '') : '',
                    fallback: fallback ? 1 : 0,
                    ids: idsParam,
                    names: epgNamesParam(batch),
                    past: 1,
                    future: 2
                })
            }).then(function (map) {
                applyMapIcons(map);
                var matchedAny = false;
                for (var i = 0; i < batch.length; i++) {
                    var ch = batch[i];
                    if (!ch) continue;
                    var list = EPG.forChannel(map, ch.epgId, ch.name, !!ch.epgId);
                    if (!list.length && ch.streamId) list = EPG.forChannel(map, ch.streamId, ch.name);
                    if (!list.length && ch.id) list = EPG.forChannel(map, ch.id, ch.name);
                    if (!ch.icon) {
                        var icon = EPG.iconFor(map, [ch.epgId, ch.streamId, ch.id], ch.name);
                        if (icon) ch.icon = icon;
                    }
                    if (list.length) {
                        matchedAny = true;
                        state.epgCache[channelKey(ch)] = { at: Date.now(), list: list };
                        if (typeof onChannel === 'function') onChannel(ch, list);
                    }
                }
                if (window.UI && UI.refreshLogos) UI.refreshLogos();
                return matchedAny;
            }, function () {
                return false;
            });
        });
    }

    function sharavozMultiKey(source) {
        return 'epgMulti.' + U.hash(String(source || ''));
    }

    function prefetchSharavozStartup(channels) {
        var proxy = epgProxyUrl();
        var idsParam = epgIdsForList(channels);
        if (!proxy || !idsParam || !channels.length) return Promise.resolve(false);
        var source = String(channels[0].sourceUrl || '');
        /* Как в Smart IPTV: сначала мгновенно поднимаем локальный epg1/epg2,
           затем один сетевой multi-запрос обновляет и мерджит данные. */
        var local = U.storageGet(sharavozMultiKey(source), null);
        if (local && local.channels) applyEpgNow(local, channels);
        return ensureAddress().catch(function () { return state.address; }).then(function (addr) {
            return epgProxyLoad(proxy, {
                key: 'sharavoz-start|' + U.hash(String(channels[0].sourceUrl || '') + '|' + idsParam),
                nocache: true,
                method: 'POST',
                timeout: 55000,
                maxBytes: 16777216,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: U.encodeParams({
                    mac: addr.mac || '', id: addr.id || '',
                    source: channels[0].sourceUrl || '', ids: idsParam,
                    past: 0, future: 1
                })
            }).then(function (map) {
                applyMapIcons(map);
                var matched = 0;
                var snapshot = { updated: Math.floor(Date.now() / 1000), channels: {} };
                for (var i = 0; i < channels.length; i++) {
                    var ch = channels[i];
                    var list = EPG.forChannel(map, ch.epgId, ch.name, !!ch.epgId);
                    if (!list.length) continue;
                    state.epgCache[channelKey(ch)] = { at: Date.now(), list: list };
                    ch.compactEpg = list;
                    ch.compactEpgAt = Date.now();
                    if (ch.epgId) state.epgNowById[String(ch.epgId)] = { at: Date.now(), list: list };
                    var compact = [], now = Date.now();
                    for (var p = 0; p < list.length && compact.length < 2; p++) {
                        if (list[p].stop <= now) continue;
                        compact.push({ start: Math.floor(list[p].start / 1000),
                            stop: Math.floor(list[p].stop / 1000), title: String(list[p].title || '') });
                    }
                    if (compact.length && ch.epgId) snapshot.channels[String(ch.epgId)] = {
                        channel: String(ch.epgId), icon: '', programmes: compact
                    };
                    matched++;
                }
                if (Object.keys(snapshot.channels).length) U.storageSet(sharavozMultiKey(source), snapshot);
                if (U.log) U.log('I', 'epg', 'Sharavoz startup · matched=' + matched + '/' + channels.length);
                return matched > 0;
            });
        });
    }

    function prefetchSharavozVisible(channels, onChannel) {
        var proxy = epgProxyUrl();
        if (!proxy || !channels.length) return Promise.resolve();
        var rows = [], ids = [], seen = {};
        for (var i = 0; i < channels.length && rows.length < 20; i++) {
            var ch = channels[i], id = String(ch && ch.epgId || '');
            var cached = ch && (ch.compactEpg || (state.epgCache[channelKey(ch)] || {}).list);
            if (cached && cached.length) {
                if (typeof onChannel === 'function') onChannel(ch, cached);
                continue;
            }
            if (!id || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) continue;
            rows.push({ key: U.hash(channelKey(ch)), name: String(ch.name || '').substring(0, 120), ids: [id] });
            if (!seen[id]) { seen[id] = true; ids.push(id); }
        }
        if (!rows.length) return Promise.resolve();
        /* UI перерисовывается много раз при запуске и навигации. Один экран
           должен означать ровно один HTTP-запрос, а не новый запрос на каждую
           перерисовку. После неудачи выдерживаем минуту, чтобы не забивать
           SQLite десятками одновременно ожидающих соединений. */
        var requestKey = String(channels[0].sourceUrl || '') + '|' + ids.slice().sort().join(',');
        if (state.sharavozVisiblePending[requestKey]) return state.sharavozVisiblePending[requestKey];
        var triedAt = Number(state.sharavozVisibleTried[requestKey] || 0);
        if (triedAt && Date.now() - triedAt < 60000) return Promise.resolve();
        state.sharavozVisibleTried[requestKey] = Date.now();
        var request = ensureAddress().catch(function () { return state.address; }).then(function (addr) {
            return U.request(proxy, {
                method: 'POST', type: 'json', timeout: 12000,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: U.encodeParams({ mode: 'visible', mac: addr.mac || '', id: addr.id || '',
                    source: channels[0].sourceUrl || '', ids: ids.join(','), channels: JSON.stringify(rows) })
            }).then(function (data) {
                if (!data || !data.channels) return;
                applyEpgNow(data, (state.data.live && state.data.live.items) || channels);
                for (var x = 0; x < channels.length; x++) {
                    var list = epgFor(channels[x]);
                    (function (item, promise) {
                        promise.then(function (schedule) {
                            if (schedule.length && typeof onChannel === 'function') onChannel(item, schedule);
                        });
                    })(channels[x], list);
                }
                if (U.log) U.log('I', 'epg', 'Sharavoz visible · rows=' + rows.length);
            });
        }).catch(function (err) {
            if (U.log) U.log('E', 'epg', 'Sharavoz visible failed · ' + String(err && err.message || err || 'error'));
        });
        state.sharavozVisiblePending[requestKey] = request.then(function (value) {
            delete state.sharavozVisiblePending[requestKey];
            return value;
        }, function (err) {
            delete state.sharavozVisiblePending[requestKey];
            throw err;
        });
        return state.sharavozVisiblePending[requestKey];
    }

    /* Строки видимых каналов красим до выбора. */
    function prefetchEpg(channels, onChannel) {
        if (!channels || !channels.length) return Promise.resolve();
        var xtream = !!(state.provider && state.provider.kind === 'xtream');
        var hasProxy = !!epgProxyUrl();
        if (state.provider && state.provider.kind === 'm3u') {
            for (var mi = 0; mi < channels.length; mi++) {
                var mch = channels[mi];
                var mlist = mch && (mch.compactEpg || (state.epgCache[channelKey(mch)] || {}).list);
                if (mlist && mlist.length && typeof onChannel === 'function') onChannel(mch, mlist);
            }
            return Promise.resolve();
        }
        if (hasProxy && /link-pile\.ch\/iptv\/p\//i.test(String(channels[0].sourceUrl || ''))) {
            /* Sharavoz полностью прогрет на заставке. После запуска сеть при
               листании не трогаем; при неудаче стартуем без программы. */
            for (var si = 0; si < channels.length; si++) {
                var sch = channels[si];
                var scached = sch && (sch.compactEpg || (state.epgCache[channelKey(sch)] || {}).list);
                if (scached && scached.length && typeof onChannel === 'function') onChannel(sch, scached);
            }
            return Promise.resolve();
        }
        if (hasProxy && (state.epgNowPending || state.epgNowReady)) {
            /* Compact snapshot уже наполнил epgCache. Не запускаем старые
               batch/single POST при перерисовке и перемещении по списку. */
            var fallbackRows = [];
            for (var pi = 0; pi < channels.length; pi++) {
                var pc = channels[pi], ph = pc && state.epgCache[channelKey(pc)];
                if (ph && ph.list && ph.list.length) {
                    if (typeof onChannel === 'function') onChannel(pc, ph.list);
                } else if (pc) fallbackRows.push(pc);
            }
            /* Родной url-tvg уже обработан стартовым multi-запросом. Только
               отсутствующие на текущем экране каналы спрашиваем у резервного
               EPG портала — никогда не заменяем данные самого M3U. */
            if (fallbackRows.length) return prefetchEpgBatch(fallbackRows.slice(0, 15), onChannel, true);
            return Promise.resolve();
        }
        var shared = !!(hasProxy || xmltvUrlFor(null));
        var max = Math.min(channels.length, shared ? 120 : (xtream ? 15 : 120));
        var list = channels.slice(0, max);
        if (hasProxy) {
            /* Разбиваем по 50 каналов: каждый запрос лёгкий, быстрый и надёжный */
            var chunks = [];
            for (var c = 0; c < list.length; c += 50) chunks.push(list.slice(c, c + 50));
            var ci = 0;
            function nextChunk() {
                if (ci >= chunks.length) return Promise.resolve();
                var part = chunks[ci++];
                return prefetchEpgBatch(part, onChannel).then(function () {
                    /* для каналов пачки, которым портал ничего не нашёл (например,
                       сторонний плейлист со своим гидом или Xtream API), тихо
                       проверяем запасной источник без блокировки остальных */
                    var missing = [];
                    for (var k = 0; k < part.length; k++) {
                        var mch = part[k];
                        if (!mch) continue;
                        var hit = state.epgCache[channelKey(mch)];
                        if (hit && hit.list && hit.list.length) continue;
                        missing.push(mch);
                    }
                    if (!missing.length) return nextChunk();
                    if (xmltvUrlFor(missing[0])) {
                        /* Старый Tizen 3.0 падает по памяти, если одновременно
                           отправить 30–50 POST к EPG-прокси. Общий XMLTV всё
                           равно кэшируется после первого запроса: fallback
                           выполняем последовательно и только для видимых строк. */
                        var fi = 0;
                        var fcap = Math.min(missing.length, 15);
                        function nextFallback() {
                            if (fi >= fcap) return nextChunk();
                            var fch = missing[fi++];
                            return epgFor(fch).then(function (el) {
                                if (typeof onChannel === 'function') onChannel(fch, el);
                            }, function () {}).then(nextFallback, nextFallback);
                        }
                        return nextFallback();
                    }
                    /* поштучный fallback только для первых видимых строк, чтобы не спамить */
                    var mi = 0;
                    var cap = Math.min(missing.length, 15);
                    function nextMissing() {
                        if (mi >= cap) return nextChunk();
                        var ch = missing[mi++];
                        return epgFor(ch).then(function (el) {
                            if (typeof onChannel === 'function') onChannel(ch, el);
                        }, function () {}).then(nextMissing, nextMissing);
                    }
                    return nextMissing();
                });
            }
            return nextChunk();
        }
        if (shared || !xtream) {
            return epgFor(list[0]).catch(function () { return []; }).then(function (firstList) {
                if (typeof onChannel === 'function') onChannel(list[0], firstList);
                var all = [];
                for (var i = 1; i < list.length; i++) {
                    (function (ch) {
                        all.push(epgFor(ch).then(function (epgList) {
                            if (typeof onChannel === 'function') onChannel(ch, epgList);
                        }, function () {}));
                    })(list[i]);
                }
                return Promise.all(all);
            });
        }
        /* Xtream без XMLTV отвечает по одному каналу — не заваливаем сервер пачкой запросов. */
        return new Promise(function (resolve) {
            var idx = 0;
            function next() {
                if (idx >= list.length) { resolve(); return; }
                var ch = list[idx++];
                epgFor(ch).then(function (epgList) {
                    if (typeof onChannel === 'function') onChannel(ch, epgList);
                }, function () {}).then(next, next);
            }
            next();
        });
    }

    function canCatchup(channel) {
        if (!channel) return false;
        if (channel.catchupSource) return true;
        if (channel.catchup) return true;
        if (state.profile && state.profile.catchupTemplate) return true;
        /* timeshift="N" у M3U обещает архив на N дней. Доверяем, но перед
           просмотром проверяем, что сервер отдал архивный плейлист, а не
           прямой эфир: иначе кнопка «архив» молча включала бы live. */
        return parseInt(channel.archive, 10) > 0;
    }

    /* ---------------- TMDB ---------------- */

    var TMDB_TTL = 30 * 86400000;
    var TMDB_MAX = 240;

    function itemYear(item) {
        if (item && item.year) return String(item.year);
        var m = /\b(19|20)\d{2}\b/.exec(String((item && item.name) || ''));
        return m ? m[0] : '';
    }

    function cleanTitle(name) {
        var s = String(name || '');
        s = s.replace(/\[[^\]]*\]/g, ' ');
        s = s.replace(/\([^)]*(?:19|20)\d{2}[^)]*\)/g, ' ');
        s = s.replace(/\b(?:19|20)\d{2}\b/g, ' ');
        s = s.replace(/\b(?:FHD|UHD|HD|SD|4K|1080p|720p|2160p|HEVC|H\.?264|H\.?265|MULTI|GER|RUS)\b/gi, ' ');
        s = s.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
        return s || String(name || '');
    }

    function tmdbKey(item, tab) {
        return [window.I18N.lang(), tab, cleanTitle(item.name), itemYear(item)].join('|').toLowerCase();
    }

    function tmdbCacheGet(key) {
        var c = U.storageGet('tmdb', {}) || {};
        var e = c[key];
        if (!e || !e.at || Date.now() - e.at > TMDB_TTL) return null;
        return e.data || null;
    }

    function tmdbCacheSet(key, data) {
        var c = U.storageGet('tmdb', {}) || {};
        c[key] = { at: Date.now(), data: data };
        var keys = Object.keys(c);
        if (keys.length > TMDB_MAX) {
            keys.sort(function (a, b) { return (c[a].at || 0) - (c[b].at || 0); });
            for (var i = 0; i < keys.length - TMDB_MAX; i++) delete c[keys[i]];
        }
        U.storageSet('tmdb', c);
    }

    function tmdbFor(item, tab) {
        if (!item || tab === 'live' || !window.ANDROZON.portal) return Promise.resolve(null);
        var key = tmdbKey(item, tab);
        var hit = tmdbCacheGet(key);
        if (hit) return Promise.resolve(hit);

        var url = String(window.ANDROZON.portal).replace(/\/+$/, '') + '/tmdb.php?' + U.encodeParams({
            q: cleanTitle(item.name),
            year: itemYear(item),
            type: tab === 'movies' ? 'movie' : 'tv',
            lang: window.I18N.lang()
        });

        return U.request(url, { type: 'json', timeout: 8000 }).then(function (res) {
            if (!res || !res.found) return null;
            var data = {
                plot: res.overview || '',
                rating: res.rating || '',
                poster: res.poster || '',
                year: res.year || itemYear(item),
                genres: res.genres || []
            };
            tmdbCacheSet(key, data);
            return data;
        }).catch(function () { return null; });
    }

    /* Детали фильма от провайдера (get_vod_info): описание, длительность,
       жанр, страна, актёры. Нужны карточке фильма и панели Info. */
    var vodDetCache = {};
    var vodDetP = {};

    function vodDetails(item) {
        if (!item) return Promise.reject(new Error('no item'));
        var id = String(item.id);
        if (vodDetCache[id]) return Promise.resolve(vodDetCache[id]);
        if (vodDetP[id]) return vodDetP[id];
        var p = state.provider && typeof state.provider.details === 'function'
            ? state.provider.details(item)
            : Promise.reject(new Error('no provider details'));
        vodDetP[id] = p.then(function (d) {
            vodDetCache[id] = d || null;
            vodDetP[id] = null;
            return d;
        }, function (e) {
            vodDetP[id] = null;
            throw e;
        });
        return vodDetP[id];
    }

    function resumeFor(item) {
        return item ? getResume(resumeKey(item)) : 0;
    }

    /* ---------------- избранное ---------------- */

    function favKey(item) {
        var pid = state.profile ? profileId(state.profile) : '';
        return pid + '|any|' + item.id;
    }

    function favMatches(key, item) {
        var pid = state.profile ? profileId(state.profile) : '';
        return key.indexOf(pid + '|') === 0 && key.substr(key.lastIndexOf('|') + 1) === String(item.id);
    }

    function isFavorite(item) {
        if (!item) return false;
        var keys = Object.keys(state.favs);
        for (var i = 0; i < keys.length; i++) {
            if (favMatches(keys[i], item)) return true;
        }
        return false;
    }

    /* Снимок карточки: в ленивой медиатеке (Media24) избранное нельзя
       показать без сохранённых названия, постера и категории. */
    function favSnapshot(item) {
        return {
            id: item.id,
            name: item.name || '',
            original: item.original || '',
            icon: item.icon || '',
            kind: item.kind || 'movie',
            cat: item.cat || '',
            plot: item.plot || '',
            year: item.year || '',
            rating: item.rating || '',
            country: item.country || '',
            genre: item.genre || '',
            quality: item.quality || '',
            lang: item.lang || '',
            dur: item.dur || 0,
            added: item.added || 0,
            fid: item.fid,
            url: item.url || '',
            num: item.num || 0,
            archive: item.archive || 0,
            epgId: item.epgId || '',
            catchup: item.catchup || '',
            catchupDays: item.catchupDays || 0,
            catchupSource: item.catchupSource || ''
        };
    }

    function toggleFavorite(item) {
        if (!item) return;
        var keys = Object.keys(state.favs);
        var removed = false;
        for (var i = 0; i < keys.length; i++) {
            if (favMatches(keys[i], item)) {
                delete state.favs[keys[i]];
                removed = true;
            }
        }
        if (!removed) state.favs[favKey(item)] = favSnapshot(item);
        U.storageSet('favs', state.favs);
        UI.toast(removed ? T('toast.favRemoved') : T('toast.favAdded'), false, 'top');
    }

    /* Избранное для текущего профиля. Старые записи хранили только «1» —
       для них ищем карточку среди уже загруженных. */
    function favoriteItems(tab) {
        var pid = (state.profile ? profileId(state.profile) : '') + '|';
        var keys = Object.keys(state.favs);
        var loaded = items(tab);
        var want = tab === 'series' ? 'series' : (tab === 'live' ? 'live' : 'movie');
        var out = [];
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (key.indexOf(pid) !== 0) continue;
            var val = state.favs[key];
            var it = (val && typeof val === 'object') ? val : null;
            if (!it) {
                var id = key.substr(key.lastIndexOf('|') + 1);
                for (var j = 0; j < loaded.length; j++) {
                    if (String(loaded[j].id) === id) { it = loaded[j]; break; }
                }
            }
            if (!it) continue;
            var kind = it.kind || (String(it.id).charAt(0) === 's' ? 'series' : 'movie');
            if (tab && kind !== want) continue;
            out.push(it);
        }
        return out;
    }

    function hasFavorites() {
        var prefix = (state.profile ? profileId(state.profile) : '') + '|';
        var keys = Object.keys(state.favs);
        for (var i = 0; i < keys.length; i++) if (keys[i].indexOf(prefix) === 0) return true;
        return false;
    }

    /* ---------------- воспроизведение ---------------- */

    function resumeKey(item) {
        var pid = state.profile ? profileId(state.profile) : '';
        return pid + '|' + item.id;
    }

    function getResume(key) {
        var map = U.storageGet('resume', {}) || {};
        var v = map[key];
        if (!v) return 0;
        if (typeof v === 'number') return v;
        return (v && v.p) || 0;
    }

    function resumeInfo(key) {
        var map = U.storageGet('resume', {}) || {};
        var v = map[key];
        if (!v) return null;
        if (typeof v === 'number') return { pos: v, dur: 0, t: 0 };
        return { pos: (v && v.p) || 0, dur: (v && v.d) || 0, t: (v && v.t) || 0 };
    }

    function saveResume() {
        if (!state.now || state.now.live || !state.now.key) return;
        var pos = window.Player.position();
        if (!pos || pos < 5000) return;
        var map = U.storageGet('resume', {}) || {};
        var dur = 0;
        try { dur = window.Player.duration() || 0; } catch (e) {}
        map[state.now.key] = { p: Math.floor(pos), d: dur || 0, t: Date.now() };
        U.storageSet('resume', map);
    }

    /* Что смотреть дальше в сериале: последняя открытая серия, если она не
       досмотрена, иначе следующая за последней просмотренной. Нет записей —
       null (сериал ещё не начинали). */
    function seriesResume(data) {
        var seasons = (data && data.seasons) || [];
        var last = null, lastWatched = null;
        for (var i = 0; i < seasons.length; i++) {
            var eps = seasons[i].episodes || [];
            for (var j = 0; j < eps.length; j++) {
                var info = resumeInfo(resumeKey(eps[j]));
                if (!info || !info.pos || info.pos < 30000) continue;
                var done = !!(info.dur && info.pos * 20 >= info.dur * 19);
                var entry = { ep: eps[j], season: seasons[i].num, idx: i * 10000 + j, pos: info.pos, t: info.t || 0, done: done };
                if (!last || entry.t >= last.t) last = entry;
                if (done && (!lastWatched || entry.idx > lastWatched.idx)) lastWatched = entry;
            }
        }
        if (!last) return null;
        if (!last.done) return last;
        for (var k = 0; k < seasons.length; k++) {
            var list = seasons[k].episodes || [];
            for (var m = 0; m < list.length; m++) {
                var idx = k * 10000 + m;
                if (idx > lastWatched.idx && !isWatched(list[m])) {
                    return { ep: list[m], season: seasons[k].num, idx: idx, pos: 0, t: lastWatched.t, done: false };
                }
            }
        }
        return null;
    }

    /* Метка «просмотрено»: досмотрели минимум 95% */
    function isWatched(item) {
        if (!item) return false;
        var info = resumeInfo(resumeKey(item));
        if (!info || !info.pos || !info.dur) return false;
        return info.pos * 20 >= info.dur * 19;
    }

    function onTick(info) {
        if (window.UI && UI.streamWaiting) UI.streamWaiting(false);
        if (isCatchupPlaying()) {
            var cp = catchupProgress();
            if (cp) {
                info = {
                    position: cp.position,
                    duration: cp.duration,
                    live: false,
                    paused: !!(info && info.paused)
                };
            }
        }
        UI.updatePlayerProgress(info);
        if (!state.now || state.now.live || !state.now.key) return;
        var t = Date.now();
        if (t - state.lastResumeSave > 5000) {
            state.lastResumeSave = t;
            saveResume();
        }
    }

    /* Поток не открылся: возвращаемся в список и показываем сообщение
       сверху. Заставку показываем только когда сервер реально лежит —
       несколько неудач подряд за короткое время. */
    function playFail(msg, noSplash) {
        state.playToken++;
        window.Player.stop();
        state.now = null;
        UI.closePlayer();
        var t = Date.now();
        if (t - (state.failAt || 0) > 30000) state.failCount = 0;
        state.failAt = t;
        state.failCount = (state.failCount || 0) + 1;
        if (!noSplash && state.failCount >= 3 && window.UI && window.UI.showFailSplash) {
            window.UI.showFailSplash(T('err.serverDown'));
        } else {
            UI.toast(msg || T('err.stream'), true, 'top', 9000);
        }
        /* Ошибка эфира не запускает скрытую проверку архива. */
    }

    function playVariants(variants, opts) {
        var token = ++state.playToken;
        var i = 0;
        var round = 0;
        var lastMsg = '';
        var list = variants.filter(function (v) { return !!v; });
        if (!list.length) { playFail(T('err.noLink'), true); return; }

        function open(url) {
            if (token !== state.playToken) return;
            if (U.log) U.log('I', opts.live ? 'live' : 'player', 'open ' + U.safeUrl(url));
            if (window.UI && UI.streamWaiting) UI.streamWaiting(true);
            window.Player.play(url, {
                live: opts.live,
                startAt: opts.startAt || 0,
                onTick: function (info) { if (token === state.playToken) onTick(info); },
                onEnd: function () {
                    if (token !== state.playToken) return;
                    if (typeof opts.onEnd === 'function') opts.onEnd();
                    else stopPlayer();
                },
                onError: function (msg) {
                    if (token !== state.playToken) return;
                    if (msg) lastMsg = msg;
                    if (U.log) U.log('E', opts.live ? 'live' : 'player', String(msg || 'playback error'));
                    /* Catch-up servers sometimes close a valid short HLS chunk
                       as an error. Continue from its real edge instead of
                       cycling through unrelated URL syntaxes. */
                    if (typeof opts.onInterrupt === 'function' && opts.onInterrupt()) return;
                    attempt();
                }
            }).then(function () {
                /* поток открылся — прошлые неудачи больше не считаем */
                if (token === state.playToken) {
                    if (U.log) U.log('I', opts.live ? 'live' : 'player', 'opened');
                    state.failCount = 0;
                    state.failAt = 0;
                    if (typeof opts.onOpened === 'function') opts.onOpened();
                }
            }, function (err) {
                if (token !== state.playToken) return;
                if (err && err.message) lastMsg = err.message;
                attempt();
            });
        }

        function attempt() {
            if (token !== state.playToken) return;
            if (i >= list.length) {
                /* Тихий второй круг: на переключении HD↔UHD сервер часто
                   отвечает не с первого раза — просто пробуем ещё раз,
                   не трогая экран и не показывая ошибок. */
                round++;
                if (round < 2) {
                    i = 0;
                    setTimeout(function () {
                        if (token !== state.playToken) return;
                        attempt();
                    }, 1200);
                    return;
                }
                if (typeof opts.onFail === 'function') opts.onFail();
                else playFail(lastMsg || T('err.stream'));
                return;
            }
            open(list[i++]);
        }
        attempt();
    }

    function playLive(channel, list) {
        if (!channel) return;
        refreshEpgIfStale(false);
        state.catchupCtx = null;
        var liveItems = (list && list.length ? list : items('live')) || [];
        state.liveCtx = { list: liveItems, id: channel.id };
        state.now = { key: '', live: true };
        U.storageSet('lastLive', { id: channel.id, name: channel.name });
        state.lastLiveTry = { list: liveItems, id: channel.id, at: Date.now() };
        var variants = [state.provider.streamUrl(channel)];
        if (state.provider.kind === 'xtream') {
            variants.push(state.provider.streamUrl(channel, { ts: true }));
        }
        UI.openPlayer(channel.name, '', { icon: channel.icon, live: true, audio: isAudioChannel(channel) });
        playVariants(variants, { live: true });
        /* Глубокий EPG и utc/lutc не проверяем при обычном просмотре.
           timeshift из M3U достаточен; сеть трогаем при открытии архива. */
        function paintLiveOsd(list2) {
            if (!state.now || !state.now.live || !state.liveCtx ||
                String(state.liveCtx.id) !== String(channel.id)) return false;
            var nn = EPG.nowNext(list2, Date.now());
            if (nn.now) { UI.setPlayerNow(nn.now.title, nn.now.stop, nn.now.start); return true; }
            if (nn.next) {
                UI.setPlayerSoon(T('epg.soon', { t: U.fmtClock(nn.next.start) }) + ' · ' + nn.next.title);
                return true;
            }
            if (list2 && list2[0]) {
                UI.setPlayerNow(list2[0].title, list2[0].stop, list2[0].start);
                return true;
            }
            return false;
        }
        /* Для текущего канала сразу спрашиваем лёгкий epgFor (1–2 дня) или
           уже загруженный кэш списка каналов, а если epgFor ничего не нашёл —
           добираем через 14-дневный epgDeepFor (и обновляем также строку списка). */
        var osdPainted = false;
        var cachedNow = state.epgCache[channelKey(channel)];
        if (cachedNow && cachedNow.list && cachedNow.list.length) {
            osdPainted = paintLiveOsd(cachedNow.list);
        }
        epgFor(channel).then(function (list2) {
            if (list2 && list2.length) {
                if (paintLiveOsd(list2)) osdPainted = true;
                if (window.UI && UI.paintChannelRowEpg) UI.paintChannelRowEpg(channel.id, list2);
                return;
            }
            /* Пустой now/next не является поводом загружать 14-дневный архив. */
            if (!osdPainted) UI.setPlayerNow('', 0);
        }).catch(function () {
            if (!osdPainted && state.now && state.now.live && state.liveCtx &&
                String(state.liveCtx.id) === String(channel.id)) UI.setPlayerNow('', 0);
        });
    }

    /* Радио и mp3-каналы: название рисуется поверх вместо видео. */
    function isAudioChannel(channel) {
        if (!channel) return false;
        var url = String(channel.url || '');
        if (!url && state.provider && state.provider.streamUrl) {
            try { url = String(state.provider.streamUrl(channel) || ''); } catch (e) {}
        }
        if (/\.(?:mp3|aac|m4a|ogg|oga|opus|flac)(?:[?#].*)?$/i.test(url)) return true;
        var tag = String((channel.group || '') + ' ' + (channel.name || ''));
        return /\b(?:radio|радио|mp3|audio)\b/i.test(tag);
    }

    function playVariantsFor(item) {
        var v = state.provider && state.provider.streamVariants ? state.provider.streamVariants(item) : null;
        if (!v || !v.length) v = [state.provider.streamUrl(item)];
        return v;
    }

    function playMovie(item, fromStart) {
        if (!item) return;
        state.catchupCtx = null;
        var key = resumeKey(item);
        state.now = { key: key, live: false };
        var pos = fromStart ? 0 : getResume(key);
        UI.openPlayer(item.name, T('player.movie'), { icon: item.icon, live: false });
        playVariants(playVariantsFor(item), { live: false, startAt: pos });
    }

    function playEpisode(ep, title, fromStart) {
        if (!ep) return;
        state.catchupCtx = null;
        var key = resumeKey(ep);
        state.now = { key: key, live: false };
        var pos = fromStart ? 0 : getResume(key);
        UI.openPlayer(title || ep.title, T('player.episode'), { icon: ep.icon, live: false });
        playVariants(playVariantsFor(ep), { live: false, startAt: pos });
    }

    /* Перемотка пальцем по полосе (js/android.js): ratio 0..1 от начала.
       В архиве с серверной перемоткой это переоткрывает поток с нужной секунды
       через seekCatchupBy, в фильме — обычный seek. */
    function seekToRatio(ratio) {
        if (!window.Player || !window.Player.isActive()) return false;
        ratio = Math.max(0, Math.min(1, Number(ratio) || 0));
        if (isCatchupPlaying()) {
            var cp = catchupProgress();
            if (!cp || !(cp.duration > 0)) return false;
            var targetRel = Math.max(0, Math.min(cp.duration - 2000, cp.duration * ratio));
            return seekCatchupBy(targetRel - cp.position);
        }
        var d = window.Player.duration ? (window.Player.duration() || 0) : 0;
        if (!(d > 0)) return false;
        window.Player.seek(Math.max(0, Math.min(d - 1000, Math.floor(d * ratio))));
        return true;
    }

    function fetchText(url, ms) {
        return U.request(url, { type: 'text', timeout: ms || 6000 }).then(function (t) {
            return t || '';
        }, function () { return ''; });
    }

    /* Сервер без архива часто игнорирует utc/lutc и отдаёт live-master.
       Архив узнаём по VOD/ENDLIST или по дочернему index-…/dvr-… плейлисту. */
    function looksArchive(text, liveText) {
        if (!text || text.indexOf('#EXTM3U') < 0) return false;
        if (liveText && text === liveText) return false;
        if (text.indexOf('#EXT-X-PLAYLIST-TYPE:VOD') >= 0) return true;
        if (text.indexOf('#EXT-X-PLAYLIST-TYPE:EVENT') >= 0) return true;
        if (text.indexOf('#EXT-X-ENDLIST') >= 0) return true;
        if (text.indexOf('#EXT-X-STREAM-INF') >= 0) {
            var m = /^([^\r\n#]+\.m3u8[^\r\n]*)$/mi.exec(text);
            return !!(m && /index-|dvr-|[?&](utc|start|from)=/i.test(m[1]));
        }
        /* Сервер отдал медиаплейлист напрямую (без master): архив отличаем
           от эфира по media-sequence 0 и сегментам на архивном пути —
           /arch/, dvr, timeshift или с utc/lutc в адресе. */
        if (text.indexOf('#EXTINF:') >= 0) {
            var seq = /#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/.exec(text);
            if (!seq) return false;
            var seg = /(?:https?:)?\/\/[^\s"'<>]+\/arch\/|\/(?:arch|dvr|timeshift)\/|[?&](?:utc|lutc)=/i.test(text);
            if (seg) return true;
            var liveMedia = liveText && liveText.indexOf('#EXTINF:') >= 0;
            return parseInt(seq[1], 10) === 0 && !liveMedia;
        }
        return false;
    }

    function pickCatchup(channel, prog, vars) {
        vars = vars && vars.length ? vars : (state.provider.catchupVariants(channel, prog) || []);
        if (!vars.length) return Promise.resolve('');
        var liveUrl = state.provider.kind === 'm3u' ? state.provider.streamUrl(channel) : '';
        var liveProbe = /\.m3u8?(\?|$)/i.test(liveUrl) ? fetchText(liveUrl, 5000) : Promise.resolve('');
        return liveProbe.then(function (liveText) {
            var i = 0, any = false;
            function next() {
                if (i >= vars.length) return any ? '' : (vars[0] || '');
                var url = vars[i++];
                if (!/\.m3u8?(\?|$)/i.test(url)) return url;
                return fetchText(url, 6000).then(function (text) {
                    if (text) any = true;
                    if (looksArchive(text, liveText)) return url;
                    return next();
                });
            }
            return next();
        });
    }

    /* M3U-плейлист без catchup-атрибутов: сервер всё равно может отдавать
       архив по utc/lutc. Проверяем один раз на канале — просим прошедшую
       часть текущей передачи и смотрим, архив ли это, а не прямой эфир.
       EPG для чужих плейлистов может отсутствовать: тогда пробуем простое
       окно «последний час». */
    function probeCatchup(channel) {
        if (!channel || channel.archiveProbed || canCatchup(channel)) {
            return Promise.resolve(false);
        }
        if (!state.provider || state.provider.kind !== 'm3u') return Promise.resolve(false);
        var liveUrl = '';
        try { liveUrl = state.provider.streamUrl(channel) || ''; } catch (e) {}
        if (!/\.m3u8?(\?|$)/i.test(liveUrl)) return Promise.resolve(false);
        channel.archiveProbed = true;
        return fetchText(liveUrl, 5000).then(function (liveText) {
            if (!liveText) return false;
            return epgFor(channel).then(function (list) {
                var now = Date.now();
                var end = now - 60000;
                var start = end - 3600000;
                var nn = EPG.nowNext(list || [], now);
                if (nn.now && nn.now.start < now) {
                    start = nn.now.start;
                    end = Math.min(nn.now.stop, now);
                }
                var target = {
                    start: start,
                    stop: end,
                    title: nn.now ? nn.now.title : '',
                    desc: nn.now ? nn.now.desc : ''
                };
                var vars = state.provider.catchupVariants(channel, target) || [];
                var i = 0;
                function next() {
                    if (i >= vars.length) return Promise.resolve(false);
                    var url = vars[i++];
                    if (!/\.m3u8?(\?|$)/i.test(url)) return Promise.resolve(false);
                    return fetchText(url, 6000).then(function (text) {
                        if (looksArchive(text, liveText)) return true;
                        return next();
                    });
                }
                return next();
            });
        }).then(function (ok) {
            if (ok) {
                channel.archive = channel.archive || 7;
                channel.catchup = channel.catchup || 'default';
                archMapSave(channel);
            }
            return ok;
        }, function () { return false; });
    }
    /* Дальше потоки открываются без проверки ссылок: проверка занимает
       секунды, и именно из-за неё архив моргал чёрным на каждой склейке. */
    function catchupLinks(channel, target, ctx) {
        var vars = (state.provider.catchupVariants(channel, target) || []).filter(function (v) { return !!v; });
        var idx = ctx ? ctx.varIdx : -1;
        if (idx > 0 && idx < vars.length) {
            var pick = vars.splice(idx, 1)[0];
            vars.unshift(pick);
        }
        return vars;
    }

    function nextProgram(ctx, after) {
        var list = ctx && ctx.schedule;
        if (!list || !list.length) return null;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].start >= after - 1000) return list[i];
        }
        return null;
    }

    function programNear(ctx, ts) {
        var list = ctx && ctx.schedule;
        if (!list || !list.length) return null;
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (p && ts >= p.start && ts < p.stop) return p;
        }
        return null;
    }

    /* Архив догнал эфир: меняем поток молча, без плашки и без паузы
       интерфейса — зритель просто продолжает смотреть канал. */
    function catchupBackLive(channel, ctx, reason, reachedLive) {
        if (!ctx || state.now !== ctx.now) return;
        if (U.log) U.log('I', 'archive', 'return live · ' + (reason || 'archive edge') +
            ' · ' + ((channel && channel.name) || 'channel'));
        state.catchupCtx = null;
        playLive(channel, ctx.list);
        if (reachedLive) setTimeout(function () { UI.toast(T('toast.reachedLive')); }, 300);
    }

    /* На части IPTV-серверов (Flussonic/Nimble/M3U с ?utc=… или .ts) Tizen AVPlay
       отдаёт getDuration() === 0 и игнорирует av.seekTo(), потому что поток идёт
       без VOD ENDLIST как timeshift с заданной секунды. Тогда перематываем
       серверным смещением времени начала (?utc=… / index-…) без потери передачи! */
    var catchupSeekTimer = null;

    function isCatchupPlaying() {
        return !!(state.now && state.now.catchup && state.catchupCtx && state.catchupCtx.channel && state.catchupCtx.prog);
    }

    /* HLS-архив на Samsung нередко начинает native position не с нуля, а с
       временной метки первого сегмента (например, 22 секунды). Для интерфейса
       это не просмотренное время: запоминаем стартовое значение каждого
       заново открытого архивного потока и вычитаем его. */
    function catchupStreamPosition(ctx) {
        var raw = window.Player.position ? (window.Player.position() || 0) : 0;
        if (!state.provider || state.provider.kind !== 'm3u') return raw;
        if (ctx.playerBasePosition === undefined || ctx.playerBasePosition === null) {
            ctx.playerBasePosition = raw;
        }
        return Math.max(0, raw - ctx.playerBasePosition);
    }

    function catchupProgress() {
        var ctx = state.catchupCtx;
        if (!isCatchupPlaying()) return null;
        var prog = ctx.prog;
        /* Пока пользователь быстро нажимает перемотку, старый поток ещё играет
           до окончания debounce (550 мс). Его onTick раньше перерисовывал полосу
           старой позицией, из-за чего она прыгала назад-вперёд. В этот короткий
           период показываем уже выбранную целевую позицию. */
        if (ctx.pendingAbs !== undefined && ctx.pendingAbs !== null) {
            return {
                position: Math.max(0, Math.min(prog.stop - prog.start, ctx.pendingAbs - prog.start)),
                duration: Math.max(0, prog.stop - prog.start),
                nativeSeekable: false
            };
        }
        var startAbs = ctx.startAbs || prog.start;
        var relPos = catchupStreamPosition(ctx);
        var nativeDur = window.Player.duration ? (window.Player.duration() || 0) : 0;
        var progDur = Math.max(0, (prog.stop || 0) - (prog.start || 0));
        var offsetInProg = Math.max(0, startAbs - prog.start);
        /* Если плеер уже открыл поток с середины (через серверную перемотку) или
           сервер не отдал общую длительность (nativeDur <= 0), считаем позицию и
           длительность относительно самой передачи. */
        var useVirtual = ctx.serverSeeked || !(nativeDur > 10000);
        return {
            position: useVirtual ? (offsetInProg + relPos) : relPos,
            duration: useVirtual ? progDur : nativeDur,
            /* M3U-архивы часто притворяются обычным VOD и сообщают duration,
               но Samsung AVPlay игнорирует seekTo для такого HLS. Для M3U
               всегда перематываем серверной временной меткой; нативный seek
               оставляем Xtream/VOD, где это действительно файл. */
            nativeSeekable: state.provider && state.provider.kind !== 'm3u' &&
                !ctx.serverSeeked && nativeDur > 10000
        };
    }

    function seekCatchupBy(deltaMs) {
        if (!isCatchupPlaying()) return false;
        var ctx = state.catchupCtx;
        var cp = catchupProgress();
        if (cp && cp.nativeSeekable) {
            var targetNative = Math.max(0, Math.min(cp.duration - 2000, cp.position + deltaMs));
            window.Player.seek(targetNative);
            return true;
        }
        /* Серверная перемотка архива: сдвигаем абсолютную метку времени и
           переоткрываем поток с нужной секунды (поддерживает переходы и в соседнюю передачу). */
        var baseAbs = ctx.pendingAbs !== undefined && ctx.pendingAbs !== null
            ? ctx.pendingAbs
            : ((ctx.startAbs || ctx.prog.start) + catchupStreamPosition(ctx));
        var nowTs = Date.now();
        var nextAbs = Math.max(ctx.prog.start, Math.min(nowTs - 5000, baseAbs + deltaMs));
        /* Если мотаем назад раньше начала текущей передачи, а в расписании есть предыдущая — переходим в неё */
        if (baseAbs + deltaMs < ctx.prog.start && ctx.schedule && ctx.schedule.length) {
            var prev = programNear(ctx, baseAbs + deltaMs);
            if (prev) {
                ctx.prog = prev;
                nextAbs = Math.max(prev.start, baseAbs + deltaMs);
            }
        } else if (baseAbs + deltaMs >= ctx.prog.stop && baseAbs + deltaMs < nowTs - 5000 && ctx.schedule && ctx.schedule.length) {
            var nxt = programNear(ctx, baseAbs + deltaMs);
            if (nxt) {
                ctx.prog = nxt;
                nextAbs = Math.max(nxt.start, baseAbs + deltaMs);
            }
        }
        ctx.pendingAbs = nextAbs;
        ctx.serverSeeked = true;
        if (U.log) U.log('I', 'archive', 'seek ' + (deltaMs >= 0 ? '+' : '') +
            Math.round(deltaMs / 1000) + 's · target ' + new Date(nextAbs).toISOString());
        ctx.lastEdge = 0; /* сброс защиты от обрыва, чтобы откат назад не считался сбоем */
        var progDur = Math.max(1000, (ctx.prog.stop || 0) - (ctx.prog.start || 0));
        UI.updatePlayerProgress({
            live: false,
            position: Math.max(0, nextAbs - ctx.prog.start),
            duration: progDur
        });
        if (catchupSeekTimer) clearTimeout(catchupSeekTimer);
        catchupSeekTimer = setTimeout(function () {
            catchupSeekTimer = null;
            if (!isCatchupPlaying() || state.catchupCtx !== ctx) return;
            var targetAbs = ctx.pendingAbs;
            ctx.pendingAbs = null;
            if (targetAbs === undefined || targetAbs === null) return;
            if (targetAbs >= Date.now() - 5000) {
                catchupBackLive(ctx.channel, ctx, 'seek reached live', true);
                return;
            }
            playCatchupFast(ctx.channel, ctx.prog, targetAbs, ctx);
        }, 550);
        return true;
    }

    function playCatchupFast(channel, prog, fromAbs, ctx) {
        if (!ctx || state.now !== ctx.now || !channel || !prog) return;
        var nowTs = Date.now();
        var start = Math.max(prog.start, fromAbs || prog.start);
        var stop = Math.min(prog.stop, nowTs);
        if (stop - start < 3000) { catchupBackLive(channel, ctx); return; }
        var changed = !ctx.prog || ctx.prog.start !== prog.start;
        ctx.prog = prog;
        ctx.startAbs = start;
        ctx.requestStop = stop;
        ctx.playerBasePosition = null;
        if (start > prog.start + 2000) ctx.serverSeeked = true;
        var target = { start: start, stop: stop, title: prog.title, desc: prog.desc };
        var links = catchupLinks(channel, target, ctx);
        if (U.log) U.log('I', 'archive', 'open · ' + (channel.name || 'channel') + ' · ' +
            (prog.title || 'programme') + ' · ' + new Date(start).toISOString() +
            '…' + new Date(stop).toISOString() + ' · variants=' + links.length);
        if (!links.length) { catchupBackLive(channel, ctx, 'no variants'); return; }
        if (changed) UI.setPlayerNow(prog.title, prog.stop, prog.start);
        playVariants(links, {
            live: false,
            onOpened: function () { ctx.chunkOpenedAt = Date.now(); },
            onEnd: function () { continueCatchup(false); },
            onInterrupt: function () {
                /* An immediate failure means this URL form is unsupported and
                   must fall through to the next variant. A chunk that played
                   for several seconds is valid; resume at its measured edge. */
                if (!ctx.chunkOpenedAt || Date.now() - ctx.chunkOpenedAt < 5000) return false;
                continueCatchup(true);
                return true;
            },
            onFail: function () {
                if (U.log) U.log('E', 'archive', 'all stream variants failed');
                catchupBackLive(channel, ctx, 'stream failure');
            }
        });
    }

    function playCatchup(channel, prog, fromTs, list, silent, schedule) {
        if (!channel || !prog) return;
        var liveItems = list && list.length ? list : ((state.liveCtx && state.liveCtx.list) || items('live') || []);
        state.liveCtx = { list: liveItems, id: channel.id };
        state.now = { key: '', live: false, catchup: true };
        var now = state.now;
        /* текущая передача ещё не закончилась: не просим у сервера будущее */
        var start = Math.max(prog.start, fromTs || prog.start);
        var end = Math.min(prog.stop, Date.now());
        var target = { start: start, stop: end, title: prog.title, desc: prog.desc };
        var vars = state.provider.catchupVariants(channel, target) || [];
        if (U.log) U.log('I', 'archive', 'select · ' + (channel.name || 'channel') + ' · ' +
            (prog.title || 'programme') + ' · ' + new Date(start).toISOString() +
            '…' + new Date(end).toISOString() + ' · variants=' + vars.length);
        state.catchupCtx = {
            channel: channel, prog: prog, list: liveItems, now: now, startAbs: start,
            requestStop: end, schedule: schedule || null, varIdx: -1, playerBasePosition: null
        };
        if (!silent) {
            UI.openPlayer(channel.name,
                U.dayLabel(prog.start) + ' · ' + U.fmtClock(prog.start) + ' · ' + prog.title,
                { icon: channel.icon, live: false, catchup: true });
        }
        pickCatchup(channel, target, vars).then(function (url) {
            if (state.now !== now || !state.catchupCtx) return;
            if (!url) {
                if (silent) {
                    state.catchupCtx = null;
                    playLive(channel, liveItems);
                } else {
                    stopPlayer();
                    UI.toast(T('epg.noArchive'), true);
                }
                return;
            }
            state.catchupCtx.varIdx = vars.indexOf(url);
            if (U.log) U.log('I', 'archive', 'variant=' + state.catchupCtx.varIdx + ' selected');
            /* После предварительной проверки выбран только один URL. Если
               AVPlay потеряет его позже, обязательно возвращаемся в эфир,
               иначе экран остаётся в архивном режиме без активного потока. */
            playVariants([url], {
                live: false,
                onEnd: continueCatchup,
                onFail: function () {
                    if (U.log) U.log('E', 'archive', 'selected stream failed');
                    catchupBackLive(channel, state.catchupCtx, 'selected stream failure');
                }
            });
        });
    }

    /* Передача закончилась — сразу включаем следующую, а догнав прямой эфир,
       продолжаем смотреть канал, пока зритель сам не выключит. Если сервер
       отдал архив куском до момента запроса, докручиваем остаток передачи
       с места обрыва. Список передач берём из уже открытого гида, поэтому
       на склейке нет ни одного сетевого запроса. */
    function continueCatchup(interrupted) {
        var ctx = state.catchupCtx;
        if (!ctx || !ctx.now || state.now !== ctx.now) { stopPlayer(); return; }
        var ch = ctx.channel;
        var prog = ctx.prog;
        /* lastPosition у HLS содержит ту же сегментную базу (те самые лишние
           10–30 секунд), поэтому край считаем по нормализованной позиции. */
        var playedRaw = window.Player.lastPosition ? window.Player.lastPosition() : 0;
        var played = (state.provider && state.provider.kind === 'm3u')
            ? Math.max(0, playedRaw - (ctx.playerBasePosition || 0)) : playedRaw;
        /* onstreamcompleted означает, что сервер отдал весь запрошенный нами
           диапазон. Для растущего архива это надёжнее native position: Tizen
           иногда возвращает сегментную базу и после вычитания получается ноль,
           из-за чего продолжение ошибочно открывалось снова с начала передачи. */
        var wallPlayed = ctx.chunkOpenedAt ? Math.max(0, Date.now() - ctx.chunkOpenedAt) : 0;
        var measuredEdge = (ctx.startAbs || prog.start) + Math.max(played, wallPlayed);
        /* A clean completion represents the requested range. On a server-side
           chunk interruption only advance by actually played/wall time. */
        var edge = !interrupted && ctx.requestStop && ctx.requestStop > measuredEdge
            ? ctx.requestStop : measuredEdge;
        var nowTs = Date.now();

        /* Поток оборвался там же, где начался: дальше не крутим один и тот
           же кусок по кругу, а тихо переходим в эфир. */
        if (ctx.lastEdge && edge <= ctx.lastEdge + 1500) { catchupBackLive(ch, ctx); return; }
        ctx.lastEdge = edge;

        /* Выбранная передача ещё не доиграна — досматриваем её до конца,
           не перескакивая в эфир. */
        if (edge < prog.stop - 1000) {
            playCatchupFast(ch, prog, edge, ctx);
            return;
        }
        if (edge >= nowTs - 5000) { catchupBackLive(ch, ctx, 'archive reached live', true); return; }

        var next = nextProgram(ctx, prog.stop);
        if (next && edge > next.stop + 1000) {
            var at = programNear(ctx, edge);
            if (at) next = at;
        }
        if (next && next.start <= nowTs + 60000) {
            playCatchupFast(ch, next, Math.max(next.start, edge), ctx);
            return;
        }
        /* У канала с архивом может совсем не быть EPG. Тогда продолжаем
           непрерывную временную сетку по 30 минут, не уходя в live на границе. */
        if (!next && prog.synthetic && edge < nowTs - 5000) {
            var syntheticNext = {
                start: prog.stop,
                stop: prog.stop + 30 * 60000,
                title: T('epg.noData'), desc: '', synthetic: true
            };
            if (!ctx.schedule) ctx.schedule = [];
            ctx.schedule.push(syntheticNext);
            playCatchupFast(ch, syntheticNext, Math.max(syntheticNext.start, edge), ctx);
            return;
        }
        /* Сетка из открытого гида кончилась — один раз перечитываем EPG,
           чтобы не уйти в эфир раньше времени. */
        if (ctx.epgTried) { catchupBackLive(ch, ctx); return; }
        ctx.epgTried = true;

        epgFor(ch).then(function (list) {
            if (!state.catchupCtx || state.now !== ctx.now) return;
            ctx.schedule = list;
            var nx = nextProgram(ctx, prog.stop);
            if (nx && edge > nx.stop + 1000) {
                var at2 = programNear(ctx, edge);
                if (at2) nx = at2;
            }
            if (nx && nx.start <= Date.now() + 60000) {
                playCatchupFast(ch, nx, Math.max(nx.start, edge), ctx);
            } else {
                catchupBackLive(ch, ctx);
            }
        }, function () {
            catchupBackLive(ch, ctx);
        });
    }

    function stopPlayer() {
        if (catchupSeekTimer) { clearTimeout(catchupSeekTimer); catchupSeekTimer = null; }
        saveResume();
        state.playToken++;
        state.catchupCtx = null;
        window.Player.stop();
        state.now = null;
        UI.closePlayer();
    }

    function liveAdjacent(dir) {
        var ctx = state.liveCtx;
        if (!ctx || !ctx.list || !ctx.list.length) return;
        var idx = -1;
        for (var i = 0; i < ctx.list.length; i++) {
            if (String(ctx.list[i].id) === String(ctx.id)) { idx = i; break; }
        }
        if (idx < 0) return;
        var next = ctx.list[idx + dir];
        if (!next) return;
        playLive(next, ctx.list);
    }

    function liveChannel() {
        var ctx = state.liveCtx;
        if (!ctx || !ctx.list) return null;
        for (var i = 0; i < ctx.list.length; i++) {
            if (String(ctx.list[i].id) === String(ctx.id)) return ctx.list[i];
        }
        return null;
    }

    /* PLAY в прямом эфире: включить текущую передачу с начала. */
    function playCurrentCatchup() {
        var ch = liveChannel();
        if (!ch || !canCatchup(ch)) return false;
        epgFor(ch).then(function (list) {
            var nowTs = Date.now();
            var nn = EPG.nowNext(list, nowTs);
            if (nn.now) playCatchup(ch, nn.now, 0, null, false, list);
            else {
                /* Архив может существовать без EPG. В таком случае кнопка PLAY
                   запускает текущий условный получасовой интервал с начала. */
                var step = 30 * 60000;
                var start = Math.floor(nowTs / step) * step;
                var slot = { start: start, stop: start + step, title: T('epg.noData'), desc: '', synthetic: true };
                playCatchup(ch, slot, 0, null, false, [slot]);
            }
        });
        return true;
    }

    /* ---------------- MAC / ID устройства ---------------- */

    function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    function normMacValue(v) {
        var s = String(v === undefined || v === null ? '' : v).toUpperCase().replace(/[^0-9A-F]/g, '');
        if (s.length !== 12 || s === '000000000000') return '';
        return s.match(/.{2}/g).join(':');
    }

    function macFromObject(obj, depth) {
        if (!obj || typeof obj !== 'object' || depth > 2) return '';
        for (var k in obj) {
            if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
            var v = obj[k];
            if (v && typeof v === 'object') {
                if (!/mac|eth|wifi/i.test(k)) continue;
                var nested = macFromObject(v, depth + 1);
                if (nested) return nested;
            } else if (typeof v === 'string' && /mac/i.test(k)) {
                var mac = normMacValue(v);
                if (mac) return mac;
            }
        }
        return '';
    }

    function readMac() {
        var net = window.webapis && window.webapis.network;
        if (!net) return '';
        var fns = ['getMac', 'getWiFiMac', 'getWifiMac', 'getEthernetMac', 'getMacAddress'];
        for (var i = 0; i < fns.length; i++) {
            try {
                if (typeof net[fns[i]] !== 'function') continue;
                var mac = normMacValue(net[fns[i]]());
                if (mac) return mac;
            } catch (e) {}
        }
        return '';
    }

    function readSystemProp(name) {
        return new Promise(function (resolve) {
            var done = false;
            var timer = null;
            function finish(value) {
                if (done) return;
                done = true;
                if (timer) { clearTimeout(timer); timer = null; }
                resolve(normMacValue(value));
            }
            try {
                if (!window.tizen || !window.tizen.systeminfo || !window.tizen.systeminfo.getPropertyValue) {
                    resolve('');
                    return;
                }
                timer = setTimeout(function () { finish(''); }, 3000);
                window.tizen.systeminfo.getPropertyValue(name, function (info) {
                    if (!info) { finish(''); return; }
                    finish(info.macAddress || info.mac || info.wifiMacAddress ||
                        info.ethernetMacAddress || info.hwAddress || macFromObject(info, 0) || '');
                }, function () { finish(''); });
            } catch (e) { finish(''); }
        });
    }

    /* На разных прошивках MAC лежит в NETWORK, WIFI_NETWORK или ETHERNET. */
    function systemMac() {
        return Promise.all([
            readSystemProp('NETWORK'),
            readSystemProp('WIFI_NETWORK'),
            readSystemProp('ETHERNET')
        ]).then(function (res) {
            return res[0] || res[1] || res[2] || '';
        });
    }

    function readDuid() {
        try {
            if (window.webapis && window.webapis.productinfo && window.webapis.productinfo.getDuid) {
                var d = String(window.webapis.productinfo.getDuid() || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                if (d.length >= 6) return 'ID-' + d.substr(0, 40);
            }
        } catch (e) {}
        return '';
    }

    function tryMac() {
        var mac = readMac();
        if (mac) return Promise.resolve(mac);
        return systemMac();
    }

    function saveAddress(addr) { U.storageSet('deviceAddr', addr); }

    function loadAddress() {
        var stored = U.storageGet('deviceAddr', null);
        if (stored && (stored.mac || stored.id)) {
            return { mac: String(stored.mac || ''), id: String(stored.id || '') };
        }
        var old = U.storageGet('deviceId', '');
        if (old) return { mac: '', id: String(old).toUpperCase() };
        return null;
    }

    function randomId() {
        return 'ID-' + U.hash(String(Date.now()) + Math.random()).toUpperCase().substr(0, 10);
    }

    /* Реальный MAC может появиться не сразу: сеть поднимается после старта приложения. */
    function detectAddress() {
        var delays = [0, 800, 2000, 4000];
        function attempt(i) {
            return tryMac().then(function (mac) {
                if (mac) return { mac: mac, id: readDuid() };
                var duid = readDuid();
                if (duid) return { mac: '', id: duid };
                if (i + 1 >= delays.length) return { mac: '', id: randomId() };
                return delay(delays[i + 1]).then(function () { return attempt(i + 1); });
            });
        }
        return attempt(0);
    }

    function applyAddress(a) {
        state.address = { mac: a.mac || '', id: a.id || '' };
        state.mac = state.address.mac || state.address.id;
        state.macKind = state.address.mac ? 'mac' : 'id';
        saveAddress(state.address);
        UI.setMac(state.mac, state.macKind, state.address.id);
    }

    /* Портал уже знает MAC устройства — его вводили в панели. Если телевизор
       не отдаёт MAC через web API, показываем и используем MAC из профиля. */
    function adoptPortalMac(mac) {
        if (!mac || state.address.mac) return;
        state.address.mac = mac;
        if (!state.address.id) state.address.id = readDuid();
        applyAddress(state.address);
    }

    function addressId() {
        return state.address.mac || state.address.id || state.mac || '';
    }

    function ensureAddress() {
        if (state.address.mac || state.address.id) return Promise.resolve(state.address);
        if (state.addressPending) return state.addressPending;
        var stored = loadAddress();
        if (stored) {
            /* Старый кэш мог сохранить только ID — сразу подхватываем MAC, если он есть. */
            if (!stored.mac) {
                var mac = readMac();
                if (mac) stored.mac = mac;
            }
            applyAddress(stored);
            return Promise.resolve(state.address);
        }
        state.addressPending = detectAddress().then(function (a) {
            state.addressPending = null;
            applyAddress(a);
            return state.address;
        }, function (e) {
            state.addressPending = null;
            throw e;
        });
        return state.addressPending;
    }

    function getMac() {
        return ensureAddress().then(function () { return addressId(); });
    }

    /* Если MAC не отдался на старте, пробуем снова: сеть может подняться позже. */
    function useMac(mac) {
        if (!mac || state.address.mac) return;
        state.address.mac = mac;
        if (!state.address.id) state.address.id = readDuid();
        applyAddress(state.address);
        if (!UI.isBlocked()) checkConfig(false);
    }

    function watchMac() {
        if (state.macTimer) return;
        var kicks = [2500, 6000];
        for (var k = 0; k < kicks.length; k++) {
            (function (ms) {
                setTimeout(function () {
                    if (!state.address.mac) tryMac().then(useMac);
                }, ms);
            })(kicks[k]);
        }
        state.macTimer = setInterval(function () {
            if (state.address.mac) {
                clearInterval(state.macTimer);
                state.macTimer = null;
                return;
            }
            tryMac().then(useMac);
        }, 10000);
    }

    /* Сеть на телевизоре может подняться позже старта: как только она
       появилась или сменилась, пробуем получить MAC ещё раз. */
    function watchNetwork() {
        try {
            var net = window.webapis && window.webapis.network;
            if (!net || !net.addNetworkStateChangeListener) return;
            net.addNetworkStateChangeListener(function () {
                if (!state.address.mac) tryMac().then(useMac);
            });
        } catch (e) {}
    }

    /* ---------------- обновление приложения ---------------- */

    function versionCompare(a, b) {
        var pa = String(a || '').split('.');
        var pb = String(b || '').split('.');
        var n = Math.max(pa.length, pb.length);
        for (var i = 0; i < n; i++) {
            var x = parseInt(pa[i] || '0', 10) || 0;
            var y = parseInt(pb[i] || '0', 10) || 0;
            if (x > y) return 1;
            if (x < y) return -1;
        }
        return 0;
    }

    function noteUpdate(info, manual) {
        if (!info || !info.version) return;
        state.latestVersion = String(info.version);
        state.updateUrl = info.url || '';
        U.storageSet('latestVersion', state.latestVersion);
        U.storageSet('updateUrl', state.updateUrl);
        var key = state.latestVersion;
        var newer = versionCompare(key, window.ANDROZON.version) > 0;
        if (!manual && UI.state.screen === 'boot') {
            /* на заставке пишем строкой внизу — без всплывающих сообщений;
               ответ портала снимает устаревшую строку, если её больше нет */
            UI.setBootInfo(window.ANDROZON.version, newer ? key : '');
            if (newer) U.storageSet('updateNotified', key);
            return;
        }
        if (!newer) return;
        if (manual) {
            UI.toast(T('update.available', { v: key }));
        } else if (U.storageGet('updateNotified', '') !== key) {
            U.storageSet('updateNotified', key);
            UI.toast(T('update.available', { v: key }));
        }
    }

    function checkUpdate(manual) {
        var base = String(window.ANDROZON.portal || '').replace(/\/+$/, '');
        if (!base) return Promise.resolve(null);
        if (!manual && state.updateChecking) return state.updateChecking;
        if (manual) UI.toast(T('update.checking'));
        var cur = encodeURIComponent(window.ANDROZON.version);
        var isAndr = window.ANDROZON && window.ANDROZON.platform === 'android';
        var fallbackUrl = base + '/update.php?current=' + cur + '&v=' + cur +
            (isAndr ? '&platform=android' : '');

        function fetchUpdateInfo() {
            if (!isAndr) return U.request(fallbackUrl, { type: 'json', timeout: 10000 });
            var apkUrl = base + '/apk/?current=' + cur + '&v=' + cur;
            return U.request(apkUrl, { type: 'json', timeout: 8000 }).then(function (res) {
                if (res && res.version) return res;
                return U.request(fallbackUrl, { type: 'json', timeout: 8000 }).then(function (r2) {
                    return (r2 && (r2.platform === 'android' || /\.apk(\?|$)/i.test(String(r2.url || ''))))
                        ? r2 : res;
                }, function () { return res; });
            }, function () {
                return U.request(fallbackUrl, { type: 'json', timeout: 8000 }).then(function (r2) {
                    return (r2 && (r2.platform === 'android' || /\.apk(\?|$)/i.test(String(r2.url || ''))))
                        ? r2 : { version: window.ANDROZON.version, url: '' };
                });
            });
        }

        var p = fetchUpdateInfo().then(function (res) {
            state.updateChecking = null;
            noteUpdate(res, manual);
            if (manual && (!res || !res.version ||
                versionCompare(res.version, window.ANDROZON.version) <= 0)) {
                UI.toast(T('update.latest'));
            }
            if (UI.state.screen === 'settings') UI.applyLang();
            return res;
        }, function () {
            state.updateChecking = null;
            if (manual) UI.toast(T('update.error'), true);
            return null;
        });
        if (!manual) state.updateChecking = p;
        return p;
    }

    /* Заставка не должна ждать: версию и известное обновление показываем
       сразу, а свежую проверку портала запускаем в фоне. */
    function bootUpdateInfo() {
        var latest = U.storageGet('latestVersion', '');
        state.latestVersion = latest || '';
        state.updateUrl = U.storageGet('updateUrl', '');
        UI.setBootInfo(window.ANDROZON.version, hasUpdate() ? updateVersion() : '');
    }

    /* Проверяем при каждом запуске: это один лёгкий запрос в фоне, зато
       строка об обновлении на заставке всегда актуальна. */
    function beginUpdateCheck() {
        checkUpdate(false);
    }

    function updateVersion() { return state.latestVersion || U.storageGet('latestVersion', ''); }

    function hasUpdate() {
        return versionCompare(updateVersion(), window.ANDROZON.version) > 0;
    }

    /* На Android скачиваем .apk с портала и запускаем обновление поверх без удаления;
       на WGT открываем адрес сборки (или сайт поддержки). */
    function openUpdate() {
        var version = updateVersion();
        function manual() { UI.toast(T('update.manual', { v: version })); }
        var base = String((window.ANDROZON && window.ANDROZON.portal) || '').replace(/\/+$/, '');
        var url = String(state.updateUrl || U.storageGet('updateUrl', '') || '').replace(/^\s+|\s+$/g, '');
        if (url && !/^https?:\/\//i.test(url) && base) {
            url = base + (url.charAt(0) === '/' ? '' : '/apk/') + url;
        }
        if (window.AndrozonNative && window.AndrozonNative.installUpdate) {
            var apkTarget = url;
            if (!apkTarget || /\.wgt(\?|$)/i.test(apkTarget) || !/^https?:\/\//i.test(apkTarget)) {
                apkTarget = base ? (base + '/apk/?download=1') : '';
            }
            if (apkTarget) {
                try {
                    if (window.AZDiag && window.AZDiag.log) {
                        window.AZDiag.log('UPDATER', 'openUpdate -> installUpdate(' + apkTarget + ')');
                    }
                    window.AndrozonNative.installUpdate(apkTarget);
                    return;
                } catch (eUpd) {
                    if (window.AZDiag && window.AZDiag.log) {
                        window.AZDiag.log('UPDATER', 'installUpdate throw: ' + eUpd);
                    }
                }
            }
        }
        if (!url) {
            var site = (window.ANDROZON.support && window.ANDROZON.support.site) || '';
            if (site) url = /^https?:\/\//i.test(site) ? site : 'https://' + site;
        }
        if (!url) { manual(); return; }
        try {
            if (window.tizen && window.tizen.application && window.tizen.ApplicationControl) {
                var ctrl = new window.tizen.ApplicationControl(
                    'http://tizen.org/appcontrol/operation/view', url);
                window.tizen.application.launchAppControl(ctrl, null, function () {}, manual);
                return;
            }
        } catch (e) {}
        try {
            if (!window.open(url, '_blank')) manual();
        } catch (e2) {
            manual();
        }
    }

    /* ---------------- данные при запуске ---------------- */

    /* Плейлист перечитывается при каждом запуске приложения (start → provider),
       вручную — кнопкой «Обновить». Фонового ежедневного обновления нет. */

    function seriesInfo(item) {
        if (!state.provider) return Promise.reject(new Error(T('err.source')));
        return state.provider.seriesInfo(item);
    }

    function status() {
        if (!state.profile) return 'waiting';
        return state.status || 'ok';
    }

    /* Первый запуск приложения на этом телевизоре: от него считаются
       7 дней, в которые устройство должно быть активировано на портале. */
    function firstRun() { return state.firstRun; }

    function activationDeadline() {
        return state.firstRun ? state.firstRun + 7 * 86400 : 0;
    }

    function isActivated() { return !!state.profile && state.activated !== false; }

    function restart() {
        stopPolling();
        try {
            if ((window.Player && window.Player.isActive && window.Player.isActive()) || state.now) stopPlayer();
        } catch (e) {}
        state.profile = null;
        state.provider = null;
        state.status = 'waiting';
        state.loadedAt = 0;
        state.checking = false;
        resetData();
        UI.boot();
        /* если навигация на index.html не сработает — через секунду
           запускаем приложение внутри текущей страницы */
        var soft = setTimeout(function () { start(); }, 1200);
        if (window.AndrozonNative && window.AndrozonNative.reloadApp) {
            try { window.AndrozonNative.reloadApp(); return; } catch (e0) {}
        }
        try {
            window.location.replace(window.location.pathname + window.location.search);
        } catch (e) {
            clearTimeout(soft);
            start();
        }
    }

    function exit() {
        try {
            if (window.tizen && window.tizen.application) {
                window.tizen.application.getCurrentApplication().exit();
                return;
            }
        } catch (e) {}
        window.close();
    }

    function init() {
        UI.init();
        state.favs = U.storageGet('favs', {}) || {};

        state.firstRun = parseInt(U.storageGet('firstRun', 0), 10) || 0;
        if (!state.firstRun) {
            state.firstRun = Math.floor(Date.now() / 1000);
            U.storageSet('firstRun', state.firstRun);
        }

        var savedLang = U.storageGet('lang', '');
        window.I18N.set(savedLang || 'en');
        UI.applyLang();
        UI.boot(T('boot.starting'), 8);

        start();
        watchMac();
        watchNetwork();
        ensureAddress().then(function () {
            if (!state.provider) checkConfig(false);
        });

        document.addEventListener('visibilitychange', function () {
            if (document.hidden && window.Player.isActive() && !window.Player.isPaused()) {
                window.Player.togglePause();
            }
            if (!document.hidden) {
                /* Телевизор мог сутками висеть в фоне: каталог считаем
                   устаревшим, вкладка видеотеки перечитает его при входе. */
                state.libAt.movies = 0;
                state.libAt.series = 0;
                /* JS timers are suspended while Samsung TV is off/backgrounded.
                   Refresh EPG immediately on wake instead of waiting for the
                   user to reload the whole playlist. */
                refreshEpgIfStale(false);
            }
        });
    }

    return {
        init: init,
        getProfile: function () { return state.profile; },
        cats: cats,
        items: items,
        ensureTab: ensureTab,
        isLoaded: isLoaded,
        isLazy: isLazy,
        catReady: catReady,
        ensureCat: ensureCat,
        canLoadMore: canLoadMore,
        catTotal: catTotal,
        loadMore: loadMore,
        searchVod: searchVod,
        scanInfo: scanInfo,
        startScan: startScan,
        newArrivals: newArrivals,
        ensureNew: ensureNew,
        vodTabs: vodTabs,
        epgFor: epgFor,
        epgCached: function (ch) {
            if (!ch) return null;
            if (ch.compactEpg && ch.compactEpg.length &&
                Date.now() - Number(ch.compactEpgAt || 0) < EPG_TTL) return ch.compactEpg;
            var stable = state.epgNowById[String(ch.epgId || '')];
            if (stable && stable.list && Date.now() - stable.at < EPG_TTL) return stable.list;
            var key = channelKey(ch);
            var hit = state.epgCache[key];
            if (hit && hit.list && hit.list.length && Date.now() - hit.at < EPG_TTL) return hit.list;
            var deep = state.epgDeepCache[key];
            if (deep && deep.list && deep.list.length && Date.now() - deep.at < EPG_DEEP_TTL) return deep.list;
            return null;
        },
        epgDeepFor: epgDeepFor,
        prefetchEpg: prefetchEpg,
        canCatchup: canCatchup,
        probeCatchup: probeCatchup,
        seriesInfo: seriesInfo,
        tmdbFor: tmdbFor,
        details: vodDetails,
        resumeFor: resumeFor,
        isWatched: isWatched,
        playLive: playLive,
        playMovie: playMovie,
        playEpisode: playEpisode,
        playCatchup: playCatchup,
        seekCatchupBy: seekCatchupBy,
        seekToRatio: seekToRatio,
        seriesResume: seriesResume,
        stopPlayer: stopPlayer,
        liveAdjacent: liveAdjacent,
        liveChannel: liveChannel,
        playCurrentCatchup: playCurrentCatchup,
        liveContext: function () { return state.liveCtx; },
        toggleFavorite: toggleFavorite,
        favoriteItems: favoriteItems,
        isFavorite: isFavorite,
        hasFavorites: hasFavorites,
        getMac: getMac,
        setLang: setLang,
        checkSettings: checkSettings,
        checkUpdate: checkUpdate,
        updateVersion: updateVersion,
        hasUpdate: hasUpdate,
        openUpdate: openUpdate,
        refreshAll: refreshAll,
        status: status,
        firstRun: firstRun,
        activationDeadline: activationDeadline,
        isActivated: isActivated,
        restart: restart,
        exit: exit
    };
})();

document.addEventListener('DOMContentLoaded', function () {
    App.init();
});
