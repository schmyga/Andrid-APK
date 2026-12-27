var EPG = (function () {
    'use strict';

    var U = window.U;
    var cache = {};
    var pending = {};

    /* Старые WebKit-сборки некоторых Tizen-телевизоров объявляют Uint8Array,
       но не дают subarray. Он нужен не только нашему потоковому разборщику,
       но и внутри pako; локальной замены в одном месте поэтому недостаточно. */
    if (window.Uint8Array && !window.Uint8Array.prototype.subarray) {
        window.Uint8Array.prototype.subarray = function (start, end) {
            var len = this.length >>> 0;
            var from = start === undefined ? 0 : Number(start);
            var to = end === undefined ? len : Number(end);
            if (from < 0) from = Math.max(len + from, 0);
            else from = Math.min(from, len);
            if (to < 0) to = Math.max(len + to, 0);
            else to = Math.min(to, len);
            if (to < from) to = from;
            if (this.buffer) {
                return new window.Uint8Array(this.buffer, (this.byteOffset || 0) + from, to - from);
            }
            var out = new window.Uint8Array(to - from);
            for (var i = from; i < to; i++) out[i - from] = this[i];
            return out;
        };
    }

    var sharedDecoder = null;
    if (window.TextDecoder) {
        try { sharedDecoder = new TextDecoder('utf-8'); } catch (e) { sharedDecoder = null; }
    }

    function utf8Decode(bytes) {
        if (sharedDecoder) {
            try { return sharedDecoder.decode(bytes); } catch (e) {}
        }
        var parts = [], codes = [], i = 0, n = bytes.length;
        while (i < n) {
            var b = bytes[i++], cp;
            if (b < 0x80) cp = b;
            else if (b < 0xE0) cp = ((b & 0x1F) << 6) | (bytes[i++] & 0x3F);
            else if (b < 0xF0) cp = ((b & 0x0F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
            else {
                cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3F) << 12) |
                    ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
            }
            if (cp > 0xFFFF) {
                cp -= 0x10000;
                codes.push(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
            } else {
                codes.push(cp);
            }
            if (codes.length >= 4096) {
                parts.push(String.fromCharCode.apply(null, codes));
                codes.length = 0;
            }
        }
        if (codes.length) parts.push(String.fromCharCode.apply(null, codes));
        return parts.join('');
    }

    function parseTime(s) {
        var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(String(s || ''));
        if (!m) return 0;
        var utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
        var tz = m[7];
        if (tz) {
            var sign = tz.charAt(0) === '-' ? -1 : 1;
            utc -= sign * ((+tz.substr(1, 2)) * 60 + (+tz.substr(3, 2))) * 60000;
        }
        return utc;
    }

    function byStart(a, b) { return a.start - b.start; }

    function normName(s) {
        return String(s || '').toLowerCase().replace(/[^0-9a-zа-яёäöüß]+/g, '');
    }

    /* «Рен ТВ», «Рен ТВ HD», «RU: Рен ТВ (+2) [HEVC]» — один канал с одним id
       в гиде, но сторонние плейлисты часто добавляют префикс страны, скобки,
       часовой пояс и качество. */
    function cleanChannelTitle(s) {
        var str = String(s || '');
        /* префикс страны/пакета: "RU: ", "DE | ", "VIP • ", "[RU] " */
        str = str.replace(/^\s*(?:\[[a-zа-я0-9]{1,5}\]|\([a-zа-я0-9]{1,5}\)|[a-zа-я]{2,4}\s*[:|•»\-–—])\s*/i, '');
        /* пометки качества/кодека/часового пояса в скобках и на хвосте */
        str = str.replace(/\[[^\]]*\]/g, ' ');
        str = str.replace(/\((?:[^)]*(?:hd|sd|4k|uhd|fhd|hevc|h\.?265|50fps|orig|ориг|\+\d+|\-\d+|мск|msk)[^)]*)\)/gi, ' ');
        str = str.replace(/\s+[+\-]\d{1,2}(?:\s|$)/g, ' ');
        str = str.replace(/\b(?:hevc|h\.?265|h\.?264|50fps|60fps|1080p|720p|orig|ориг)\b/gi, ' ');
        return str;
    }

    function stripQuality(n) {
        return String(n || '').replace(/(?:fhd|uhd|hd|sd|4k|hevc|50fps|orig)$/, '');
    }

    /* Гид может писать каналы латиницей («Zvezda»), а плейлист —
       кириллицей. Сравниваем обе стороны в одной записи. */
    var TR = {
        'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
        'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'i', 'к': 'k', 'л': 'l', 'м': 'm',
        'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
        'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch',
        'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
        'і': 'i', 'ї': 'i', 'є': 'e', 'ґ': 'g'
    };

    function translit(s) {
        var out = '';
        for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            out += Object.prototype.hasOwnProperty.call(TR, c) ? TR[c] : c;
        }
        return out;
    }

    /* Варианты имени: как есть, очищенное от префиксов страны/скобок/поясов,
       латиницей и «скелет» без гласных. Скелет склеивает «Звезда Плюс» и
       «Zvezda Plus» при разной транслитерации. */
    function addNameVariants(raw, out) {
        var n = normName(raw);
        if (!n) return;
        if (out.indexOf(n) < 0) out.push(n);
        var sq = stripQuality(n);
        if (sq && sq.length >= 2 && out.indexOf(sq) < 0) out.push(sq);
        var t = translit(n);
        if (t && out.indexOf(t) < 0) out.push(t);
        var tsq = stripQuality(t);
        if (tsq && tsq.length >= 2 && out.indexOf(tsq) < 0) out.push(tsq);
        var v = tsq.replace(/[aeiouyjw]+/g, '');
        if (v && v.length >= 4 && out.indexOf(v) < 0) out.push(v);
    }

    var nameKeysCache = {};
    var nameKeysCount = 0;

    function nameKeys(s) {
        var k = String(s || '');
        if (!k) return [];
        if (Object.prototype.hasOwnProperty.call(nameKeysCache, k)) return nameKeysCache[k];
        var out = [];
        addNameVariants(k, out);
        var cleaned = cleanChannelTitle(k);
        if (cleaned && cleaned !== k) addNameVariants(cleaned, out);
        if (nameKeysCount > 4500) {
            nameKeysCache = {};
            nameKeysCount = 0;
        }
        nameKeysCache[k] = out;
        nameKeysCount++;
        return out;
    }

    /* Провайдеры кладут в programme channel="…" не тот id, что в плейлисте.
       Собираем display-name → id и иконки каналов. */
    function parseChannelBlock(chunk) {
        var out = { id: '', names: [], icon: '' };
        var mId = /id="([^"]*)"/.exec(chunk);
        if (!mId) return out;
        out.id = U.unescXml(mId[1]);
        var re = /<display-name[^>]*>([\s\S]*?)<\/display-name>/g;
        var m;
        while ((m = re.exec(chunk))) out.names.push(U.unescXml(m[1]));
        var mIcon = /<icon[^>]*\bsrc="([^"]*)"/i.exec(chunk);
        if (mIcon) out.icon = U.unescXml(mIcon[1]);
        return out;
    }

    function parseChannels(text) {
        var names = {}, icons = {}, idNames = {};
        var pos = 0;
        while (true) {
            var p = text.indexOf('<channel', pos);
            if (p < 0) break;
            var e = text.indexOf('</channel>', p);
            if (e < 0) break;
            var ch = parseChannelBlock(text.substring(p, e));
            pos = e + 10;
            if (!ch.id) continue;
            var list = [];
            for (var i = 0; i < ch.names.length; i++) {
                var keys = nameKeys(ch.names[i]);
                for (var k = 0; k < keys.length; k++) {
                    var n = keys[k];
                    if (!n) continue;
                    if (list.indexOf(n) < 0) list.push(n);
                    if (!Object.prototype.hasOwnProperty.call(names, n)) names[n] = ch.id;
                    else if (names[n] && names[n] !== ch.id) names[n] = '';
                }
            }
            idNames[ch.id] = list;
            if (ch.icon && !icons[ch.id]) icons[ch.id] = ch.icon;
        }
        return { names: names, icons: icons, idNames: idNames };
    }

    /* Шапка XMLTV (<channel>) лежит в самом начале gzip-файла. Достаточно
       распаковать первые сотни килобайт, чтобы получить все логотипы. */
    function parseChannelPrefix(bytes) {
        if (!bytes || !bytes.length) return { names: {}, icons: {} };
        var text = '';
        var stop = false;
        if (window.pako && window.pako.Inflate) {
            try {
                var inf = new window.pako.Inflate({ to: 'string', chunkSize: 131072 });
                inf.onData = function (chunk) {
                    if (stop) return;
                    var p = chunk.indexOf('<programme');
                    text += p >= 0 ? chunk.substring(0, p) : chunk;
                    if (p >= 0 || text.length > 2097152) stop = true;
                };
                inf.push(bytes);
            } catch (e) { stop = false; }
        }
        if (!text) {
            try {
                text = window.pako.inflate(bytes, { to: 'string' });
            } catch (e) { return { names: {}, icons: {} }; }
            var cut = text.indexOf('<programme');
            if (cut > 0) text = text.substring(0, cut);
        }
        return parseChannels(text);
    }

    function programmeFrom(chunk, from, to, skipDesc) {
        var mCh = /channel="([^"]*)"/.exec(chunk);
        var mSt = /start="([^"]*)"/.exec(chunk);
        if (!mCh || !mSt) return null;
        var start = parseTime(mSt[1]);
        if (!start) return null;
        if (to && start > to) return null;
        var mSp = /stop="([^"]*)"/.exec(chunk);
        var stop = mSp ? parseTime(mSp[1]) : 0;
        if (!stop || stop <= start) stop = start + 3600000;
        if (from && stop < from) return null;
        var mTitle = /<title[^>]*>([\s\S]*?)<\/title>/.exec(chunk);
        var desc = '';
        if (!skipDesc) {
            var mDesc = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(chunk);
            desc = mDesc ? U.unescXml(mDesc[1]) : '';
        }
        return {
            channel: U.unescXml(mCh[1]),
            start: start,
            stop: stop,
            title: mTitle ? U.unescXml(mTitle[1]) : U.tr('cat.untitled'),
            desc: desc
        };
    }

    function buildWant(list) {
        var w = { all: true, ids: {}, names: {} };
        if (!list || !list.length) return w;
        w.all = false;
        for (var i = 0; i < list.length; i++) {
            var ch = list[i];
            if (!ch) continue;
            if (ch.epgId) w.ids[String(ch.epgId)] = 1;
            if (ch.streamId) w.ids[String(ch.streamId)] = 1;
            if (ch.id) w.ids[String(ch.id)] = 1;
            var keys = nameKeys(ch.name);
            for (var k = 0; k < keys.length; k++) w.names[keys[k]] = 1;
        }
        return w;
    }

    function attachChannelMeta(map, names, icons, idNames) {
        var loose = {};
        for (var k in names) {
            if (!Object.prototype.hasOwnProperty.call(names, k) || !names[k]) continue;
            var lk = stripQuality(k);
            if (!lk) continue;
            if (!loose[lk]) loose[lk] = [names[k]];
            else if (loose[lk].indexOf(names[k]) < 0) loose[lk].push(names[k]);
        }
        try {
            Object.defineProperty(map, '__names', { value: names, enumerable: false });
            Object.defineProperty(map, '__icons', { value: icons, enumerable: false });
            Object.defineProperty(map, '__idNames', { value: idNames || {}, enumerable: false });
            Object.defineProperty(map, '__namesLoose', { value: loose, enumerable: false });
        } catch (e) {
            map.__names = names;
            map.__icons = icons;
            map.__idNames = idNames || {};
            map.__namesLoose = loose;
        }
        return map;
    }

    function finishMap(map, names, icons, idNames) {
        for (var k in map) {
            if (Object.prototype.hasOwnProperty.call(map, k)) map[k].sort(byStart);
        }
        return attachChannelMeta(map, names, icons, idNames);
    }

    /* Неблокирующий разбор XMLTV короткими квантами по ~6 мс с паузой 12 мс:
       на слабых ТВ-приставках (4× Cortex-A53 + декодирование 4K/FFmpeg) главный
       поток WebView успевает плавно отрабатывать кадры и нажатия пульта. */
    function parseXmltvAsync(text, from, to, want, skipDesc) {
        return new Promise(function (resolve) {
            var map = {};
            var names = {}, icons = {}, idNames = {};
            var w = buildWant(want);
            var pos = 0;
            var len = text.length;

            function step() {
                var deadline = Date.now() + 6;
                while (pos < len) {
                    var c = text.indexOf('<channel', pos);
                    var p = text.indexOf('<programme', pos);
                    var at = -1, isCh = false;
                    if (c >= 0 && (p < 0 || c < p)) { at = c; isCh = true; }
                    else if (p >= 0) { at = p; }
                    if (at < 0) { pos = len; break; }
                    var close = isCh ? '</channel>' : '</programme>';
                    var e = text.indexOf(close, at);
                    if (e < 0) { pos = len; break; }
                    var chunk = text.substring(at, e);
                    pos = e + close.length;

                    if (isCh) {
                        var ch = parseChannelBlock(chunk);
                        if (ch.id) {
                            var list = [];
                            for (var i = 0; i < ch.names.length; i++) {
                                var kk = nameKeys(ch.names[i]);
                                for (var q = 0; q < kk.length; q++) {
                                    var n = kk[q];
                                    if (!n) continue;
                                    if (list.indexOf(n) < 0) list.push(n);
                                    if (!Object.prototype.hasOwnProperty.call(names, n)) names[n] = ch.id;
                                    else if (names[n] && names[n] !== ch.id) names[n] = '';
                                    if (!w.all && w.names[n]) w.ids[ch.id] = 1;
                                }
                            }
                            idNames[ch.id] = list;
                            if (ch.icon && !icons[ch.id]) icons[ch.id] = ch.icon;
                        }
                    } else {
                        var prog = programmeFrom(chunk, from, to, skipDesc);
                        if (prog && (w.all || w.ids[prog.channel])) {
                            var arr = map[prog.channel] || (map[prog.channel] = []);
                            arr.push({ start: prog.start, stop: prog.stop, title: prog.title, desc: prog.desc });
                        }
                    }

                    if (Date.now() >= deadline) {
                        setTimeout(step, 12);
                        return;
                    }
                }
                setTimeout(function () {
                    resolve(finishMap(map, names, icons, idNames));
                }, 4);
            }
            setTimeout(step, 0);
        });
    }

    function parseXmltv(text, from, to, skipDesc) {
        var map = {};
        var pos = 0;
        var openTag = '<programme';
        var closeTag = '</programme>';
        while (true) {
            var p = text.indexOf(openTag, pos);
            if (p < 0) break;
            var e = text.indexOf(closeTag, p);
            if (e < 0) break;
            var chunk = text.substring(p, e);
            pos = e + closeTag.length;

            var prog = programmeFrom(chunk, from, to, skipDesc);
            if (!prog) continue;

            var arr = map[prog.channel] || (map[prog.channel] = []);
            arr.push({ start: prog.start, stop: prog.stop, title: prog.title, desc: prog.desc });
        }
        var chs = parseChannels(text);
        return finishMap(map, chs.names, chs.icons, chs.idNames);
    }

    function sliceBytes(bytes, start, end) {
        if (bytes.subarray) return bytes.subarray(start, end);
        if (bytes.slice) return bytes.slice(start, end);
        if (bytes.buffer && bytes.buffer.slice) {
            var base = bytes.byteOffset || 0;
            return new Uint8Array(bytes.buffer.slice(base + start, base + end));
        }
        var out = new Uint8Array(end - start);
        for (var i = 0; i < end - start; i++) out[i] = bytes[start + i];
        return out;
    }

    /* Большой XMLTV (десятки мегабайт в gzip, сотни после распаковки) нельзя
       разворачивать в строку и разбирать синхронно на телевизоре. Для компактных
       ответов (< 512 КБ gzip — ответы портала epg.php) распаковываем сразу за 5–15 мс
       надёжным pako.inflate без потоковой нарезки, а огромные прямые гиды
       (> 512 КБ gzip) разбираем порциями через setTimeout. */
    function parseXmltvStreamAsync(bytes, from, to, want, skipDesc) {
        if (window.pako && bytes.length <= 262144) {
            try {
                var smallText = window.pako.inflate(bytes, { to: 'string' });
                if (smallText.length <= 16384 && (!want || !want.length)) {
                    return Promise.resolve(parseXmltv(smallText, from, to, skipDesc));
                }
                return parseXmltvAsync(smallText, from, to, want, skipDesc);
            } catch (eSmall) {}
        }
        if (!window.pako || !window.pako.Inflate) {
            var text = window.pako ? window.pako.inflate(bytes, { to: 'string' }) : utf8Decode(bytes);
            return parseXmltvAsync(text, from, to, want, skipDesc);
        }
        return new Promise(function (resolve, reject) {
            var map = {};
            var names = {}, icons = {}, idNames = {};
            var w = buildWant(want);
            var buf = '';

            function handleBlock(chunk, isChannel) {
                if (isChannel) {
                    var ch = parseChannelBlock(chunk);
                    if (!ch.id) return;
                    var list = [];
                    for (var i = 0; i < ch.names.length; i++) {
                        var kk = nameKeys(ch.names[i]);
                        for (var q = 0; q < kk.length; q++) {
                            var n = kk[q];
                            if (!n) continue;
                            if (list.indexOf(n) < 0) list.push(n);
                            if (!Object.prototype.hasOwnProperty.call(names, n)) names[n] = ch.id;
                            else if (names[n] && names[n] !== ch.id) names[n] = '';
                            if (!w.all && w.names[n]) w.ids[ch.id] = 1;
                        }
                    }
                    idNames[ch.id] = list;
                    if (ch.icon && !icons[ch.id]) icons[ch.id] = ch.icon;
                    if (!w.all && w.ids[ch.id] && ch.icon) icons[ch.id] = ch.icon;
                    return;
                }
                var prog = programmeFrom(chunk, from, to, skipDesc);
                if (!prog) return;
                if (w.all || w.ids[prog.channel]) {
                    var arr = map[prog.channel] || (map[prog.channel] = []);
                    arr.push({ start: prog.start, stop: prog.stop, title: prog.title, desc: prog.desc });
                }
            }

            function consume(textChunk) {
                buf += textChunk;
                var pos = 0;
                while (true) {
                    var c = buf.indexOf('<channel', pos);
                    var p = buf.indexOf('<programme', pos);
                    var at = -1, isCh = false;
                    if (c >= 0 && (p < 0 || c < p)) { at = c; isCh = true; }
                    else if (p >= 0) { at = p; }
                    if (at < 0) { pos = Math.max(pos, buf.length - 128); break; }
                    var close = isCh ? '</channel>' : '</programme>';
                    var e = buf.indexOf(close, at);
                    if (e < 0) { pos = at; break; }
                    handleBlock(buf.substring(at, e), isCh);
                    pos = e + close.length;
                }
                if (pos > 0) buf = buf.substring(pos);
            }

            var inf = new window.pako.Inflate({ to: 'string', chunkSize: 32768 });
            inf.onData = consume;
            var offset = 0;
            var stepBytes = 32768;

            function pump() {
                var deadline = Date.now() + 6;
                try {
                    while (offset < bytes.length) {
                        var end = Math.min(offset + stepBytes, bytes.length);
                        inf.push(sliceBytes(bytes, offset, end), end >= bytes.length);
                        offset = end;
                        if (inf.err) {
                            reject(new Error(inf.msg || 'inflate'));
                            return;
                        }
                        if (offset < bytes.length && Date.now() >= deadline) {
                            setTimeout(pump, 12);
                            return;
                        }
                    }
                    setTimeout(function () {
                        resolve(finishMap(map, names, icons, idNames));
                    }, 4);
                } catch (err) {
                    /* страховка для старых движков Tizen: если потоковая распаковка
                       споткнулась, пробуем цельный pako.inflate */
                    try {
                        var fullText = window.pako.inflate(bytes, { to: 'string' });
                        parseXmltvAsync(fullText, from, to, want, skipDesc).then(resolve, reject);
                    } catch (e2) {
                        reject(err);
                    }
                }
            }
            setTimeout(pump, 0);
        });
    }

    function parseXmltvStream(bytes, from, to, want) {
        var map = {};
        var names = {}, icons = {}, idNames = {};
        var w = buildWant(want);
        var buf = '';

        function handleBlock(chunk, isChannel) {
            if (isChannel) {
                var ch = parseChannelBlock(chunk);
                if (!ch.id) return;
                var list = [];
                for (var i = 0; i < ch.names.length; i++) {
                    var kk = nameKeys(ch.names[i]);
                    for (var q = 0; q < kk.length; q++) {
                        var n = kk[q];
                        if (!n) continue;
                        if (list.indexOf(n) < 0) list.push(n);
                        if (!Object.prototype.hasOwnProperty.call(names, n)) names[n] = ch.id;
                        else if (names[n] && names[n] !== ch.id) names[n] = '';
                        if (!w.all && w.names[n]) w.ids[ch.id] = 1;
                    }
                }
                idNames[ch.id] = list;
                if (ch.icon && !icons[ch.id]) icons[ch.id] = ch.icon;
                if (!w.all && w.ids[ch.id] && ch.icon) icons[ch.id] = ch.icon;
                return;
            }
            var prog = programmeFrom(chunk, from, to, false);
            if (!prog) return;
            if (w.all || w.ids[prog.channel]) {
                var arr = map[prog.channel] || (map[prog.channel] = []);
                arr.push({ start: prog.start, stop: prog.stop, title: prog.title, desc: prog.desc });
            }
        }

        function consume(text) {
            buf += text;
            var pos = 0;
            while (true) {
                var c = buf.indexOf('<channel', pos);
                var p = buf.indexOf('<programme', pos);
                var at = -1, isCh = false;
                if (c >= 0 && (p < 0 || c < p)) { at = c; isCh = true; }
                else if (p >= 0) { at = p; }
                if (at < 0) { pos = Math.max(pos, buf.length - 128); break; }
                var close = isCh ? '</channel>' : '</programme>';
                var e = buf.indexOf(close, at);
                if (e < 0) { pos = at; break; }
                handleBlock(buf.substring(at, e), isCh);
                pos = e + close.length;
            }
            if (pos > 0) buf = buf.substring(pos);
        }

        if (!window.pako || !window.pako.Inflate) {
            var text = window.pako ? window.pako.inflate(bytes, { to: 'string' }) : utf8Decode(bytes);
            return parseXmltv(text, from, to);
        }
        var inf = new window.pako.Inflate({ to: 'string', chunkSize: 262144 });
        inf.onData = consume;
        inf.push(bytes);
        if (inf.err) throw new Error(inf.msg || 'inflate');
        return finishMap(map, names, icons, idNames);
    }

    function load(url, opts) {
        opts = opts || {};
        if (!url) return Promise.reject(new Error(U.tr('err.noList')));
        var cacheKey = url + (opts.key ? '|' + opts.key : '');
        var c = cache[cacheKey];
        if (!opts.nocache && c && !opts.force && Date.now() - c.at < 3 * 3600000) {
            return Promise.resolve(c.map);
        }
        if (pending[cacheKey]) return pending[cacheKey];
        var reqOpts = { type: 'arraybuffer', timeout: opts.timeout || 180000 };
        if (opts.method) reqOpts.method = opts.method;
        if (opts.body) reqOpts.body = opts.body;
        if (opts.headers) reqOpts.headers = opts.headers;
        var req = U.request(url, reqOpts).then(function (buf) {
            var bytes = new Uint8Array(buf);
            var max = opts.maxBytes || 12582912;
            if (bytes.length > max) throw new Error('epgTooLarge');
            var gz = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
            var now = Date.now();
            var lite = !!opts.lite;
            var from = opts.from || (now - (lite ? 6 * 3600000 : 14 * 86400000));
            var to = opts.to || (now + (lite ? 30 * 3600000 : 3 * 86400000));
            var pMap;
            if (gz) {
                pMap = parseXmltvStreamAsync(bytes, from, to, opts.want, lite);
            } else {
                var text = utf8Decode(bytes);
                pMap = text.length > 16384
                    ? parseXmltvAsync(text, from, to, opts.want, lite)
                    : Promise.resolve(parseXmltv(text, from, to, lite));
            }
            return pMap.then(function (map) {
                pending[cacheKey] = null;
                if (!opts.nocache) cache[cacheKey] = { at: Date.now(), map: map };
                return map;
            });
        }).catch(function (e) {
            pending[cacheKey] = null;
            throw e;
        });
        pending[cacheKey] = req;
        return req;
    }

    function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    /* Числовой id (номер потока) часто совпадает с чужим id в XMLTV.
       Такой id принимаем только если сходится ещё и имя канала. */
    function looseIds(map, nk) {
        var loose = (map && map.__namesLoose) || {};
        var keys = nameKeys(nk);
        for (var i = 0; i < keys.length; i++) {
            var list = loose[stripQuality(keys[i])];
            if (list && list.length) return list;
        }
        return null;
    }

    function idNameAgrees(map, id, nk) {
        if (!nk) return false;
        var names = map.__names || {};
        var keys = nameKeys(nk);
        var i;
        for (i = 0; i < keys.length; i++) {
            if (names[keys[i]] === id) return true;
        }
        var lid = looseIds(map, nk);
        if (lid && lid.indexOf(id) >= 0) return true;
        var idNames = (map.__idNames || {})[id];
        if (!idNames) return false;
        var want = {};
        for (i = 0; i < keys.length; i++) want[stripQuality(keys[i])] = 1;
        for (i = 0; i < idNames.length; i++) {
            if (want[stripQuality(idNames[i])]) return true;
        }
        return false;
    }

    function idFor(map, chId, name, trustId) {
        if (!map) return '';
        var names = map.__names || {};
        var nk = normName(name);
        var keys = nameKeys(name);
        if (chId && map[chId]) {
            if (trustId || !/^\d+$/.test(String(chId))) return chId;
            if (idNameAgrees(map, chId, nk)) return chId;
        }

        for (var i = 0; i < keys.length; i++) {
            if (keys[i] && names[keys[i]] && map[names[keys[i]]]) return names[keys[i]];
        }
        var key = normName(chId);
        if (key && names[key] && map[names[key]]) return names[key];

        /* та же передача может называться с «HD» и без него */
        var lid = looseIds(map, nk || key);
        if (lid) {
            for (var j = 0; j < lid.length; j++) {
                if (map[lid[j]] && map[lid[j]].length) return lid[j];
            }
            if (map[lid[0]]) return lid[0];
        }

        /* числовые id здесь не ищем: без имени это лотерея */
        var idLow = String(chId || '').toLowerCase();
        var nameLow = String(name || '').toLowerCase();
        if (idLow && /^\d+$/.test(idLow)) idLow = '';
        if (nameLow && /^\d+$/.test(nameLow)) nameLow = '';
        if (!idLow && !nameLow) return '';
        for (var k in map) {
            if (!hasOwn(map, k)) continue;
            var lk = k.toLowerCase();
            if ((idLow && lk === idLow) || (nameLow && lk === nameLow)) return k;
        }
        return '';
    }

    function forChannel(map, chId, name, trustId) {
        if (!map) return [];
        var id = idFor(map, chId, name, trustId);
        return id && map[id] ? map[id] : [];
    }

    /* логотип из XMLTV: provider может не отдавать tvg-logo в плейлисте */
    function iconFor(map, ids, name) {
        var icons = (map && map.__icons) || {};
        if (!map) return '';
        for (var i = 0; ids && i < ids.length; i++) {
            var id = ids[i];
            if (!id || !icons[id]) continue;
            if (i > 0 && /^\d+$/.test(String(id)) && !idNameAgrees(map, id, normName(name))) continue;
            return icons[id];
        }
        var key = idFor(map, ids && ids[0], name, !!(ids && ids[0]));
        return key && icons[key] ? icons[key] : '';
    }

    function nowNext(list, ts) {
        var cur = null, next = null, later = null;
        if (!list) return { now: cur, next: next, later: later };
        for (var i = 0; i < list.length; i++) {
            var p = list[i];
            if (p.start <= ts && p.stop > ts) cur = p;
            else if (p.start > ts) {
                if (!next) next = p;
                else { later = p; break; }
            }
        }
        return { now: cur, next: next, later: later };
    }

    function slice(list, from, to) {
        var out = [];
        if (!list) return out;
        for (var i = 0; i < list.length; i++) {
            if (list[i].stop >= from && list[i].start <= to) out.push(list[i]);
        }
        return out;
    }

    function clearCache() { cache = {}; }

    return {
        load: load,
        parseXmltv: parseXmltv,
        parseXmltvStream: parseXmltvStream,
        parseChannelPrefix: parseChannelPrefix,
        parseTime: parseTime,
        forChannel: forChannel,
        iconFor: iconFor,
        nameKeys: nameKeys,
        nowNext: nowNext,
        slice: slice,
        clearCache: clearCache
    };
})();
