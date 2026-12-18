import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installProviders } from '../src/providers.js';
import { deferred, settle, setup } from './harness.js';

class Element extends EventTarget {
    attributes = new Map();
    classes = new Set();
    classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name) };
    children = [];
    isConnected = true;
    textContent = '';
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    removeAttribute(key) { this.attributes.delete(key); }
    append(...children) { this.children.push(...children); }
    after(other) { this.overlay = other; }
    remove() { this.isConnected = false; }
    get innerHTML() { throw new Error('untrusted text traversed HTML'); }
    set innerHTML(_) { throw new Error('untrusted text traversed HTML'); }
}

function key(element, name) {
    const event = new Event('keydown', { cancelable: true });
    Object.defineProperty(event, 'key', { value: name });
    return element.dispatchEvent(event);
}

async function display(t, settings = {}) {
    const m = await setup(installProviders, { settings: {
        text_sync_enabled: true, text_sync_lead_ms: 0, dynamic_emotion_enabled: true, ...settings,
    } });
    t.after(() => m.app.dispose());
    const body = new Element();
    body.textContent = '正式表示';
    m.host.target = () => ({ body, prefix: m.prefix ?? '' });
    m.environment.document = { createElement: () => new Element() };
    const pending = deferred();
    let startedAt;
    m.environment.play = async (_, options) => {
        startedAt = m.clock.now();
        options.onSchedule?.(startedAt + (m.audioDelay ?? 0), m.duration ?? 1000);
        options.onOutput?.();
        await pending.promise;
    };
    t.after(() => pending.resolve());
    return Object.assign(m, { body, pending, wasPlayed: () => startedAt !== undefined,
        overlay: () => body.overlay?.isConnected ? body.overlay : null,
        text: () => body.overlay?.children[0]?.textContent });
}

test('C01 表示同期は Irodori の生成中だけ。各モードの表示単位を守る', async t => {
    for (const mode of ['character', 'phrase', 'chunk']) {
        const m = await display(t, { text_sync_mode: mode });
        const initial = 'か\u3099👨‍👩‍👧‍👦';
        m.start(); m.token(initial + '、次の言葉。後'); await settle();
        assert.ok(m.overlay());
        if (mode === 'character') {
            assert.equal(m.text(), 'か\u3099');
            await m.clock.advance(130);
            assert.equal(m.text(), initial);
        } else if (mode === 'phrase') {
            assert.equal(m.text(), initial + '、');
            await m.clock.advance(500);
            assert.equal(m.text(), initial + '、次の言葉。');
        } else assert.equal(m.text(), initial + '、次の言葉。');
    }
    const off = await display(t, { text_sync_enabled: false });
    off.start(); off.token('最初。次');
    assert.equal(off.overlay(), null);
    const other = await display(t);
    other.host.settings.tts.currentProvider = 'Other';
    other.start(); other.token('最初。次');
    assert.equal(other.overlay(), null);
    const full = await display(t);
    await full.provider.generateTts('全文。', 'b');
    assert.equal(full.overlay(), null);
});

test('C02 chunk の表示時刻は予定再生時刻と設定した先行値に従う', async t => {
    for (const [lead, expected] of [[100, 1900], [0, 2000], [-200, 2200]]) {
        const m = await display(t, { text_sync_mode: 'chunk', text_sync_lead_ms: lead });
        m.audioDelay = 2000;
        m.start(); m.token('最初。次'); await settle();
        await m.clock.advance(expected - 1);
        assert.equal(m.text(), '');
        await m.clock.advance(1);
        assert.equal(m.text(), '最初。');
    }
    const m = await display(t, { text_sync_mode: 'chunk', text_sync_lead_ms: 100 });
    m.start(); m.token('今。次'); await settle();
    assert.equal(m.text(), '今。');
});

test('C03 Continue の既存本文、利用者の表示解除、Stop と表示例外', async t => {
    for (const reveal of [
        overlay => key(overlay, 'Enter'), overlay => key(overlay, ' '),
        overlay => overlay.dispatchEvent(new Event('click', { cancelable: true })),
    ]) {
        const m = await display(t, { text_sync_mode: 'chunk' });
        m.prefix = '前の本文。';
        m.audioDelay = 2000;
        m.start('continue'); m.token('続き。後'); await settle();
        assert.equal(m.text(), '前の本文。');
        reveal(m.overlay());
        assert.equal(m.overlay(), null);
        m.token('続き。後です。'); m.end(); await settle();
        assert.ok(m.wasPlayed());
        assert.equal(m.overlay(), null);
        assert.equal(m.body.textContent, '正式表示');
    }
    const m = await display(t, { text_sync_reveal_on_click: false });
    m.start(); m.token('続き。後'); await settle();
    const overlay = m.overlay();
    assert.equal(key(overlay, 'Enter'), true);
    assert.equal(overlay.dispatchEvent(new Event('click', { cancelable: true })), true);
    assert.equal(m.overlay(), overlay);
    m.provider.update({ text_sync_enabled: false });
    assert.equal(m.overlay(), null);
    assert.ok(m.wasPlayed());
    m.provider.update({ text_sync_enabled: true });
    m.start(); m.token('止める。後'); await settle();
    m.stop();
    assert.equal(m.overlay(), null);
    const broken = await display(t);
    broken.environment.document.createElement = () => { throw new Error('display only'); };
    broken.start(); broken.token('音声。後'); await settle();
    assert.equal(broken.overlay(), null);
    assert.ok(broken.wasPlayed());
    assert.deepEqual(broken.errors, []);
});

test('C04 プレーンテキストの一時表示と生成・再生完了後の復元', async t => {
    const m = await display(t, { text_sync_mode: 'chunk' });
    const stored = [{ mes: '**強調** <img src=x onerror=alert(1)> <!--tts-emotion name="calm"-->声。' }];
    const before = JSON.stringify(stored);
    m.start(); m.token(stored[0].mes); m.end(); await settle();
    assert.equal(m.text(), '**強調** <img src=x onerror=alert(1)> ');
    assert.equal(JSON.stringify(stored), before);
    assert.ok(m.overlay());
    assert.equal(m.body.getAttribute('aria-hidden'), 'true');
    m.pending.resolve(); await settle();
    assert.equal(m.overlay(), null);
    assert.equal(m.body.getAttribute('aria-hidden'), null);
    assert.equal(m.body.textContent, '正式表示');
    assert.equal(JSON.stringify(stored), before);
});

test('表示対象を識別するホスト処理が失敗しても合成・再生を続ける', async t => {
    const m = await display(t);
    m.host.generation = () => { throw new Error('target unavailable'); };
    m.start();
    m.token('読み上げ。次'); await settle();
    assert.ok(m.wasPlayed());
    assert.equal(m.overlay(), null);
});
