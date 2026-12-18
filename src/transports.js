import { TtsError, validateWav } from './wav.js';

const network = () => new TtsError('接続できません。接続先、ページのオリジン、TLS、CORS とブラウザの制限を確認してください。');
const timeout = operation => new TtsError(operation + 'がタイムアウトしました。');
const invalidList = () => new TtsError('音声一覧の形式が不正です。');

function httpUrl(value, route) {
    let url;
    try { url = new URL(value); } catch { /* Invalid address. */ }
    if (!url || !['http:', 'https:'].includes(url.protocol)) {
        throw new TtsError('接続先に HTTP(S) の URL を指定してください。');
    }
    url.username = '';
    url.password = '';
    url.hash = '';
    url.search = '';
    const base = url.pathname.replace(/\/+$/, '');
    url.pathname = (base.endsWith('/v1') ? base : base + '/v1') + '/' + route;
    return url;
}

function httpError(status, operation) {
    const details = {
        401: '認証キーを確認してください。',
        403: 'サーバーが SillyTavern のオリジンを許可しているか確認してください。',
        400: '音声 ID、モデル、速度、合成パラメーターを確認してください。',
        422: '音声 ID、モデル、速度、合成パラメーターを確認してください。',
        503: 'モデルの準備状況と合成枠の待機時間を確認してください。',
    };
    return new TtsError('HTTP ' + status + ' で' + operation + 'に失敗しました。' + (details[status] ?? ''));
}

async function request(env, url, { signal, duration, key, json }) {
    const controller = new AbortController();
    const operation = json ? '音声合成' : '一覧取得';
    const cancel = () => controller.abort(signal.reason);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    let rejectAbort;
    const aborted = new Promise((_, reject) => {
        rejectAbort = () => reject(controller.signal.reason);
        if (controller.signal.aborted) rejectAbort();
        else controller.signal.addEventListener('abort', rejectAbort, { once: true });
    });
    const timer = env.clock.setTimeout(() => controller.abort(timeout(operation)), duration);
    const headers = {};
    if (key) headers.Authorization = 'Bearer ' + key;
    if (json) headers['Content-Type'] = 'application/json';
    try {
        const run = async () => {
            controller.signal.throwIfAborted();
            let response;
            try {
                response = await env.fetch(url, {
                    method: json ? 'POST' : 'GET', headers, signal: controller.signal,
                    credentials: 'omit', redirect: 'error', body: json ? JSON.stringify(json) : undefined,
                });
            } catch {
                throw network();
            }
            if (!response.ok) throw httpError(response.status, operation);
            if (json) {
                let buffer;
                try { buffer = await response.arrayBuffer(); } catch { throw new TtsError('WAV 音声の読み込みに失敗しました。'); }
                return validateWav(buffer);
            }
            try { return await response.json(); } catch { throw invalidList(); }
        };
        return await Promise.race([aborted, run()]);
    } finally {
        env.clock.clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        controller.signal.removeEventListener('abort', rejectAbort);
    }
}

const nonempty = item => typeof item === 'string' && Boolean(item.trim());
const voiceEntry = id => ({ name: id, voice_id: id });

export async function getVoices(env, settings, signal) {
    const url = httpUrl(settings.provider_endpoint, 'audio/voices');
    const json = await request(env, url, { signal, duration: settings.request_timeout_ms, key: settings.api_key });
    if (!Array.isArray(json?.data)) throw invalidList();
    return json.data.map(item => item?.id).filter(nonempty).map(voiceEntry);
}

export async function getSpeechCppModel(env, settings, signal) {
    const url = httpUrl(settings.provider_endpoint, 'models');
    const json = await request(env, url, { signal, duration: settings.request_timeout_ms });
    if (!Array.isArray(json?.data)) throw new TtsError('モデル一覧の形式が不正です。');
    const model = json.data.find(item => item?.speech?.task === 'synthesis');
    if (!model) throw new TtsError('speech.cpp に音声合成モデルを読み込んでください。');
    if (!nonempty(model.id)) throw new TtsError('音声合成モデルの ID が不正です。');
    if (!Array.isArray(model.speech.voices)) throw invalidList();
    const voices = [...new Set(model.speech.voices.map(item => item?.name).filter(nonempty))].map(voiceEntry);
    const options = Array.isArray(model.speech.options) ? model.speech.options : [];
    const defaultVoice = model.defaults?.voice ?? options.find(option => option?.name === 'voice')?.default;
    return { id: model.id, voices, options: new Set(options.map(option => option?.name)), defaultVoice };
}

export function speakSpeechCpp(env, settings, voice, fragment, model, signal) {
    const json = { model: model.id, input: fragment.input, voice, response_format: 'wav' };
    if (model.options.has('speed')) json.speed = settings.speed;
    if (model.options.has('seed') && settings.seed !== '') json.seed = settings.seed;
    if (model.options.has('instructions') && fragment.caption) json.instructions = fragment.caption;
    return request(env, httpUrl(settings.provider_endpoint, 'audio/speech'), {
        signal, duration: settings.request_timeout_ms, json,
    });
}

export function speakIrodori(env, settings, voice, fragment, realtime, signal) {
    const params = { chunking_enabled: !realtime };
    const preset = settings.latency_preset;
    if (preset !== 'server') {
        params.num_steps = preset === 'custom' ? settings.num_steps : preset === 'balanced' ? 12 : 6;
        params.t_schedule_mode = preset === 'custom' ? settings.t_schedule_mode : 'sway';
        params.sway_coeff = preset === 'custom' ? settings.sway_coeff : -1;
    }
    if (settings.seed !== '') params.seed = settings.seed;
    if (fragment.caption) params.caption = fragment.caption;
    const json = {
        model: settings.model, input: fragment.input, voice: voice ?? null, response_format: 'wav',
        speed: settings.speed, irodori: params,
    };
    return request(env, httpUrl(settings.provider_endpoint, 'audio/speech'), {
        signal, duration: settings.request_timeout_ms, key: settings.api_key, json,
    });
}
