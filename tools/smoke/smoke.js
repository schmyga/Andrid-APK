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
  isTv: () => true,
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

    // свайп вверх на 200px → DOWN ×4 (ограничен списком)
    const before = S.itemIdx;
    const mk = (type, x, y) => { const ev = new window.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); return ev; };
    document.dispatchEvent(mk('touchstart', 500, 800));
    document.dispatchEvent(mk('touchmove', 500, 700));
    document.dispatchEvent(mk('touchmove', 500, 600));
    document.dispatchEvent(mk('touchend', 500, 600));
    check('свайп вверх на 200px → фокус вниз (до конца списка)', S.itemIdx === 3 && before === 2, before + '→' + S.itemIdx);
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
