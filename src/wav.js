export class TtsError extends Error {}

const invalid = () => new TtsError('空または不正な WAV 音声を受信しました。');
const tagAt = (view, at) => String.fromCharCode(...[0, 1, 2, 3].map(i => view.getUint8(at + i)));

function readWav(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 44) throw invalid();
    const view = new DataView(buffer);
    const uint16 = at => view.getUint16(at, true);
    const uint32 = at => view.getUint32(at, true);
    const end = uint32(4) + 8;
    if (tagAt(view, 0) !== 'RIFF' || tagAt(view, 8) !== 'WAVE' || end !== buffer.byteLength) throw invalid();
    let fmt, data;
    for (let at = 12; at < end;) {
        if (at + 8 > end) throw invalid();
        const id = tagAt(view, at);
        const size = uint32(at + 4);
        const start = at + 8;
        at = start + size + (size % 2);
        if (at > end) throw invalid();
        if (id === 'fmt ' && !fmt) fmt = new Uint8Array(buffer, start, size);
        if (id === 'data' && !data) data = new Uint8Array(buffer, start, size);
    }
    if (!fmt || fmt.length < 16 || !data?.length) throw invalid();
    const at = fmt.byteOffset;
    let format = uint16(at);
    if (format === 0xfffe && fmt.length >= 40 && uint16(at + 16) >= 22) format = uint32(at + 24);
    const channels = uint16(at + 2);
    const rate = uint32(at + 4);
    const block = uint16(at + 12);
    const bits = uint16(at + 14);
    const supported = (format === 1 && [8, 16, 24, 32].includes(bits)) || (format === 3 && [32, 64].includes(bits));
    if (!supported || !channels || !rate || block !== channels * (bits / 8) ||
        uint32(at + 8) !== rate * block || data.length % block) throw invalid();
    return { fmt, data };
}

export function validateWav(buffer) {
    readWav(buffer);
    return buffer;
}

function encode(fmt, parts) {
    const size = parts.reduce((total, data) => total + data.length, 0);
    const dataHeader = 20 + fmt.length + (fmt.length % 2);
    const file = new ArrayBuffer(dataHeader + 8 + size + (size % 2));
    const view = new DataView(file);
    const bytes = new Uint8Array(file);
    const writeTag = (at, tag) => bytes.set(Array.from(tag, char => char.charCodeAt(0)), at);
    writeTag(0, 'RIFF');
    view.setUint32(4, file.byteLength - 8, true);
    writeTag(8, 'WAVE');
    writeTag(12, 'fmt ');
    view.setUint32(16, fmt.length, true);
    bytes.set(fmt, 20);
    writeTag(dataHeader, 'data');
    view.setUint32(dataHeader + 4, size, true);
    let at = dataHeader + 8;
    for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
    }
    return file;
}

export function wavResponse(buffers) {
    let buffer = buffers[0];
    if (!buffers.length) {
        // 20 ms of signed 16-bit mono PCM at 8 kHz.
        const fmt = new Uint8Array([1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0, 2, 0, 16, 0]);
        buffer = encode(fmt, [new Uint8Array(320)]);
    } else if (buffers.length > 1) {
        const waves = buffers.map(readWav);
        const { fmt } = waves[0];
        if (!waves.every(wave => wave.fmt.length === fmt.length && wave.fmt.every((byte, i) => byte === fmt[i]))) {
            throw new TtsError('形式の異なる WAV 音声は連結できません。サンプルレート、チャンネル、ビット深度を確認してください。');
        }
        buffer = encode(fmt, waves.map(wave => wave.data));
    }
    return new Response(buffer, { headers: { 'Content-Type': 'audio/wav' } });
}
