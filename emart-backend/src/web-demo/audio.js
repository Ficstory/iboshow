const sampleRate = 16000;

export function waveBase64(chunks, inputRate) {
  const frames = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const input = new Float32Array(frames);
  let offset = 0;
  for (const chunk of chunks) {
    input.set(chunk, offset);
    offset += chunk.length;
  }
  const samples = Math.floor(frames * sampleRate / inputRate);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const bytes = new DataView(buffer);
  for (const [start, word] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    for (let index = 0; index < word.length; index++) bytes.setUint8(start + index, word.charCodeAt(index));
  }
  bytes.setUint32(4, buffer.byteLength - 8, true);
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, sampleRate, true);
  bytes.setUint32(28, sampleRate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  bytes.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index++) {
    const start = Math.floor(index * inputRate / sampleRate);
    const end = Math.min(frames, Math.max(start + 1, Math.floor((index + 1) * inputRate / sampleRate)));
    let sum = 0;
    for (let frame = start; frame < end; frame++) sum += input[frame];
    const value = Math.max(-1, Math.min(1, sum / (end - start)));
    bytes.setInt16(44 + index * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  let binary = '';
  const octets = new Uint8Array(buffer);
  for (let start = 0; start < octets.length; start += 8192) {
    binary += String.fromCharCode(...octets.subarray(start, start + 8192));
  }
  return btoa(binary);
}

export function rms(samples) {
  let squared = 0;
  for (const sample of samples) squared += sample * sample;
  return Math.sqrt(squared / samples.length);
}

export function stopTracks(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export async function connectCapture(context, stream, onSamples) {
  let node;
  if (context.audioWorklet && globalThis.AudioWorkletNode) {
    await context.audioWorklet.addModule('/demo/voice-capture.js');
    node = new AudioWorkletNode(context, 'ibosho-voice-capture', { channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = event => onSamples(event.data);
  } else {
    node = context.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = event => onSamples(new Float32Array(event.inputBuffer.getChannelData(0)));
  }
  const source = context.createMediaStreamSource(stream);
  const mute = context.createGain();
  mute.gain.value = 0;
  source.connect(node).connect(mute).connect(context.destination);
  return () => {
    if (node.port) node.port.close();
    else node.onaudioprocess = null;
    source.disconnect();
    node.disconnect();
    mute.disconnect();
  };
}
