import * as tts from '../../tts/index.js';
import { browserEnvironment } from './src/browser-audio.js';
import { makeHost } from './src/sillytavern.js';
import { installProviders } from './src/providers.js';

let app, environment;

export function onActivate() {
    if (app) return;
    const host = makeHost(window, tts);
    if (!host) return;
    environment = browserEnvironment(window);
    app = installProviders(host, environment);
}

export function onDisable() {
    app?.dispose();
    environment?.dispose();
    app = environment = undefined;
}

// Also initialize on releases that load extension modules without lifecycle hooks.
onActivate();
