import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installProviders } from '../src/providers.js';
import { captions } from './captions.js';
import { deferred, events, irodoriName, samples, settle, setup, wavResponse } from './harness.js';

async function fixture(t, options) {
    const m = await setup(installProviders, options);
    t.after(() => m.app.dispose());
    return m;
}

function speak(m, text = '試験。', type = 'normal') {
    m.start(type);
    m.token(text);
    m.end();
    return settle();
}

test('A01 登録と購読は一度だけ。対象外の生成は通信しない', async t => {
    const m = await fixture(t);
    assert.equal(installProviders(m.host, m.environment), m.app);
    assert.deepEqual(m.registrations, [irodoriName, 'speech.cpp (Streaming)']);
    assert.equal(m.bus.listenerCount(events.GENERATION_STARTED), 1);
    m.host.settings.tts.currentProvider = 'Other';
    await speak(m);
    m.host.settings.tts.currentProvider = 'WS TTS (Streaming)';
    await speak(m);
    m.host.settings.tts.currentProvider = irodoriName;
    m.host.settings.tts.enabled = false;
    await speak(m);
    m.host.settings.tts.enabled = true;
    m.provider.update({ streaming: false });
    await speak(m);
    m.provider.update({ streaming: true });
    for (const type of ['quiet', 'impersonate']) await speak(m, '除外。', type);
    m.start('normal', {}, true);
    m.token('除外。'); m.end();
    assert.equal(m.posts().length, 0);
    m.host.settings.tts.auto_generation = true;
    for (const type of ['normal', 'continue', 'swipe', 'regenerate']) await speak(m, '対象。', type);
    assert.equal(m.posts().length, 4);
    m.app.dispose();
    assert.equal(m.bus.listenerCount(events.GENERATION_STARTED), 0);
});

test('A02 Irodori は生成開始時の条件を使い、既定参照と未割当を解決する', async t => {
    const m = await fixture(t);
    m.start();
    m.provider.update({ voiceMap: { C: '[Default Voice]', '[Default Voice]': 'a' }, speed: 2, model: 'next' });
    m.token('一。二。'); m.end(); await settle();
    assert.deepEqual(m.posts().map(({ json: j }) => [j.voice, j.speed, j.model]), [
        ['b', 1, 'irodori-tts'], ['b', 1, 'irodori-tts'],
    ]);
    await speak(m);
    assert.deepEqual(m.posts().at(-1).json.voice, 'a');
    assert.deepEqual(m.posts().at(-1).json.speed, 2);
    assert.deepEqual(m.posts().at(-1).json.model, 'next');
    for (const voiceMap of [{}, { C: '' }, { C: 'disabled' }, { C: '[Default Voice]' }]) {
        m.provider.update({ voiceMap });
        await speak(m);
        assert.equal(m.posts().at(-1).json.voice, null);
    }
});

test('A03 Irodori の URL、認証、一覧の妥当性、設定保存', async t => {
    const m = await fixture(t, { settings: { provider_endpoint: 'https://acct:pw@server.test/synth/v1/?secret=q#hash', api_key: 'demoKey' } });
    assert.equal(m.host.settings.irodoriTtsStreaming.api_key, 'demoKey');
    assert.equal('api_key' in m.host.settings.tts[irodoriName], false);
    assert.deepEqual(m.host.settings.tts[irodoriName].voiceMap, { C: 'b' });
    m.environment.respond = ({ json }) => json ? wavResponse() : Response.json({ data: [{ id: 'sora', name: 'Other' }, {}, { id: 'nagi' }] });
    assert.equal(await m.provider.checkReady(), true);
    assert.equal(m.posts().length, 0);
    assert.deepEqual(await m.provider.fetchTtsVoiceObjects(), [{ name: 'sora', voice_id: 'sora' }, { name: 'nagi', voice_id: 'nagi' }]);
    assert.deepEqual(await m.provider.getVoice('unlisted'), { name: 'unlisted', voice_id: 'unlisted' });
    await m.provider.generateTts('読み上げ', 'sora');
    assert.deepEqual(m.requests.slice(-2).map(r => r.url.href), ['https://server.test/synth/v1/audio/voices', 'https://server.test/synth/v1/audio/speech']);
    assert.ok(m.requests.every(r => new Headers(r.options.headers).get('Authorization') === 'Bearer demoKey'));
    m.provider.update({ api_key: '' });
    m.environment.respond = ({ json }) => json ? wavResponse() : Response.json({ data: [] });
    assert.deepEqual(await m.provider.onRefreshClick(), []);
    assert.equal(await m.provider.checkReady(), true);
    await m.provider.generateTts('再生', 'b');
    assert.ok(m.requests.slice(-3).every(r => !new Headers(r.options.headers).has('Authorization')));
    for (const invalid of [[], { voices: [] }]) {
        m.environment.respond = () => Response.json(invalid);
        await assert.rejects(m.provider.fetchTtsVoiceObjects(), /一覧/);
    }
    const requestCount = m.requests.length;
    for (const invalidEndpoint of ['file:///private', 'wss://server.test/ws/tts']) {
        m.provider.update({ provider_endpoint: invalidEndpoint });
        await assert.rejects(m.provider.fetchTtsVoiceObjects(), /HTTP/);
    }
    assert.equal(m.requests.length, requestCount);
});

test('A04 4プリセット、Seed 0、範囲補正、音量の除外', async t => {
    const m = await fixture(t);
    const common = { model: 'irodori-tts', input: '朗読', voice: 'b', response_format: 'wav', speed: 4 };
    for (const [preset, sampling] of [
        ['realtime', { num_steps: 6, t_schedule_mode: 'sway', sway_coeff: -1 }],
        ['balanced', { num_steps: 12, t_schedule_mode: 'sway', sway_coeff: -1 }],
        ['server', {}], ['custom', { num_steps: 35, t_schedule_mode: 'linear', sway_coeff: -0.8 }],
    ]) {
        m.provider.update({ latency_preset: preset, num_steps: 35, t_schedule_mode: 'linear', sway_coeff: -0.8,
            seed: '0', volume: 2, speed: 8, comma_split_min_chars: 6, max_chunk_chars: 10 });
        await m.provider.generateTts('朗読', 'b');
        assert.deepEqual(m.posts().at(-1).json, { ...common, irodori: { chunking_enabled: true, seed: 0, ...sampling } });
    }
    assert.equal(m.provider.settings.comma_split_min_chars, 10);
    assert.equal(m.provider.settings.max_chunk_chars, 20);
    m.provider.update({ seed: -1, speed: Infinity, latency_preset: '?' });
    await m.provider.generateTts('朗読', 'b');
    assert.deepEqual(m.posts().at(-1).json, { ...common, speed: 1,
        irodori: { chunking_enabled: true, num_steps: 6, t_schedule_mode: 'sway', sway_coeff: -1 } });
});

test('B01 HTTP は直列で、音声は合成と並行し到着順に再生する', async t => {
    const m = await fixture(t);
    const inputs = [deferred(), deferred(), deferred()];
    const playback = [deferred(), deferred(), deferred()];
    m.environment.respond = () => inputs[m.posts().length - 1].promise;
    m.environment.finishAudio = () => playback[m.played.length - 1].promise;
    await speak(m, '一。二。三。');
    assert.equal(m.posts().length, 1);
    inputs[0].resolve(wavResponse(11)); await settle();
    assert.equal(m.posts().length, 2);
    assert.deepEqual(m.played.map(p => p.samples[0]), [11]);
    inputs[1].resolve(wavResponse(22)); await settle();
    assert.equal(m.posts().length, 3);
    inputs[2].resolve(wavResponse(33)); await settle();
    assert.equal(m.played.length, 1);
    playback[0].resolve(); await settle();
    assert.deepEqual(m.played.map(p => p.samples[0]), [11, 22]);
    playback[1].resolve(); await settle();
    assert.deepEqual(m.played.map(p => p.samples[0]), [11, 22, 33]);
    playback[2].resolve(); await settle();
});

test('B02 Stop は末尾を一度読む。チャット切替と再生成は遅着 WAV を捨てる', async t => {
    const m = await fixture(t);
    const first = deferred();
    m.environment.respond = () => m.posts().length === 1 ? first.promise : wavResponse(22);
    m.start(); m.token('先。末尾'); await settle();
    m.stop(); m.end();
    assert.equal(m.posts()[0].options.signal.aborted, false);
    first.resolve(wavResponse(11)); await settle();
    assert.deepEqual(m.posts().map(r => r.json.input), ['先。', '末尾']);
    assert.deepEqual(m.played.map(p => p.samples[0]), [11, 22]);
    for (const invalidate of [m.chat, m.start]) {
        const late = deferred();
        m.environment.respond = () => late.promise;
        m.start(); m.token('古い。次'); await settle();
        const req = m.posts().at(-1);
        invalidate();
        assert.equal(req.options.signal.aborted, true);
        late.resolve(wavResponse(99)); await settle();
        assert.deepEqual(m.played.map(p => p.samples[0]), [11, 22]);
        assert.deepEqual(m.errors, []);
    }
});

test('同じグループ応答の次の話者は、先の音声を打ち切らず順に読み上げる', async t => {
    const m = await fixture(t, { settings: { voiceMap: { A: 'a', B: 'b' } } });
    const first = deferred();
    const playback = deferred();
    m.environment.respond = () => m.posts().length === 1 ? first.promise : wavResponse(22);
    m.environment.finishAudio = () => m.played.length === 1 ? playback.promise : undefined;

    m.bus.emit(events.GROUP_WRAPPER_STARTED);
    m.host.character = 'B';
    await speak(m, '海です。');
    const firstRequest = m.posts()[0];
    m.host.character = 'A';
    await speak(m, '山です。');
    m.bus.emit(events.GROUP_WRAPPER_FINISHED);

    assert.equal(firstRequest.options.signal.aborted, false);
    assert.equal(m.posts().length, 1);
    const suppressed = await m.provider.generateTts('ホストの再読み上げ', 'a');
    assert.ok(samples(await suppressed.arrayBuffer()).every(value => value === 0));
    assert.equal(m.posts().length, 1);

    first.resolve(wavResponse(11));
    await settle();
    assert.deepEqual(m.played.map(p => p.samples[0]), [11]);
    assert.equal(m.posts().length, 1);
    playback.resolve();
    await settle();
    assert.deepEqual(m.posts().map(({ json }) => [json.input, json.voice]), [['海です。', 'b'], ['山です。', 'a']]);
    assert.deepEqual(m.played.map(p => p.samples[0]), [11, 22]);
});

test('チャット切替で同じグループ応答の合成中・待機中の話者をすべて中断する', async t => {
    const m = await fixture(t);
    const late = deferred();
    m.environment.respond = () => late.promise;

    m.bus.emit(events.GROUP_WRAPPER_STARTED);
    await speak(m, '先に返答します。');
    const firstRequest = m.posts()[0];
    await speak(m, 'そのあとに返答します。');
    m.bus.emit(events.GROUP_WRAPPER_FINISHED);
    assert.equal(firstRequest.options.signal.aborted, false);
    m.chat();
    assert.equal(firstRequest.options.signal.aborted, true);
    late.resolve(wavResponse(99));
    await settle();
    assert.equal(m.posts().length, 1);
    assert.deepEqual(m.played, []);
});

test('B03 出力後8秒の抑止と独立した直接試聴', async t => {
    const m = await fixture(t);
    m.start();
    const silence = await m.provider.generateTts('別の内容', 'x');
    assert.ok(samples(await silence.arrayBuffer()).every(v => v === 0));
    await m.provider.previewTtsVoice('試聴ID');
    assert.deepEqual(m.posts().map(r => [r.json.input, r.json.voice]), [['固定の試聴文。', '試聴ID']]);
    assert.equal(m.played.length, 1);
    m.token('リアルタイム。'); m.end(); await settle();
    m.provider.update({ streaming: false });
    m.chat();
    await m.clock.advance(7999);
    assert.ok(samples(await (await m.provider.generateTts('他の文', 'z')).arrayBuffer()).every(v => v === 0));
    assert.equal(m.posts().length, 2);
    await m.clock.advance(1);
    await m.provider.generateTts('別の声', 'x');
    assert.equal(m.posts().length, 3);
});

test('B04 HTTP・時間超過・不正音声の通知に秘密や本文を含めず回復する', async t => {
    const m = await fixture(t, { settings: { api_key: 'never-display-key', request_timeout_ms: 5000 } });
    for (const [response, diagnostic] of [
        [() => new Response('never-display-key', { status: 401 }), /401.*キー/],
        [() => new Response('never-display-key', { status: 422 }), /422.*音声/],
        [() => new Response('never-display-key', { status: 503 }), /503.*モデル/],
        [() => new Promise(() => {}), /タイムアウト/],
        [() => new Response('never-display-key'), /WAV/],
    ]) {
        m.environment.respond = response;
        await speak(m, 'never-display-text。');
        await m.clock.advance(5000);
        assert.match(m.errors.at(-1), diagnostic);
        assert.doesNotMatch(m.errors.at(-1), /never-display/);
    }
    assert.equal(m.errors.length, 5);
    assert.equal(m.played.length, 0);
    m.environment.respond = () => wavResponse(42);
    await speak(m);
    assert.deepEqual(m.played.map(p => p.samples[0]), [42]);
});

test('B05 9感情の全強度、neutral、分割タグと生成ごとの感情リセット', async t => {
    const m = await fixture(t, { settings: { dynamic_emotion_enabled: true, caption: '基礎' } });
    const commands = Object.keys(captions).flatMap(name => [0, 0.34, 0.67].map(i =>
        `<!--tts-emotion name="${name}" intensity="${i}" override="arbitrary"-->${name}。`));
    const text = commands.join('') + '<!--tts-emotion name="neutral"-->中立。';
    m.start(); m.token(text.slice(0, 10)); m.token(text); m.end(); await settle();
    const expected = [...Object.values(captions).flat().map(value => '基礎\n' + value), '基礎'];
    assert.deepEqual(m.posts().map(r => r.json.irodori.caption), expected);
    await speak(m, '<!--tts-emotion name="happy"-->最初。');
    await speak(m, '次回。');
    assert.equal(m.posts().at(-1).json.irodori.caption, '基礎');
});

test('B06 3,800 UTF-16 単位の上限と絵文字を保ち、合成順に WAV を連結する', async t => {
    const m = await fixture(t);
    m.environment.respond = () => m.posts().length === 1 ? wavResponse(2, 4) : wavResponse(6);
    const first = 'x'.repeat(3799);
    const response = await m.provider.generateTts(first + '🦊後', 'b');
    assert.deepEqual(m.posts().map(r => r.json.input), [first, '🦊後']);
    const file = await response.arrayBuffer();
    assert.equal(new DataView(file).getUint32(4, true), file.byteLength - 8);
    assert.deepEqual(samples(file), [2, 4, 6]);
});

test('通知間で分かれた絵文字はリアルタイムの強制分割でも保持する', async t => {
    const m = await fixture(t, { settings: { max_chunk_chars: 20 } });
    const prefix = 'x'.repeat(19);
    m.start();
    m.token(prefix + '\ud83e');
    await settle();
    m.token(prefix + '🦊あと');
    m.end();
    await settle();
    assert.deepEqual(m.posts().map(r => r.json.input), [prefix, '🦊あと']);
});

test('感情コメントの上限は閉じ記号を含め512単位', async t => {
    const m = await fixture(t, { settings: { dynamic_emotion_enabled: true } });
    const from = '<!--tts-emotion name="happy" x="';
    const to = '"-->';
    const tag = length => from + 'z'.repeat(length - from.length - to.length) + to;
    await m.provider.generateTts(tag(512) + '境界' + tag(513) + '超過', 'b');
    assert.deepEqual(m.posts().map(r => [r.json.input, r.json.irodori.caption]), [
        ['境界', captions.happy[1]], ['超過', undefined],
    ]);
});

test('音声出力のない生成は終了後の全文読み上げを抑止しない', async t => {
    const m = await fixture(t);
    await speak(m, '　 ');
    assert.equal(m.posts().length, 0);
    await m.provider.generateTts('保存済みの文。', 'b');
    assert.equal(m.posts().at(-1).json.input, '保存済みの文。');
});
