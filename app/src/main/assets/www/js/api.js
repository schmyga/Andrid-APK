var API = (function () {
    'use strict';

    var U = window.U;

    function normalizeHost(h) {
        h = String(h || '').trim();
        if (!h) return '';
        if (!/^https?:\/\//i.test(h)) h = 'http://' + h;
        return h.replace(/\/+$/, '');
    }

    function enc(s) { return encodeURIComponent(String(s === undefined || s === null ? '' : s)); }

    function playlistList(p) {
        var out = [];
        var src = p && p.playlists;
        if (src && src.length) {
            for (var i = 0; i < src.length; i++) {
                var it = src[i];
                if (!it) continue;
                var url = String(typeof it === 'string' ? it : (it.url || '')).replace(/^\s+|\s+$/g, '');
                if (!url) continue;
                out.push({ name: typeof it === 'string' ? '' : String(it.name || '').replace(/^\s+|\s+$/g, ''), url: url });
            }
        }
        var single = p && (p.liveUrl || p.m3u || p.url);
        if (!out.length && single) out.push({ name: '', url: String(single) });
        return out;
    }

    function fillCreds(url, user, pass) {
        var out = String(url || '');
        if (out.indexOf('{user}') < 0 && out.indexOf('{pass}') < 0) return out;
        return out.split('{user}').join(enc(user)).split('{pass}').join(enc(pass));
    }

    function basicAuth(user, pass) {
        try { return 'Basic ' + btoa(String(user) + ':' + String(pass)); } catch (e) { return ''; }
    }

    function normCats(list) {
        var out = [];
        if (!list || !list.length) return out;
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            if (!c) continue;
            var id = c.category_id !== undefined ? String(c.category_id) : String(c.id);
            var name = c.category_name !== undefined ? c.category_name : c.name;
            out.push({ id: id, name: name || U.tr('cat.untitled') });
        }
        return out;
    }

    function byName(a, b) {
        return String(a.name).toLowerCase() < String(b.name).toLowerCase() ? -1 : 1;
    }

    /* «4. RU Кинозал» → «RU Кинозал»: номер группы нужен провайдеру
       для порядка, а человеку — только название. */
    function groupLabel(g) {
        var s = String(g || '').replace(/^\s+|\s+$/g, '');
        var m = /^\d+\s*[.)\-]\s*(.+)$/.exec(s);
        return (m && m[1].replace(/^\s+|\s+$/g, '')) || s;
    }

    /* Неблокирующая обработка длинных списков: чанки по ~10 мс не дают
       телевизору «замерзать» на каталоге из 10–30 тысяч позиций. */
    function mapChunked(list, stepFn) {
        return new Promise(function (resolve) {
            var out = [];
            var i = 0;
            var len = (list && list.length) || 0;
            function step() {
                var deadline = Date.now() + 10;
                while (i < len) {
                    var res = stepFn(list[i], i);
                    i++;
                    if (res) out.push(res);
                    if (i < len && (i & 127) === 0 && Date.now() >= deadline) {
                        setTimeout(step, 4);
                        return;
                    }
                }
                resolve(out);
            }
            if (len <= 300) {
                for (i = 0; i < len; i++) {
                    var r = stepFn(list[i], i);
                    if (r) out.push(r);
                }
                resolve(out);
            } else {
                setTimeout(step, 0);
            }
        });
    }

    /* Повтор сетевого запроса при временном сбое или перегрузке сервера */
    function requestRetry(fn, retries, baseDelay) {
        var attempt = 0;
        var max = retries || 2;
        function run() {
            return fn().catch(function (err) {
                if (attempt >= max) throw err;
                attempt++;
                return new Promise(function (resolve) {
                    setTimeout(resolve, (baseDelay || 1200) * attempt);
                }).then(run);
            });
        }
        return run();
    }

    /* ======================= Xtream ======================= */

    function Xtream(p) {
        this.p = p;
        this.kind = 'xtream';
        this.host = normalizeHost(p.host);
        this.auth = 'username=' + enc(p.user) + '&password=' + enc(p.pass);
        this.media24 = isMedia24(p) ? m24Create(media24Config(p)) : null;
    }

    Xtream.prototype.api = function (action, extra, customTimeout) {
        /* каталог видеотеки — мимо кэша: новые фильмы должны появляться
           сразу, а не через сутки */
        var isVodList = /^get_(vod_streams|series)$/i.test(action || '');
        var bust = /^get_(vod|series)/i.test(action || '') ? '&_=' + Date.now() : '';
        var url = this.host + '/player_api.php?' + this.auth +
            (action ? '&action=' + action : '') + (extra || '') + bust;
        var opts = { type: 'json', timeout: customTimeout || (isVodList ? 45000 : 30000) };
        if (bust) opts.headers = { 'Cache-Control': 'no-cache' };
        return requestRetry(function () { return U.request(url, opts); }, 2, 1200);
    };

    Xtream.prototype.loadLive = function () {
        var self = this;
        var catsP = self.api('get_live_categories').catch(function () { return []; });
        return Promise.all([catsP, self.api('get_live_streams')]).then(function (res) {
            var streams = res[1];
            if (!streams || !streams.length) throw new Error(U.tr('err.noChannels'));
            return mapChunked(streams, function (s, i) {
                if (!s) return null;
                var arch = parseInt(s.tv_archive, 10) === 1
                    ? (parseInt(s.tv_archive_duration, 10) || 7) : 0;
                return {
                    id: String(s.stream_id),
                    name: s.name || U.tr('cat.channel'),
                    icon: String(s.stream_icon || '').trim(),
                    cat: String(s.category_id === undefined ? '0' : s.category_id),
                    num: parseInt(s.num, 10) || (i + 1),
                    archive: arch,
                    epgId: s.epg_channel_id || '',
                    kind: 'live'
                };
            }).then(function (channels) {
                channels.sort(function (a, b) {
                    if (a.num !== b.num) return a.num - b.num;
                    return byName(a, b);
                });
                return { cats: normCats(res[0]), items: channels, epgUrl: '' };
            });
        });
    };

    Xtream.prototype.loadVod = function () {
        var self = this;
        if (self.media24) return self.media24.loadVod();
        var catsP = self.api('get_vod_categories').catch(function () { return []; });
        return Promise.all([catsP, self.api('get_vod_streams')]).then(function (res) {
            var list = res[1] || [];
            return mapChunked(list, function (s) {
                if (!s) return null;
                return {
                    id: String(s.stream_id),
                    name: s.name || U.tr('cat.untitled'),
                    original: s.original_name || '',
                    icon: s.stream_icon || s.cover || '',
                    cat: String(s.category_id === undefined ? '0' : s.category_id),
                    ext: s.container_extension || 'mp4',
                    rating: s.rating || '',
                    year: s.year || '',
                    country: s.country || '',
                    genre: s.genre || '',
                    quality: s.quality || '',
                    added: m24Time(s, ['added', 'last_modified', 'created', 'create_date',
                        'published', 'published_at', 'ts', 'timestamp']),
                    kind: 'movie'
                };
            }).then(function (items) {
                return { cats: normCats(res[0]), items: items };
            });
        });
    };

    Xtream.prototype.loadSeries = function () {
        var self = this;
        if (self.media24) return self.media24.loadSeries();
        var catsP = self.api('get_series_categories').catch(function () { return []; });
        return Promise.all([catsP, self.api('get_series')]).then(function (res) {
            var list = res[1] || [];
            return mapChunked(list, function (s) {
                if (!s) return null;
                return {
                    id: String(s.series_id),
                    name: s.name || U.tr('cat.untitled'),
                    original: s.original_name || '',
                    icon: s.cover || '',
                    cat: String(s.category_id === undefined ? '0' : s.category_id),
                    plot: s.plot || '',
                    rating: s.rating || '',
                    year: s.year || '',
                    country: s.country || '',
                    genre: s.genre || '',
                    quality: s.quality || '',
                    added: m24Time(s, ['last_modified', 'added', 'created', 'create_date',
                        'published', 'published_at', 'ts', 'timestamp']),
                    kind: 'series'
                };
            }).then(function (items) {
                return { cats: normCats(res[0]), items: items };
            });
        });
    };

    Xtream.prototype.seriesInfo = function (item) {
        if (this.media24) return this.media24.seriesInfo(item);
        var id = item && item.id !== undefined ? item.id : item;
        return this.api('get_series_info', '&series_id=' + enc(id)).then(function (r) {
            var seasons = [];
            var eps = (r && r.episodes) || {};
            var keys = Object.keys(eps).map(function (k) { return parseInt(k, 10); })
                .filter(function (n) { return !isNaN(n); })
                .sort(function (a, b) { return a - b; });
            for (var i = 0; i < keys.length; i++) {
                var num = keys[i];
                var raw = eps[String(num)] || eps[num] || [];
                var list = [];
                for (var j = 0; j < raw.length; j++) {
                    var e = raw[j];
                    if (!e) continue;
                    list.push({
                        id: String(e.id),
                        num: parseInt(e.episode_num, 10) || (j + 1),
                        title: e.title || (U.tr('series.episode') + ' ' + (j + 1)),
                        ext: e.container_extension || 'mp4',
                        plot: (e.info && e.info.plot) || '',
                        dur: (e.info && e.info.duration) || '',
                        icon: (e.info && e.info.movie_image) || '',
                        kind: 'episode'
                    });
                }
                seasons.push({ num: num, episodes: list });
            }
            return { info: (r && r.info) || {}, seasons: seasons };
        });
    };

    Xtream.prototype.epg = function (channel) {
        return this.api('get_simple_data_table', '&stream_id=' + enc(channel.id)).then(function (r) {
            var list = (r && r.epg_listings) || [];
            var out = [];
            for (var i = 0; i < list.length; i++) {
                var e = list[i];
                var start = parseInt(e.start_timestamp, 10) * 1000;
                var stop = parseInt(e.stop_timestamp, 10) * 1000;
                if (!start) {
                    var d = new Date(String(e.start || '').replace(' ', 'T'));
                    start = d.getTime();
                    var d2 = new Date(String(e.end || '').replace(' ', 'T'));
                    stop = d2.getTime();
                }
                if (!start) continue;
                if (!stop || stop <= start) stop = start + 3600000;
                out.push({
                    start: start,
                    stop: stop,
                    title: U.decodeB64Utf8(e.title) || U.tr('cat.untitled'),
                    desc: U.decodeB64Utf8(e.description) || ''
                });
            }
            out.sort(function (a, b) { return a.start - b.start; });
            return out;
        });
    };

    Xtream.prototype.xmltvUrl = function () {
        return this.host + '/xmltv.php?' + this.auth;
    };

    Xtream.prototype.streamUrl = function (item, options) {
        if (item && item.url) return item.url;
        var out = (this.p.output || 'm3u8');
        if (options && options.ts) out = 'ts';
        if (item.kind === 'live') {
            return this.host + '/live/' + enc(this.p.user) + '/' + enc(this.p.pass) + '/' + item.id + '.' + out;
        }
        if (item.kind === 'movie') {
            return this.host + '/movie/' + enc(this.p.user) + '/' + enc(this.p.pass) + '/' + item.id + '.' + (item.ext || 'mp4');
        }
        if (item.kind === 'episode') {
            return this.host + '/series/' + enc(this.p.user) + '/' + enc(this.p.pass) + '/' + item.id + '.' + (item.ext || 'mp4');
        }
        return '';
    };

    Xtream.prototype.catchupVariants = function (channel, prog) {
        var out = [];
        var durMin = Math.max(1, Math.round((prog.stop - prog.start) / 60000));
        var base = this.host + '/timeshift/' + enc(this.p.user) + '/' + enc(this.p.pass) + '/' + durMin;
        out.push(base + '/' + U.xcDate(prog.start) + '/' + channel.id + '.ts');
        out.push(base + '/' + U.xcDate(prog.start) + '/' + channel.id + '.m3u8');
        var liveTs = this.streamUrl(channel, { ts: true });
        var liveM3u = this.streamUrl(channel);
        var s = Math.floor(prog.start / 1000);
        var e = Math.floor(prog.stop / 1000);
        out.push(liveM3u + '?start=' + s + '&end=' + e);
        out.push(liveTs + '?start=' + s + '&end=' + e);
        out.push(liveM3u + '?utc=' + s + '&lutc=' + e);
        if (this.p.catchupTemplate) {
            out.push(applyTemplate(this.p.catchupTemplate, channel, prog, this));
        }
        return unique(out);
    };

    /* ======================= M3U ======================= */

    /* Эпизод в названии: «Сериал S01E02», «Сериал 1x2», «Сериал. Сезон 1.
       Серия 2», «Сериал — Серия 5». Возвращает базу сериала, сезон и серию. */
    function parseEpisodeName(name) {
        var s = String(name || '').replace(/^\s+|\s+$/g, '');
        if (!s) return null;
        var m = /^(.*?)[\s._-]*\b[Ss]\s*(\d{1,2})\s*[._ -]?\s*[Ee]\s*(\d{1,3})\b/i.exec(s);
        if (!m) m = /^(.*?)[\s._-]+(\d{1,2})\s*[xх]\s*(\d{1,3})\b/i.exec(s);
        if (!m) {
            m = /^(.*?)[\s._-]*[(\[]?\s*(\d{1,2})\s*(?:сезон|season|staffel)[^\d]{0,16}(?:серия|эпизод|episode|folge)\s*(\d{1,3})\b/i.exec(s);
        }
        var season = 0, num = 0, base = '';
        if (m) {
            base = m[1];
            season = parseInt(m[2], 10) || 1;
            num = parseInt(m[3], 10) || 0;
        } else {
            m = /^(.*?)[\s._-]+(?:серия|эпизод|episode|folge)\s*(\d{1,3})\b/i.exec(s);
            if (!m) return null;
            base = m[1];
            season = 1;
            num = parseInt(m[2], 10) || 0;
        }
        base = base.replace(/[\s._\-—–(\[]+$/, '');
        if (!base || !num) return null;
        return { base: base, season: season, num: num };
    }

    function extFromUrl(url) {
        var m = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(String(url || ''));
        return m ? m[1].toLowerCase() : 'mp4';
    }

    /* «Большой дом (2014) S01E02. Название» → «Название»: маркер сезона/серии
       в интерфейсе уже показан отдельной колонкой. */
    function episodeTitle(name, base, num) {
        var tail = String(name || '').slice(String(base || '').length);
        tail = tail.replace(/^[\s._\-—–(\[)\]]+/, '')
            .replace(/^[Ss]\s*\d{1,2}\s*[._ -]?\s*[Ee]\s*\d{1,3}\b/, '')
            .replace(/^\d{1,2}\s*[xх]\s*\d{1,3}\b/i, '')
            .replace(/^\d{1,2}\s*(?:сезон|season|staffel)[^\d]{0,16}(?:серия|эпизод|episode|folge)\s*\d{1,3}\b/i, '')
            .replace(/^(?:серия|эпизод|episode|folge)\s*\d{1,3}\b/i, '')
            .replace(/^[\s._\-—–:.,]+/, '')
            .replace(/[\s._\-—–]+$/, '');
        return tail || (U.tr('series.episode') + ' ' + num);
    }

    function normName(s) {
        return String(s || '').toLowerCase().replace(/[^0-9a-zа-яёäöüß]+/g, '');
    }

    /* Группируем VOD-записи в фильмы и сериалы, чтобы вкладка «Сериалы»
       работала и для обычного M3U-плейлиста. */
    function groupVod(items) {
        var movies = [], order = [], groups = {};
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var ep = parseEpisodeName(it.name);
            var key = ep ? normName(ep.base) : '';
            if (!ep || !key) {
                it.id = 'v' + i;
                it.kind = 'movie';
                movies.push(it);
                continue;
            }
            var g = groups[key];
            if (!g) {
                g = groups[key] = {
                    key: key, name: ep.base, icon: it.icon || '', cat: it.cat,
                    idx: order.length, eps: []
                };
                order.push(key);
            }
            if (!g.icon && it.icon) g.icon = it.icon;
            g.eps.push({
                id: 'e' + i,
                season: ep.season,
                num: ep.num,
                title: episodeTitle(it.name, ep.base, ep.num),
                icon: it.icon || '',
                url: it.url,
                ext: extFromUrl(it.url),
                cat: it.cat,
                kind: 'episode'
            });
        }
        var series = [], cats = {}, seriesCats = [], movieCats = [];
        for (var j = 0; j < order.length; j++) {
            var gr = groups[order[j]];
            gr.eps.sort(function (a, b) {
                if (a.season !== b.season) return a.season - b.season;
                return a.num - b.num;
            });
            series.push({
                id: 'ms' + U.hash(gr.key),
                key: gr.key,
                name: gr.name,
                icon: gr.icon,
                cat: gr.cat,
                kind: 'series'
            });
            if (!cats[gr.cat]) {
                cats[gr.cat] = { id: gr.cat, name: groupLabel(gr.cat) || gr.cat };
                seriesCats.push(cats[gr.cat]);
            }
        }
        var mc = {};
        for (var k = 0; k < movies.length; k++) {
            var mcat = movies[k].cat;
            if (!mc[mcat]) {
                mc[mcat] = { id: mcat, name: groupLabel(mcat) || mcat };
                movieCats.push(mc[mcat]);
            }
        }
        return { movies: movies, series: series, groups: groups, movieCats: movieCats, seriesCats: seriesCats };
    }

    function M3U(p) {
        this.p = p;
        this.kind = 'm3u';
        this.lists = playlistList(p);
        var auth = String(p.vodAuth || 'basic').toLowerCase();
        this.vodAuth = (auth === 'query' || auth === 'none') ? auth : 'basic';
        this.media24 = isMedia24(p) ? m24Create(media24Config(p)) : null;
    }

    function parseExtinf(line) {
        var attrs = {};
        /* провайдеры пишут и tvg-logo="…", и tvg-logo=…, и tvg-logo='…' */
        var re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,"']+))/g;
        var m;
        while ((m = re.exec(line)) !== null) {
            attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2]
                : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
        }
        var name = '';
        var idx = line.lastIndexOf(',');
        if (idx >= 0) name = line.substring(idx + 1).trim();
        return { attrs: attrs, name: name };
    }

    function looksLikeVod(url) {
        /* mpd/ts не включаем: это ещё и live-адреса (DASH-каналы, TS-поток) */
        return /\.(mp4|mkv|avi|mov|m4v|webm|m2ts|mts|mpg|mpeg|wmv|flv|3gp|3g2|ogv|vob|vro|svi|divx|asf|f4v|rmvb)(\?|$)/i.test(url);
    }

    /* Плейлисты иногда ссылаются на файлы относительно своей папки. */
    function absoluteUrl(url, base) {
        var s = String(url || '').trim();
        if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
        if (s.indexOf('//') === 0) return 'http:' + s;
        if (!base) return s;
        if (s.charAt(0) === '/') {
            var m = /^(https?:\/\/[^\/?#]+)/i.exec(base);
            return m ? m[1] + s : s;
        }
        return String(base).replace(/[?#].*$/, '').replace(/[^\/]*$/, '') + s;
    }

    /* Числовой id потока: /128/index.m3u8, /live/user/pass/5005.m3u8,
       /128/tracks-v1a1/mono.m3u8. По нему провайдер часто отдаёт
       programme channel="…" в XMLTV. */
    function streamIdFromUrl(url) {
        var s = String(url || '');
        var m = /(?:^|\/)(\d+)(?:\/index[^?#]*|\.[a-z0-9]+)(?:[?#]|$)/i.exec(s);
        if (m) return m[1];
        m = /(?:^|\/)(\d+)\/(?:tracks|mono|playlist|chunklist|index)[^?#]*(?:[?#]|$)/i.exec(s);
        if (m) return m[1];
        m = /(?:^|\/)(\d+)(?:[?#]|$)/.exec(s);
        return m ? m[1] : '';
    }

    function epgUrlFromText(text) {
        var m = /(?:url-tvg|x-tvg-url)="([^"]+)"/i.exec(String(text || ''));
        return m ? m[1].split(',')[0].replace(/^\s+|\s+$/g, '') : '';
    }

    /* Живой плейлист провайдера часто без url-tvg, а в соседнем vod.m3u8
       или в стандартных XMLTV-адресах на том же домене EPG-ссылка есть. */
    function siblingVodUrl(url) {
        return String(url || '').replace(/([^\/?#]+)(\?[^#]*)?(#.*)?$/, 'vod.m3u8$2');
    }

    M3U.prototype.discoverEpg = function (listUrl) {
        var url = siblingVodUrl(listUrl);
        var originMatch = /^(https?:\/\/[^\/?#]+)/i.exec(String(listUrl || ''));
        var origin = originMatch ? originMatch[1] : '';
        var p = (!url || url === listUrl)
            ? Promise.resolve('')
            : U.request(url, { type: 'text', timeout: 8000 }).then(function (text) {
                return epgUrlFromText(text);
            }, function () { return ''; });
        return p.then(function (found) {
            if (found || !origin) return found || '';
            /* у части провайдеров (uplist/mylistbest и др.) гид лежит в корне домена как xmltv.xml.gz */
            var candidates = [origin + '/xmltv.xml.gz', origin + '/epg.xml.gz'];
            var idx = 0;
            function probeNext() {
                if (idx >= candidates.length) return Promise.resolve('');
                var cand = candidates[idx++];
                return new Promise(function (resolve) {
                    var xhr = new XMLHttpRequest();
                    var done = false;
                    function finish(ok) {
                        if (done) return;
                        done = true;
                        resolve(ok ? cand : '');
                    }
                    try { xhr.open('GET', cand, true); } catch (e) { finish(false); return; }
                    try { xhr.setRequestHeader('Range', 'bytes=0-15'); } catch (e2) {}
                    xhr.responseType = 'arraybuffer';
                    xhr.timeout = 5000;
                    xhr.onreadystatechange = function () {
                        if (xhr.readyState === 2 && xhr.status && xhr.status !== 200 && xhr.status !== 206) {
                            try { xhr.abort(); } catch (e3) {}
                            finish(false);
                        }
                    };
                    xhr.onload = function () {
                        if (xhr.status === 200 || xhr.status === 206) {
                            var b = xhr.response ? new Uint8Array(xhr.response) : null;
                            var isGzOrXml = b && b.length >= 2 &&
                                ((b[0] === 0x1f && b[1] === 0x8b) || b[0] === 0x3c);
                            finish(!!isGzOrXml);
                        } else finish(false);
                    };
                    xhr.onerror = xhr.ontimeout = xhr.onabort = function () { finish(false); };
                    try { xhr.send(); } catch (e4) { finish(false); }
                }).then(function (hit) {
                    return hit ? hit : probeNext();
                });
            }
            return probeNext();
        });
    };

    function parseM3U(text, asVod, base) {
        var lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
        var items = [], epgUrl = '', pending = null;
        var defCatchup = '', defCatchupSource = '', defCatchupDays = 0;
        var isAndroid = !!(window.ANDROZON && window.ANDROZON.platform === 'android');
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].replace(/^\s+|\s+$/g, '');
            if (!line) continue;
            var low = line.toLowerCase();
            if (low.indexOf('#extm3u') === 0) {
                var m = /(?:url-tvg|x-tvg-url|tvg-url)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(line);
                var epgRaw = m ? String(m[1] || m[2] || '') : '';
                if (epgRaw) epgUrl = epgRaw.split(',')[0].replace(/^\s+|\s+$/g, '');
                /* Во многих M3U (edem/ilook, glanz, tv.team, ottclub, siptv)
                   catchup/catchup-source/catchup-days заданы один раз в шапке #EXTM3U */
                var hdr = parseExtinf(line).attrs;
                defCatchup = hdr['catchup'] || hdr['catchup-type'] || defCatchup;
                defCatchupSource = hdr['catchup-source'] || defCatchupSource;
                var hRec = parseInt(hdr['tvg-rec'], 10) || 0;
                defCatchupDays = parseInt(hdr['catchup-days'] || hdr['timeshift'] ||
                    hdr['tvg-shift'] || '0', 10) || (hRec === 1 ? 7 : hRec) || defCatchupDays;
                continue;
            }
            if (low.indexOf('#extinf') === 0) {
                var info = parseExtinf(line);
                var a = info.attrs;
                var rawCatchup = a['catchup'] !== undefined ? a['catchup']
                    : (a['catchup-type'] !== undefined ? a['catchup-type'] : defCatchup);
                var rawDaysStr = a['catchup-days'] !== undefined ? a['catchup-days']
                    : (a['timeshift'] !== undefined ? a['timeshift']
                        : (a['tvg-shift'] !== undefined ? a['tvg-shift'] : ''));
                var disabled = String(rawCatchup || '').toLowerCase() === 'none' ||
                    a['tvg-rec'] === '0' || rawDaysStr === '0';
                /* tvg-rec — глубина архива в днях (0/3/7…); «1» у части
                   провайдеров значит просто «есть запись» — берём 7 дней. */
                var recN = parseInt(a['tvg-rec'], 10) || 0;
                var recDays = recN === 1 ? 7 : recN;
                var chCatchup = disabled ? '' : (rawCatchup || '');
                var chSource = disabled ? '' : (a['catchup-source'] || defCatchupSource || '');
                var chDays = disabled ? 0 : (parseInt(rawDaysStr || '0', 10) || recDays ||
                    defCatchupDays || ((chCatchup || chSource) ? 7 : 0));
                pending = {
                    name: info.name || a['tvg-name'] || U.tr('cat.channel'),
                    icon: String(a['tvg-logo'] || '').trim(),
                    epgId: String(a['tvg-id'] || '').trim(),
                    group: a['group-title'] || '',
                    catchup: chCatchup,
                    catchupDays: chDays,
                    catchupSource: chSource
                };
                continue;
            }
            if (low.indexOf('#extgrp') === 0) {
                /* В siptv-плейлистах group-title — числовой id, а читаемое
                   название категории лежит в #EXTGRP. Он всегда главнее. */
                if (pending) pending.group = line.substring(line.indexOf(':') + 1).trim();
                continue;
            }
            if (line.charAt(0) === '#') continue;
            if (!pending) continue;

            var src = absoluteUrl(line, base);
            /* AVPlay умеет http/https; ExoPlayer на Android также поддерживает rtsp/rtmp */
            if (!(isAndroid ? /^(?:https?|rtsp|rtmp):\/\//i.test(src) : /^https?:\/\//i.test(src))) {
                pending = null;
                continue;
            }
            var kind = asVod || looksLikeVod(src) ? 'movie' : 'live';
            items.push({
                id: 'i' + items.length,
                name: pending.name,
                /* Логотип всегда берём из родного tvg-logo плейлиста.
                   Относительные адреса разрешаем относительно самого M3U. */
                icon: pending.icon ? absoluteUrl(pending.icon, base) : '',
                epgId: pending.epgId,
                streamId: streamIdFromUrl(src),
                cat: pending.group || U.tr('cat.allChannels'),
                url: src,
                archive: pending.catchupDays,
                catchup: pending.catchup,
                catchupSource: pending.catchupSource,
                kind: kind
            });
            pending = null;
        }
        return { items: items, epgUrl: epgUrl };
    }

    M3U.prototype.loadLive = function (onUpdate) {
        var self = this;
        var lists = self.lists;
        if (!lists.length) return Promise.reject(new Error(U.tr('err.noList')));
        var results = new Array(lists.length);
        var jobs = [];
        for (var li = 0; li < lists.length; li++) {
            jobs.push(self.loadList(lists[li], li === 0 ? 30000 : 15000));
        }

        function build() {
            var channels = [], catMap = {}, cats = [], firstEpg = '';
            for (var r = 0; r < results.length; r++) {
                var res = results[r];
                if (!res) continue;
                if (!firstEpg && res.epgUrl) firstEpg = res.epgUrl;
                for (var i = 0; i < res.items.length; i++) {
                    var it = res.items[i];
                    if (it.kind !== 'live') continue;
                    if (it.rawId === undefined) it.rawId = it.id;
                    it.id = 'p' + r + '-' + it.rawId;
                    it.num = channels.length + 1;
                    it.epgUrl = res.epgUrl || '';
                    it.sourceUrl = res.sourceUrl || '';
                    it.list = res.name || '';
                    channels.push(it);
                    if (!catMap[it.cat]) {
                        catMap[it.cat] = { id: it.cat, name: groupLabel(it.cat) || it.cat, count: 0 };
                        cats.push(catMap[it.cat]);
                    }
                    catMap[it.cat].count++;
                }
            }
            return channels.length ? { cats: cats, items: channels, epgUrl: firstEpg } : null;
        }

        return jobs[0].then(function (first) {
            results[0] = first || null;
            var initial = build();
            if (!initial) {
                return Promise.all(jobs).then(function (all) {
                    for (var i = 0; i < all.length; i++) results[i] = all[i] || null;
                    var merged = build();
                    if (!merged) throw new Error(U.tr('err.noChannels'));
                    return merged;
                });
            }
            if (lists.length > 1) {
                Promise.all(jobs.slice(1)).then(function (rest) {
                    for (var j = 0; j < rest.length; j++) results[j + 1] = rest[j] || null;
                    var merged = build();
                    if (merged && typeof onUpdate === 'function') {
                        setTimeout(function () { onUpdate(merged); }, 0);
                    }
                });
            }
            return initial;
        });
    };

    M3U.prototype.loadList = function (list, timeout) {
        var p = U.request(list.url, { type: 'text', timeout: timeout || 30000 }).then(function (text) {
            var parsed = parseM3U(text, false, list.url);
            return { items: parsed.items, epgUrl: parsed.epgUrl, name: list.name || '', sourceUrl: list.url };
        });
        if (this.lists.length > 1) p = p.catch(function () { return null; });
        return p;
    };

    M3U.prototype.vodRequestUrl = function () {
        var raw = String(this.p.vodUrl || '');
        var inLink = raw.indexOf('{user}') >= 0 || raw.indexOf('{pass}') >= 0;
        var url = fillCreds(raw, this.p.vodUser, this.p.vodPass);
        if (this.vodAuth === 'query' && this.p.vodUser && !inLink) {
            url += (url.indexOf('?') >= 0 ? '&' : '?') +
                'username=' + enc(this.p.vodUser) + '&password=' + enc(this.p.vodPass);
        }
        return url;
    };

    M3U.prototype.vodOptions = function () {
        var opts = { type: 'text', timeout: 60000, headers: { 'Cache-Control': 'no-cache' } };
        var raw = String(this.p.vodUrl || '');
        var inLink = raw.indexOf('{user}') >= 0 || raw.indexOf('{pass}') >= 0;
        if (this.vodAuth === 'basic' && this.p.vodUser && !inLink) {
            var h = basicAuth(this.p.vodUser, this.p.vodPass);
            if (h) opts.headers.Authorization = h;
        }
        return opts;
    };

    M3U.prototype.vodData = function () {
        var self = this;
        if (self.vodP) return self.vodP;
        if (!self.p.vodUrl) return Promise.resolve(null);
        self.vodP = requestRetry(function () {
            var vodUrl = self.vodRequestUrl();
            vodUrl += (vodUrl.indexOf('?') >= 0 ? '&' : '?') + '_=' + Date.now();
            return U.request(vodUrl, self.vodOptions()).then(function (text) {
                return new Promise(function (resolve) {
                    setTimeout(function () {
                        resolve(groupVod(parseM3U(text, true, vodUrl).items));
                    }, 0);
                });
            });
        }, 2, 1500).catch(function (e) {
            self.vodP = null;
            throw e;
        });
        return self.vodP;
    };

    M3U.prototype.loadVod = function () {
        var self = this;
        if (self.media24) return self.media24.loadVod();
        return self.vodData().then(function (d) {
            if (!d) return { cats: [], items: [] };
            return { cats: d.movieCats, items: d.movies };
        });
    };

    M3U.prototype.loadSeries = function () {
        var self = this;
        if (self.media24) return self.media24.loadSeries();
        return self.vodData().then(function (d) {
            if (!d) return { cats: [], items: [] };
            return { cats: d.seriesCats, items: d.series };
        });
    };

    M3U.prototype.seriesInfo = function (item) {
        var self = this;
        if (self.media24) return self.media24.seriesInfo(item);
        return self.vodData().then(function (d) {
            var g = d && d.groups[item && (item.key || '')];
            if (!g) throw new Error(U.tr('err.seriesOnly'));
            var bySeason = {}, nums = [];
            for (var i = 0; i < g.eps.length; i++) {
                var e = g.eps[i];
                if (!bySeason[e.season]) { bySeason[e.season] = []; nums.push(e.season); }
                bySeason[e.season].push({
                    id: e.id,
                    num: e.num,
                    title: e.title,
                    plot: '',
                    dur: '',
                    icon: e.icon,
                    url: e.url,
                    ext: e.ext,
                    kind: 'episode'
                });
            }
            nums.sort(function (a, b) { return a - b; });
            var seasons = [];
            for (var j = 0; j < nums.length; j++) {
                seasons.push({ num: nums[j], episodes: bySeason[nums[j]] });
            }
            return { info: { name: g.name, icon: g.icon }, seasons: seasons };
        });
    };

    M3U.prototype.hasLazyVod = function () { return !!this.media24; };

    M3U.prototype.loadCat = function (tab, catId, offset, limit) {
        if (this.media24) return this.media24.loadCat(tab, catId, offset, limit);
        return Promise.resolve({ items: [], total: 0 });
    };

    M3U.prototype.loadAll = function (tab) {
        if (this.media24 && this.media24.loadAll) return this.media24.loadAll(tab);
        return Promise.reject(new Error('no loadAll'));
    };

    M3U.prototype.streamUrl = function (item) {
        return item.url || '';
    };

    /* M3U-плейлисты вида /playlists/uplist/.../playlist.m3u8 или get.php:
       программа часто лежит рядом (xmltv.php или epg.xml.gz). */
    M3U.prototype.xmltvUrl = function () {
        if (this.p && this.p.epgUrl) return this.p.epgUrl;
        for (var i = 0; i < this.lists.length; i++) {
            var url = String(this.lists[i].url || '');
            var m = /^(https?:\/\/[^?#]+)\/get\.php\?(.*)$/i.exec(url);
            if (!m) continue;
            var q = m[2] || '';
            var user = /(?:^|&)username=([^&]*)/i.exec(q);
            var pass = /(?:^|&)password=([^&]*)/i.exec(q);
            if (!user || !pass) continue;
            return m[1] + '/xmltv.php?username=' + user[1] + '&password=' + pass[1];
        }
        return '';
    };

    M3U.prototype.epg = function () {
        return Promise.resolve([]);
    };

    M3U.prototype.catchupVariants = function (channel, prog) {
        var out = [];
        var durSec = Math.max(1, Math.round((prog.stop - prog.start) / 1000));
        var durMin = Math.max(1, Math.round(durSec / 60));
        var sUnix = Math.floor(prog.start / 1000);
        var eUnix = Math.floor(prog.stop / 1000);
        var src = String(channel.catchupSource || '').replace(/&amp;/gi, '&');
        var baseUrl = String(channel.url || '');
        var q = baseUrl.indexOf('?') >= 0 ? '&' : '?';
        var noQuery = baseUrl.split('?')[0];
        var queryTail = baseUrl.indexOf('?') >= 0 ? baseUrl.substring(baseUrl.indexOf('?')) : '';
        var nowUnix = Math.floor(Date.now() / 1000);
        var scheme = String(channel.catchup || '').toLowerCase();

        if (src) {
            var templated = applyTemplate(src, channel, prog, this);
            /* catchup-source бывает полным URL, query-добавкой (?utc=…),
               абсолютным путём (/archive/…), append-хвостом или относительным путём. */
            if (/^https?:\/\//i.test(templated)) out.push(templated);
            else if (templated.charAt(0) === '?' || templated.charAt(0) === '&') {
                out.push(baseUrl + (templated.charAt(0) === '?' && baseUrl.indexOf('?') >= 0
                    ? '&' + templated.substring(1) : templated));
            } else if (scheme === 'append') {
                out.push(baseUrl + templated);
            } else {
                out.push(absoluteUrl(templated, baseUrl));
            }
        }

        /* Обычный M3U, выгруженный из Xtream-панели (/live/user/pass/123.ts|.m3u8) */
        var xc = /^(https?:\/\/[^\/?#]+)\/(?:live\/)?([^\/?#]+)\/([^\/?#]+)\/(\d+)(?:\.(ts|m3u8))?(?:[?#].*)?$/i.exec(baseUrl);
        var xcM3u = xc ? (xc[1] + '/timeshift/' + xc[2] + '/' + xc[3] + '/' +
            durMin + '/' + U.xcDate(prog.start) + '/' + xc[4] + '.m3u8') : '';
        var xcTs = xc ? (xc[1] + '/timeshift/' + xc[2] + '/' + xc[3] + '/' +
            durMin + '/' + U.xcDate(prog.start) + '/' + xc[4] + '.ts') : '';
        if (xc && (scheme === 'xc' || /\.ts(\?|$)/i.test(baseUrl))) {
            out.push(xcM3u);
            out.push(xcTs);
        }

        /* Flussonic / Nimble / uplist (mylistbest и аналоги): архив часто отдаётся
           путями index-<utc>-<dur>.m3u8, archive-<utc>-<dur>.m3u8 или timeshift_abs-<utc>.m3u8 */
        var fluIndex = noQuery.replace(/\/(?:index|mono|playlist|video)\.m3u8$/i,
            '/index-' + sUnix + '-' + durSec + '.m3u8') + queryTail;
        var fluArch = noQuery.replace(/\/(?:index|mono|playlist|video)\.m3u8$/i,
            '/archive-' + sUnix + '-' + durSec + '.m3u8') + queryTail;
        var fluAbs = noQuery.replace(/\/(index|mono|playlist|video)\.m3u8$/i,
            '/$1-timeshift_abs-' + sUnix + '.m3u8') + queryTail;
        var fluAbsPlain = noQuery.replace(/\/(?:index|mono|playlist|video)\.m3u8$/i,
            '/timeshift_abs-' + sUnix + '.m3u8') + queryTail;

        if (scheme === 'flussonic' || scheme === 'fs' || scheme === 'flussonic-hls' || scheme === 'flussonic-ts') {
            if (fluIndex !== baseUrl) out.push(fluIndex);
            if (fluArch !== baseUrl) out.push(fluArch);
            if (fluAbs !== baseUrl) out.push(fluAbs);
            if (fluAbsPlain !== baseUrl) out.push(fluAbsPlain);
            out.push(baseUrl + '/timeshift/' + U.flussonicDate(prog.start) + '/' + durSec);
        }
        /* utc/lutc — схема Xtream/Flussonic/mylistbest/edem/ilook. У одних серверов lutc —
           текущее серверное время, у других конец запрошенного окна; поддерживаем
           обе формы, причём распространённую uplist/mylistbest/ilook ставим первой. */
        out.push(baseUrl + q + 'utc=' + sUnix + '&lutc=' + nowUnix);
        out.push(baseUrl + q + 'utc=' + sUnix + '&lutc=' + eUnix);
        if (fluIndex !== baseUrl) out.push(fluIndex);
        if (fluArch !== baseUrl) out.push(fluArch);
        if (fluAbs !== baseUrl) out.push(fluAbs);
        if (fluAbsPlain !== baseUrl) out.push(fluAbsPlain);
        if (xcM3u) out.push(xcM3u);
        if (xcTs) out.push(xcTs);
        out.push(baseUrl + q + 'start=' + U.xcDate(prog.start) + '&end=' + U.xcDate(prog.stop));
        out.push(baseUrl + q + 'start=' + sUnix + '&end=' + eUnix);
        out.push(baseUrl + q + 'duration=' + durMin + '&timestamp=' + sUnix);
        if (this.p && this.p.catchupTemplate) {
            out.push(applyTemplate(this.p.catchupTemplate, channel, prog, this));
        }
        return unique(out);
    };

    /* Media24: JSON POST /vportal или Xtream-совместимый /json/c. */

    function portalLink(url) {
        var m = /^portal::\s*\[key:([^\]]+)\]\s*(.+)$/i.exec(String(url || '').replace(/^\s+|\s+$/g, ''));
        if (!m) return null;
        return {
            key: m[1].replace(/^\s+|\s+$/g, ''),
            url: m[2].replace(/^\s+|\s+$/g, '')
        };
    }

    function media24Config(p) {
        var url = String((p && p.vodUrl) || '').replace(/^\s+|\s+$/g, '');
        var key = String((p && p.vodKey) || '').replace(/^\s+|\s+$/g, '');
        var link = portalLink(url);
        if (link) { key = key || link.key; url = link.url; }
        if (!key && String((p && p.vodKind) || '').toLowerCase() === 'media24') {
            key = String((p && p.vodPass) || '').replace(/^\s+|\s+$/g, '');
        }
        if (!url) return null;
        if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
        url = url.replace(/\/+$/, '');
        /* portal::…/api/v1/ — тот же JSON-портал, но без /json/c:
           ключ отправляется POST-ом прямо на этот адрес. */
        var legacy = /\/vportal$/i.test(url) || /\/api\/v1$/i.test(url);
        if (!legacy && !/\/json\/c$/i.test(url)) {
            if (/\/json$/i.test(url)) url += '/c';
            else url += '/json/c';
        }
        return {
            url: url,
            key: key,
            legacy: legacy,
            posterBase: String((p && p.posterBase) || '').replace(/^\s+|\s+$/g, '')
        };
    }

    function isMedia24(p) {
        if (String((p && p.vodKind) || '').toLowerCase() === 'media24') return true;
        return /^portal::\s*\[key:/i.test(String((p && p.vodUrl) || ''));
    }

    function m24Create(cfg) {
        if (!cfg) return null;
        return cfg.legacy ? new Media24(cfg) : new M24Json(cfg);
    }

    /* Категорий у портала бывает сотня: одновременный «залп» запросов
       на телевизоре душит сеть и заодно эфир. Пропускаем по 3. */
    function m24Pool(limit) {
        var queue = [], active = 0;
        function next() {
            while (active < limit && queue.length) {
                var job = queue.shift();
                active++;
                job.run().then(job.ok, job.err).then(function () {
                    active--;
                    next();
                });
            }
        }
        return function (run) {
            return new Promise(function (resolve, reject) {
                queue.push({ run: run, ok: resolve, err: reject });
                next();
            });
        };
    }

    function m24CatFid(cat) {
        if (!cat) return 0;
        var fid = parseInt(cat.fid, 10) || 0;
        if (!fid && cat.request) fid = parseInt(cat.request.fid, 10) || 0;
        if (!fid) fid = parseInt(cat.id, 10) || 0;
        return fid;
    }

    function Media24(cfg) {
        this.cfg = cfg;
        this.kind = 'media24';
        this.catalogP = null;
        this.cats = [];
    }

    Media24.prototype.post = function (body) {
        var self = this;
        if (!this.cfg.key) return Promise.reject(new Error(U.tr('err.vodKey')));
        var payload = { key: this.cfg.key };
        for (var k in body) {
            if (Object.prototype.hasOwnProperty.call(body, k)) payload[k] = body[k];
        }
        /* метка времени не даёт кэшу отдавать старый каталог: иначе
           добавленные провайдером фильмы не видны сутками */
        return requestRetry(function () {
            return U.request(self.cfg.url + '/?_=' + Date.now(), {
                method: 'POST',
                type: 'json',
                timeout: 30000,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        }, 2, 1200);
    };

    Media24.prototype.loadRoot = function () {
        if (this.catalogP) return this.catalogP;
        var self = this;
        this.catalogP = this.post({}).then(function (res) {
            if (res && res.type === 'error' && !(res.items && res.items.length)) {
                throw new Error(U.tr('err.vodKey'));
            }
            var raw = (res && res.items) || [];
            self.cats = [];
            var run = m24Pool(2);
            var jobs = [];
            for (var i = 0; i < raw.length; i++) {
                var c = raw[i];
                if (!c || c.type !== 'category') continue;
                var fid = m24CatFid(c);
                if (!fid) continue;
                /* если тип категории очевиден из названия («Сериалы» / «Фильмы»),
                   не тратим лишний сетевой запрос на peek каждой из десятков категорий */
                var title = String(c.title || '');
                if (m24TitleSerial(title)) {
                    self.cats.push({
                        id: String(fid),
                        name: title || U.tr('cat.untitled'),
                        type: 'series',
                        total: parseInt(c.count, 10) || 0,
                        idx: i
                    });
                    continue;
                }
                if (/фильм|кино|мульт|док|концерт|film|movie|kino|doku|cartoon|anime|аниме/i.test(title)) {
                    self.cats.push({
                        id: String(fid),
                        name: title || U.tr('cat.untitled'),
                        type: 'movies',
                        total: parseInt(c.count, 10) || 0,
                        idx: i
                    });
                    continue;
                }
                jobs.push(run(function (cat, id, idx) {
                    return function () { return self.peek(cat, id, idx); };
                }(c, fid, i)));
            }
            return Promise.all(jobs).then(function () {
                self.cats.sort(function (a, b) { return a.idx - b.idx; });
                return self.cats;
            });
        }, function (e) {
            self.catalogP = null;
            throw e;
        });
        return this.catalogP;
    };

    /* Media24 помечает сериалы по-разному: type=multistream, вложенные items
       без url, иногда просто «сериал» в названии категории. */
    function m24LooksSerial(raw) {
        var t = String((raw && raw.type) || '').toLowerCase();
        return /multi|serial|series|season|episode|show/.test(t);
    }

    function m24TitleSerial(title) {
        return /сериал|многосерий|serial|serie|series|staffel|season|\bshow\b/i.test(String(title || ''));
    }

    /* «Серия 4», «S02E07», «2 сезон 7 серия» — по таким названиям категорию
       можно отличить от фильмов, даже если сервер не пометил тип. */
    function m24EpisodeTitle(title) {
        var s = String(title || '');
        return /^\s*(?:Серия|Серія|Episode|Folge|Эпизод)\s*\d+/i.test(s) ||
            /\b[Ss]\s*\d{1,2}\s*[._ -]?\s*[Ee]\s*\d{1,3}\b/.test(s) ||
            /\d{1,2}\s*(?:сезон|season).*?\d{1,3}\s*(?:серия|эпизод|episode|folge)/i.test(s);
    }

    function m24Kind(raw) {
        if (!raw) return '';
        if (m24LooksSerial(raw)) return 'series';
        if (raw.items && raw.items.length) return 'series';
        if (raw.url) return 'movie';
        if (m24TitleSerial(raw.title) || m24EpisodeTitle(raw.title)) return 'series';
        return '';
    }

    /* В настоящем vportal у сериала нет поля fid: идентификатор лежит
       в request.fid. Без этого все сериалы отбрасывались как «битые». */
    function m24Fid(raw) {
        if (!raw) return 0;
        var fid = parseInt(raw.fid, 10) || 0;
        if (!fid && raw.request) fid = parseInt(raw.request.fid, 10) || 0;
        return fid;
    }

    /* первый элемент категории показывает, фильмы это или сериалы */
    Media24.prototype.peek = function (cat, fid, idx) {
        var self = this;
        return self.post({ cmd: 'flicks', fid: fid, offset: 0, limit: 12 }).then(function (res) {
            var items = (res && res.items) || [];
            var type = '';
            var episodes = 0, streams = 0, shows = 0;
            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                if (!it) continue;
                if (m24LooksSerial(it) || (it.items && it.items.length)) { type = 'series'; break; }
                if (m24EpisodeTitle(it.title)) episodes++;
                if (it.url) streams++;
                if (!it.url && m24Fid(it)) shows++;
            }
            if (!type) {
                /* название категории и эпизодные заголовки надёжнее, чем
                   наличие url: у сериалов серии тоже лежат готовыми ссылками */
                if (m24TitleSerial(cat && cat.title) || episodes > 0) type = 'series';
                else if (streams > 0) type = 'movies';
                else if (shows > 0) type = 'series';
            }
            if (!type) type = m24TitleSerial(cat && cat.title) ? 'series' : 'movies';
            self.cats.push({
                id: String(fid),
                name: (cat && cat.title) || U.tr('cat.untitled'),
                type: type,
                total: parseInt(res && res.count, 10) || 0,
                idx: idx
            });
        }, function () {
            /* категория всё равно нужна в списке — тип угадываем по названию */
            self.cats.push({
                id: String(fid),
                name: (cat && cat.title) || U.tr('cat.untitled'),
                type: m24TitleSerial(cat && cat.title) ? 'series' : 'movies',
                total: 0,
                idx: idx
            });
        });
    };

    Media24.prototype.catList = function (type) {
        var out = [];
        for (var i = 0; i < this.cats.length; i++) {
            if (this.cats[i].type !== type) continue;
            out.push({ id: this.cats[i].id, name: this.cats[i].name });
        }
        return out;
    };

    Media24.prototype.loadVod = function () {
        var self = this;
        return self.loadRoot().then(function () {
            var cats = self.catList('movies');
            if (!cats.length) throw new Error(U.tr('err.vodEmpty'));
            return { cats: cats, items: [], lazy: true };
        });
    };

    Media24.prototype.loadSeries = function () {
        var self = this;
        return self.loadRoot().then(function () {
            var cats = self.catList('series');
            if (!cats.length) throw new Error(U.tr('err.vodEmpty'));
            return { cats: cats, items: [], lazy: true };
        });
    };

    /* Постер у Media24 лежит в разных полях и иногда относительным путём.
       У сериалов картинка бывает не в корне, а в request или в первом
       элементе items — поэтому обходим и вложенные объекты. */
    var M24_IMG_KEY = /(?:img|image|poster|cover|pic|thumb|preview|screenshot|photo)/i;

    function m24ImgFields(obj, out) {
        if (!obj || typeof obj !== 'object') return;
        var keys = Object.keys(obj);
        for (var i = 0; i < keys.length; i++) {
            if (!M24_IMG_KEY.test(keys[i])) continue;
            var v = obj[keys[i]];
            if (typeof v === 'string') {
                out.push(v);
            } else if (v && typeof v === 'object' && typeof v.length === 'number') {
                for (var j = 0; j < v.length; j++) {
                    if (typeof v[j] === 'string') out.push(v[j]);
                }
            }
        }
    }

    function m24Poster(raw, base, posterBase) {
        if (!raw) return '';
        var info = raw.info || {};
        var req = raw.request || {};
        var first = (raw.items && raw.items[0]) || {};
        var list = [raw.img, raw.imglr, raw.poster, raw.cover, raw.image, raw.pic,
            raw.thumbnail, raw.thumb, raw.poster_url, raw.img_url, raw.cover_url,
            raw.poster_path, raw.image_url, raw.preview,
            raw.big_img, raw.small_img, raw.cover_big, raw.cover_small,
            raw.screenshot, raw.preview_img,
            info.img, info.poster, info.cover, info.image, info.poster_url,
            info.img_url, info.poster_path, info.image_url,
            req.img, req.imglr, req.poster, req.cover, req.image,
            first.img, first.imglr, first.poster, first.cover, first.image];
        m24ImgFields(raw, list);
        m24ImgFields(info, list);
        m24ImgFields(req, list);
        m24ImgFields(first, list);
        var pb = String(posterBase || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
        var b = String(base || '').replace(/[?#].*$/, '');
        var origin = /^(https?:\/\/[^\/]+)/i.exec(b);
        var baseDir = b.charAt(b.length - 1) === '/' ? b : b.replace(/\/[^\/]*$/, '/');
        if (origin && baseDir.length <= origin[1].length + 1) baseDir = origin[1] + '/';
        for (var i = 0; i < list.length; i++) {
            var s = String(list[i] || '').replace(/^\s+|\s+$/g, '');
            if (!s || /\/None\/?$/i.test(s)) continue;
            if (/^data:image\//i.test(s)) return s;
            if (/^\/\//.test(s)) return 'https:' + s;
            if (/^https?:\/\//i.test(s)) return s;
            var looksPath = /\.(?:jpe?g|png|webp|gif|avif)(?:[?#].*)?$/i.test(s) ||
                s.charAt(0) === '/' || /^(?:images?|img|posters?|covers?)\//i.test(s);
            if (!looksPath) continue;
            if (pb) return pb + '/' + s.replace(/^\/+/, '');
            if (s.charAt(0) === '/') return (origin ? origin[1] : '') + s;
            if (baseDir) return baseDir + s;
        }
        return '';
    }

    /* Поля Media24 приходят в корне и внутри info, в разных типах и форматах.
       Берём первое непустое значение, не трогая вложенные объекты. */
    function m24Str(raw, names) {
        if (!raw) return '';
        var info = raw.info || {};
        for (var i = 0; i < names.length; i++) {
            var v = raw[names[i]];
            if (v === undefined || v === null || typeof v === 'object') v = info[names[i]];
            if (v === undefined || v === null || typeof v === 'object') continue;
            var s = String(v).replace(/^\s+|\s+$/g, '');
            if (s !== '') return s;
        }
        return '';
    }

    function m24List(raw, names) {
        if (!raw) return '';
        var info = raw.info || {};
        for (var i = 0; i < names.length; i++) {
            var v = raw[names[i]];
            if (v === undefined || v === null) v = info[names[i]];
            if (v === undefined || v === null) continue;
            if (Object.prototype.toString.call(v) === '[object Array]') {
                var parts = [];
                for (var j = 0; j < v.length; j++) {
                    if (v[j] !== null && typeof v[j] !== 'object') parts.push(String(v[j]));
                }
                if (parts.length) return parts.join(', ');
            } else if (typeof v !== 'object') {
                var s = String(v).replace(/^\s+|\s+$/g, '');
                if (s !== '') return s;
            }
        }
        return '';
    }

    /* added бывает в секундах, миллисекундах или датой-строкой
       (ISO, "31.12.2024", "31/12/2024", "2024.12.31", с временем или без). */
    var M24_TIME_KEYS = ['added', 'add_date', 'date_added', 'dateadded', 'created',
        'created_at', 'create_date', 'published', 'published_at', 'updated', 'updated_at',
        'last_modified', 'modified', 'ts', 'timestamp', 'time_add', 'dtime', 'ctime', 'date'];

    function m24Time(raw, names) {
        if (!raw) return 0;
        var info = raw.info || {};
        var keys = names && names.length ? names : M24_TIME_KEYS;
        for (var i = 0; i < keys.length; i++) {
            var v = raw[keys[i]];
            if (v === undefined || v === null || v === '') v = info[keys[i]];
            if (v === undefined || v === null || v === '') continue;
            var s = String(v).replace(/^\s+|\s+$/g, '');
            if (!s) continue;
            var n = parseInt(s, 10);
            if (isNaN(n) || n <= 0 || !/^\d+$/.test(s)) {
                var t = 0;
                var m1 = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/.exec(s);
                var m2 = /^(\d{4})[.\/](\d{1,2})[.\/](\d{1,2})/.exec(s);
                if (m1) {
                    var dd = parseInt(m1[1], 10);
                    var mm = parseInt(m1[2], 10);
                    /* 12.31.2024 — американский порядок: месяц первый */
                    if (dd > 12 && mm <= 12) { var x = dd; dd = mm; mm = x; }
                    t = Date.parse(m1[3] + '-' + mm + '-' + dd + 'T00:00:00');
                } else if (m2) {
                    t = Date.parse(m2[1] + '-' + m2[2] + '-' + m2[3] + 'T00:00:00');
                } else {
                    t = Date.parse(s);
                }
                n = isNaN(t) ? 0 : Math.floor(t / 1000);
            }
            if (n > 1e12) n = Math.floor(n / 1000);
            /* отбрасываем чушь: дату из далёкого будущего не показываем NEW */
            if (n > 1000000000 && n <= Math.floor(Date.now() / 1000) + 366 * 86400) return n;
        }
        return 0;
    }

    function m24Year(raw) {
        var s = m24Str(raw, ['year', 'release_year', 'release_date', 'date', 'year_name']);
        var m = /(?:19|20)\d{2}/.exec(s);
        return m ? m[0] : '';
    }

    Media24.prototype.normItem = function (raw, catId, fallbackKind) {
        var fid = m24Fid(raw);
        if (!fid) return null;
        var kind = m24Kind(raw);
        if (!kind && fallbackKind) kind = fallbackKind === 'series' ? 'series' : 'movie';
        if (!kind) return null;
        var poster = m24Poster(raw, this.cfg && this.cfg.url, this.cfg && this.cfg.posterBase);
        return {
            id: (kind === 'series' ? 's' : 'm') + fid,
            name: raw.title || U.tr('cat.untitled'),
            original: m24Str(raw, ['original', 'original_title', 'orig', 'original_name',
                'title_original', 'name_original']),
            icon: poster,
            cat: String(catId),
            plot: raw.description || m24Str(raw, ['plot', 'overview', 'short_description']),
            year: m24Year(raw),
            rating: m24Str(raw, ['rating', 'rate', 'rating_imdb', 'imdb', 'imdb_rating', 'kp', 'kinopoisk']),
            country: m24List(raw, ['country', 'countries', 'country_name', 'production_country']),
            genre: m24List(raw, ['genre', 'genres', 'genre_name']),
            quality: m24Str(raw, ['quality', 'format', 'resolution', 'video_quality', 'quality_name']),
            lang: m24Str(raw, ['lang', 'language', 'original_language']),
            dur: raw.duration || 0,
            /* Для сериалов важнее обновление/новая серия, чем дата создания
               карточки сериала. Так актуальный сериал поднимается первым. */
            added: kind === 'series'
                ? m24Time(raw, ['updated', 'updated_at', 'last_modified', 'modified',
                    'added', 'add_date', 'date_added', 'created', 'created_at', 'date'])
                : m24Time(raw),
            kind: kind,
            fid: fid,
            url: raw.url || '',
            /* Порталы /api/v1 (Edem/iLookTV) прикладывают точную команду
               загрузки серий прямо в карточку сериала (request / items). */
            request: raw.request && typeof raw.request === 'object' ? raw.request : null,
            seriesItems: raw.items && raw.items.length ? raw.items : null
        };
    };

    Media24.prototype.loadCat = function (tab, catId, offset, limit) {
        var self = this;
        var fid = parseInt(catId, 10);
        if (!fid) return Promise.resolve({ items: [], total: 0 });
        var off = offset || 0;
        var lim = limit || 100;
        var ctype = '';
        for (var c = 0; c < self.cats.length; c++) {
            if (String(self.cats[c].id) === String(catId)) { ctype = self.cats[c].type; break; }
        }
        return self.post({ cmd: 'flicks', fid: fid, offset: off, limit: lim }).then(function (res) {
            var raw = (res && res.items) || [];
            var items = [];
            for (var i = 0; i < raw.length; i++) {
                var it = self.normItem(raw[i], catId, ctype);
                if (it) items.push(it);
            }
            /* Сервер вправе отдать меньше, чем просили (у Media24 страница
               бывает 30 позиций), но count — это общий размер каталога.
               Нельзя занижать total до размера страницы, иначе «дальше» нет. */
            var count = parseInt(res && res.count, 10) || 0;
            var total = count > 0 ? Math.max(count, off + items.length) : off + items.length;
            if (!items.length) total = off;
            else if (total <= off + items.length) total = off + items.length + 1;
            return { items: items, total: total };
        });
    };

    /* Ответ сериала бывает плоским или вложенным: сезон -> items -> серия. */
    function m24Collect(raw, out, depth) {
        if (!raw || !raw.length || depth > 4) return;
        for (var i = 0; i < raw.length; i++) {
            var e = raw[i];
            if (!e) continue;
            if (e.items && e.items.length) {
                m24Collect(e.items, out, depth + 1);
                continue;
            }
            if (e.url) out.push(e);
        }
    }

    function m24EpisodeNum(title, fallback) {
        var s = String(title || '');
        var m = /^\s*(?:Серия|Серія|Episode|Folge)\s*(\d+)/i.exec(s);
        if (m) return parseInt(m[1], 10) || fallback;
        m = /[Ss]\s*(\d+)\s*[._-]?\s*[Ee]\s*(\d+)/.exec(s);
        if (m) return parseInt(m[2], 10) || fallback;
        m = /^\s*(\d+)\s*[.)]/.exec(s);
        if (m) return parseInt(m[1], 10) || fallback;
        return fallback;
    }

    Media24.prototype.seriesInfo = function (item) {
        var self = this;
        var fid = item && (item.fid || parseInt(String(item.id || '').replace(/^\D+/, ''), 10));
        if (!fid) return Promise.reject(new Error(U.tr('err.seriesOnly')));

        function normalize(raw) {
            var flat = [];
            m24Collect(raw || [], flat, 0);
            var eps = [];
            for (var i = 0; i < flat.length; i++) {
                var e = flat[i];
                var nm = String(e.title || '');
                var num = m24EpisodeNum(nm, i + 1);
                var title = nm.replace(/^\s*(?:Серия|Серія|Episode|Folge)\s*\d+[.:]?\s*/i, '') || nm ||
                    (U.tr('series.episode') + ' ' + num);
                eps.push({
                    id: 'e' + (e.fid || e.id || i),
                    num: num,
                    title: title,
                    plot: e.description || '',
                    dur: e.duration || '',
                    icon: '',
                    url: e.url,
                    kind: 'episode'
                });
            }
            eps.sort(function (a, b) { return a.num - b.num; });
            return { info: { name: (item && item.name) || '' }, seasons: [{ num: 1, episodes: eps }] };
        }

        if (item && item.seriesItems && item.seriesItems.length) {
            return Promise.resolve(normalize(item.seriesItems));
        }

        /* Портал Edem/iLookTV (/api/v1/) передаёт требуемый payload в request;
           голый flicks+fid возвращает пустой ответ. */
        var body = {};
        if (item && item.request && typeof item.request === 'object') {
            for (var k in item.request) {
                if (Object.prototype.hasOwnProperty.call(item.request, k) && k !== 'key') body[k] = item.request[k];
            }
        }
        if (!body.cmd) body.cmd = 'flicks';
        if (!body.fid) body.fid = fid;
        if (body.offset === undefined) body.offset = 0;
        if (body.limit === undefined) body.limit = 1000;
        return self.post(body).then(function (res) {
            var raw = (res && res.items) || (res && res.data && res.data.items) || [];
            return normalize(raw);
        });
    };

    Media24.prototype.streamUrl = function (item) { return (item && item.url) || ''; };
    Media24.prototype.catchupVariants = function () { return []; };
    Media24.prototype.epg = function () { return Promise.resolve([]); };

    /* Media24 через Xtream-совместимый /json/c: категории и потоки приходят
       теми же полями, что у обычного Xtream. */

    function M24Json(cfg) {
        this.cfg = cfg;
        this.kind = 'media24';
        this.base = cfg.url;
        this.key = cfg.key;
        this.cats = { movies: null, series: null };
        this.catsP = {};
        this.catCache = {};
        this.catP = {};
    }

    M24Json.prototype.api = function (action, extra, optsOverride) {
        var self = this;
        if (!this.key) return Promise.reject(new Error(U.tr('err.vodKey')));
        var timeout = (optsOverride && optsOverride.timeout) || 30000;
        var retries = (optsOverride && optsOverride.retries !== undefined) ? optsOverride.retries : 2;
        return requestRetry(function () {
            var direct = function () {
                var url = self.base + '/player_api.php?username=' + enc(self.key) +
                    '&password=' + enc(self.key) +
                    (action ? '&action=' + action : '') + (extra || '') +
                    '&_=' + Date.now();
                return U.request(url, {
                    type: 'json', timeout: timeout,
                    headers: { 'Cache-Control': 'no-cache' }
                });
            };
            /* The key travels only in an HTTPS POST body and is never persisted
               by the VPS. Cached metadata removes repeated huge catalogue
               downloads; playback URLs are still built locally with this key. */
            var api = String((window.ANDROZON && window.ANDROZON.epgApi) || '').replace(/\/+$/, '');
            if (!api || !action) return direct();
            var params = {}, query = String(extra || '').replace(/^&/, '').split('&');
            for (var i = 0; i < query.length; i++) {
                if (!query[i]) continue;
                var pair = query[i].split('=');
                var name = decodeURIComponent(pair.shift() || '');
                if (name === 'category_id' || name === 'series_id' || name === 'vod_id') {
                    params[name] = decodeURIComponent(pair.join('=') || '');
                }
            }
            return U.request(api + '/v1/vod', {
                method: 'POST', type: 'json', timeout: Math.max(timeout, 60000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key: self.key, action: action, params: params, compact: true })
            }).catch(function () { return direct(); });
        }, retries, 1200);
    };

    M24Json.prototype.origin = function () {
        var m = /^(https?:\/\/[^/]+)/i.exec(this.base);
        return m ? m[1] : '';
    };

    M24Json.prototype.image = function (raw) {
        if (!raw) return '';
        var fields = ['stream_icon', 'cover', 'movie_image', 'poster', 'cover_big',
            'backdrop_path', 'image', 'icon'];
        var info = raw.info || {};
        for (var i = 0; i < fields.length; i++) {
            var v = raw[fields[i]];
            if (v === undefined || v === null || v === '' || typeof v === 'object') {
                v = info[fields[i]];
            }
            if (v === undefined || v === null || typeof v !== 'string') continue;
            v = v.replace(/^\s+|\s+$/g, '');
            if (!v) continue;
            if (/^https?:\/\//i.test(v)) return v;
            if (/^data:image\//i.test(v)) return v;
            if (!/\.(?:jpe?g|png|webp|gif|avif)(?:[?#].*)?$/i.test(v)) continue;
            if (v.charAt(0) === '/') return this.origin() + v;
            return this.origin() + '/' + v.replace(/^\.?\//, '');
        }
        return '';
    };

    M24Json.prototype.loadCats = function (tab) {
        var self = this;
        if (self.cats[tab]) return Promise.resolve(self.cats[tab]);
        if (self.catsP[tab]) return self.catsP[tab];
        var action = tab === 'series' ? 'get_series_categories' : 'get_vod_categories';
        self.catsP[tab] = self.api(action).then(function (list) {
            var out = normCats(list);
            for (var i = 0; i < out.length; i++) out[i].name = groupLabel(out[i].name) || out[i].name;
            self.cats[tab] = out;
            self.catsP[tab] = null;
            return out;
        }, function (e) {
            self.catsP[tab] = null;
            throw e;
        });
        return self.catsP[tab];
    };

    function m24PrepareAll(cats, items, tab) {
        cats = cats || [];
        items = items || [];
        var newCats = {}, newCatNames = [];
        for (var c = 0; c < cats.length; c++) {
            var name = String(cats[c].name || '');
            var standardNew = /(?:новинки|новые\s+(?:поступления|фильмы|сериалы)|последн[^,]{0,24}добав|new\s+arrivals|latest|recent|neuheiten|aktuell)/i.test(name);
            /* Series providers often call the daily batch simply «Обновления»
               or «Добавленные сериалы», rather than «Новые сериалы». */
            var seriesNew = tab === 'series' &&
                (/(?:сериал[^,]{0,28}(?:нов|обнов|добав)|(?:нов|обнов|добав)[^,]{0,28}сериал)/i.test(name) ||
                 /^\s*(?:новое|обновления|добавленные)\s*$/i.test(name));
            if (standardNew || seriesNew) {
                newCats[String(cats[c].id)] = 1;
                newCatNames.push(name);
            }
        }
        var nowSec = Math.floor(Date.now() / 1000), fresh = [], rest = [], seen = {}, ordered = [];
        /* Prefer the copy from the provider's new category when a title is
           duplicated in several collections. */
        for (var p = 0; p < items.length; p++) if (items[p] && newCats[String(items[p].cat)]) ordered.push(items[p]);
        for (var q = 0; q < items.length; q++) if (items[q] && !newCats[String(items[q].cat)]) ordered.push(items[q]);
        for (var i = 0; i < ordered.length; i++) {
            var it = ordered[i];
            if (!it) continue;
            /* Media24 repeats one title under several category/collection IDs.
               In «Все» it must be one card; the first provider occurrence wins. */
            var titleKey = String(it.name || '').toLowerCase().replace(/ё/g, 'е')
                .replace(/[^0-9a-zа-я]+/gi, '');
            var key = String(it.kind || '') + '|' + titleKey + '|' + String(it.year || '');
            if (!titleKey) key = String(it.kind || '') + '|id|' + String(it.id);
            if (seen[key]) continue;
            seen[key] = 1;
            if (newCats[String(it.cat)]) {
                it.added = Math.max(Number(it.added || 0), nowSec);
                it.newToday = true;
                it.providerNew = true;
                fresh.push(it);
            } else {
                rest.push(it);
            }
        }
        /* The provider's own daily-new category is authoritative. Keep its
           order, then append the remaining catalogue in original order. */
        var out = fresh.concat(rest);
        for (var o = 0; o < out.length; o++) out[o].providerOrder = o;
        if (U.log) U.log('I', 'vod', String(tab || 'catalogue') + ' daily · categories=' +
            (newCatNames.join(', ') || 'none') + ' · fresh=' + fresh.length + ' · total=' + out.length);
        return out;
    }

    M24Json.prototype.loadVod = function () {
        var self = this;
        return Promise.all([self.loadCats('movies'), self.fetchAll('movies')]).then(function (parts) {
            return { cats: parts[0], items: m24PrepareAll(parts[0], parts[1], 'movies'), lazy: false };
        });
    };

    M24Json.prototype.loadSeries = function () {
        var self = this;
        return Promise.all([self.loadCats('series'), self.fetchAll('series')]).then(function (parts) {
            return { cats: parts[0], items: m24PrepareAll(parts[0], parts[1], 'series'), lazy: false };
        });
    };

    M24Json.prototype.hasLazyVod = function () { return true; };

    M24Json.prototype.normMovie = function (s, catId) {
        if (!s || s.stream_id === undefined || s.stream_id === null) return null;
        var ext = String(s.container_extension || 'mp4').replace(/^\./, '');
        var it = {
            id: String(s.stream_id),
            name: s.name || U.tr('cat.untitled'),
            icon: this.image(s),
            cat: String(s.category_id === undefined ? catId : s.category_id),
            ext: ext,
            rating: s.rating || '',
            year: s.year || '',
            genre: s.genre || '',
            plot: s.plot || '',
            added: Number(s._androzon_changed || 0) || m24Time(s),
            newToday: !!s._androzon_fresh,
            providerOrder: Number(s._androzon_order === undefined ? 999999999 : s._androzon_order),
            kind: 'movie'
        };
        it.url = this.streamUrl(it);
        return it;
    };

    M24Json.prototype.normSeries = function (s, catId) {
        if (!s) return null;
        var inner = null;
        var sid = s.series_id;
        if (sid === undefined || sid === null) {
            /* вариант «мульти-стрим»: серии лежат прямо в списке, без
               series_id — сериал узнаём по вложенным items */
            inner = (s.items && s.items.length) ? s.items : null;
            if (!inner) return null;
            /* id от категории не зависит: один и тот же сериал, повторённый
               сервером в нескольких категориях, не должен раздваиваться */
            var firstUrl = String((inner[0] && (inner[0].url || inner[0].stream_url)) || '');
            sid = 'ms' + U.hash(String(s.name || '') + '|' + firstUrl);
        }
        var it = {
            id: String(sid),
            name: s.name || U.tr('cat.untitled'),
            original: s.original_name || '',
            icon: this.image(s),
            cat: String(s.category_id === undefined ? catId : s.category_id),
            plot: s.plot || '',
            rating: s.rating || '',
            year: m24Year(s),
            genre: s.genre || '',
            added: Number(s._androzon_changed || 0) || m24Time(s),
            newToday: !!s._androzon_fresh,
            providerOrder: Number(s._androzon_order === undefined ? 999999999 : s._androzon_order),
            kind: 'series'
        };
        if (inner) {
            it._eps = [];
            for (var i = 0; i < inner.length; i++) {
                var e = inner[i];
                if (!e) continue;
                if (!e.url && !e.stream_url && e.stream_id === undefined &&
                    e.id === undefined && e.stream_id === null) continue;
                it._eps.push(e);
            }
        }
        return it;
    };

    M24Json.prototype.normList = function (tab, list, catId) {
        var self = this;
        return mapChunked(list || [], function (raw) {
            if (!raw) return null;
            return tab === 'series' ? self.normSeries(raw, catId) : self.normMovie(raw, catId);
        });
    };

    /* Весь каталог вкладки одним запросом в фоне: новые поступления появляются
       целиком без обхода всех категорий, но выбор конкретной категории в UI
       его не ждёт — грузит свою категорию напрямую за секунду. */
    M24Json.prototype.fetchAll = function (tab) {
        var self = this;
        self.allCache = self.allCache || {};
        self.allP = self.allP || {};
        self.allBad = self.allBad || {};
        if (self.allCache[tab]) return Promise.resolve(self.allCache[tab]);
        if (self.allP[tab]) return self.allP[tab];
        var action = tab === 'series' ? 'get_series' : 'get_vod_streams';
        self.allP[tab] = self.api(action, '', { timeout: 60000, retries: 1 }).then(function (list) {
            if (!(list instanceof Array)) {
                self.allBad[tab] = true;
                throw new Error('bad all list');
            }
            return self.normList(tab, list, '').then(function (out) {
                self.allCache[tab] = out;
                self.allP[tab] = null;
                return out;
            });
        }, function (e) {
            self.allP[tab] = null;
            self.allBad[tab] = true;
            throw e;
        });
        return self.allP[tab];
    };

    M24Json.prototype.fetchCat = function (tab, catId) {
        var self = this;
        self.allCache = self.allCache || {};
        var key = tab + '|' + catId;
        if (self.catCache[key]) return Promise.resolve(self.catCache[key]);
        if (self.catP[key]) return self.catP[key];

        var filterFromAll = function (all) {
            var out = [];
            for (var i = 0; i < all.length; i++) {
                var it = all[i];
                /* если сервер не сообщил категорию элемента — показываем везде */
                if (String(it.cat) === String(catId) || it.cat === '') out.push(it);
            }
            self.catCache[key] = out;
            self.catP[key] = null;
            return out;
        };

        /* Если полный каталог уже в памяти — фильтруем мгновенно без сети */
        if (self.allCache[tab]) {
            return Promise.resolve(filterFromAll(self.allCache[tab]));
        }

        /* Иначе запрашиваем только нужную категорию (быстрый лёгкий ответ
           на 20–100 элементов вместо ожидания 10 МБ всего каталога), а при
           сбое или если сервер игнорирует category_id — откатываемся к fetchAll */
        var action = tab === 'series' ? 'get_series' : 'get_vod_streams';
        self.catP[key] = self.api(action, '&category_id=' + enc(catId), { timeout: 25000, retries: 2 }).then(function (list) {
            if (!(list instanceof Array)) throw new Error('bad cat list');
            var own = [];
            for (var i = 0; i < list.length; i++) {
                var raw = list[i];
                if (!raw) continue;
                /* часть серверов игнорирует category_id — фильтруем сами */
                if (raw.category_id !== undefined && raw.category_id !== null &&
                    String(raw.category_id) !== String(catId)) continue;
                own.push(raw);
            }
            return self.normList(tab, own, catId).then(function (normed) {
                self.catCache[key] = normed;
                self.catP[key] = null;
                return normed;
            });
        }, function (err) {
            if (self.allBad && self.allBad[tab]) {
                self.catP[key] = null;
                throw err;
            }
            return self.fetchAll(tab).then(filterFromAll, function (e2) {
                self.catP[key] = null;
                throw e2;
            });
        });
        return self.catP[key];
    };

    M24Json.prototype.loadAll = function (tab) {
        return this.fetchAll(tab);
    };

    M24Json.prototype.loadCat = function (tab, catId, offset, limit) {
        var off = offset || 0;
        var lim = limit || 100;
        return this.fetchCat(tab, catId).then(function (all) {
            return { items: all.slice(off, off + lim), total: all.length };
        });
    };

    M24Json.prototype.seriesInfo = function (item) {
        var self = this;
        /* мульти-стрим: сервер отдал серии вместе с сериалом — разбираем
           сами, запрос get_series_info для таких id всё равно не ответит */
        if (item && item._eps && item._eps.length) {
            var eps = [];
            for (var i = 0; i < item._eps.length; i++) {
                var e = item._eps[i];
                if (!e) continue;
                var ext = String(e.container_extension || 'mp4').replace(/^\./, '');
                var num = parseInt(e.episode_num, 10) ||
                    m24EpisodeNum(String(e.title || ''), i + 1);
                var eid = m24EpId(e, i);
                if (!eid) continue;
                var ep = {
                    id: eid,
                    num: num,
                    title: e.title || (U.tr('series.episode') + ' ' + (i + 1)),
                    ext: ext,
                    plot: e.plot || (e.info && e.info.plot) || '',
                    dur: e.duration || (e.info && e.info.duration) || '',
                    icon: self.image(e) || (e.info && e.info.movie_image) || '',
                    url: e.url || e.stream_url || '',
                    kind: 'episode'
                };
                ep.url = self.streamUrl(ep);
                eps.push(ep);
            }
            eps.sort(function (a, b) { return a.num - b.num; });
            return Promise.resolve({
                info: { name: item.name || '', icon: item.icon || '', plot: item.plot || '' },
                seasons: [{ num: 1, episodes: eps }]
            });
        }
        var id = item && item.id !== undefined ? String(item.id) : '';
        if (!id) return Promise.reject(new Error(U.tr('err.seriesOnly')));
        return self.api('get_series_info', '&series_id=' + enc(id)).then(function (r) {
            var info = (r && r.info) || {};
            var eps = (r && r.episodes) || {};
            var keys = Object.keys(eps).map(function (k) { return parseInt(k, 10); })
                .filter(function (n) { return !isNaN(n); })
                .sort(function (a, b) { return a - b; });
            var seasons = [];
            for (var i = 0; i < keys.length; i++) {
                var num = keys[i];
                var raw = eps[String(num)] || eps[num] || [];
                var list = [];
                for (var j = 0; j < raw.length; j++) {
                    var e = raw[j];
                    if (!e) continue;
                    var eid = m24EpId(e, j);
                    if (!eid) continue;
                    var ext = String(e.container_extension || 'mp4').replace(/^\./, '');
                    var ep = {
                        id: eid,
                        num: parseInt(e.episode_num, 10) || (j + 1),
                        title: e.title || (U.tr('series.episode') + ' ' + (j + 1)),
                        ext: ext,
                        plot: (e.info && e.info.plot) || '',
                        dur: (e.info && e.info.duration) || '',
                        icon: (e.info && e.info.movie_image) || '',
                        kind: 'episode'
                    };
                    ep.url = self.streamUrl(ep);
                    list.push(ep);
                }
                list.sort(function (a, b) { return a.num - b.num; });
                seasons.push({ num: num, episodes: list });
            }
            return {
                info: {
                    name: info.name || (item && item.name) || '',
                    icon: self.image(info) || (item && item.icon) || '',
                    plot: info.plot || (item && item.plot) || ''
                },
                seasons: seasons
            };
        });
    };

    /* id серии в ответе Xtream-совместимого портала: id, episode_id, stream_id;
       вложенные объекты (мульти-стрим) — тоже id. Без id серию воспроизвести
       нельзя — в списке её не показываем. */
    function m24EpId(e, pos) {
        var v = e.id;
        if (v === undefined || v === null || v === '') v = e.episode_id;
        if (v === undefined || v === null || v === '') v = e.stream_id;
        if (v === undefined || v === null || v === '') return '';
        v = String(v).replace(/^\s+|\s+$/g, '');
        return /^[A-Za-z0-9_.-]{1,64}$/.test(v) ? v : '';
    }

    M24Json.prototype.streamUrl = function (item) {
        if (!item) return '';
        if (item.url && /^https?:\/\//i.test(item.url)) return item.url;
        if (!this.key) return '';
        var ext = String(item.ext || 'mp4').replace(/^\./, '');
        var k = enc(this.key);
        if (item.kind === 'movie') {
            return this.base + '/movie/' + k + '/' + k + '/' + encodeURIComponent(item.id) + '.' + ext;
        }
        if (item.kind === 'episode') {
            return this.base + '/series/' + k + '/' + k + '/' + encodeURIComponent(item.id) + '.' + ext;
        }
        return '';
    };

    /* Адреса потока по порядку проб: /json/c/… — как у Xtream-портала с тем же
       путём, затем корень хоста (…/series/key/key/id.mp4): часть панелей
       раздаёт фильмы из-под /json/c, а серии — из корня, и наоборот. */
    M24Json.prototype.streamVariants = function (item) {
        var out = [];
        var url = this.streamUrl(item);
        if (url) out.push(url);
        if (item && item.kind && this.key && !(item.url && /^https?:\/\//i.test(item.url))) {
            var ext = String(item.ext || 'mp4').replace(/^\./, '');
            var k = enc(this.key);
            var kind = item.kind === 'movie' ? 'movie' : (item.kind === 'episode' ? 'series' : '');
            if (kind) {
                var alt = this.origin() + '/' + kind + '/' + k + '/' + k + '/' + encodeURIComponent(item.id) + '.' + ext;
                if (out.indexOf(alt) < 0) out.push(alt);
            }
        }
        return out;
    };
    Media24.prototype.streamVariants = function (item) {
        return [this.streamUrl(item)].filter(Boolean);
    };

    M24Json.prototype.catchupVariants = function () { return []; };
    M24Json.prototype.epg = function () { return Promise.resolve([]); };

    /* Детальная карточка фильма: get_vod_info отдаёт описание, длительность,
       жанр, рейтинг, год, страну, режиссёра и актёров — списки get_vod_streams
       этих полей не содержат. Озвучки/аудиодорожек провайдер не сообщает. */
    function vodDetails(api, item) {
        if (item && (item.kind === 'series' || item.kind === 'episode')) return Promise.resolve(null);
        var id = item && item.id !== undefined ? String(item.id) : '';
        if (!id) return Promise.reject(new Error('no id'));
        api.detCache = api.detCache || {};
        api.detP = api.detP || {};
        if (api.detCache[id]) return Promise.resolve(api.detCache[id]);
        if (api.detP[id]) return api.detP[id];
        api.detP[id] = api.api('get_vod_info', '&vod_id=' + enc(id)).then(function (r) {
            var info = (r && r.info) || r || {};
            var dur = info.duration || info.duration_secs || info.durationSeconds || '';
            var durSecs = 0;
            if (info.duration_secs) durSecs = parseInt(info.duration_secs, 10) || 0;
            else {
                var m = /^(\d+):(\d{2}):(\d{2})$/.exec(String(dur));
                if (m) durSecs = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
            }
            var d = {
                plot: String(info.plot || ''),
                dur: dur,
                durSecs: durSecs,
                genre: info.genre || '',
                rating: info.rating || '',
                year: info.releasedate ? String(info.releasedate).slice(0, 4) : String(info.year || ''),
                country: info.country || '',
                director: info.director || '',
                cast: info.cast || info.actors || '',
                age: info.age || '',
                trailer: info.youtube_trailer || info.trailer || '',
                poster: api.image ? api.image(info) : String(info.cover_big || info.movie_image || '')
            };
            api.detCache[id] = d;
            api.detP[id] = null;
            return d;
        }, function (e) {
            api.detP[id] = null;
            throw e;
        });
        return api.detP[id];
    }

    M24Json.prototype.details = function (item) { return vodDetails(this, item); };

    Xtream.prototype.details = function (item) {
        if (this.media24 && typeof this.media24.details === 'function') return this.media24.details(item);
        return vodDetails(this, item);
    };

    M3U.prototype.details = function (item) {
        if (this.media24 && typeof this.media24.details === 'function') return this.media24.details(item);
        return Promise.reject(new Error('no provider details'));
    };

    Xtream.prototype.hasLazyVod = function () { return !!this.media24; };

    Xtream.prototype.loadCat = function (tab, catId, offset, limit) {
        if (this.media24) return this.media24.loadCat(tab, catId, offset, limit);
        return Promise.resolve({ items: [], total: 0 });
    };

    Xtream.prototype.loadAll = function (tab) {
        if (this.media24 && this.media24.loadAll) return this.media24.loadAll(tab);
        return Promise.reject(new Error('no loadAll'));
    };

    function pad2(n) { return n < 10 ? '0' + n : String(n); }

    function applyTemplate(tpl, channel, prog, provider) {
        var sUnix = Math.floor(prog.start / 1000);
        var eUnix = Math.floor(prog.stop / 1000);
        var nowUnix = Math.floor(Date.now() / 1000);
        var dt = new Date(prog.start);
        var Y = String(dt.getUTCFullYear());
        var mo = pad2(dt.getUTCMonth() + 1);
        var dy = pad2(dt.getUTCDate());
        var H = pad2(dt.getUTCHours());
        var M = pad2(dt.getUTCMinutes());
        var S = pad2(dt.getUTCSeconds());
        var url = channel.url || '';
        var isXtream = provider && provider.kind === 'xtream';
        if (isXtream) url = provider.streamUrl(channel);
        var map = {
            '{url}': url,
            '{id}': channel.id,
            '{start}': U.xcDate(prog.start),
            '{end}': U.xcDate(prog.stop),
            '{utc}': String(sUnix),
            '{lutc}': String(eUnix),
            '{timestamp}': String(sUnix),
            '{now}': String(nowUnix),
            '{offset}': String(Math.max(0, nowUnix - sUnix)),
            '{duration}': String(Math.max(1, Math.round((prog.stop - prog.start) / 1000))),
            '{durm}': String(Math.max(1, Math.round((prog.stop - prog.start) / 60000))),
            '{Y}': Y, '{m}': mo, '{d}': dy, '{H}': H, '{M}': M, '{S}': S,
            '{host}': provider ? (provider.host || '') : '',
            '{user}': provider ? (provider.p.user || '') : '',
            '{pass}': provider ? (provider.p.pass || '') : ''
        };
        var out = String(tpl || '').replace(/&amp;/gi, '&');
        /* IPTV M3U catchup standard: ${start}/${timestamp} are Unix seconds.
           Наши старые {start}/{end} остаются датами Xtream (Y-m-d:H-i). */
        var dollarMap = {
            '${start}': String(sUnix),
            '${end}': String(eUnix),
            '${utc}': String(sUnix),
            '${lutc}': String(eUnix),
            '${timestamp}': String(nowUnix),
            '${now}': String(nowUnix),
            '${offset}': String(Math.max(0, nowUnix - sUnix)),
            '${duration}': String(Math.max(1, eUnix - sUnix)),
            '${Y}': Y, '${m}': mo, '${d}': dy, '${H}': H, '${M}': M, '${S}': S
        };
        var dk;
        for (dk in dollarMap) {
            if (Object.prototype.hasOwnProperty.call(dollarMap, dk)) {
                out = out.split(dk).join(dollarMap[dk]);
            }
        }
        for (var k in map) {
            if (Object.prototype.hasOwnProperty.call(map, k)) {
                out = out.split(k).join(map[k]);
            }
        }
        return out;
    }

    function unique(arr) {
        var seen = {}, out = [];
        for (var i = 0; i < arr.length; i++) {
            var v = arr[i];
            if (!v || seen[v]) continue;
            seen[v] = 1;
            out.push(v);
        }
        return out;
    }

    function create(profile) {
        if (profile.kind === 'm3u') return new M3U(profile);
        return new Xtream(profile);
    }

    return {
        create: create,
        normalizeHost: normalizeHost,
        parseM3U: parseM3U
    };
})();
