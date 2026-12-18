import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { installProviders } from '../src/providers.js';
import { settle, setup } from './harness.js';
import { captions } from './captions.js';

const data = JSON.parse((await readFile(new URL('./TTS-Acceptance-Vectors.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
assert.equal(data.format, 'tts-acceptance-v1');
assert.equal(data.cases.length, 35);

for (const vector of data.cases) {
    if (vector.mode.startsWith('ws-')) {
        test.skip(`case/${vector.id} 互換 WebSocket サーバー対応の対象外`);
        continue;
    }
    test(`case/${vector.id}`, async t => {
        assert.ok(['irodori-rt', 'irodori-full'].includes(vector.mode));
        const realtime = vector.mode === 'irodori-rt';
        const m = await setup(installProviders, { settings: { ...data.defaults, ...vector.settings } });
        t.after(() => m.app.dispose());
        m.host.character = data.defaults.character;
        m.host.settings.tts.enabled = data.defaults.enabled;
        const pending = [];
        if (realtime) m.start();
        let previous = 0;
        for (const [i, step] of vector.steps.entries()) {
            if (step === 'END') m.end();
            else if (step === 'STOP') m.stop();
            else if (step === 'CHAT') m.chat();
            else if (realtime) m.token(step);
            else {
                const response = m.provider.generateTts(step, 'b');
                response.catch(() => {});
                pending.push(response);
            }
            await settle();
            const sent = m.posts().map(req => req.json.input);
            assert.deepEqual(sent.slice(previous), vector.expected[i], `step ${i + 1}`);
            previous = sent.length;
        }
        for (const response of await Promise.all(pending)) {
            assert.equal(response.headers.get('Content-Type'), 'audio/wav');
            assert.ok((await response.arrayBuffer()).byteLength > 44);
        }
        for (const { json } of m.posts()) assert.equal(json.irodori.chunking_enabled, !realtime);
        if (vector.captions) {
            const expected = vector.captions.map(label => {
                if (label === 'base') return '基準';
                const [name, strength] = label.split('/');
                return `基準\n${captions[name][['low', 'medium', 'high'].indexOf(strength)]}`;
            });
            assert.deepEqual(m.posts().map(req => req.json.irodori.caption), expected);
        }
    });
}

