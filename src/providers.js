import { assignedVoice, cleanSettings, providerName } from './settings.js';
import { SpeechText } from './text.js';
import { TextSync } from './text-sync.js';
import { bindSettings, paintSettings, settingsHtml } from './settings-panel.js';
import { getVoices, speakIrodori } from './transports.js';
import { TtsError, wavResponse } from './wav.js';

const installs = new WeakMap();
const cancelled = () => new DOMException('操作が中断されました。', 'AbortError');
const safeError = error => error instanceof TtsError || error?.name === 'AbortError' ? error :
    new TtsError('音声の処理に失敗しました。接続先と音声形式を確認してください。');

class Realtime {
    controller = new AbortController();
    received = 0;
    inputEnded = false;
    fragments = [];
    requesting = false;
    audio = [];
    playing = false;
    producing = false;

    constructor(app, provider, settings, voice, generation, preceding) {
        Object.assign(this, { app, provider, settings, voice, preceding });
        this.finished = new Promise(resolve => { this.resolveFinished = resolve; });
        app.sessions.add(this);
        if (settings.text_sync_enabled) {
            this.display = new TextSync(app.env, settings, () => app.host.target(generation));
        }
        this.speech = new SpeechText(settings, true, fragment => {
            this.fragments.push(fragment);
            void this.synthesize();
        });
    }

    accept(cumulative) {
        if (this.inputEnded || typeof cumulative !== 'string' || cumulative.length <= this.received) return;
        const added = cumulative.slice(this.received);
        this.received = cumulative.length;
        if (cumulative.trim()) this.display?.attach();
        this.speech.accept(added);
    }

    end() {
        if (this.inputEnded) return;
        this.inputEnded = true;
        this.speech.end();
        this.finishWhenDrained();
    }

    async synthesize() {
        if (this.requesting || this.controller.signal.aborted) return;
        this.requesting = true;
        try {
            // In a group reply, the next voice waits for the preceding message to finish playing.
            if (this.preceding) await this.preceding;
            while (this.fragments.length && !this.controller.signal.aborted) {
                const next = this.fragments.shift();
                const file = await speakIrodori(this.app.env, this.settings, this.voice, next, true, this.controller.signal);
                if (this.controller.signal.aborted) return;
                this.queueAudio(file, next.input);
            }
        } catch (error) {
            this.fail(error);
        } finally {
            this.requesting = false;
            this.finishWhenDrained();
        }
    }

    queueAudio(file, text) {
        this.audio.push({ file, text });
        void this.play();
    }

    markOutput() {
        this.app.lastOutput = this.app.env.clock.now();
    }

    async play() {
        if (this.playing || this.controller.signal.aborted) return;
        this.playing = true;
        try {
            while (this.audio.length) {
                const { file, text } = this.audio.shift();
                await this.app.env.play(file, {
                    signal: this.controller.signal,
                    volume: this.settings.volume,
                    leadMs: this.display?.closed === false ? this.settings.text_sync_lead_ms : 0,
                    onSchedule: (start, duration) => this.display?.schedule(text, start, duration),
                    onOutput: () => {
                        if (this.controller.signal.aborted) return;
                        this.producing = true;
                        this.markOutput();
                    },
                });
                if (this.controller.signal.aborted) return;
                if (this.producing) this.markOutput();
                this.producing = false;
            }
        } catch (error) {
            this.fail(error);
        } finally {
            this.playing = false;
            this.finishWhenDrained();
        }
    }

    finishWhenDrained() {
        if (this.inputEnded && !this.requesting && !this.fragments.length && !this.playing && !this.audio.length) this.clear();
    }

    clear() {
        this.display?.release();
        if (this.app.session === this) this.app.session = null;
        this.app.sessions.delete(this);
        this.resolveFinished();
    }

    cancel() {
        if (this.producing) this.markOutput();
        this.producing = false;
        this.fragments.length = 0;
        this.audio.length = 0;
        this.controller.abort(cancelled());
        this.clear();
    }

    fail(error) {
        if (this.controller.signal.aborted) return;
        this.cancel();
        this.app.host.notify(safeError(error).message, 'error');
    }
}

class Provider {
    name = providerName;
    operations = new Set();
    voices = [];

    constructor(app) {
        this.app = app;
        this.settings = cleanSettings(app.host.settings.tts?.[this.name]);
        app.instances.add(this);
        app.provider = this;
    }

    get settingsHtml() { return settingsHtml(); }

    get hasKey() { return Boolean(this.key); }

    get key() {
        const key = this.app.host.settings.irodoriTtsStreaming?.api_key;
        return typeof key === 'string' ? key.trim() : '';
    }

    snapshot() {
        return { ...cleanSettings(this.settings), api_key: this.key };
    }

    async loadSettings(saved) {
        if (this.disposed) return;
        const host = this.app.host;
        const prior = host.settings.tts?.[this.name];
        const oldKey = saved?.api_key ?? prior?.api_key;
        this.settings = cleanSettings({ ...prior, ...saved });
        if (typeof oldKey === 'string' && host.settings.irodoriTtsStreaming?.api_key === undefined) {
            this.persistKey(oldKey);
        }
        this.publish();
        paintSettings(this.app.env.document, this);
        host.reflectProviderSelection?.(this.name);
        if (prior?.api_key !== undefined || saved?.api_key !== undefined) host.save();
        try { await this.onRefreshClick(); }
        catch { /* checkReady and manual refresh can report a failure. */ }
        finally {
            if (this.app.provider === this) host.reflectProviderSelection?.(this.name);
        }
    }

    publish() {
        const all = this.app.host.settings;
        (all.tts ??= {})[this.name] = this.settings;
    }

    persistKey(key) {
        const all = this.app.host.settings;
        (all.irodoriTtsStreaming ??= {}).api_key = typeof key === 'string' ? key.trim() : '';
    }

    update(changes) {
        if (this.disposed) return;
        Object.assign(this.settings, cleanSettings({ ...this.settings, ...changes }));
        if (Object.hasOwn(changes, 'api_key')) this.persistKey(changes.api_key);
        this.publish();
        if (changes.text_sync_enabled === false) {
            for (const session of this.app.sessions) {
                if (session.provider === this) session.display?.release();
            }
        }
        this.app.host.save();
    }

    async fetchTtsVoiceObjects() { return this.refresh(); }
    async onRefreshClick() { return this.refresh(); }
    async checkReady() { await this.refresh(); return true; }

    refresh() {
        if (this.disposed) return Promise.reject(cancelled());
        const settings = this.snapshot();
        if (this.listing && this.listing.endpoint === settings.provider_endpoint &&
            this.listing.key === settings.api_key && this.listing.duration === settings.request_timeout_ms) return this.listing.promise;
        this.listing?.controller.abort(cancelled());
        const controller = new AbortController();
        const listing = { controller, endpoint: settings.provider_endpoint, key: settings.api_key, duration: settings.request_timeout_ms };
        this.listing = listing;
        listing.promise = (async () => {
            const voices = await getVoices(this.app.env, settings, controller.signal);
            controller.signal.throwIfAborted();
            this.voices = voices;
            paintSettings(this.app.env.document, this);
            return this.voices;
        })().finally(() => {
            if (this.listing === listing) this.listing = null;
            controller.abort(cancelled());
        });
        return listing.promise;
    }

    async getVoice(id) {
        return this.voices.find(voice => voice.voice_id === id) ??
            (typeof id === 'string' && id.trim() ? { name: id, voice_id: id } : undefined);
    }

    async generateTts(text, voiceId) {
        if (this.disposed) throw cancelled();
        const { sessions, lastOutput, env } = this.app;
        if (sessions.size || env.clock.now() - lastOutput < 8000) {
            return wavResponse([]);
        }
        return this.full(text, voiceId);
    }

    async full(text, voiceId, preview = false) {
        if (this.disposed) throw cancelled();
        if (typeof text !== 'string') throw new TtsError('読み上げる本文が不正です。');
        const controller = new AbortController();
        this.operations.add(controller);
        const { env } = this.app;
        const settings = this.snapshot();
        try {
            const files = [];
            const fragments = [];
            const speech = new SpeechText(settings, false, fragment => fragments.push(fragment));
            speech.accept(text);
            speech.end();
            for (const fragment of fragments) {
                files.push(await speakIrodori(env, settings, voiceId, fragment, false, controller.signal));
            }
            controller.signal.throwIfAborted();
            const response = wavResponse(files);
            if (preview) await env.play(await response.arrayBuffer(), { signal: controller.signal, volume: settings.volume });
            return response;
        } catch (error) {
            throw safeError(error);
        } finally {
            this.operations.delete(controller);
        }
    }

    async previewTtsVoice(voiceId) {
        const text = typeof this.app.host.previewText === 'function' ?
            this.app.host.previewText('ja') : this.app.host.previewText;
        try { await this.full(text, voiceId, true); }
        catch (error) {
            if (error.name !== 'AbortError') this.app.host.notify(error.message, 'error');
        }
    }

    cancelOperations() {
        for (const controller of this.operations) controller.abort(cancelled());
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.listing?.controller.abort(cancelled());
        this.cancelOperations();
        this.app.cancelRealtime(this);
        if (this.app.provider === this) this.app.provider = null;
        this.app.instances.delete(this);
    }
}

export function installProviders(host, env) {
    if (installs.has(host)) return installs.get(host);
    const app = { host, env, provider: null, instances: new Set(), lastOutput: -Infinity, session: null, sessions: new Set() };
    app.cancelRealtime = provider => {
        for (const session of app.sessions) {
            if (!provider || session.provider === provider) session.cancel();
        }
    };
    let groupRound = false;
    const isSilentGeneration = type => type === 'quiet' || type === 'impersonate';
    const removeSettings = bindSettings(env.document, () => app.provider);
    const removeSelection = host.observeSelection?.(name => {
        if (name !== providerName) app.cancelRealtime();
    });
    const events = {
        GROUP_WRAPPER_STARTED({ type } = {}) {
            if (isSilentGeneration(type)) return;
            app.cancelRealtime();
            groupRound = true;
        },
        GROUP_WRAPPER_FINISHED({ type } = {}) {
            if (!isSilentGeneration(type)) groupRound = false;
        },
        GENERATION_STARTED(type, options = {}, dryRun = false) {
            if (dryRun || options?.dryRun || isSilentGeneration(type)) return;
            const tts = host.settings.tts;
            const provider = app.provider;
            const eligible = tts?.enabled && tts.currentProvider === providerName && provider?.settings.streaming;
            const previous = eligible && groupRound ? [...app.sessions].at(-1) : undefined;
            const preceding = previous?.inputEnded ? previous.finished : undefined;
            if (!preceding) app.cancelRealtime();
            if (!eligible) return;
            const settings = provider.snapshot();
            const voice = assignedVoice(settings.voiceMap, host.speaker(type, options), host.normalizeName);
            let generation;
            if (settings.text_sync_enabled) {
                try { generation = host.generation?.(type, options); }
                catch { settings.text_sync_enabled = false; }
            }
            app.session = new Realtime(app, provider, settings, voice, generation, preceding);
        },
        STREAM_TOKEN_RECEIVED(text) {
            const session = app.session;
            if (!session) return;
            if (!host.settings.tts?.enabled || host.settings.tts.currentProvider !== providerName) app.cancelRealtime();
            else session.accept(text);
        },
        GENERATION_ENDED() { app.session?.end(); },
        GENERATION_STOPPED() {
            for (const session of app.sessions) session.display?.release();
            app.session?.end();
        },
        CHAT_CHANGED() {
            groupRound = false;
            app.cancelRealtime();
            for (const provider of app.instances) provider.cancelOperations();
        },
    };
    app.dispose = () => {
        if (installs.get(host) !== app) return;
        removeSettings();
        removeSelection?.();
        for (const [name, handler] of Object.entries(events)) {
            if (host.events[name]) host.bus.removeListener(host.events[name], handler);
        }
        app.cancelRealtime();
        for (const provider of app.instances) provider.dispose();
        host.unregister?.(providerName);
        installs.delete(host);
    };
    installs.set(host, app);
    host.register(providerName, class extends Provider { constructor() { super(app); } });
    for (const [name, handler] of Object.entries(events)) {
        if (host.events[name]) host.bus.on(host.events[name], handler);
    }
    return app;
}
