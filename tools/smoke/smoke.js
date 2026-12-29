// Дымовой тест Android-слоя AndrozonTV: jsdom + подделка window.AndrozonNative.
// Проверяет: MAC/ID на экране ожидания, эмуляцию AVPlay, круглое меню, клавиши.
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const WWW = path.resolve(process.argv[2] || 'www'); // только абсолютный путь: от него строится file:// URL
const html = fs.readFileSync(path.join(WWW, 'index.html'), 'utf8');
console.log('node ' + process.version + ', www = ' + WWW);

const calls = [];
const log = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => log.push('jsdomError: ' + (e && e.message)));
vc.on('error', (...a) => log.push('console.error: ' + a.join(' ')));
vc.on('warn', (...a) => log.push('console.warn: ' + a.join(' ')));

const diagLogs = [];
const heartbeats = [];
let mockHasFreeze = true;
let prepareCount = 0;
const mock = {
  isTv: () => false,   // телефон: слой касаний (ползунок, кнопки ±30, подсказки)
  appVersion: () => '1.5.34',
  platform: () => 'android',
  androidVersion: () => 30,
  deviceModel: () => 'Test Box',
  getMac: () => 'AA:BB:CC:DD:EE:FF',
  getDeviceId: () => '0123456789ABCDEF',
  macSource: () => 'ethernet',
  refreshAddress: () => 'AA:BB:CC:DD:EE:FF',
  playerOpen: (url) => { calls.push(['open', url]); },
  playerSetLive: (live) => { calls.push(['setLive', !!live]); },
  playerPrepare: () => { calls.push(['prepare', ++prepareCount]); },
  playerPlay: () => calls.push(['play']),
  playerPause: () => calls.push(['pause']),
  playerStop: () => calls.push(['stop']),
  playerClose: () => calls.push(['close']),
  playerSeek: (ms) => calls.push(['seek', ms]),
  playerPosition: () => 12345,
  playerDuration: () => 0,
  playerTotalTracks: () => JSON.stringify([
    { type: 'VIDEO', index: 0, language: '', extra_info: '{"Width":3840,"Height":2160,"FrameRate":50,"Codec":"video/hevc"}' },
    { type: 'AUDIO', index: 1, language: 'rus', extra_info: '{"Language":"rus","Codec":"audio/mp4a-latm"}' },
    { type: 'AUDIO', index: 2, language: 'deu', extra_info: '{"Language":"deu","Codec":"audio/mp4a-latm"}' }
  ]),
  playerCurrentStreams: () => JSON.stringify([
    { type: 'VIDEO', index: 0, language: '', extra_info: '{"Width":3840,"Height":2160}' },
    { type: 'AUDIO', index: 1, language: 'rus', extra_info: '{"Language":"rus"}' }
  ]),
  playerVideoSize: () => '{"width":3840,"height":2160}',
  playerAudioInfo: () => JSON.stringify({ mime: 'audio/ac3', codec: 'AC3', channels: 6, sampleRate: 48000, language: 'deu', selected: true, renderer: 'ffmpeg', decoder: '' }),
  playerDiagnostics: () => JSON.stringify({ ffmpeg: true, ffmpegVersion: 'n6.0', ffmpegDecoders: { ac3: true, eac3: true, mp3: true, dca: true, aac: true, truehd: true, flac: true }, mediaCodec: { 'audio/ac3': [], 'audio/eac3': ['OMX.google.eac3.decoder'], 'audio/mpeg-L2': [], 'audio/vnd.dts': [] }, audioInfo: { mime: 'audio/ac3', codec: 'AC3', renderer: 'ffmpeg', selected: true }, lastError: '' }),
  playerSelectTrack: (type, index) => { calls.push(['select', type, index]); return true; },
  playerDisplayMethod: (mode) => calls.push(['display', mode]),
  setPreferredAudioLanguage: () => {},
  keepScreenOn: (on) => calls.push(['keepScreenOn', on]),
  reloadApp: () => calls.push(['reloadApp']),
  installUpdate: (url) => calls.push(['installUpdate', url]),
  diagLog: (tag, msg) => diagLogs.push([tag, msg]),
  diagHeartbeat: (snap) => heartbeats.push(snap),
  exportDiagnostics: (portal) => calls.push(['exportDiagnostics', portal]),
  shareExportedLog: () => { calls.push(['shareExportedLog']); return true; },
  stopLogServer: () => calls.push(['stopLogServer']),
  hasLastFreeze: () => mockHasFreeze,
  exit: () => calls.push(['exit']),
  openUrl: (url) => calls.push(['openUrl', url]),
  toast: (t) => calls.push(['toast', t])
};

const dom = new JSDOM(html, {
  url: 'file://' + path.join(WWW, 'index.html') + '',
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.AndrozonNative = mock;
    // у file:// в jsdom нет localStorage (opaque origin) — подкладываем хранилище в памяти
    const mem = {};
    try {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k) => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null),
          setItem: (k, v) => { mem[k] = String(v); },
          removeItem: (k) => { delete mem[k]; },
          clear: () => { for (const k of Object.keys(mem)) delete mem[k]; }
        }
      });
    } catch (e) { /* настоящий localStorage уже есть */ }
    // сетевых запросов к порталу из теста нет — XHR падает, это ожидаемо
    function FakeXHR() {
      this._listeners = {};
      this.readyState = 0;
      this.status = 0;
      this.responseText = '';
    }
    FakeXHR.prototype.open = function () {};
    FakeXHR.prototype.setRequestHeader = function () {};
    FakeXHR.prototype.addEventListener = function (ev, fn) {
      (this._listeners[ev] = this._listeners[ev] || []).push(fn);
    };
    FakeXHR.prototype.send = function () {
      const self = this;
      setTimeout(() => {
        self.readyState = 4;
        self.status = 0;
        const ls = self._listeners.error || [];
        ls.forEach((fn) => { try { fn(); } catch (_) {} });
        if (self.onerror) self.onerror();
      }, 1);
    };
    FakeXHR.prototype.abort = function () {};
    window.XMLHttpRequest = FakeXHR;
  }
});

const { window } = dom;
const { document } = window;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  [' + extra + ']' : ''));
  if (!cond) failures++;
}

(async () => {
  // ждём, пока jsdom загрузит скрипты и выполнится DOMContentLoaded → App.init → UI.init → ensureAddress
  for (let i = 0; i < 100 && !(window.UI && window.Player); i++) await sleep(100);
  if (!(window.UI && window.Player)) {
    console.log('scripts: ' + Array.from(window.document.scripts).map((s) => s.src.split('/').slice(-2).join('/')).join(' '));
    console.log('window.UI=' + typeof window.UI + ' window.Player=' + typeof window.Player + ' window.App=' + typeof window.App + ' AndrozonNative=' + typeof window.AndrozonNative);
  }
  await sleep(1500); // хуки адреса/меню ставятся на DOMContentLoaded

  const W = window;
  check('webapis.avplay заменён мостом', !!(W.webapis && W.webapis.avplay && W.webapis.avplay.open));
  check('tizen.application есть (exit/openUrl)', !!(W.tizen && W.tizen.application && W.tizen.application.getCurrentApplication));
  check('ANDROZON.platform = android', W.ANDROZON && W.ANDROZON.platform === 'android');
  check('ANDROZON.version из APK', W.ANDROZON && W.ANDROZON.version === '1.5.34', W.ANDROZON && W.ANDROZON.version);

  // --- адрес устройства ---
  const S = W.UI.state;
  check('MAC проброшен в UI.setMac', S.mac === 'AA:BB:CC:DD:EE:FF' && S.macKind === 'mac', S.mac + ' ' + S.macKind);
  check('ID устройства зафиксирован', S.deviceId === 'ID-0123456789ABCDEF', S.deviceId);
  const macText = document.getElementById('wait-mac').textContent;
  check('на экране ожидания показан MAC', macText === 'AA:BB:CC:DD:EE:FF', macText);
  const label = document.getElementById('wait-mac-label').textContent;
  check('подпись «MAC-адрес устройства»', /MAC/.test(label) && !/телевизора/.test(label), label);
  const extra = document.getElementById('az-wait-extra');
  check('вторая строка с ID', !!extra && /ID-0123456789ABCDEF/.test(extra.textContent), extra && extra.textContent);

  // --- плеер через эмуляцию AVPlay ---
  let ticks = 0, ended = false, perr = null;
  const playPromise = W.Player.play('http://example.test/live/1.m3u8', {
    live: true,
    onTick: () => ticks++,
    onEnd: () => { ended = true; },
    onError: (e) => { perr = e; }
  }).then(() => true, (e) => 'rejected: ' + e.message);
  await sleep(100);
  check('open и prepare вызваны до готовности', calls.some((c) => c[0] === 'open') && calls.some((c) => c[0] === 'prepare'));
  check('play() ещё не вызван до prepared', !calls.some((c) => c[0] === 'play'));
  // prepared приходит от NativePlayer асинхронно — имитируем
  W.__azPlayerEvent('prepared');
  const ok = await playPromise;
  check('Player.play открыл поток через мост', calls.some((c) => c[0] === 'open' && c[1] === 'http://example.test/live/1.m3u8'), JSON.stringify(calls.filter((c) => c[0] === 'open')));
  check('ошибки плеера нет', perr === null, perr && perr.message);
  await sleep(100);
  W.__azPlayerEvent('bufferingstart');
  W.__azPlayerEvent('bufferingcomplete');
  for (let i = 0; i < 5; i++) { W.__azPlayerEvent('currentplaytime', 1000 * (i + 1)); await sleep(10); }
  check('Player.play завершился успешно', ok === true, ok);
  check('после prepared вызван play', calls.some((c) => c[0] === 'play'));
  check('keepScreenOn(true) при воспроизведении', calls.some((c) => c[0] === 'keepScreenOn' && c[1] === true));
  check('Player.isActive()', W.Player.isActive() === true);
  await sleep(1200);
  check('onTick вызывается', ticks > 0, ticks);
  check('позиция из моста', W.Player.position() > 0, W.Player.position());

  const size = W.Player.resolution();
  check('разрешение кадра 3840×2160', size && size.width === 3840 && size.height === 2160, JSON.stringify(size));

  const tracks = W.Player.audioTracks();
  check('две аудиодорожки из getTotalTrackInfo', tracks.length === 2, JSON.stringify(tracks.map((t) => t.index + ':' + t.label)));

  const r = await W.Player.cycleAudio();
  check('cycleAudio переключил дорожку через мост', calls.some((c) => c[0] === 'select') || (r && r.ok === false && r.reason), JSON.stringify(r));

  // --- формат кадра ---
  const a1 = W.Player.aspect();
  const a2 = W.Player.cycleAspect();
  check('cycleAspect меняет режим и уходит в мост', a2.index !== a1.index && calls.some((c) => c[0] === 'display'), JSON.stringify(a2));

  // --- клавиши: синтетический KeyboardEvent доходит до ui.js ---
  // заставка (~5,5 с) игнорирует клавиши — ждём экрана ожидания
  for (let i = 0; i < 100 && S.screen === 'boot'; i++) await sleep(100);
  check('заставка сменилась экраном ожидания', S.screen === 'wait', S.screen);
  W.__azKey(406); // синяя → настройки
  await sleep(50);
  check('синяя кнопка открывает настройки', S.screen === 'settings', S.screen);
  const diag = document.getElementById('az-diag');
  check('техническая строка #az-diag под настройками полностью убрана', !diag, diag && diag.textContent);
  const rows = Array.from(document.querySelectorAll('#settings-list .sitem')).map((r) => r.querySelector('.k').textContent + ' = ' + (r.querySelector('.vt') || {}).textContent);
  check('в настройках строка MAC показывает адрес', rows.some((t) => /MAC/.test(t) && /AA:BB:CC:DD:EE:FF/.test(t)), JSON.stringify(rows));
  W.__azKey(10009); // BACK
  await sleep(50);
  check('BACK закрывает настройки', S.screen !== 'settings', S.screen);

  // --- круглое меню ---
  W.__azLongPress();
  await sleep(30);
  const wheel = document.getElementById('az-wheel');
  check('долгое OK открывает круглое меню', !!wheel && wheel.classList.contains('show'));
  const btns = wheel ? Array.from(wheel.querySelectorAll('.az-wheel-btn')).map((b) => b.className.replace('az-wheel-btn ', '') + ':' + b.getAttribute('data-code')) : [];
  check('четыре кнопки: red/green/yellow/blue → 403/404/405/406', btns.join(',') === 'red:403,green:404,yellow:405,blue:406', btns.join(','));
  const names = wheel ? Array.from(wheel.querySelectorAll('.az-wheel-name')).map((n) => n.textContent) : [];
  check('подписи кнопок (язык en)', names.join('|') === 'Favorites|Audio|Aspect|Settings', names.join('|'));
  // OK закрывает меню, не нажимая ничего
  W.__azKey(13);
  await sleep(30);
  check('OK закрывает меню', !wheel.classList.contains('show'));
  // нажатие кнопки меню = цветная клавиша: синяя откроет настройки
  W.__azLongPress();
  await sleep(30);
  wheel.querySelector('.az-wheel-btn.blue').click();
  await sleep(50);
  check('кнопка меню «Настройки» открывает настройки и закрывает меню', S.screen === 'settings' && !wheel.classList.contains('show'), S.screen);
  W.__azKey(10009);
  await sleep(30);

  // --- сенсорный экран: касание строки канала = переход стрелками + OK ---
  {
    const S = W.UI.state;
    const box = document.getElementById('items');
    // минимальный список из 4 «каналов», чтобы ui.js сделал moveItem/activate
    S.view = [{ id: 'c1', name: 'Канал 1' }, { id: 'c2', name: 'Канал 2' }, { id: 'c3', name: 'Канал 3' }, { id: 'c4', name: 'Канал 4' }];
    S.tab = 'live'; S.cols = 1; S.itemIdx = 0; S.zone = 'items'; S.browseOver = false; S.playerOpen = false;
    S.screen = 'browse'; S.movieOpen = false; S.detailOpen = false; S.epgOpen = false; S.searchOpen = false;
    document.body.classList.remove('boot');
    box.innerHTML = '';
    for (let i = 0; i < 4; i++) { const r = document.createElement('div'); r.className = 'row'; r.setAttribute('data-i', String(i)); r.textContent = 'Канал ' + (i + 1); box.appendChild(r); }
    const played = [];
    const origPlay = W.App.playLive;
    W.App.playLive = (it, view) => { played.push(it && it.id); };
    box.children[2].click();   // касание третьей строки
    W.App.playLive = origPlay;
    check('касание строки канала → OK на нём (playLive(c3))', played.length === 1 && played[0] === 'c3', JSON.stringify(played));
    check('фокус списка перешёл к нажатой строке (itemIdx=2)', S.itemIdx === 2, S.itemIdx);
    const foc = box.querySelector('.focused');
    check('рамка фокуса на третьей строке', !!foc && foc.getAttribute('data-i') === '2', foc && foc.getAttribute('data-i'));

    // список из 4 строк: в jsdom он не прокручивается, поэтому свайп вверх = ▲ (фокус вверх)
    const before = S.itemIdx;
    const mk0 = (type, x, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); return ev; };
    document.dispatchEvent(mk0('touchstart', 500, 800));
    document.dispatchEvent(mk0('touchmove', 500, 750));
    document.dispatchEvent(mk0('touchend', 500, 750));
    check('непрокручиваемый список: свайп вверх → ▲ (itemIdx 1)', S.itemIdx === 1, S.itemIdx);
    // теперь список прокручиваемый и стоит у нижнего края: свайп вверх → ▼ (дальше)
    Object.defineProperty(box, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 300, configurable: true });
    box.scrollTop = 700;
    S.itemIdx = 2;
    const evT = (type, x, y, target) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); if (target) Object.defineProperty(ev, 'target', { value: target }); return ev; };
    document.dispatchEvent(evT('touchstart', 500, 800, box.children[2]));
    document.dispatchEvent(evT('touchmove', 500, 700, box.children[2]));
    document.dispatchEvent(evT('touchmove', 500, 600, box.children[2]));
    document.dispatchEvent(evT('touchend', 500, 600));
    check('прокручиваемый список у нижнего края: свайп вверх → ▼ (до конца списка)', S.itemIdx === 3 && before === 2, before + '→' + S.itemIdx);
    box.scrollTop = 0;
    Object.defineProperty(box, 'scrollHeight', { value: 0, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 0, configurable: true });
    // после свайпа click не должен срабатывать как OK
    const played2 = [];
    W.App.playLive = (it) => { played2.push(it && it.id); };
    document.body.click();
    check('после свайпа синтетический click не нажимает OK', played2.length === 0, JSON.stringify(played2));
    // новое касание спустя мгновение — снова выбор
    await sleep(450);
    box.children[0].click();
    W.App.playLive = origPlay;
    check('после нового касания — снова выбор (itemIdx=0, playLive(c1))', S.itemIdx === 0 && played2[0] === 'c1', S.itemIdx + ' ' + JSON.stringify(played2));
    // свайп = стрелка той же стороны: вправо в списке каналов → ▶ → программа/архив канала
    S.epgOpen = false; S.zone = 'items';
    document.dispatchEvent(mk0('touchstart', 300, 500));
    for (let x = 348; x <= 420; x += 12) document.dispatchEvent(mk0('touchmove', x, 501));
    document.dispatchEvent(mk0('touchend', 420, 501));
    check('список каналов: свайп вправо → программа/архив (S.epgOpen)', S.epgOpen === true, S.epgOpen);
    S.lastBackAt = 0;
    W.__azKey(10009); await sleep(30);
    check('BACK закрывает программу', S.epgOpen === false, S.epgOpen);
    // влево → ◀ (фокус уходит в категории), программа не открывается
    S.zone = 'items';
    document.dispatchEvent(mk0('touchstart', 500, 500));
    for (let x = 488; x >= 300; x -= 12) document.dispatchEvent(mk0('touchmove', x, 501));
    document.dispatchEvent(mk0('touchend', 300, 501));
    check('список каналов: свайп влево → ◀ (зона категорий), программа закрыта, вкладка та же', S.epgOpen === false && S.zone === 'cats' && S.tab === 'live', JSON.stringify([S.epgOpen, S.zone, S.tab]));
    S.zone = 'items';
    await sleep(450);
    // инфо-панель справа (большой логотип + что идёт): касание → программа/архив канала
    S.epgOpen = false; S.tab = 'live'; S.cols = 1; S.itemIdx = 0; S.zone = 'items';
    S.view = [{ id: 'c1', name: 'Канал 1' }, { id: 'c2', name: 'Канал 2' }, { id: 'c3', name: 'Канал 3' }, { id: 'c4', name: 'Канал 4' }];
    document.getElementById('info').click();
    check('касание инфо-панели справа → программа/архив (S.epgOpen)', S.epgOpen === true, S.epgOpen);
    S.lastBackAt = 0;
    W.__azKey(10009); await sleep(30);

    // кнопка «три полоски» (KEYCODE_MENU -> K.TOOLS = 10135) в списке каналов открывает архив, а не настройки
    S.epgOpen = false; S.screen = 'browse'; S.tab = 'live'; S.zone = 'items'; S.browseOver = false;
    W.__azKey(10135); await sleep(20);
    check('кнопка «три полоски» (TOOLS) в списке каналов открывает архив (не Настройки)', S.epgOpen === true && S.screen === 'browse', S.screen + '/' + S.epgOpen);
    W.__azKey(10135); await sleep(20);
    check('повторное нажатие «три полоски» (TOOLS) закрывает архив обратно в список каналов', S.epgOpen === false && S.screen === 'browse', S.screen + '/' + S.epgOpen);
    S.browseOver = true;
    W.__azKey(10135); await sleep(20);
    check('кнопка «три полоски» (TOOLS) в списке каналов поверх эфира (browseOver) тоже открывает архив', S.epgOpen === true && S.screen === 'browse', S.screen + '/' + S.epgOpen);
    W.__azKey(10009); await sleep(20);
    S.browseOver = false;
  }

  // --- телефон: подсказки жестов, кнопки ±30, значок формата звука ---
  check('телефон: body.az-touch', document.body.classList.contains('az-touch'));
  {
    const S3 = W.UI.state;
    S3.playerOpen = true; S3.browseOver = false; S3.supportOpen = false; S3.pauseOpen = false; S3.epgOpen = false;
    W.UI.openPlayer('Фильм', '', { live: false });
    const hint = document.getElementById('p-hint').textContent;
    check('подсказка про ползунок в панели фильма', /bottom bar/.test(hint), hint);
    check('овлей плеера без класса live (фильм)', !document.getElementById('ov-player').classList.contains('live'));
    const btns = document.getElementById('az-seekbtns');
    check('кнопки ±30 под полосой (2 шт.)', !!btns && btns.querySelectorAll('button').length === 2, btns ? btns.querySelectorAll('button').length : 'нет');
    W.UI.openPlayer('Канал', '', { live: true });
    check('подсказка про свайп вправо в эфире', /swipe right/.test(document.getElementById('p-hint').textContent), document.getElementById('p-hint').textContent);
    check('овлей плеера с классом live (эфир)', document.getElementById('ov-player').classList.contains('live'));
    W.__azPlayerEvent('bufferingcomplete');
    const ai = W.Player.audioInfo();
    check('audioInfo из моста (AC3 · ffmpeg)', ai && ai.codec === 'AC3' && ai.renderer === 'ffmpeg', JSON.stringify(ai));
    W.UI.openPlayer('Канал', '', { live: true });
    W.UI.osdShow();
    const badges = Array.from(document.querySelectorAll('#p-badges .p-badge')).map((b) => b.textContent).join(' | ');
    check('значок «Формат: AC3 5.1 · FFmpeg» в панели', /AC3 5\.1 · FFmpeg/.test(badges), badges);

    // кнопка «три полоски» (KEYCODE_MENU -> K.TOOLS = 10135) прямо при просмотре канала открывает архив (не Настройки)
    const origLiveCh = W.App.liveChannel;
    W.App.liveChannel = () => ({ id: 'c1', name: 'Канал 1' });
    S3.playerOpen = true; S3.browseOver = false; S3.epgOpen = false; S3.screen = 'browse';
    W.__azKey(10135); await sleep(20);
    check('кнопка «три полоски» (TOOLS) при просмотре канала открывает архив (не останавливает плеер и не уходит в Настройки)',
      S3.epgOpen === true && S3.playerOpen === true && S3.screen !== 'settings', S3.screen + '/epg=' + S3.epgOpen);
    W.__azKey(10135); await sleep(20);
    check('повторное нажатие «три полоски» (TOOLS) закрывает архив обратно к просмотру канала',
      S3.epgOpen === false && S3.playerOpen === true, S3.screen + '/epg=' + S3.epgOpen);
    W.App.liveChannel = origLiveCh;
  }

  // --- перемотка пальцем по полосе ---
  {
    const ov = document.getElementById('ov-player');
    ov.classList.remove('hidden'); ov.classList.add('ui'); ov.classList.remove('live');
    S.playerOpen = true; S.browseOver = false; S.supportOpen = false; S.epgOpen = false; S.pauseOpen = false;
    S.lastInfo = { live: false, position: 1000000, duration: 6000000 };
    const bar = document.getElementById('p-progress');
    bar.getBoundingClientRect = () => ({ left: 100, top: 500, bottom: 524, right: 1100, width: 1000, height: 24 });
    const seeked = [];
    const origSeekRatio = W.App.seekToRatio;
    W.App.seekToRatio = (r) => { seeked.push(r); return true; };
    const mk = (type, x, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); return ev; };
    document.dispatchEvent(mk('touchstart', 600, 512));
    document.dispatchEvent(mk('touchmove', 700, 512));
    document.dispatchEvent(mk('touchmove', 800, 512));
    check('предпросмотр: полоса идёт за пальцем (70%)', Math.abs(parseFloat(document.getElementById('p-elapsed').style.width) - 70) < 0.01, document.getElementById('p-elapsed').style.width + ' / ' + document.getElementById('p-time-cur').textContent);
    check('пока палец на полосе — перемотки нет', seeked.length === 0, JSON.stringify(seeked));
    document.dispatchEvent(mk('touchend', 800, 512));
    check('отпустил палец → seekToRatio(0.7)', seeked.length === 1 && Math.abs(seeked[0] - 0.7) < 0.001, JSON.stringify(seeked));
    document.dispatchEvent(mk('touchstart', 600, 100));
    document.dispatchEvent(mk('touchmove', 900, 100));
    document.dispatchEvent(mk('touchend', 900, 100));
    check('касание мимо полосы не перематывает', seeked.length === 1, JSON.stringify(seeked));
    W.App.seekToRatio = origSeekRatio;
    ov.classList.remove('ui');
  }

  // --- свайпы в плеере: эфир → вправо = программа/архив; фильм → ◀ ▶ ---
  {
    const S4 = W.UI.state;
    S4.playerOpen = true; S4.browseOver = false; S4.epgOpen = false;
    S4.liveCtx = { list: [{ id: 'c1', name: 'Канал 1', archive: 7 }], id: 'c1' };
    const origLive = W.App.liveChannel;
    W.App.liveChannel = () => ({ id: 'c1', name: 'Канал 1', archive: 7 });
    const mk = (type, x, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); return ev; };
    W.Player.stop();
    await sleep(50);
    const pp = W.Player.play('http://example.test/live/2.m3u8', { live: true }).catch(() => {});
    await sleep(50);
    W.__azPlayerEvent('prepared');
    // мелкие шаги по 8 px, как реальные touchmove на телефоне (раньше порог не набирался)
    document.dispatchEvent(mk('touchstart', 300, 300));
    for (let x = 308; x <= 420; x += 8) document.dispatchEvent(mk('touchmove', x, 301));
    check('свайп вправо в эфире (мелкими шагами) → программа канала (S.epgOpen)', S4.epgOpen === true, S4.epgOpen);
    W.__azKey(10009); // BACK закрывает программу
    await sleep(30);
    S4.epgOpen = false;
    // свайп влево — ничего
    document.dispatchEvent(mk('touchstart', 500, 300));
    for (let x = 492; x >= 300; x -= 8) document.dispatchEvent(mk('touchmove', x, 301));
    document.dispatchEvent(mk('touchend', 300, 301));
    check('свайп влево в эфире → ничего не открывается', S4.epgOpen === false && !S4.browseOver, JSON.stringify([S4.epgOpen, S4.browseOver]));
    S4.lastBackAt = 0;
    W.App.liveChannel = origLive;
    // фильм: свайп вправо на 220 px → два нажатия ▶ → playerSeek через мост
    W.Player.stop();
    await sleep(50);
    const pos0 = mock.playerPosition();
    const callsBefore = calls.filter((c) => c[0] === 'seek').length;
    const p2 = W.Player.play('http://example.test/vod/1.mp4', { live: false }).catch(() => {});
    await sleep(50);
    W.__azPlayerEvent('prepared');
    document.dispatchEvent(mk('touchstart', 300, 300));
    document.dispatchEvent(mk('touchmove', 410, 300));
    document.dispatchEvent(mk('touchmove', 520, 300));
    document.dispatchEvent(mk('touchend', 520, 300));
    const seeks = calls.filter((c) => c[0] === 'seek').slice(callsBefore);
    check('свайп вправо в фильме → перемотка вперёд (seek +30 с, затем ещё)', seeks.length >= 2 && seeks[0][1] >= 30000 && seeks[1][1] > seeks[0][1], JSON.stringify(seeks));
    const pHint = document.getElementById('p-hint').textContent;
    check('подсказка показывает шаг (+30 сек / +1 мин)', /\+/.test(pHint), pHint);
    W.Player.stop();
    void pp; void p2;
  }

  // --- сериалы: карточка с описанием, «Продолжить», выбор серии ---
  await sleep(450); // click сразу после свайпа игнорируется 400 мс
  {
    const S5 = W.UI.state;
    S5.screen = 'browse'; S5.playerOpen = false; S5.movieOpen = false; S5.epgOpen = false;
    S5.browseOver = false; S5.searchOpen = false; S5.exitOpen = false; S5.detailOpen = false;
    document.body.classList.remove('boot');
    document.getElementById('ov-player').classList.add('hidden');
    const eps = [
      { id: 'e1', num: 1, title: 'Серия 1', kind: 'episode' },
      { id: 'e2', num: 2, title: 'Встреча', kind: 'episode' },
      { id: 'e3', num: 3, title: 'Серия 3', kind: 'episode' }
    ];
    const series = { id: 's1', name: 'Дом', kind: 'series', plot: '', icon: '', genre: 'Драма', year: '2021', rating: '7.1' };
    W.U.storageSet('resume', { '|e1': { p: 590000, d: 600000, t: 1000 }, '|e2': { p: 120000, d: 1800000, t: 2000 } });
    const go = W.App.seriesResume({ seasons: [{ num: 1, episodes: eps }] });
    check('seriesResume: недосмотренная серия e2 (e1 досмотрена)', !!go && go.ep.id === 'e2' && go.season === 1, JSON.stringify(go && go.ep));
    W.U.storageSet('resume', { '|e1': { p: 590000, d: 600000, t: 1000 } });
    const go2 = W.App.seriesResume({ seasons: [{ num: 1, episodes: eps }] });
    check('seriesResume: после досмотренной e1 — следующая e2', !!go2 && go2.ep.id === 'e2', JSON.stringify(go2 && go2.ep));
    W.U.storageSet('resume', {});
    check('seriesResume: ничего не смотрели — null', W.App.seriesResume({ seasons: [{ num: 1, episodes: eps }] }) === null);

    const origInfo = W.App.seriesInfo;
    W.App.seriesInfo = () => Promise.resolve({ info: { name: 'Дом', plot: 'Описание сериала с сервера', icon: '' }, seasons: [{ num: 1, episodes: eps }] });
    S5.tab = 'series'; S5.view = [series]; S5.itemIdx = 0; S5.zone = 'items'; S5.cols = 1;
    W.__azKey(13);                       // OK на сериале → панель сезонов
    await sleep(80);
    check('панель сериала открыта', S5.detailOpen === true && !document.getElementById('ov-detail').classList.contains('hidden'));
    check('описание сериала из ответа сервера', document.getElementById('detail-desc').textContent === 'Описание сериала с сервера', document.getElementById('detail-desc').textContent);
    check('строки серий: 3', S5.detailRows.length === 3, S5.detailRows.length);
    check('фокус на первой серии', S5.detailIdx === 0, S5.detailIdx);
    const played = [];
    const origPlayEp = W.App.playEpisode;
    W.App.playEpisode = (ep, title, fromStart) => { played.push([ep.id, title, fromStart]); };
    // Имитируем открытое меню поверх живого эфира (главный кейс бага с залипающей карточкой сериала!)
    S5.playerOpen = true; S5.browseOver = true;
    S5.detailRows[1].node.click();       // касание второй серии → карточка серии поверх списка серий
    check('касание серии → карточка серии поверх списка серий', S5.movieOpen === true && S5.detailOpen === true && !document.getElementById('ov-movie').classList.contains('hidden'));
    check('карточка: «Дом · S1E2»', document.getElementById('movie-title').textContent === 'Дом · S1E2', document.getElementById('movie-title').textContent);
    check('карточка: описание сериала и название серии', document.getElementById('movie-desc').textContent === 'Описание сериала с сервера' && /Встреча/.test(document.getElementById('movie-meta').textContent), document.getElementById('movie-meta').textContent);
    // BACK из карточки серии возвращает к списку серий (на ту же 2-ю серию), а второй BACK закрывает сериал, не трогая browseOver и не открывая выход!
    W.__azKey(10009);
    check('BACK из карточки серии возвращает в список серий (detailIdx=1)', S5.movieOpen === false && S5.detailOpen === true && S5.detailIdx === 1 && S5.exitOpen === false);
    W.__azKey(10009);
    check('второй BACK закрывает список серий поверх эфира (не залипает!)', S5.detailOpen === false && document.getElementById('ov-detail').classList.contains('hidden') && S5.browseOver === true && S5.exitOpen === false);
    // Снова открываем сериал и запускаем серию кнопкой «Смотреть»
    W.__azKey(13);
    await sleep(60);
    S5.detailRows[1].node.click();
    const b1 = Array.from(document.querySelectorAll('#movie-actions .movie-btn')).map((b) => b.textContent);
    check('непросмотренная серия: кнопка «Смотреть»', b1.join('|') === W.I18N.t('movie.watch'), b1.join('|'));
    document.querySelector('#movie-actions .movie-btn').click();
    check('«Смотреть» → закрывает оба окна и запускает playEpisode(e2, "Дом · S1E2", с начала)', S5.movieOpen === false && S5.detailOpen === false && played.length === 1 && played[0][0] === 'e2' && played[0][1] === 'Дом · S1E2' && played[0][2] === true, JSON.stringify(played));
    // недосмотренная серия → «Смотреть сначала» + «Продолжить»
    W.U.storageSet('resume', { '|e1': { p: 120000, d: 1800000, t: 5000 } });
    S5.playerOpen = false; S5.browseOver = false;
    W.__azKey(13);
    await sleep(60);
    S5.detailRows[0].node.click();
    const b2 = Array.from(document.querySelectorAll('#movie-actions .movie-btn')).map((b) => b.textContent);
    check('недосмотренная серия: «Сначала» и «Продолжить»', b2.join('|') === W.I18N.t('movie.restart') + '|' + W.I18N.t('movie.resume'), b2.join('|'));
    document.querySelectorAll('#movie-actions .movie-btn')[1].click();
    check('«Продолжить» → playEpisode(e1, …, не с начала)', played.length === 2 && played[1][0] === 'e1' && played[1][2] === false, JSON.stringify(played));
    W.App.playEpisode = origPlayEp;
    W.App.seriesInfo = origInfo;
    W.U.storageSet('resume', {});
    W.UI.closePlayer();
  }

  // --- телефон: список прокручивается пальцем сам — фокус идёт за прокруткой ---
  {
    const S6 = W.UI.state;
    const box = document.getElementById('items');
    S6.view = Array.from({ length: 250 }, (_, i) => ({ id: 'k' + i, name: 'Канал ' + (i + 1), num: String(i + 1) }));
    S6.tab = 'live'; S6.cols = 1; S6.itemIdx = 0; S6.page = 0; S6.zone = 'items'; S6.browseOver = false; S6.playerOpen = false;
    S6.screen = 'browse'; S6.movieOpen = false; S6.detailOpen = false; S6.epgOpen = false; S6.searchOpen = false; S6.catsOpen = false; S6.exitOpen = false;
    document.body.classList.remove('boot');
    box.innerHTML = '';
    for (let i = 0; i < 100; i++) { const r = document.createElement('div'); r.className = 'row'; r.setAttribute('data-i', String(i)); r.textContent = 'Канал ' + (i + 1); box.appendChild(r); }
    box.getBoundingClientRect = () => ({ top: 0, bottom: 600, height: 600 });
    const rows = Array.from(box.children);
    const layout = () => { for (const r of rows) { const i = parseInt(r.getAttribute('data-i'), 10); r.getBoundingClientRect = () => ({ top: i * 88 - box.scrollTop, bottom: i * 88 - box.scrollTop + 88 }); } };
    box.scrollTop = 0; layout();
    const mkT = (type) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: 500, clientY: 500 }] }); Object.defineProperty(ev, 'target', { value: rows[0] }); return ev; };
    document.dispatchEvent(mkT('touchstart'));          // палец на списке
    box.scrollTop = 88 * 30; layout();                    // прокрутили нативно на 30 строк
    box.dispatchEvent(new window.Event('scroll'));
    check('нативный скролл списка: фокус переехал к 30-й строке', S6.itemIdx === 30 && S6.zone === 'items', S6.itemIdx);
    check('строка 30 подсвечена', !!box.querySelector('.focused') && box.querySelector('.focused').getAttribute('data-i') === '30');
    // теперь стрелка вниз с пульта идёт от видимой позиции, а не от старого фокуса
    W.__azKey(40);
    check('DOWN после прокрутки — следующая строка (31)', S6.itemIdx === 31, S6.itemIdx);
    document.dispatchEvent(mkT('touchend'));
    box.scrollTop = 0;
  }

  // --- телефон: в окне программы свайп = стрелка той же стороны ---
  {
    const S8 = W.UI.state;
    const fired = [];
    const origFire = W.__azKey;
    // подменяем обработчик клавиш на время теста: перехватываем коды
    const origEpgKeyCodes = [];
    S8.epgOpen = true; S8.browseOver = false; S8.playerOpen = true;
    S8.epgFocusables = []; S8.epgList = []; S8.epgIdx = 0;
    const mkE = (type, x, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); return ev; };
    // окно программы без списка передач: epgKey на стрелки меняет S.epgIdx в пределах 0..-1 — поэтому
    // проверяем через epgJumpDay: подменяем его отладочной записью
    const UIo = W.UI;
    // эмулируем: вместо реального epgKey считаем коды через перехват document keydown
    const codes = [];
    const onKey = (e) => { codes.push(e.keyCode); };
    document.addEventListener('keydown', onKey, true);
    document.dispatchEvent(mkE('touchstart', 500, 500));
    document.dispatchEvent(mkE('touchmove', 560, 500));
    document.dispatchEvent(mkE('touchend', 560, 500));
    document.dispatchEvent(mkE('touchstart', 500, 500));
    document.dispatchEvent(mkE('touchmove', 500, 560));
    document.dispatchEvent(mkE('touchend', 500, 560));
    document.addEventListener && document.removeEventListener('keydown', onKey, true);
    check('окно программы: свайп вправо → ▶ (39), вниз → ▼ (40)', codes.length >= 2 && codes[0] === 39 && codes[codes.length - 1] === 40, JSON.stringify(codes));
    void fired; void origFire; void origEpgKeyCodes; void UIo;
    S8.epgOpen = false;
    await sleep(450);   // клик сразу после свайпа игнорируется (SWIPE_CLICK_MS)
  }

  // --- телефон: касание карточки «канал · что идёт» в панели плеера → программа/архив ---
  {
    const S7 = W.UI.state;
    const origLive = W.App.liveChannel;
    W.App.liveChannel = () => ({ id: 'c1', name: 'Канал 1', archive: 7 });
    S7.epgOpen = false; S7.browseOver = false; S7.supportOpen = false; S7.pauseOpen = false; S7.exitOpen = false;
    S7.playerOpen = true;
    W.UI.openPlayer('Канал 1', '', { live: true });
    W.Player.stop();
    await sleep(50);
    const pl = W.Player.play('http://example.test/live/1.m3u8', { live: true }).catch(() => {});
    await sleep(50);
    W.__azPlayerEvent('prepared');
    const card = document.querySelector('#ov-player .p-media');
    void pl;
    check('карточка канала в панели есть', !!card);
    card.click();
    check('касание карточки → программа канала (S.epgOpen)', S7.epgOpen === true, S7.epgOpen);
    W.__azKey(10009);
    await sleep(30);
    W.App.liveChannel = origLive;
    W.UI.closePlayer();
  }

  // --- телефон: выбор категорий и поиска в видеотеке (Фильмы) + кнопка Настройки в #tabs ---
  {
    const SC = W.UI.state;
    const origCats = W.App.cats;
    const origItems = W.App.items;
    const origIsLoaded = W.App.isLoaded;
    const origEnsureTab = W.App.ensureTab;
    const origVodTabs = W.App.vodTabs;
    W.App.vodTabs = () => ['live', 'movies', 'series'];
    W.App.cats = (tab) => (tab === 'movies' ? [{ id: 'act', name: 'Боевики' }, { id: 'com', name: 'Комедии' }] : []);
    W.App.items = (tab) => (tab === 'movies' ? [
      { id: 'm1', name: 'Фильм 1', cat: 'act', kind: 'movie' },
      { id: 'm2', name: 'Фильм 2', cat: 'com', kind: 'movie' }
    ] : []);
    W.App.isLoaded = () => true;
    W.App.ensureTab = () => Promise.resolve();
    W.UI.showBrowse();
    W.UI.setTab('movies', true);
    await sleep(60);
    check('видеотека по умолчанию открыта в «Все» (__all)', SC.cats[0] && SC.cats[0].id === '__all' && SC.catIdx === 0 && SC.view.length === 2);
    const catRow = document.querySelector('#cat-list [data-i="3"]'); // «Категории» (__cats)
    check('строка «Категории» отрендерена в Фильмах', !!catRow && SC.cats[3] && SC.cats[3].id === '__cats');
    catRow.click();
    check('касание «Категории» на телефоне открывает окно #ov-cats', SC.catsOpen === true && !document.getElementById('ov-cats').classList.contains('hidden'));
    const tiles = document.querySelectorAll('#ov-cats-grid .cattile');
    check('плитки категорий созданы (Все, Боевики, Комедии — без искусственной «Новые»)', tiles.length === 3, tiles.length);
    tiles[1].click(); // «Боевики»
    check('касание плитки «Боевики» выбирает категорию и фильтрует фильмы', SC.catsOpen === false && SC.chosen.movies && SC.chosen.movies.id === 'act' && SC.view.length === 1 && SC.view[0].id === 'm1', JSON.stringify(SC.view));
    const searchRow = document.querySelector('#cat-list [data-i="1"]'); // «Поиск» (__search)
    searchRow.click();
    check('касание «Поиск» на телефоне открывает экранную клавиатуру #ov-search', SC.searchOpen === true && !document.getElementById('ov-search').classList.contains('hidden'));
    document.getElementById('search-close').click();
    check('касание подсказки закрытия закрывает #ov-search', SC.searchOpen === false && document.getElementById('ov-search').classList.contains('hidden'));

    // проверим, что кнопка Настройки убрана из #tabs, а вход в Настройки работает через меню долгого OK (openColorMenu)
    const tabSettings = document.getElementById('tab-settings');
    const allTabs = document.querySelectorAll('#tabs .tab');
    check('в верхней панели #tabs только 3 раздела (ТВ / Фильмы / Сериалы), кнопка #tab-settings убрана',
      !tabSettings && allTabs.length === 3);
    W.__azLongPress(); // долгое нажатие OK на пульте вызывает меню цветных кнопок
    await sleep(30);
    document.querySelector('#az-wheel .az-wheel-btn.blue').click(); // пункт Настройки в меню
    await sleep(30);
    check('долгое нажатие OK -> меню открывает Настройки без кнопки в #tabs', SC.screen === 'settings');
    W.__azKey(10009); // BACK
    await sleep(20);

    // проверим режим ТВ-приставки (body.az-tv): 15 каналов на страницу, ▶/◀ листают страницы, ▲/▼ по кольцу
    document.body.classList.remove('az-touch');
    document.body.classList.add('az-tv');
    const tvChannels = [];
    for (let ci = 1; ci <= 35; ci++) tvChannels.push({ id: 'tv' + ci, num: String(ci), name: 'TV ' + ci });
    W.App.cats = (tab) => (tab === 'live' ? [{ id: 'g1', name: 'Общие' }] : []);
    W.App.items = (tab) => (tab === 'live' ? tvChannels : []);
    W.UI.setTab('live');
    await sleep(40);
    const renderedTvRows = document.querySelectorAll('#items .row').length;
    check('в режиме ТВ-приставки (az-tv) рендерится ровно 15 каналов на экран', renderedTvRows === 15, renderedTvRows);
    W.__azKey(39); // RIGHT → следующая страница (+15)
    check('стрелка ▶ в списке ТВ на приставке листает на страницу 2 (канал #16, idx=15)', SC.itemIdx === 15 && SC.page === 1, 'idx=' + SC.itemIdx);
    W.__azKey(37); // LEFT → назад на страницу 1 (idx=0)
    check('стрелка ◀ возвращает на страницу 1 (idx=0)', SC.itemIdx === 0 && SC.page === 0, 'idx=' + SC.itemIdx);
    W.__azKey(38); // UP на 0-м канале → кольцо в конец (idx=34)
    check('стрелка ▲ на первом канале на приставке переходит по кольцу на последний (idx=34)', SC.itemIdx === 34, 'idx=' + SC.itemIdx);
    document.body.classList.remove('az-tv');
    document.body.classList.add('az-touch');

    W.App.cats = origCats;
    W.App.items = origItems;
    W.App.isLoaded = origIsLoaded;
    W.App.ensureTab = origEnsureTab;
    W.App.vodTabs = origVodTabs;
  }

  // --- архив на обычных M3U-плейлистах + флаг live/archive для ExoPlayer ---
  {
    const origReq = W.U.request;
    const sampleM3u = [
      '#EXTM3U url-tvg="http://epg.test/epg.xml.gz" catchup="shift" catchup-source="?utc=${start}&lutc=${timestamp}" catchup-days="5"',
      '#EXTINF:-1 tvg-id="ch1" group-title="Общие",Первый',
      'http://stream.test/iptv/ch1/index.m3u8?token=xyz',
      '#EXTINF:-1 tvg-id="ch2" catchup-type="flussonic",Второй',
      'http://flu.test/ch2/mono.m3u8',
      '#EXTINF:-1 tvg-id="ch3" tvg-rec="0",Без архива',
      'http://stream.test/iptv/ch3/index.m3u8',
      '#EXTINF:-1 tvg-id="ch4" tvg-rec="3",Xtream TS',
      'http://xc.test:8080/live/u1/p1/777.ts'
    ].join('\n');
    W.U.request = () => Promise.resolve(sampleM3u);
    const prov = W.API.create({ kind: 'm3u', playlists: [{ name: 'Main', url: 'http://m3u.test/list.m3u8' }] });
    const loaded = await prov.loadLive();
    check('M3U шапка #EXTM3U передаёт catchup/catchup-days каналам', loaded.items.length === 4 && loaded.items[0].archive === 5 && loaded.items[0].catchup === 'shift', JSON.stringify(loaded.items[0]));
    check('M3U catchup-type="flussonic" и tvg-rec="0" корректно разобраны', loaded.items[1].catchup === 'flussonic' && loaded.items[1].archive === 5 && loaded.items[2].archive === 0 && loaded.items[2].catchup === '');
    const prog = { start: 1700000000000, stop: 1700003600000, title: 'Новости' };
    const v1 = prov.catchupVariants(loaded.items[0], prog);
    check('catchup-source с ${start}/${timestamp} подставлен без двойного "?"', /^http:\/\/stream\.test\/iptv\/ch1\/index\.m3u8\?token=xyz&utc=1700000000&lutc=\d+$/.test(v1[0]), v1[0]);
    const v2 = prov.catchupVariants(loaded.items[1], prog);
    check('Flussonic M3U генерирует index-… и timeshift_abs-…', v2.some((u) => u.indexOf('/index-1700000000-3600.m3u8') > 0) && v2.some((u) => u.indexOf('timeshift_abs-1700000000.m3u8') > 0), JSON.stringify(v2.slice(0, 4)));
    const v4 = prov.catchupVariants(loaded.items[3], prog);
    const xcProv = W.API.create({ kind: 'm3u', playlists: [{ name: 'XC', url: 'http://xc.test/get.php' }] });
    W.U.request = () => Promise.resolve('#EXTM3U\n#EXTINF:-1 tvg-rec="3",XC Ch\nhttp://xc.test:8080/live/u1/p1/777.ts\n');
    const xcLoaded = await xcProv.loadLive();
    const v4Pure = xcProv.catchupVariants(xcLoaded.items[0], prog);
    check('Xtream-M3U (.ts) генерирует /timeshift/u1/p1/…/777.m3u8 и .ts первым кандидатом', v4.some((u) => u.indexOf('http://xc.test:8080/timeshift/u1/p1/60/') === 0) && v4Pure[0].indexOf('http://xc.test:8080/timeshift/u1/p1/60/') === 0 && /\.m3u8$/.test(v4Pure[0]), v4Pure[0]);
    W.U.request = origReq;

    const mark1 = calls.length;
    const ap = W.Player.play('http://flu.test/ch2/index-1700000000-3600.m3u8', { live: false }).catch(() => {});
    await sleep(40);
    W.__azPlayerEvent('prepared');
    await ap;
    const sub1 = calls.slice(mark1);
    check('архивный поток передаёт playerSetLive(false) (старт с 0 мс, а не live-edge)', sub1.some((c) => c[0] === 'setLive' && c[1] === false), JSON.stringify(sub1.filter((c) => c[0] === 'setLive')));
    W.Player.stop();
  }

  // --- OTA-обновление с iptv.androzon.de/apk/ и перезагрузка при смене плейлиста ---
  {
    const origReq = W.U.request;
    W.U.request = (url) => {
      if (url.indexOf('/apk/') >= 0) {
        return Promise.resolve({ ok: true, platform: 'android', version: '1.5.99', url: 'https://iptv.androzon.de/apk/app-release.apk' });
      }
      return Promise.resolve({ version: '1.5.23', url: '' });
    };
    const mark2 = calls.length;
    await W.App.checkUpdate(true);
    check('checkUpdate видит новую версию 1.5.99 в /apk/', W.App.hasUpdate() === true && W.App.updateVersion() === '1.5.99', W.App.updateVersion());
    W.App.openUpdate();
    check('openUpdate запускает встроенный установщик installUpdate(apkUrl)', calls.slice(mark2).some((c) => c[0] === 'installUpdate' && c[1] === 'https://iptv.androzon.de/apk/app-release.apk'), JSON.stringify(calls.slice(mark2)));
    W.__azUpdateEvent('progress', 45);
    check('прогресс скачивания APK показывается пользователю', /45%/.test(document.getElementById('toast').textContent), document.getElementById('toast').textContent);

    const mark3 = calls.length;
    W.App.restart();
    check('смена плейлиста вызывает чистую перезагрузку AndrozonNative.reloadApp()', calls.slice(mark3).some((c) => c[0] === 'reloadApp'));

    // --- проверка Настроек: диагностика визуально скрыта, вызов по коду 55555 и 5× MAC ---
    W.UI.openSettings();
    const sRows = Array.from(document.querySelectorAll('#settings-list .sitem'));
    const updRow = sRows.find((r) => /Обновить приложение|App aktualisieren|Update app/.test(r.textContent));
    const diagRow = sRows.find((r) => /Журнал диагностики|Diagnoseprotokoll|Diagnostic log/.test(r.textContent));
    check('в Настройках визуально убран пункт «Журнал диагностики»', !diagRow, diagRow && diagRow.textContent);
    check('в Настройках убрана нижняя техническая плашка кодеков звука (#az-diag-player)', !document.getElementById('az-diag-player'));
    const markUpdClick = calls.length;
    if (updRow) updRow.click();
    const afterUpdClick = calls.slice(markUpdClick);
    check('клик по «Обновить приложение» в Настройках вызывает installUpdate ровно 1 раз (без reloadApp)', afterUpdClick.length === 1 && afterUpdClick[0][0] === 'installUpdate', JSON.stringify(afterUpdClick));
    W.__azUpdateEvent('progress', 62);
    const updBtnEl = document.querySelector('#settings-list .sitem[data-action="update"] .btn');
    check('кнопка в строке обновления живьём показывает процент скачивания', !!updBtnEl && updBtnEl.textContent === '62%…', updBtnEl && updBtnEl.textContent);
    W.__azUpdateEvent('progress_mb', '11.4');
    check('при неизвестном Content-Length кнопка показывает скачанные мегабайты', !!updBtnEl && updBtnEl.textContent === '11.4 MB…', updBtnEl && updBtnEl.textContent);

    // проверим резервный URL скачивания, если портал вернул пустой/относительный url
    await sleep(10);
    W.U.request = () => Promise.resolve({ ok: true, platform: 'android', version: '1.5.99', url: '' });
    await W.App.checkUpdate(true);
    const markFallbackUpd = calls.length;
    W.App.openUpdate();
    const fallbackCalls = calls.slice(markFallbackUpd);
    check('при пустом url openUpdate качает https://iptv.androzon.de/apk/?download=1', fallbackCalls.some((c) => c[0] === 'installUpdate' && c[1] === 'https://iptv.androzon.de/apk/?download=1'), JSON.stringify(fallbackCalls));

    // неполный код 5554 не должен вызывать журнал диагностики
    const markDiagPin = calls.length;
    W.__azKey(53); W.__azKey(53); W.__azKey(53); W.__azKey(52);
    check('неполный/неверный код (5554) не вызывает exportDiagnostics', !calls.slice(markDiagPin).some((c) => c[0] === 'exportDiagnostics'));

    // секретная комбинация 55555 в Настройках открывает/выгружает журнал диагностики
    const markDiag55555 = calls.length;
    for (let k = 0; k < 5; k++) W.__azKey(53);
    const afterDiag55555 = calls.slice(markDiag55555).filter((c) => c[0] === 'exportDiagnostics');
    check('набор секретного кода 55555 в Настройках вызывает exportDiagnostics(portal) ровно 1 раз', afterDiag55555.length === 1 && afterDiag55555[0][1] === 'https://iptv.androzon.de', JSON.stringify(afterDiag55555));

    // резервный вызов для пультов без цифр (Fire TV Stick) / телефонов: 5 нажатий по строке MAC
    const macRow = document.querySelector('#settings-list .sitem[data-action="mac"]');
    const markMac5 = calls.length;
    for (let k = 0; k < 5; k++) { if (macRow) macRow.click(); }
    const afterMac5 = calls.slice(markMac5).filter((c) => c[0] === 'exportDiagnostics');
    check('5 нажатий по строке MAC в Настройках также вызывает exportDiagnostics (резерв без цифровых кнопок)', afterMac5.length === 1 && afterMac5[0][1] === 'https://iptv.androzon.de', JSON.stringify(afterMac5));

    W.__azDiagEvent('ok_json', JSON.stringify({
      fileName: 'AndrozonTV-log-test.txt',
      fullPath: '/storage/emulated/0/Download/AndrozonTV-log-test.txt',
      lanUrl: 'http://192.168.178.42:8899',
      dlUrl: 'http://192.168.178.42:8899/dl',
      serverId: 'abc123',
      sizeKb: 126,
      isTv: false,
      highlights: '20:42:01 [PLAYER] error test\n20:43:37 [XHR] TIMEOUT'
    }));
    const logModal = document.getElementById('az-log-modal');
    const qrImg = logModal && logModal.querySelector('.az-log-qr');
    check('после сохранения лога открывается окно #az-log-modal с офлайн QR-кодом и адресом Wi-Fi',
      !!logModal && logModal.classList.contains('show') &&
      !!qrImg && /^data:image\/svg\+xml;utf8,/.test(qrImg.getAttribute('src') || '') &&
      logModal.textContent.indexOf('http://192.168.178.42:8899') >= 0 &&
      logModal.textContent.indexOf('/storage/emulated/0/Download/AndrozonTV-log-test.txt') >= 0,
      logModal && logModal.className);
    const shareModalBtn = logModal && logModal.querySelector('.az-log-btn.primary');
    const markShare = calls.length;
    if (shareModalBtn) shareModalBtn.click();
    check('кнопка «Поделиться файлом» в окне лога вызывает shareExportedLog()', calls.slice(markShare).some((c) => c[0] === 'shareExportedLog'));
    const markCloseLog = calls.length;
    W.__azKey(10009);
    check('клавиша BACK закрывает окно лога и останавливает временный HTTP-сервер',
      !logModal.classList.contains('show') && calls.slice(markCloseLog).some((c) => c[0] === 'stopLogServer'));

    const settingsBackBtn = document.getElementById('az-settings-back');
    check('на телефоне в Настройках есть кнопка «← Назад»', !!settingsBackBtn);

    // проверим маскирование паролей в XHR-самописце
    const testXhr = new W.XMLHttpRequest();
    testXhr.open('GET', 'http://prov.test:8080/player_api.php?username=vasya&password=secret999&action=get_live_streams');
    testXhr.send();
    await sleep(15);
    const xhrLogs = diagLogs.filter((d) => d[0] === 'XHR' && d[1].indexOf('prov.test') >= 0);
    check('самописец перехватывает XHR и маскирует пароли (password=***)', xhrLogs.length >= 2 && xhrLogs.every((d) => d[1].indexOf('secret999') < 0 && d[1].indexOf('password=***') >= 0), JSON.stringify(xhrLogs));
    check('самописец записал события UI, JS-PLAY, DOM-KEY и DOM-CLICK',
      diagLogs.some((d) => d[0] === 'UI') &&
      diagLogs.some((d) => d[0] === 'JS-PLAY') &&
      diagLogs.some((d) => d[0] === 'DOM-KEY') &&
      diagLogs.some((d) => d[0] === 'DOM-CLICK'),
      'total diagLogs=' + diagLogs.length);

    W.U.request = origReq;
  }

  // --- оптимизация EPG и виртуализация окна программы (#ov-epg) для слабых ТВ-приставок ---
  {
    const nowTs = Date.now();
    const xml = '<tv><channel id="c1"><display-name>Первый HD</display-name></channel>' +
      '<programme start="20261205120000 +0000" stop="20261205130000 +0000" channel="c1">' +
      '<title>Новости</title><desc>Очень длинное описание передачи</desc></programme></tv>';
    const liteMap = W.EPG.parseXmltv(xml, 0, nowTs + 365 * 86400000, true);
    const fullMap = W.EPG.parseXmltv(xml, 0, nowTs + 365 * 86400000, false);
    check('EPG lite-режим пропускает <desc>, сохраняя название и время',
      liteMap.c1 && liteMap.c1.length === 1 && liteMap.c1[0].title === 'Новости' && liteMap.c1[0].desc === '' &&
      fullMap.c1 && fullMap.c1[0].desc.indexOf('длинное') >= 0);

    // проверим скользящее окно #ov-epg на расписании из 360 передач (15 дней) и очистку DOM при закрытии
    const origDeep = W.App.epgDeepFor;
    const bigSchedule = [];
    const start0 = nowTs - 10 * 86400000;
    for (let i = 0; i < 360; i++) {
      const st = start0 + i * 3600000;
      bigSchedule.push({ start: st, stop: st + 3600000, title: 'Передача #' + i, desc: 'Описание ' + i });
    }
    W.App.epgDeepFor = () => Promise.resolve(bigSchedule);
    const Se = W.UI.state;
    Se.screen = 'browse'; Se.movieOpen = false; Se.detailOpen = false; Se.epgOpen = false; Se.searchOpen = false;
    Se.tab = 'live';
    Se.view = [{ id: 'ch_big', name: 'Первый HD', num: '1', archive: 14, catchup: 'default' }];
    Se.itemIdx = 0;
    Se.zone = 'items';
    W.__azKey(415); // PLAY в списке каналов открывает #ov-epg
    await sleep(30);
    const epgBox = document.getElementById('epg-list');
    check('окно #ov-epg виртуализировано: из 360 передач в DOM <= 95 строк',
      Se.epgOpen === true && epgBox.children.length > 40 && epgBox.children.length <= 95,
      'rendered=' + epgBox.children.length);
    const dayBefore = Se.epgIdx;
    W.__azKey(37); // LEFT = прыжок на предыдущий день
    check('прыжок по дням в виртуализированном #ov-epg сдвигает окно и фокус',
      Se.epgIdx < dayBefore && !!Se.epgFocusables[Se.epgIdx] && Se.epgFocusables[Se.epgIdx].classList.contains('focused'),
      'idx=' + Se.epgIdx);
    W.__azKey(10009); // BACK закрывает #ov-epg и очищает мёртвые DOM-узлы
    check('закрытие #ov-epg освобождает DOM (#epg-list пуст)',
      Se.epgOpen === false && epgBox.children.length === 0,
      'afterClose=' + epgBox.children.length);
    // проверим новую конфигурацию epg.androzon.de, noGuideSlots для каналов без гида и мост U.log -> FlightRecorder
    check('выделенный EPG-сервер настроен в ANDROZON.epgApi', W.ANDROZON.epgApi === 'https://epg.androzon.de', W.ANDROZON.epgApi);
    W.U.log('I', 'epg', 'compact-loaded-test');
    check('U.log пробрасывается в нативный Android FlightRecorder (diagLog)',
      diagLogs.some((d) => d[0] === 'AZ-EPG' && d[1].indexOf('compact-loaded-test') >= 0));

    const origCanCatchup = W.App.canCatchup;
    W.App.epgDeepFor = () => Promise.resolve([]);
    W.App.canCatchup = () => true;
    Se.view = [{ id: 'ch_noguide', name: 'Архивный без гида', num: '2', archive: 3, catchup: 'default' }];
    Se.itemIdx = 0;
    W.__azKey(415);
    await sleep(30);
    check('канал с архивом без программы получает 30-минутные синтетические слоты noGuideSlots()',
      Se.epgOpen === true && Se.epgList.length > 50 && Se.epgList[0].synthetic === true,
      'slots=' + Se.epgList.length);
    W.__azKey(10009);
    W.App.canCatchup = origCanCatchup;
    W.App.epgDeepFor = origDeep;

    // регрессионный тест v1.6.1: старый localStorage['vodSeen'] от ленивой версии <=1.5.38
    // НЕ должен вешать NEW на старые фильмы и НЕ должен поднимать старый каталог выше актуальных поступлений;
    // а на сериалах НЕ должен вызываться get_vod_info.
    const origReqVod = W.U.request;
    let vodInfoCalledOnSeries = false;
    const nowSecTest = Math.floor(Date.now() / 1000);
    W.U.storageSet('vodSeen', {
      base: { movies: Date.now() - 3 * 86400000, series: Date.now() - 3 * 86400000 },
      rows: { 'movies|101': 0, 'series|1': 0 }
    });
    W.U.request = (url, opts) => {
      if (String(url).indexOf('/v1/vod') >= 0) {
        const body = JSON.parse(opts.body || '{}');
        if (body.action === 'get_vod_categories') return Promise.resolve(W.JSON.parse('[{"category_id":"10","category_name":"Фильмы"}]'));
        if (body.action === 'get_series_categories') return Promise.resolve(W.JSON.parse('[{"category_id":"20","category_name":"Сериалы"}]'));
        if (body.action === 'get_vod_streams') {
          return Promise.resolve(W.JSON.parse(JSON.stringify([
            { stream_id: 100, name: 'Сегодняшняя Премьера', category_id: '10', _androzon_order: 0, _androzon_changed: nowSecTest, _androzon_fresh: nowSecTest },
            { stream_id: 101, name: 'Вчерашний Актуальный', category_id: '10', _androzon_order: 1 },
            { stream_id: 102, name: 'Старый Фильм Без Даты 1', category_id: '10', _androzon_order: 2 },
            { stream_id: 103, name: 'Старый Фильм Без Даты 2', category_id: '10', _androzon_order: 3 }
          ])));
        }
        if (body.action === 'get_series') {
          return Promise.resolve(W.JSON.parse(JSON.stringify([
            { series_id: 500, name: 'Новый Сериал', category_id: '20', _androzon_order: 0, _androzon_changed: nowSecTest, _androzon_fresh: nowSecTest },
            { series_id: 1, name: 'Старый Сериал', category_id: '20', _androzon_order: 1 }
          ])));
        }
        if (body.action === 'get_vod_info' && body.params && String(body.params.vod_id) === '500') {
          vodInfoCalledOnSeries = true;
        }
        return Promise.resolve(W.JSON.parse('{"info":{}}'));
      }
      return Promise.resolve(W.JSON.parse('{}'));
    };
    const m24Prov = W.API.create({
      kind: 'm3u',
      playlists: [{ name: 'Main', url: 'http://m3u.test/list.m3u8' }],
      vodKind: 'media24',
      vodPass: 'TESTKEY',
      vodUrl: 'https://app.media24.cc/json/c'
    });
    const m24Vod = await m24Prov.loadVod();
    const m24Ser = await m24Prov.loadSeries();
    const origProvDetails = await m24Prov.details(m24Ser.items[0]);
    check('vodDetails возвращает null для сериалов и не шлёт get_vod_info',
      origProvDetails === null && !vodInfoCalledOnSeries);

    const origAppItems = W.App.items;
    const origAppCats = W.App.cats;
    const origAppVodTabs = W.App.vodTabs;
    const origAppIsLoaded = W.App.isLoaded;
    const origAppEnsureTab = W.App.ensureTab;
    check('только сегодняшнее поступление от /v1/vod помечено newToday=true',
      m24Vod.items[0].newToday === true && m24Vod.items[1].newToday === false &&
      m24Vod.items[2].newToday === false && m24Vod.items[3].newToday === false);
    W.App.vodTabs = () => ['live', 'movies', 'series'];
    W.App.isLoaded = () => true;
    W.App.ensureTab = () => Promise.resolve();
    W.App.cats = (t) => (t === 'movies' ? m24Vod.cats : m24Ser.cats);
    W.App.items = (t) => (t === 'movies' ? m24Vod.items : m24Ser.items);
    W.UI.showBrowse();
    W.UI.setTab('movies');
    await sleep(40);
    const movieCards = document.querySelectorAll('#items .card');
    const newBadges = document.querySelectorAll('#items .card .new-badge');
    check('список Фильмов открыт строго в актуальном порядке провайдера (Сегодняшняя Премьера -> Вчерашний Актуальный -> Старые)',
      Se.view.map((x) => x.id).join(',') === '100,101,102,103',
      Se.view.map((x) => x.id).join(','));
    check('значок NEW горит ТОЛЬКО на сегодняшней премьере (1 из 4 карточек, а не на всех)',
      movieCards.length === 4 && newBadges.length === 1,
      'cards=' + movieCards.length + ' badges=' + newBadges.length);

    W.App.items = origAppItems;
    W.App.cats = origAppCats;
    W.App.vodTabs = origAppVodTabs;
    W.App.isLoaded = origAppIsLoaded;
    W.App.ensureTab = origAppEnsureTab;
    W.U.request = origReqVod;
  }

  // --- v1.6.2: Edem / iLookTV, скрытие провайдера в топбаре, часы и кружок соединения ---
  {
    check('в верхней панели полностью убран #profile-name (нет надписи M3U / провайдера)',
      document.getElementById('profile-name') === null);
    W.UI.setProfileName('M3U · Edem');
    check('UI.setProfileName не рендерит название провайдера или M3U в топбар',
      !/Edem|M3U/i.test(document.getElementById('topbar').textContent),
      document.getElementById('topbar').textContent.trim());

    // Кружок загрузки #stream-transition и карточка #player-info-card + часы #player-clock
    W.U.storageSet('showClock', true);
    W.UI.openSettings();
    W.__azKey(10009);
    W.UI.openPlayer('Первый HD', 'Новости', { live: true, icon: 'http://img.test/ch1.png' });
    const trEl = document.getElementById('stream-transition');
    const pcEl = document.getElementById('player-clock');
    check('при открытии потока показывается кружок загрузки #stream-transition с 8 точками',
      trEl && !trEl.classList.contains('hidden') && trEl.querySelectorAll('.connection-mark i').length === 8);
    W.UI.streamWaiting(false);
    await sleep(280);
    check('после старта воспроизведения (streamWaiting(false)) кружок загрузки скрывается',
      trEl.classList.contains('hidden'));
    check('часы при просмотре #player-clock включены по умолчанию',
      pcEl && !pcEl.classList.contains('hidden') && /^\d{2}:\d{2}$/.test(pcEl.textContent),
      pcEl && pcEl.textContent);

    // Карточка информации по кнопке INFO (457)
    W.__azKey(457);
    const infoCard = document.getElementById('player-info-card');
    check('кнопка INFO в плеере открывает карточку #player-info-card с названием канала и передачей',
      infoCard && !infoCard.classList.contains('hidden') &&
      document.getElementById('player-info-title').textContent === 'Первый HD' &&
      document.getElementById('player-info-desc').textContent === 'Новости');
    W.UI.setPlayerNow('Вечерний фильм', Date.now() + 3600000, Date.now() - 600000);
    check('setPlayerNow обновляет открытую карточку #player-info-card',
      document.getElementById('player-info-desc').textContent === 'Вечерний фильм');
    W.UI.closePlayer();
    check('закрытие плеера скрывает карточку #player-info-card',
      infoCard.classList.contains('hidden'));

    // Переключатель «Часы при просмотре» в Настройках
    W.UI.openSettings();
    const clockRowIdx = W.UI.state.settingsRows.findIndex((r) => r.getAttribute('data-action') === 'clock');
    check('в Настройках есть переключатель «Часы при просмотре» (action=clock)', clockRowIdx === 1, clockRowIdx);
    W.UI.state.settingsRows[clockRowIdx].click();
    check('клик по «Часы при просмотре» выключает часы (#player-clock.hidden)',
      W.U.storageGet('showClock', true) === false && pcEl.classList.contains('hidden'));
    W.UI.state.settingsRows[clockRowIdx].click();
    check('повторный клик снова включает часы (#player-clock показан)',
      W.U.storageGet('showClock', true) === true && !pcEl.classList.contains('hidden'));
    W.__azKey(10009);

    // Провайдер Edem / iLookTV: M3U + portal::[key:...]http://.../api/v1/
    const edemPosts = [];
    const origReqEdem = W.U.request;
    W.U.request = (url, opts) => {
      if (url.indexOf('http://edem.test/playlist.m3u8') === 0) {
        return W.Promise.resolve('#EXTM3U url-tvg="http://epg.edem.test/epg.xml.gz" catchup="default" catchup-days="4"\n' +
          '#EXTINF:0 tvg-id="ed1" group-title="Общие",Первый Edem\nhttp://s1.edem.test/iptv/KEY/101/index.m3u8\n');
      }
      if (url.indexOf('http://edem.test/api/v1') === 0) {
        const parsed = JSON.parse(opts.body || '{}');
        edemPosts.push(parsed);
        if (!parsed.cmd) {
          return W.Promise.resolve(W.JSON.parse(JSON.stringify({
            items: [
              { fid: 10, title: 'Фильмы', type: 'category', count: 10 },
              { fid: 20, title: 'Сериалы', type: 'category', count: 2 }
            ]
          })));
        }
        if (parsed.cmd === 'flicks' && parsed.fid === 20 && !parsed.season_token) {
          return W.Promise.resolve(W.JSON.parse(JSON.stringify({
            count: 2,
            items: [
              {
                fid: 501, title: 'Сериал Edem (request)', type: 'series',
                request: { cmd: 'flicks', fid: 501, season_token: 'tok-501', key: 'ignored-key' }
              },
              {
                fid: 502, title: 'Сериал Edem (inline)', type: 'series',
                items: [
                  { id: 9001, title: 'Серия 1. Начало', url: 'http://vod.edem.test/s502e1.mp4' },
                  { id: 9002, title: 'Серия 2. Финал', url: 'http://vod.edem.test/s502e2.mp4' }
                ]
              }
            ]
          })));
        }
        if (parsed.cmd === 'flicks' && parsed.fid === 501 && parsed.season_token === 'tok-501') {
          return W.Promise.resolve(W.JSON.parse(JSON.stringify({
            data: {
              items: [
                { id: 7001, title: 'Серия 1. Пилот', url: 'http://vod.edem.test/s501e1.mp4' },
                { id: 7002, title: 'Серия 2. Продолжение', url: 'http://vod.edem.test/s501e2.mp4' }
              ]
            }
          })));
        }
      }
      return W.Promise.reject(new Error('unexpected ' + url));
    };

    const edemProv = W.API.create({
      kind: 'm3u',
      playlists: [{ name: 'Edem', url: 'http://edem.test/playlist.m3u8' }],
      vodKind: 'media24',
      vodUrl: 'http://edem.test/api/v1/',
      vodKey: 'edem-secret'
    });
    const edemLive = await edemProv.loadLive();
    check('Edem M3U: канал разобран с архивом 4 дня из шапки #EXTM3U',
      edemLive.items.length === 1 && edemLive.items[0].archive === 4, JSON.stringify(edemLive.items[0]));
    await edemProv.loadSeries();
    const edemCat = await edemProv.loadCat('series', '20', 0, 50);
    check('Edem Media24: сериалы сохраняют request и inline seriesItems',
      edemCat.items.length === 2 && edemCat.items[0].request.season_token === 'tok-501' &&
      Array.isArray(edemCat.items[1].seriesItems) && edemCat.items[1].seriesItems.length === 2);

    const sInfo1 = await edemProv.seriesInfo(edemCat.items[0]);
    const reqPost = edemPosts[edemPosts.length - 1];
    check('Edem seriesInfo(request): передаёт параметры item.request + подставляет ключ портала и читает data.items',
      reqPost.season_token === 'tok-501' && reqPost.key === 'edem-secret' && reqPost.limit === 1000 &&
      sInfo1.seasons[0].episodes.length === 2 && sInfo1.seasons[0].episodes[0].id === 'e7001',
      JSON.stringify([reqPost, sInfo1.seasons[0].episodes]));

    const postCountBeforeInline = edemPosts.length;
    const sInfo2 = await edemProv.seriesInfo(edemCat.items[1]);
    check('Edem seriesInfo(seriesItems): мгновенно отдаёт встроенные серии без лишнего сетевого запроса',
      edemPosts.length === postCountBeforeInline && sInfo2.seasons[0].episodes.length === 2 &&
      sInfo2.seasons[0].episodes[1].id === 'e9002');

    let detailsRejectedCleanly = false;
    try {
      await edemProv.details(edemCat.items[0]);
    } catch (errDet) {
      detailsRejectedCleanly = !(errDet instanceof W.TypeError);
    }
    check('M3U.details при Media24 без метода details возвращает штатный reject (без TypeError)',
      detailsRejectedCleanly);

    W.U.request = origReqEdem;
  }

  // --- выход ---
  W.App.exit();
  check('exit уходит в мост', calls.some((c) => c[0] === 'exit'));

  // --- стоп ---
  W.Player.stop();
  check('stop/close вызывают мост и гасят keepScreenOn', calls.some((c) => c[0] === 'stop') && calls.some((c) => c[0] === 'close') && calls.some((c) => c[0] === 'keepScreenOn' && c[1] === false));
  check('Player не активен после stop', W.Player.isActive() === false);

  // --- Network listener ---
  let netFired = false;
  W.webapis.network.addNetworkStateChangeListener(() => { netFired = true; });
  W.__azNetworkChanged();
  check('сетевой слушатель webapis.network вызывается', netFired);

  console.log('\n--- console/jsdom messages (' + log.length + ') ---');
  log.slice(0, 25).forEach((l) => console.log(l));
  console.log('\n' + (failures ? failures + ' FAILURES' : 'ALL PASSED'));
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
