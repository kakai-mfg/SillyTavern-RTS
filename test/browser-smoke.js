import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pcm } from './harness.js';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
const browserBin = process.env.KR_BROWSER;
assert.ok(browserBin, 'Set KR_BROWSER to a Chromium browser executable');
const moduleRoot = '/scripts/extensions/third-party/kotonoha/';
const hostModule = '/scripts/extensions/tts/index.js';
const requests = [];

const mockHost = String.raw`
const subscribers = {};
const bus = {
    on(name, fn) { (subscribers[name] ??= new Set()).add(fn); },
    removeListener(name, fn) { subscribers[name]?.delete(fn); },
    emit(name, ...args) { for (const fn of subscribers[name] ?? []) fn(...args); },
};
const event_types = Object.fromEntries(['GENERATION_STARTED', 'STREAM_TOKEN_RECEIVED', 'GENERATION_ENDED',
    'GENERATION_STOPPED', 'CHAT_CHANGED'].map(name => [name, name]));
const context = {
    eventSource: bus, event_types, chat: [], name2: 'C',
    extensionSettings: JSON.parse(localStorage.getItem('testSettings') || '{"tts":{"enabled":true,"currentProvider":"Irodori TTS (Streaming)"}}'),
    saveSettingsDebounced() { localStorage.setItem('testSettings', JSON.stringify(context.extensionSettings)); },
};
window.SillyTavern = { getContext: () => context };
window.toastr = { error: message => { window.testError = message; } };
window.testHost = { context, registry: new Map(), subscribers };
window.finishedAudio = 0;
window.stoppedAudio = 0;
window.audioGains = [];
const createGain = AudioContext.prototype.createGain;
AudioContext.prototype.createGain = function () {
    const node = createGain.call(this);
    window.audioGains.push(node.gain);
    return node;
};
const connectBuffer = AudioContext.prototype.createBufferSource;
AudioContext.prototype.createBufferSource = function () {
    const source = connectBuffer.call(this);
    const stop = source.stop.bind(source);
    source.stop = (...args) => { window.stoppedAudio++; return stop(...args); };
    source.addEventListener('ended', () => { window.finishedAudio++; });
    return source;
};
export function registerTtsProvider(name, Provider) {
    testHost.registry.set(name, Provider);
    document.querySelector('#tts_provider').add(new Option(name, name));
}
export function unregisterTtsProvider(name) {
    testHost.registry.delete(name);
    Array.from(document.querySelector('#tts_provider').options).find(option => option.value === name)?.remove();
}
export function getPreviewString() { return 'ホスト試聴。'; }
`;

const engine = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/denied/')) return res.writeHead(403).end();
    if (req.headers.origin === origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (url.pathname === '/v1/audio/speech' && req.method === 'POST') {
        let body = '';
        for await (const part of req) body += part;
        requests.push(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(Buffer.from(pcm(...Array(4800).fill(20))));
    } else if (url.pathname === '/v1/audio/voices') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"data":[{"id":"b"}]}');
    } else if (url.pathname === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{
            id: 'speech-model', speech: { task: 'synthesis', voices: [{ name: 'sample' }], options: [] },
        }] }));
    } else res.writeHead(404).end();
});

const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === hostModule) {
        res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(mockHost);
    } else if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(
            '<!doctype html><html lang="ja"><meta charset="utf-8"><link rel="stylesheet" href="' +
            moduleRoot + manifest.css + '"><style>.menu_button { width: min-content; }</style>' +
            '<script type="module" src="' + moduleRoot + manifest.js +
            '"></script><button id="gesture">音声を許可</button><select id="tts_provider"><option>AllTalk</option></select>' +
            '<div id="prefs"></div><div id="chat"></div></html>');
    } else if (url.pathname.startsWith(moduleRoot)) {
        const path = url.pathname.slice(moduleRoot.length);
        if (!/^(?:src\/)?[a-z-]+\.(?:js|css)$/.test(path)) return res.writeHead(404).end();
        try {
            const bytes = await readFile(new URL(path, root));
            res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/css' }).end(bytes);
        } catch { res.writeHead(404).end(); }
    } else res.writeHead(404).end();
});

async function until(check, description) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await delay(35);
    }
    throw new Error('Timed out: ' + description);
}

const profile = await mkdtemp(join(await realpath(tmpdir()), 'kr-chrome-'));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
await new Promise(resolve => engine.listen(0, '127.0.0.1', resolve));
const engineOrigin = 'http://127.0.0.1:' + engine.address().port;
const chromium = spawn(browserBin, ['--headless=new', '--no-first-run', '--disable-background-networking',
    '--autoplay-policy=document-user-activation-required',
    '--disable-features=PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, origin], { windowsHide: true, stdio: 'ignore' });
let ws;
let seq = 0;
const inflight = new Map();
const notifications = new Map();
const command = (method, params) => new Promise((resolve, reject) => {
    inflight.set(++seq, { resolve, reject });
    ws.send(JSON.stringify({ id: seq, method, params }));
});
const evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
};

try {
    const devtools = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null), 'Chrome discovery');
    const port = Number(devtools.split(/\r?\n/)[0]);
    const tab = await until(async () => {
        const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        return tabs.find(page => page.type === 'page' && page.url.startsWith(origin));
    }, 'test page');
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    ws.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        notifications.get(message.method)?.();
        const job = inflight.get(message.id);
        if (!job) return;
        inflight.delete(message.id);
        if (message.error) job.reject(new Error(message.error.message));
        else job.resolve(message.result);
    });
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
    });
    await until(() => evaluate('window.testHost?.registry.has("Irodori TTS (Streaming)")'), 'Irodori registration');
    const providers = ['Irodori TTS (Streaming)', 'speech.cpp (Streaming)'];
    assert.deepEqual(await evaluate('[...testHost.registry.keys()]'), providers);
    assert.equal(await evaluate('testHost.subscribers.GENERATION_STARTED.size'), 1);
    const load = '(' + function (endpoint) {
        const { registry, context } = testHost;
        const name = context.extensionSettings.tts.currentProvider;
        const provider = window.testProvider = new (registry.get(name))();
        document.querySelector('#prefs').innerHTML = provider.settingsHtml;
        return provider.loadSettings(context.extensionSettings.tts[name] ?? { provider_endpoint: endpoint });
    }.toString() + ')(' + JSON.stringify(engineOrigin) + ')';
    const settingsGroups = `[...document.querySelectorAll('#prefs .kr-settings > details')].map(group =>
        [group.querySelector('summary').textContent, group.open])`;
    const connectionFields = `[...document.querySelectorAll('#prefs .kr-settings > details:first-child [name]')]
        .map(field => field.name)`;
    const generalLayout = `(() => {
        const prefs = document.querySelector('#prefs');
        prefs.style.width = '18rem';
        const fields = [...prefs.querySelectorAll('.kr-settings > details:nth-child(2) [name]')].slice(0, 4);
        const [streaming, voice, volume, speed] = fields.map(field => field.getBoundingClientRect());
        prefs.style.removeProperty('width');
        return {
            order: fields.map(field => field.name),
            sideBySide: volume.top === speed.top && volume.right <= speed.left,
            rowsInOrder: streaming.bottom <= voice.top && voice.bottom <= volume.top,
        };
    })()`;
    const defaultGroups = [
        ['接続設定', true],
        ['一般設定', true],
        ['音声同期テキスト表示', false],
        ['動的感情タグ', false],
    ];
    await evaluate(load);
    assert.deepEqual(await evaluate(settingsGroups), defaultGroups);
    assert.deepEqual(await evaluate(connectionFields), ['provider_endpoint', 'api_key', 'request_timeout_ms']);
    assert.deepEqual(await evaluate(generalLayout), {
        order: ['streaming', 'model', 'volume', 'speed'], sideBySide: true, rowsInOrder: true,
    });
    const actionLabelLines = await evaluate('([...document.querySelectorAll(".kr-settings > details:first-child button[data-kr-action]")].map(button => {' +
        'const label = document.createRange(); label.selectNodeContents(button);' +
        'return [button.textContent, label.getClientRects().length]; }))');
    assert.deepEqual(actionLabelLines, [
        ['API キーを消去', 1],
        ['接続テスト', 1],
    ]);
    await evaluate('(() => { const el = document.querySelector(\'[name="provider_endpoint"]\'); el.value = ' +
        JSON.stringify(engineOrigin) + '; el.dispatchEvent(new Event("change", {bubbles:true})); testProvider.update({voiceMap:{C:"b"}}); })()');
    await evaluate(`(() => {
        const [connection, , sync, emotion] = document.querySelectorAll('#prefs .kr-settings > details');
        const timeout = connection.querySelector('[name="request_timeout_ms"]');
        timeout.value = '30';
        timeout.dispatchEvent(new Event('change', { bubbles: true }));
        sync.querySelector('summary').click();
        sync.querySelector('[name="text_sync_enabled"]').click();
        const mode = sync.querySelector('[name="text_sync_mode"]');
        mode.value = 'chunk';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
        emotion.querySelector('summary').click();
        emotion.querySelector('[name="dynamic_emotion_enabled"]').click();
    })()`);
    assert.deepEqual(await evaluate(settingsGroups), defaultGroups.map(([title]) => [title, true]));
    await evaluate(`document.querySelector('.kr-settings > details:first-child [data-kr-action="test"]').click()`);
    await until(() => evaluate(`document.querySelector('[data-kr-status]').textContent === '接続成功。音声 1 件。'`), 'connection test status');
    assert.deepEqual(await evaluate('testProvider.voices'), [{ name: 'b', voice_id: 'b' }]);
    assert.equal(await evaluate('document.querySelector(\'[name="api_key"]\').type'), 'password');
    await command('Page.enable');
    const loaded = new Promise(resolve => notifications.set('Page.loadEventFired', resolve));
    await command('Page.reload');
    await loaded;
    await until(() => evaluate('window.testHost?.registry.has("Irodori TTS (Streaming)")'), 'Irodori registration after reload');
    assert.deepEqual(await evaluate('[...testHost.registry.keys()]'), providers);
    await evaluate(load);
    assert.equal(await evaluate('testProvider.settings.provider_endpoint'), engineOrigin);
    assert.equal(await evaluate('testProvider.settings.request_timeout_ms'), 30000);
    assert.equal(await evaluate('testProvider.settings.voiceMap.C'), 'b');
    assert.equal(await evaluate(`document.querySelector('[name="text_sync_enabled"]').checked`), true);
    assert.equal(await evaluate(`document.querySelector('[name="text_sync_mode"]').value`), 'chunk');
    assert.equal(await evaluate(`document.querySelector('[name="dynamic_emotion_enabled"]').checked`), true);
    assert.equal(await evaluate('document.querySelector("#tts_provider").value'), 'Irodori TTS (Streaming)');
    await evaluate('testProvider.update({provider_endpoint: ' + JSON.stringify(engineOrigin + '/denied') + '})');
    assert.match(await evaluate('testProvider.checkReady().catch(error => error.message)'), /CORS/);
    await evaluate('testProvider.update({provider_endpoint: ' + JSON.stringify(engineOrigin) + '})');
    assert.equal(await evaluate('testProvider.checkReady()'), true);
    await evaluate('testProvider.previewTtsVoice("b")');
    assert.match(await evaluate('window.testError'), /ページ内をクリック/);
    assert.equal(await evaluate('window.finishedAudio'), 0);
    requests.length = 0;
    await evaluate('window.testError = null; testProvider.update({volume:0});');
    const box = await evaluate('(() => { const r = document.querySelector("#gesture").getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()');
    for (const type of ['mousePressed', 'mouseReleased']) {
        await command('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 });
    }
    await evaluate('testProvider.previewTtsVoice("b")');
    assert.equal(requests.at(-1)?.input, 'ホスト試聴。');
    assert.equal(await evaluate('window.testError ?? null'), null);
    assert.equal(await evaluate('window.audioGains.at(-1).value'), 0);
    await evaluate('testProvider.update({volume:0.3})');
    assert.equal(await evaluate('testProvider.generateTts("保存済みの文。", "b").then(r => r.headers.get("Content-Type"))'), 'audio/wav');
    assert.equal(requests.at(-1)?.irodori.chunking_enabled, true);
    const exercise = '(' + function () {
        const { context } = testHost;
        context.eventSource.emit('GENERATION_STARTED', 'normal', {}, false);
        context.chat.push({ is_user: false, name: 'C', mes: '**正式**' });
        document.querySelector('#chat').innerHTML = '<div class="mes" mesid="0" is_user="false"><div class="mes_text"><b>正式</b></div></div>';
        context.eventSource.emit('STREAM_TOKEN_RECEIVED', '最初の文。次の文。');
    }.toString() + ')()';
    await evaluate(exercise);
    await until(() => evaluate('document.querySelector(".kr-sync")?.textContent === "最初の文。"'), 'rendered synchronized text');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".mes_text")).display'), 'none');
    assert.equal(requests.at(-1)?.input, '最初の文。');
    assert.equal(requests.at(-1)?.voice, 'b');
    assert.ok(Math.abs(await evaluate('window.audioGains.at(-1).value') - 0.3) < 0.00001);
    await until(() => evaluate('window.finishedAudio === 2'), 'preview and first fragment finished before generation end');
    await evaluate('testHost.context.eventSource.emit("GENERATION_ENDED")');
    await until(() => evaluate('!document.querySelector(".kr-sync")'), 'host display restored');
    assert.equal(await evaluate('document.querySelector(".mes_text b").textContent'), '正式');
    assert.equal(await evaluate('testHost.context.chat[0].mes'), '**正式**');
    assert.deepEqual(requests.map(r => r.input), ['ホスト試聴。', '保存済みの文。', '最初の文。', '次の文。']);
    const stopped = await evaluate('window.stoppedAudio');
    await evaluate('testHost.context.chat = []');
    await evaluate(exercise);
    await until(() => evaluate('document.querySelector(".kr-sync")?.textContent === "最初の文。"'), 'synchronized text before chat change');
    await evaluate('testHost.context.eventSource.emit("CHAT_CHANGED")');
    assert.equal(await evaluate('window.stoppedAudio'), stopped + 1);
    assert.equal(await evaluate('!!document.querySelector(".kr-sync")'), false);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".mes_text")).display'), 'block');
    await evaluate(`(() => {
        const menu = document.querySelector('#tts_provider');
        menu.value = testHost.context.extensionSettings.tts.currentProvider = 'speech.cpp (Streaming)';
        menu.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await evaluate(load);
    assert.deepEqual(await evaluate(settingsGroups), defaultGroups);
    assert.deepEqual(await evaluate(connectionFields), ['provider_endpoint', 'request_timeout_ms']);
    assert.deepEqual(await evaluate(generalLayout), {
        order: ['streaming', 'default_voice', 'volume', 'speed'], sideBySide: true, rowsInOrder: true,
    });
    assert.equal(await evaluate('document.querySelector("#tts_provider").value'), 'speech.cpp (Streaming)');
    assert.equal(await evaluate('document.querySelector(\'[name="speed"]\').disabled'), true);
    assert.equal(await evaluate('document.querySelector(\'[name="api_key"]\')'), null);
    await evaluate(`(() => {
        const field = document.querySelector('[name="default_voice"]');
        field.value = 'sample';
        field.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    assert.equal(await evaluate('testProvider.settings.default_voice'), 'sample');
    await evaluate('testProvider.update({text_sync_enabled:true, text_sync_mode:"chunk"}); testHost.context.chat = [];');
    await evaluate(exercise);
    await until(() => evaluate('document.querySelector(".kr-sync")?.textContent === "最初の文。"'), 'speech.cpp synchronized text');
    assert.deepEqual(requests.at(-1), { model: 'speech-model', input: '最初の文。', voice: 'sample', response_format: 'wav' });
    await evaluate('testHost.context.eventSource.emit("GENERATION_ENDED")');
    await until(() => evaluate('!document.querySelector(".kr-sync")'), 'speech.cpp display restored');
    const entry = JSON.stringify(moduleRoot + manifest.js);
    await evaluate('import(' + entry + ').then(module => module.onDisable())');
    assert.deepEqual(await evaluate('[testHost.registry.size, testHost.subscribers.GENERATION_STARTED.size]'), [0, 0]);
    await evaluate('import(' + entry + ').then(module => { module.onActivate(); module.onActivate(); })');
    assert.deepEqual(await evaluate('[testHost.registry.size, testHost.subscribers.GENERATION_STARTED.size]'), [2, 1]);
    console.log('Chrome smoke OK: registration, settings reload, CORS recovery, autoplay, gain, playback and abort');
} finally {
    ws?.close();
    if (chromium.exitCode === null) {
        const exited = new Promise(resolve => chromium.once('exit', resolve));
        chromium.kill();
        await exited;
    }
    server.closeAllConnections();
    engine.closeAllConnections();
    await new Promise(resolve => engine.close(resolve));
    await new Promise(resolve => server.close(resolve));
    const resolved = await realpath(profile);
    if (dirname(resolved) === await realpath(tmpdir())) await rm(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }).catch(() => {});
}
