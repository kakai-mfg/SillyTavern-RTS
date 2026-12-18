const replacesLast = new Set(['continue', 'swipe', 'regenerate']);

function messageBody(document, index) {
    const row = document.querySelector('#chat .mes[mesid="' + index + '"]');
    if (row?.getAttribute('is_user') === 'true' || row?.getAttribute('is_system') === 'true') return null;
    return row?.querySelector('.mes_text') ?? null;
}

export function makeHost(window, tts) {
    const context = () => window.SillyTavern?.getContext();
    if (!context()?.eventSource || typeof tts.registerTtsProvider !== 'function') {
        window.toastr?.error('SillyTavern-RTSを登録できません。SillyTavern の TTS 拡張を確認してください。');
        return null;
    }
    const { document } = window;
    return {
        get settings() { return context().extensionSettings; },
        bus: context().eventSource,
        events: context().eventTypes ?? context().event_types,
        register: (name, Provider) => tts.registerTtsProvider(name, Provider),
        unregister: name => tts.unregisterTtsProvider?.(name),
        save: () => context().saveSettingsDebounced(),
        notify: (message, level = 'error') => window.toastr?.[level]?.(message, 'SillyTavern-RTS'),
        normalizeName: name => name.trim(),
        speaker(_type, options) {
            const current = context();
            if (typeof options?.force_name2 === 'string') return options.force_name2;
            return current.characters?.[current.characterId]?.name || current.name2;
        },
        previewText(language) {
            return tts.getPreviewString?.(language) || '今日も、ことばに耳を傾けてみましょう。';
        },
        reflectProviderSelection(name) {
            const menu = document.querySelector('#tts_provider');
            if (context().extensionSettings.tts?.currentProvider === name &&
                Array.from(menu?.options ?? []).some(option => option.value === name)) {
                menu.value = name;
            }
        },
        generation(type) {
            const chat = context().chat;
            const last = chat.length - 1;
            const previous = chat[last];
            const replace = replacesLast.has(type) && previous && !previous.is_user && !previous.is_system;
            const prefix = type === 'continue' && replace ? messageBody(document, last)?.innerText ?? '' : '';
            return { chat, first: replace ? last : chat.length, fixed: Boolean(replace && type !== 'regenerate'), prefix };
        },
        target(generation) {
            const chat = context().chat;
            if (!generation || chat !== generation.chat) return null;
            const index = generation.fixed ? generation.first : chat.length - 1;
            const message = chat[index];
            if (index < generation.first || !message || message.is_user || message.is_system) return null;
            const body = messageBody(document, index);
            return body ? { body, prefix: generation.prefix } : null;
        },
        observeSelection(onChange) {
            const listener = event => {
                if (event.target instanceof window.HTMLSelectElement && event.target.id === 'tts_provider') {
                    onChange(event.target.value);
                }
            };
            document.addEventListener('change', listener, true);
            return () => document.removeEventListener('change', listener, true);
        },
    };
}
