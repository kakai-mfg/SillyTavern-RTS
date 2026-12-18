const hidden = 'kr-sync-hidden';

function* displayUnits(graphemes, mode) {
    if (mode === 'chunk') {
        yield [0, graphemes.length];
        return;
    }
    let start = 0;
    for (let i = 0; i < graphemes.length; i++) {
        if (mode === 'character' || i - start >= 13 || /[、，,。！？!?\s]/u.test(graphemes[i].segment) || i === graphemes.length - 1) {
            yield [start, i + 1];
            start = i + 1;
        }
    }
}

export class TextSync {
    timers = new Set();
    planned = '';
    length = 0;
    closed = false;

    constructor(env, settings, locate) {
        Object.assign(this, { env, settings, locate });
    }

    attach() {
        if (this.closed || this.body || !this.env.document) return;
        this.protect(() => {
            const target = this.locate();
            if (!target?.body?.isConnected) return;
            const document = this.env.document;
            const overlay = document.createElement('div');
            const text = document.createElement('span');
            const cursor = document.createElement('span');
            overlay.className = 'kr-sync';
            cursor.className = 'kr-sync-cursor';
            cursor.setAttribute('aria-hidden', 'true');
            this.prefix = target.prefix ?? '';
            text.textContent = this.prefix + this.planned.slice(0, this.length);
            overlay.append(text, cursor);
            if (this.settings.text_sync_reveal_on_click) {
                overlay.setAttribute('tabindex', '0');
                overlay.setAttribute('role', 'button');
                overlay.setAttribute('title', '音声同期を解除して全文を表示');
                overlay.addEventListener('click', this.reveal);
                overlay.addEventListener('keydown', this.reveal);
            }
            this.body = target.body;
            this.ariaHidden = target.body.getAttribute('aria-hidden');
            this.overlay = overlay;
            this.text = text;
            this.body.after(overlay);
            this.body.classList.add(hidden);
            this.body.setAttribute('aria-hidden', 'true');
            const Observer = document.defaultView?.MutationObserver;
            if (Observer && document.documentElement) {
                this.observer = new Observer(() => {
                    if (!this.body?.isConnected || !this.overlay?.isConnected) this.release();
                });
                this.observer.observe(document.documentElement, { childList: true, subtree: true });
            }
        });
    }

    schedule(input, startsAt, duration) {
        if (this.closed || !input) return;
        this.protect(() => {
            this.attach();
            if (this.closed) return;
            const clock = this.env.clock;
            const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(input)];
            const previous = this.planned.length;
            this.planned += input;
            for (const [start, end] of displayUnits(graphemes, this.settings.text_sync_mode)) {
                const position = previous + (graphemes[end]?.index ?? input.length);
                const delay = startsAt + duration * start / graphemes.length - this.settings.text_sync_lead_ms - clock.now();
                if (delay <= 0) this.show(position);
                else {
                    const timer = clock.setTimeout(() => {
                        this.timers.delete(timer);
                        this.show(position);
                    }, delay);
                    this.timers.add(timer);
                }
            }
        });
    }

    show(position) {
        if (this.closed || position <= this.length) return;
        this.protect(() => {
            this.length = position;
            if (!this.body) this.attach();
            else if (!this.body.isConnected || !this.overlay?.isConnected) this.release();
            else this.text.textContent = this.prefix + this.planned.slice(0, position);
        });
    }

    reveal = event => {
        if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        event.stopPropagation();
        this.release();
    };

    protect(update) {
        try { update(); } catch { this.release(); }
    }

    release() {
        if (this.closed) return;
        this.closed = true;
        for (const timer of this.timers) this.env.clock.clearTimeout(timer);
        this.timers.clear();
        this.observer?.disconnect();
        if (this.body) {
            this.body.classList.remove(hidden);
            if (this.ariaHidden === null) this.body.removeAttribute('aria-hidden');
            else this.body.setAttribute('aria-hidden', this.ariaHidden);
        }
        this.overlay?.removeEventListener('click', this.reveal);
        this.overlay?.removeEventListener('keydown', this.reveal);
        this.overlay?.remove();
        this.body = this.overlay = this.text = null;
        this.planned = '';
    }
}
