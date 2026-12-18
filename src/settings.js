export const providerName = 'Irodori TTS (Streaming)';
export const speechCppName = 'speech.cpp (Streaming)';

const commonDefaults = {
    streaming: true, volume: 1, voiceMap: {},
    speed: 1, seed: '', caption: '', dynamic_emotion_enabled: false,
    comma_split_min_chars: 0, max_chunk_chars: 120, request_timeout_ms: 120000,
    text_sync_enabled: false, text_sync_mode: 'phrase', text_sync_lead_ms: 100,
    text_sync_reveal_on_click: true,
};

const irodoriDefaults = {
    ...commonDefaults, provider_endpoint: 'http://127.0.0.1:8088', model: 'irodori-tts',
    latency_preset: 'realtime', num_steps: 6, t_schedule_mode: 'sway', sway_coeff: -1,
};
const speechCppDefaults = { ...commonDefaults, provider_endpoint: 'http://127.0.0.1:8080', default_voice: '' };

const ranges = {
    volume: [0, 2], speed: [0.25, 4], num_steps: [1, 200, true],
    sway_coeff: [-Infinity, Infinity], max_chunk_chars: [20, 500, true],
    request_timeout_ms: [5000, 300000, true], text_sync_lead_ms: [-500, 1000, true],
};
const choices = {
    latency_preset: ['realtime', 'balanced', 'server', 'custom'],
    t_schedule_mode: ['sway', 'linear'], text_sync_mode: ['phrase', 'character', 'chunk'],
};

function number(value) {
    if (typeof value === 'number' || (typeof value === 'string' && value.trim())) return Number(value);
    return NaN;
}

export function cleanSettings(input, name = providerName) {
    const defaults = name === speechCppName ? speechCppDefaults : irodoriDefaults;
    const output = {};
    for (const [key, fallback] of Object.entries(defaults)) {
        const value = input?.[key];
        if (ranges[key]) {
            const [min, max, integer] = ranges[key];
            const parsed = number(value);
            output[key] = Number.isFinite(parsed) ? Math.min(max, Math.max(min, integer ? Math.round(parsed) : parsed)) : fallback;
        } else if (choices[key]) {
            output[key] = choices[key].includes(value) ? value : fallback;
        } else if (key === 'seed') {
            const parsed = number(value);
            output[key] = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : '';
        } else if (key === 'comma_split_min_chars') {
            const parsed = number(value);
            output[key] = Number.isFinite(parsed) && parsed !== 0 ? Math.min(200, Math.max(10, Math.round(parsed))) : 0;
        } else if (key === 'voiceMap') {
            output[key] = typeof value === 'string' || (value && typeof value === 'object') ? value : {};
        } else {
            output[key] = typeof value === typeof fallback ? value : fallback;
        }
    }
    output.provider_endpoint = output.provider_endpoint.trim().slice(0, 300);
    if (name === speechCppName) output.default_voice = output.default_voice.trim();
    else output.model = output.model.trim() || defaults.model;
    return output;
}

export function assignedVoice(map, speaker, normalize = name => name, respectDisabled = false) {
    if (typeof map === 'string') {
        map = Object.fromEntries(map.split(',').map(entry => {
            const separator = entry.indexOf(':');
            return separator === -1 ? ['', ''] : [entry.slice(0, separator).trim(), entry.slice(separator + 1).trim()];
        }));
    }
    if (!speaker) return null;
    const key = Object.keys(map).find(name => normalize(name) === normalize(speaker));
    const direct = key === undefined ? null : map[key];
    if (respectDisabled && direct === 'disabled') return direct;
    const fallback = '[Default Voice]';
    const voice = direct === fallback && Object.hasOwn(map, fallback) ? map[fallback] : direct;
    return typeof voice === 'string' && voice.trim() && voice !== 'disabled' && voice !== fallback ? voice : null;
}
