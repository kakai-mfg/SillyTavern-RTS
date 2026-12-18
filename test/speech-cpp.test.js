import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installProviders } from '../src/providers.js';
import { captions } from './captions.js';
import { deferred, irodoriName, samples, settle, setup, wavResponse } from './harness.js';

const name = 'speech.cpp (Streaming)';
const endpoint = 'http://127.0.0.1:8080';
const modelId = 'Irodori-TTS-v5-Small-PDD-4step';
const model = (options = [], defaults = {}) => ({
    id: modelId, defaults,
    speech: { task: 'synthesis', voices: [{ name: 'none' }, { name: 'sample' }], options: options.map(name => ({ name })) },
});

async function fixture(t) {
    const m = await setup(installProviders);
    t.after(() => m.app.dispose());
    m.model = model(['speed', 'seed', 'instructions']);
    m.environment.respond = request => {
        if (request.json) return wavResponse(42);
        return Response.json({ data: [{ id: 'asr', speech: { task: 'recognition' } }, m.model] });
    };
    m.selectSpeechCpp = async (settings = {}) => {
        m.host.settings.tts.currentProvider = name;
        const provider = new (m.registry.get(name))();
        await provider.loadSettings(settings);
        return provider;
    };
    return m;
}

test('speech.cpp uses its synthesis model and starts playing before generation ends', async t => {
    const m = await fixture(t);
    m.provider.update({ api_key: 'irodori-key' });
    const provider = await m.selectSpeechCpp({
        provider_endpoint: endpoint + '/v1/', default_voice: 'sample',
        voiceMap: { C: '[Default Voice]', '[Default Voice]': 'disabled' },
        dynamic_emotion_enabled: true, speed: 1.25, seed: 0,
    });
    assert.deepEqual(provider.voices, [{ name: 'none', voice_id: 'none' }, { name: 'sample', voice_id: 'sample' }]);
    assert.equal(m.requests[0].url.href, endpoint + '/v1/models');
    assert.equal(m.requests[0].options.headers.Authorization, undefined);
    assert.equal(m.host.settings.tts[irodoriName].provider_endpoint, 'http://127.0.0.1:8088');
    assert.equal(m.host.settings.tts[name].default_voice, 'sample');

    m.start();
    m.token('<!--tts-emotion name="happy"-->最初です。次です。');
    await settle();
    assert.equal(m.played.length, 1);
    assert.equal(m.posts()[0].url.href, endpoint + '/v1/audio/speech');
    assert.deepEqual(m.posts()[0].json, {
        input: '最初です。', voice: 'sample', model: modelId, response_format: 'wav',
        instructions: captions.happy[1], speed: 1.25, seed: 0,
    });
    m.end();
    await settle();
    assert.deepEqual(m.posts().map(request => request.json.input), ['最初です。', '次です。']);
    const suppressed = await provider.generateTts('重複。', 'sample');
    assert.ok(samples(await suppressed.arrayBuffer()).every(sample => sample === 0));
    await provider.previewTtsVoice('none');
    assert.equal(m.posts().at(-1).json.voice, 'none');
});

test('speech.cpp validates voices and sends only model-supported options', async t => {
    const m = await fixture(t);
    m.model = model();
    const provider = await m.selectSpeechCpp({ caption: '穏やかに', speed: 2, seed: 9 });
    assert.equal(provider.settings.provider_endpoint, endpoint);
    await assert.rejects(provider.generateTts('試験。'), /既定の音声/);
    assert.equal(m.posts().length, 0);
    await assert.rejects(provider.generateTts('試験。', 'removed'), /音声.*一覧/);
    await provider.generateTts('試験。', 'sample');
    assert.deepEqual(m.posts()[0].json, { input: '試験。', voice: 'sample', model: modelId, response_format: 'wav' });

    provider.update({ default_voice: 'sample', voiceMap: { C: 'disabled' } });
    m.start(); m.token('無効。'); m.end(); await settle();
    assert.equal(m.posts().length, 1);
    m.environment.respond = () => Response.json({ data: [{ id: 'asr', speech: { task: 'recognition' } }] });
    await assert.rejects(provider.onRefreshClick(), /音声合成モデル/);
});

test('switching from speech.cpp cancels queued audio and clears duplicate suppression for Irodori', async t => {
    const m = await fixture(t);
    await m.selectSpeechCpp({ default_voice: 'sample' });
    const pending = deferred();
    const respond = m.environment.respond;
    m.environment.respond = request => request.json?.input === '二。' ? pending.promise : respond(request);
    m.start(); m.token('一。二。三。'); await settle();
    assert.equal(m.played.length, 1);
    const second = m.posts().at(-1);
    assert.equal(second.json.input, '二。');

    m.host.settings.tts.currentProvider = irodoriName;
    const irodori = new (m.registry.get(irodoriName))();
    await irodori.generateTts('切り替え。', 'b');
    assert.equal(second.options.signal.aborted, true);
    assert.equal(m.posts().at(-1).json.irodori.chunking_enabled, true);
    pending.resolve(wavResponse(43));
    await settle();
    assert.equal(m.played.length, 1);
});
