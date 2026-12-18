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

const panelSelector = '[data-kr-provider="irodori"]';

export function settingsHtml() {
    const common = input('provider_endpoint', '接続先 URL', 'type="url" maxlength="300" spellcheck="false"') +
        check('streaming', 'Real-time Streaming（生成と並行して読み上げ）') +
        number('volume', 'リアルタイム音量', 0, 2, 0.05);
    const synthesis =
        input('model', 'モデル') +
        input('api_key', 'API キー', 'type="password" autocomplete="off" autocapitalize="off" spellcheck="false"') +
        '<button class="menu_button" type="button" data-kr-action="clear-key">API キーを消去</button>' +
        number('speed', '読み上げ速度', 0.25, 4, 0.05) +
        select('latency_preset', '合成プリセット', [['realtime', 'Realtime'], ['balanced', 'Balanced'], ['server', 'Server default'], ['custom', 'Custom']]) +
        '<div class="kr-settings-grid">' +
        number('num_steps', 'ステップ数', 1, 200, 1) +
        select('t_schedule_mode', 'サンプリング', [['sway', 'Sway'], ['linear', 'Linear']]) +
        input('sway_coeff', 'Sway 係数', 'type="number" step="0.1"') +
        input('seed', 'Seed', 'type="number" min="0" step="1"') +
        '</div><label class="kr-field"><span>話し方の基本指示</span><textarea class="text_pole" name="caption" rows="2"></textarea></label>' +
        check('dynamic_emotion_enabled', 'コメントで感情を指定') +
        '<div class="kr-settings-grid">' +
        number('comma_split_min_chars', '読点で区切る最小長（0で無効）', 0, 200, 1) +
        number('max_chunk_chars', '分割の目安（文字数）', 20, 500, 1) +
        number('request_timeout_ms', '要求タイムアウト（秒）', 5, 300, 1) +
        '</div><details><summary>音声に合わせた本文表示</summary>' +
        check('text_sync_enabled', '本文表示を同期する') +
        select('text_sync_mode', '表示単位', [['phrase', '短い句'], ['character', '一文字'], ['chunk', '発話ごと']]) +
        number('text_sync_lead_ms', '文字表示の先行時間（ms）', -500, 1000, 25) +
        check('text_sync_reveal_on_click', 'クリック、Enter または Space で全文を表示') + '</details>';
    return '<section class="kr-settings" data-kr-provider="irodori">' + common +
        '<div class="kr-actions"><button class="menu_button" type="button" data-kr-action="test">接続テスト</button>' +
        '<span data-kr-status role="status"></span></div>' + synthesis + '</section>';
}

const custom = ['num_steps', 't_schedule_mode', 'sway_coeff'];

export function paintSettings(document, provider, panel) {
    panel ??= document?.querySelector?.(panelSelector);
    if (!panel) return;
    for (const field of panel.querySelectorAll('[name]')) {
        const { name } = field;
        const value = provider.settings[name];
        if (name === 'api_key') {
            field.placeholder = provider.hasKey ? '設定済み' : '任意';
        } else if (field.type === 'checkbox') field.checked = value;
        else field.value = name === 'request_timeout_ms' ? value / 1000 : value;
        if (custom.includes(name)) field.disabled = provider.settings.latency_preset !== 'custom';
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
        if (!provider || !field.name) return;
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
        if (!provider) return;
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
