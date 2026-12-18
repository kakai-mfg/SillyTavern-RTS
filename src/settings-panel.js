function input(name, label, attrs = '') {
    return '<label class="kr-field"><span>' + label + '</span><input class="text_pole" name="' + name + '" ' + attrs + '></label>';
}

function check(name, label) {
    return '<label class="kr-check"><input name="' + name + '" type="checkbox"> ' + label + '</label>';
}

function select(name, label, choices) {
    const options = choices.map(([key, name]) => '<option value="' + key + '">' + name + '</option>').join('');
    return '<label class="kr-field"><span>' + label + '</span><select name="' + name + '">' + options + '</select></label>';
}

const number = (name, label, min, max, step) =>
    input(name, label, 'type="number" min="' + min + '" max="' + max + '" step="' + step + '"');

const panelSelector = '[data-kr-provider]';
const providerId = isSpeechCpp => isSpeechCpp ? 'speech-cpp' : 'irodori';

export function settingsHtml(isSpeechCpp) {
    const authentication = isSpeechCpp ? '' :
        input('api_key', 'API キー', 'type="password" autocomplete="off" autocapitalize="off" spellcheck="false"') +
        '<button class="menu_button" type="button" data-kr-action="clear-key">API キーを消去</button>';
    const connection = input('provider_endpoint', '接続先 URL', 'type="url" maxlength="300" spellcheck="false"') +
        authentication +
        number('request_timeout_ms', '要求タイムアウト（秒）', 5, 300, 1) +
        '<div class="kr-actions"><button class="menu_button" type="button" data-kr-action="test">接続テスト</button>' +
        '<span data-kr-status role="status"></span></div>';
    const voiceOrModel = isSpeechCpp ?
        select('default_voice', '既定の音声', [['', 'サーバー設定を使う']]) :
        input('model', 'モデル');
    const seed = input('seed', 'Seed', 'type="number" min="0" step="1"');
    const synthesis = isSpeechCpp ? seed :
        select('latency_preset', '合成プリセット', [['realtime', 'Realtime'], ['balanced', 'Balanced'], ['server', 'Server default'], ['custom', 'Custom']]) +
        '<div class="kr-settings-grid">' +
        number('num_steps', 'ステップ数', 1, 200, 1) +
        select('t_schedule_mode', 'サンプリング', [['sway', 'Sway'], ['linear', 'Linear']]) +
        input('sway_coeff', 'Sway 係数', 'type="number" step="0.1"') +
        seed + '</div>';
    const general = check('streaming', 'Real-time Streaming（生成と並行して読み上げ）') +
        voiceOrModel +
        '<div class="kr-settings-grid kr-settings-grid-pair">' +
        number('volume', 'リアルタイム音量', 0, 2, 0.05) +
        number('speed', '読み上げ速度', 0.25, 4, 0.05) + '</div>' +
        synthesis +
        '<label class="kr-field"><span>話し方の基本指示</span><textarea class="text_pole" name="caption" rows="2"></textarea></label>' +
        '<div class="kr-settings-grid">' +
        number('comma_split_min_chars', '読点で区切る最小長（0で無効）', 0, 200, 1) +
        number('max_chunk_chars', '分割の目安（文字数）', 20, 500, 1) + '</div>';
    const textSync = check('text_sync_enabled', '音声に合わせて本文を表示する') +
        select('text_sync_mode', '表示単位', [['phrase', '短い句'], ['character', '一文字'], ['chunk', '発話ごと']]) +
        number('text_sync_lead_ms', '文字表示の先行時間（ms）', -500, 1000, 25) +
        check('text_sync_reveal_on_click', 'クリック、Enter または Space で全文を表示');
    const emotion = check('dynamic_emotion_enabled', '本文中の感情タグを使う') +
        '<p class="kr-settings-hint">本文中に <code>&lt;!--tts-emotion name="..." intensity="..."--&gt;</code> 形式で感情を付与でき、TTSエンジンへ感情表現として反映します。システムプロンプトの変更が必要になります。</p>';

    return `<section class="kr-settings" data-kr-provider="${providerId(isSpeechCpp)}">
        <details open>
            <summary>接続設定</summary>
            <div class="kr-settings-content">${connection}</div>
        </details>
        <details open>
            <summary>一般設定</summary>
            <div class="kr-settings-content">${general}</div>
        </details>
        <details>
            <summary>音声同期テキスト表示</summary>
            <div class="kr-settings-content">${textSync}</div>
        </details>
        <details>
            <summary>動的感情タグ</summary>
            <div class="kr-settings-content">${emotion}</div>
        </details>
    </section>`;
}

const custom = ['num_steps', 't_schedule_mode', 'sway_coeff'];
const speechOptions = { speed: 'speed', seed: 'seed', caption: 'instructions', dynamic_emotion_enabled: 'instructions' };

function paintVoices(field, provider) {
    const saved = provider.settings.default_voice;
    const voices = provider.voices.map(voice => voice.voice_id);
    const choices = [['', 'サーバー設定を使う'], ...voices.map(voice => [voice, voice])];
    if (saved && !voices.includes(saved)) choices.push([saved, saved]);
    field.replaceChildren(...choices.map(([value, label]) => {
        const option = field.ownerDocument.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
    }));
    field.value = saved;
}

export function paintSettings(document, provider, panel) {
    panel ??= document?.querySelector?.('[data-kr-provider="' + providerId(provider.isSpeechCpp) + '"]');
    if (!panel) return;
    for (const field of panel.querySelectorAll('[name]')) {
        const { name } = field;
        const value = provider.settings[name];
        if (name === 'api_key') {
            field.placeholder = provider.hasKey ? '設定済み' : '任意';
        } else if (name === 'default_voice') {
            paintVoices(field, provider);
        } else if (field.type === 'checkbox') field.checked = value;
        else field.value = name === 'request_timeout_ms' ? value / 1000 : value;
        if (custom.includes(name)) field.disabled = provider.settings.latency_preset !== 'custom';
        if (provider.isSpeechCpp && Object.hasOwn(speechOptions, name)) {
            field.disabled = Boolean(provider.speechModel && !provider.speechModel.options.has(speechOptions[name]));
        }
    }
}

export function bindSettings(document, getProvider) {
    if (!document?.querySelectorAll) return () => {};
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const change = event => {
        const field = event.target;
        const panel = field.closest?.(panelSelector);
        const provider = panel && getProvider();
        if (!provider || panel.dataset.krProvider !== providerId(provider.isSpeechCpp) || !field.name) return;
        let value = field.type === 'checkbox' ? field.checked : field.value;
        if (field.name === 'request_timeout_ms') value = value.trim() ? Number(value) * 1000 : '';
        if (field.name === 'api_key') {
            field.value = '';
            if (!value.trim()) return;
        }
        provider.update({ [field.name]: value });
        paintSettings(document, provider, panel);
    };
    const click = async event => {
        const button = event.target.closest?.('[data-kr-action]');
        const panel = button?.closest(panelSelector);
        const provider = panel && getProvider();
        if (!provider || panel.dataset.krProvider !== providerId(provider.isSpeechCpp)) return;
        const status = panel.querySelector('[data-kr-status]');
        if (button.dataset.krAction === 'clear-key') {
            provider.update({ api_key: '' });
            panel.querySelector('[name="api_key"]').value = '';
            paintSettings(document, provider, panel);
            status.textContent = 'API キーを消去しました。';
            return;
        }
        button.disabled = true;
        status.textContent = '一覧を取得しています…';
        try {
            const voices = await provider.onRefreshClick();
            status.textContent = '接続成功。音声 ' + voices.length + ' 件。';
        } catch (error) {
            status.textContent = error.name === 'AbortError' ? '接続テストを中断しました。' : error.message;
        } finally {
            button.disabled = false;
        }
    };
    document.addEventListener('change', change, options);
    document.addEventListener('click', click, options);
    return () => controller.abort();
}
