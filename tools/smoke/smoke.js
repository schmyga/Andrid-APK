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

let prepareCount = 0;
const mock = {
  isTv: () => false,   // телефон: слой касаний (ползунок, кнопки ±30, подсказки)
  appVersion: () => '1.5.23',
  platform: () => 'android',
  androidVersion: () => 30,
  deviceModel: () => 'Test Box',
  getMac: () => 'AA:BB:CC:DD:EE:FF',
  getDeviceId: () => '0123456789ABCDEF',
  macSource: () => 'ethernet',
  refreshAddress: () => 'AA:BB:CC:DD:EE:FF',
  playerOpen: (url) => { calls.push(['open', url]); },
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
    window.XMLHttpRequest = function () {
      const xhr = { open() {}, setRequestHeader() {}, send() { setTimeout(() => { xhr.readyState = 4; xhr.status = 0; if (xhr.onerror) xhr.onerror(); }, 1); }, abort() {} };
      return xhr;
    };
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
  check('ANDROZON.version из APK', W.ANDROZON && W.ANDROZON.version === '1.5.23', W.ANDROZON && W.ANDROZON.version);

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
  check('диагностика в настройках', !!diag && /AA:BB:CC:DD:EE:FF/.test(diag.textContent) && /ID-0123456789ABCDEF/.test(diag.textContent), diag && diag.textContent);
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
    S5.detailRows[1].node.click();       // касание второй серии (слой касаний → стрелки + OK)
    check('касание серии → карточка серии, панель закрыта', S5.movieOpen === true && S5.detailOpen === false && document.getElementById('ov-detail').classList.contains('hidden') && !document.getElementById('ov-movie').classList.contains('hidden'));
    check('карточка: «Дом · S1E2»', document.getElementById('movie-title').textContent === 'Дом · S1E2', document.getElementById('movie-title').textContent);
    check('карточка: описание сериала и название серии', document.getElementById('movie-desc').textContent === 'Описание сериала с сервера' && /Встреча/.test(document.getElementById('movie-meta').textContent), document.getElementById('movie-meta').textContent);
    const b1 = Array.from(document.querySelectorAll('#movie-actions .movie-btn')).map((b) => b.textContent);
    check('непросмотренная серия: кнопка «Смотреть»', b1.join('|') === W.I18N.t('movie.watch'), b1.join('|'));
    document.querySelector('#movie-actions .movie-btn').click();
    check('«Смотреть» → playEpisode(e2, "Дом · S1E2", с начала)', played.length === 1 && played[0][0] === 'e2' && played[0][1] === 'Дом · S1E2' && played[0][2] === true, JSON.stringify(played));
    // недосмотренная серия → «Смотреть сначала» + «Продолжить»
    W.U.storageSet('resume', { '|e1': { p: 120000, d: 1800000, t: 5000 } });
    W.__azKey(10009); // BACK из плеера (закрывает его)
    S5.detailOpen = true; S5.detailRows[0].node.click();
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
