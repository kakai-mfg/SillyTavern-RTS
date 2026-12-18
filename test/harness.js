import { EventEmitter } from 'node:events';

export const irodoriName = 'Irodori TTS (Streaming)';
export const events = {
    GENERATION_STARTED: 'start', STREAM_TOKEN_RECEIVED: 'token', GENERATION_STOPPED: 'stop',
    GENERATION_ENDED: 'end', CHAT_CHANGED: 'chat',
    GROUP_WRAPPER_STARTED: 'group-start', GROUP_WRAPPER_FINISHED: 'group-finish',
};

export function pcm(...samples) {
    if (!samples.length) samples = [0, 0];
    const file = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(file);
    const tag = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    tag(0, 'RIFF'); view.setUint32(4, file.byteLength - 8, true);
    tag(8, 'WAVE'); tag(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    tag(36, 'data'); view.setUint32(40, samples.length * 2, true);
    samples.forEach((n, i) => view.setInt16(44 + i * 2, n, true));
    return file;
}

export function samples(file) {
    const view = new DataView(file);
    return Array.from({ length: view.getUint32(40, true) / 2 }, (_, i) => view.getInt16(44 + i * 2, true));
}

export const wavResponse = (...values) => new Response(pcm(...values), { headers: { 'Content-Type': 'audio/wav' } });
export const settle = () => new Promise(resolve => setImmediate(resolve));
export function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

export class Clock {
    time = 0;
    id = 0;
    callbacks = new Map();
    now = () => this.time;
    setTimeout = (fn, delay) => {
        this.callbacks.set(++this.id, { at: this.time + delay, fn });
        return this.id;
    };
    clearTimeout = id => this.callbacks.delete(id);
    async advance(ms) {
        const end = this.time + ms;
        for (;;) {
            const next = [...this.callbacks].sort((a, b) => a[1].at - b[1].at)[0];
            if (!next || next[1].at > end) break;
            this.callbacks.delete(next[0]);
            this.time = next[1].at;
            next[1].fn();
            await settle();
        }
        this.time = end;
        await settle();
    }
}

export async function setup(install, { settings = {}, loaded = true } = {}) {
    const clock = new Clock();
    const bus = new EventEmitter();
    const registry = new Map();
    const registrations = [], requests = [], played = [], errors = [];
    const host = {
        bus, events, settings: { tts: { enabled: true, currentProvider: irodoriName } },
        character: 'C', speaker: () => host.character,
        register(name, Provider) { registrations.push(name); registry.set(name, Provider); },
        unregister(name) { registry.delete(name); },
        save() { host.saves++; }, saves: 0, notify: error => errors.push(error),
        target: () => null, previewText: '固定の試聴文。',
    };
    const environment = {
        clock,
        async fetch(url, options) {
            const req = { url: new URL(url), options, json: options.body ? JSON.parse(options.body) : null };
            requests.push(req);
            if (environment.respond) return environment.respond(req);
            if (req.json) return wavResponse(played.length + 1);
            return Response.json({ data: [{ id: 'b' }] });
        },
        async play(file, options) {
            played.push({ samples: samples(file), options });
            options.onSchedule?.(clock.now(), 100);
            options.onOutput?.();
            await environment.finishAudio?.(options);
        },
    };
    const app = install(host, environment);
    const provider = new (registry.get(irodoriName))();
    if (loaded) await provider.loadSettings({ voiceMap: { C: 'b' }, ...settings });
    requests.length = 0;
    return {
        app, host, environment, provider, clock, bus, registry, registrations, requests, played, errors,
        start: (type = 'normal', options = {}, dry = false) => bus.emit(events.GENERATION_STARTED, type, options, dry),
        token: value => bus.emit(events.STREAM_TOKEN_RECEIVED, value),
        end: () => bus.emit(events.GENERATION_ENDED), stop: () => bus.emit(events.GENERATION_STOPPED),
        chat: () => bus.emit(events.CHAT_CHANGED), posts: () => requests.filter(req => req.json),
    };
}
