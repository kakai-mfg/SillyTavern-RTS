import { TtsError } from './wav.js';

const blocked = () => new TtsError('ブラウザが音声を開始できません。ページ内をクリックしてから、試聴または生成をやり直してください。');

async function resume(context, signal, clock) {
    if (context.state === 'running') return;
    await new Promise((resolve, reject) => {
        const abort = () => finish(signal.reason);
        const finish = error => {
            clock.clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            if (error) reject(error);
            else resolve();
        };
        const timer = clock.setTimeout(() => finish(blocked()), 300);
        signal.addEventListener('abort', abort, { once: true });
        context.resume().then(() => finish(context.state === 'running' ? null : blocked()), () => finish(blocked()));
    });
}

export function browserEnvironment(window = globalThis.window) {
    const { document } = window;
    const clock = {
        now: () => window.performance.now(),
        setTimeout: window.setTimeout.bind(window),
        clearTimeout: window.clearTimeout.bind(window),
    };
    let context;
    const gestures = new AbortController();
    function audioContext() {
        if (!context) {
            if (!window.AudioContext) throw new TtsError('このブラウザでは Web Audio を利用できません。');
            context = new window.AudioContext();
        }
        return context;
    }
    const unlock = () => {
        try {
            const ctx = audioContext();
            if (ctx.state !== 'running') void ctx.resume().catch(() => {});
        } catch { /* The playback call reports an unavailable output. */ }
    };
    for (const type of ['pointerup', 'keydown']) document.addEventListener(type, unlock, { capture: true, signal: gestures.signal });

    async function play(file, { signal, volume, leadMs = 0, onSchedule, onOutput }) {
        signal.throwIfAborted();
        const ctx = audioContext();
        await resume(ctx, signal, clock);
        signal.throwIfAborted();
        let buffer;
        try { buffer = await ctx.decodeAudioData(file.slice(0)); }
        catch { throw new TtsError('WAV 音声のデコードに失敗しました。'); }
        signal.throwIfAborted();
        if (ctx.state !== 'running') throw blocked();
        return new Promise((resolve, reject) => {
            const source = ctx.createBufferSource();
            const gain = ctx.createGain();
            source.buffer = buffer;
            gain.gain.value = volume;
            source.connect(gain);
            gain.connect(ctx.destination);
            const delay = Math.max(leadMs, 0);
            const started = ctx.currentTime + delay / 1000;
            let didOutput = false;
            const output = () => {
                if (didOutput || signal.aborted) return;
                didOutput = true;
                onOutput?.();
            };
            const abort = () => finish(signal.reason, true);
            const stateChanged = () => {
                if (ctx.state !== 'running') finish(blocked(), true);
            };
            let timer;
            const finish = (error, stop = false) => {
                source.onended = null;
                signal.removeEventListener('abort', abort);
                ctx.removeEventListener('statechange', stateChanged);
                clock.clearTimeout(timer);
                if (stop) {
                    try { source.stop(); } catch { /* Source may already have stopped. */ }
                }
                source.disconnect();
                gain.disconnect();
                if (error) reject(error);
                else resolve();
            };
            source.onended = () => { output(); finish(); };
            signal.addEventListener('abort', abort, { once: true });
            ctx.addEventListener('statechange', stateChanged);
            try {
                source.start(started);
                onSchedule?.(clock.now() + delay, buffer.duration * 1000);
                if (delay) timer = clock.setTimeout(output, delay);
                else output();
            } catch {
                finish(new TtsError('ブラウザで WAV 音声を再生できません。'), true);
            }
        });
    }

    return {
        document, clock, play, fetch: window.fetch.bind(window),
        dispose() {
            gestures.abort();
            if (context && context.state !== 'closed') void context.close().catch(() => {});
        },
    };
}
