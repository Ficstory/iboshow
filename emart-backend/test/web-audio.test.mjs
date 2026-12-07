import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveBase64, stopTracks } from '../src/web-demo/audio.js';

test('browser 48kHz microphone audio satisfies the existing 16kHz mono PCM16 server contract', () => {
  const input = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(2 * Math.PI * 440 * i / 48000) * 0.5);
  const encoded = waveBase64([input.subarray(0, 2048), input.subarray(2048)], 48000);
  const wav = Buffer.from(encoded, 'base64');
  assert.equal(wav.length, 32044);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(28), 32000);
  assert.equal(wav.readUInt16LE(32), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  let crossings = 0;
  for (let offset = 46; offset < wav.length; offset += 2) if (wav.readInt16LE(offset - 2) < 0 && wav.readInt16LE(offset) >= 0) crossings++;
  assert.ok(Math.abs(crossings - 440) <= 1, 'speech pitch must survive resampling');
});
test('browser audio clamps loud samples without signed integer overflow', () => {
  const wav = Buffer.from(waveBase64([Float32Array.of(-2, -1, 0, 1, 2)], 16000), 'base64');
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => wav.readInt16LE(44 + i * 2)), [-32768, -32768, 0, 32767, 32767]);
});
test('cleanup releases every media track, including multiple video/audio tracks', () => {
  let closed = 0;
  stopTracks({ getTracks: () => [{ stop() { closed++; } }, { stop() { closed++; } }] });
  stopTracks(null);
  assert.equal(closed, 2);
});
