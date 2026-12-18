const limit = 3800;
const startTag = '<!--tts-emotion';
const endTag = '-->';
const maxTag = 512;

const captions = {
    calm: ['静かに、力を少し抜いて。', '落ち着いた声で、間をゆったり取って。', '深く穏やかに、一語ずつ静けさを保って。'],
    happy: ['声にほのかな笑みを添えて。', '明るく弾む声で、うれしさを表して。', '満面の笑みが伝わるほど朗らかに。'],
    excited: ['期待がにじむように少し弾ませて。', '勢いをつけ、語尾まで生き生きと。', '待ちきれない高揚を、速く弾む声に乗せて。'],
    sad: ['声を少し曇らせて。', '沈んだ調子で、息をそっと抜いて。', '深い悲しみをこらえるように、声を細く。'],
    angry: ['少し硬く、言葉を区切って。', '低く鋭い響きで、不満をにじませて。', '強い怒りを押し出し、語の頭を鋭く。'],
    fearful: ['声にかすかなためらいを混ぜて。', '緊張した息づかいで、おそるおそる。', '震えるほどの恐れを、短い息で表して。'],
    surprised: ['最初の音を少し持ち上げて。', 'はっとした声で、抑揚を大きく。', '思わず息をのむような、急な声の跳ね上がりで。'],
    shy: ['照れをにじませ、声を少し控えて。', '恥ずかしそうに、小さな間を置いて。', '顔を伏せるように、ためらいがちな小声で。'],
    tender: ['柔らかく、語尾をそっと丸めて。', '相手をいたわるように、温かい声で。', '包み込むような優しさを、一言ずつ丁寧に。'],
};

function emotionCaption(attributes) {
    const values = Object.create(null);
    for (const [, key, quoted] of attributes.matchAll(/\s+([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
        values[key] = quoted.slice(1, -1);
    }
    const name = values.name?.toLowerCase();
    if (!Object.hasOwn(captions, name)) return '';
    const parsed = values.intensity?.trim() ? Number(values.intensity) : NaN;
    const intensity = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0.5;
    return captions[name][intensity < 0.34 ? 0 : intensity < 0.67 ? 1 : 2];
}

function suffixLength(text, marker) {
    for (let len = Math.min(text.length, marker.length - 1); len > 0; len--) {
        if (text.endsWith(marker.slice(0, len))) return len;
    }
    return 0;
}

// A partial opener is also ordinary text if input ends before it can be recognized.
class EmotionScanner {
    buffer = '';
    inside = false;
    oversized = false;

    constructor(text, boundary) {
        this.text = text;
        this.boundary = boundary;
    }

    feed(input, final = false) {
        this.buffer += input;
        while (this.buffer.length) {
            if (!this.inside) {
                const index = this.buffer.indexOf(startTag);
                if (index === -1) {
                    const keep = final ? 0 : suffixLength(this.buffer, startTag);
                    const end = this.buffer.length - keep;
                    this.text(this.buffer.slice(0, end));
                    this.buffer = this.buffer.slice(end);
                    return;
                }
                this.text(this.buffer.slice(0, index));
                this.buffer = this.buffer.slice(index + startTag.length);
                this.inside = true;
            }
            const index = this.buffer.indexOf(endTag);
            if (index === -1) {
                this.oversized ||= startTag.length + this.buffer.length > maxTag;
                if (this.oversized) this.buffer = this.buffer.slice(this.buffer.length - suffixLength(this.buffer, endTag));
                if (final) this.buffer = '';
                return;
            }
            const length = startTag.length + index + endTag.length;
            this.boundary(this.oversized || length > maxTag ? '' : emotionCaption(this.buffer.slice(0, index)));
            this.buffer = this.buffer.slice(index + endTag.length);
            this.inside = false;
            this.oversized = false;
        }
    }
}

function safeCut(text, at, mayContinue = false) {
    const high = text.charCodeAt(at - 1), low = text.charCodeAt(at);
    const highSurrogate = high >= 0xd800 && high <= 0xdbff;
    const lowSurrogate = low >= 0xdc00 && low <= 0xdfff;
    return highSurrogate && (lowSurrogate || (mayContinue && at === text.length)) ? at - 1 : at;
}

const terminal = /[。！？!?\r\n]/;
const following = /[。！？!?．.…」』）】)\]"'〉》〕”’\s]/;
const comma = /[、,，]/;
const ascii = /[A-Za-z0-9]/;

function isTerminal(text, i) {
    const char = text[i];
    return terminal.test(char) || (char === '.' && !(ascii.test(text[i - 1] ?? '') && ascii.test(text[i + 1] ?? '')));
}

function* boundaries(text, commaMin) {
    for (let i = 0; i < text.length; i++) {
        const sentence = isTerminal(text, i);
        if (!sentence && !(i >= commaMin && comma.test(text[i]))) continue;
        while (i + 1 < text.length && following.test(text[i + 1])) i++;
        yield i + 1;
    }
}

function* fullChunks(text) {
    while (text.length > limit) {
        let point;
        for (const end of boundaries(text.slice(0, limit + 1), 0)) {
            if (end > limit) break;
            point = end;
        }
        const at = point ?? safeCut(text, limit);
        yield text.slice(0, at);
        text = text.slice(at);
    }
    if (text.length) yield text;
}

export class SpeechText {
    pending = '';
    dynamic = '';

    constructor(settings, realtime, emit) {
        this.settings = settings;
        this.realtime = realtime;
        this.emit = emit;
        if (settings.dynamic_emotion_enabled) {
            this.scanner = new EmotionScanner(text => { this.pending += text; }, caption => {
                this.drain(true);
                this.dynamic = caption;
            });
        }
    }

    accept(delta) {
        if (this.scanner) this.scanner.feed(delta);
        else this.pending += delta;
        if (this.realtime) this.drain(false);
    }

    end() {
        this.scanner?.feed('', true);
        this.drain(true);
    }

    drain(final) {
        if (this.realtime) {
            const { comma_split_min_chars: min, max_chunk_chars: max } = this.settings;
            while (this.pending.length) {
                const point = boundaries(this.pending, min || Infinity).next().value;
                if (point === this.pending.length && !final) break;
                const at = point ?? (this.pending.length >= max ? safeCut(this.pending, max, !final) : 0);
                if (!at) break;
                this.output(this.pending.slice(0, at));
                this.pending = this.pending.slice(at);
            }
        }
        if (final) {
            this.output(this.pending);
            this.pending = '';
        }
    }

    output(text) {
        const caption = [this.settings.caption, this.dynamic].filter(Boolean).join('\n');
        for (const input of fullChunks(text)) {
            if (input.trim()) this.emit({ input, caption });
        }
    }
}
