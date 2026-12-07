import { connectCapture, rms, stopTracks, waveBase64 } from './audio.js';

export function validBarcode(value) {
  if (!/^(?:\d{8}|\d{12,14})$/u.test(value) || /^0+$/u.test(value)) return null;
  let sum = 0;
  for (let index = value.length - 2, weight = 3; index >= 0; index--, weight = 4 - weight) sum += Number(value[index]) * weight;
  return (10 - sum % 10) % 10 === Number(value.at(-1)) ? value : null;
}

let decoderLoad;
function loadFallbackDecoder() {
  if (globalThis.ZXingBrowser) return Promise.resolve(globalThis.ZXingBrowser);
  decoderLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/demo/vendor/zxing-browser.min.js';
    script.onload = () => {
      if (globalThis.ZXingBrowser) resolve(globalThis.ZXingBrowser);
      else reject(new Error('바코드 읽기 모듈을 불러오지 못했어요.'));
    };
    script.onerror = () => reject(new Error('바코드 읽기 모듈을 불러오지 못했어요.'));
    document.head.append(script);
  }).catch(error => { decoderLoad = undefined; throw error; });
  return decoderLoad;
}
async function nativeDetector() {
  if (!globalThis.BarcodeDetector) return null;
  try {
    const allowed = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'code_128'];
    const supported = (await BarcodeDetector.getSupportedFormats()).filter(format => allowed.includes(format));
    if (supported.includes('ean_13') && supported.includes('ean_8')) return new BarcodeDetector({ formats: supported });
  } catch {}
  return null;
}
function candidateCodes(value) {
  const code = validBarcode(value);
  if (!code) return [];
  // EAN-13 and UPC-A may decode into the same number with one extra leading zero.
  if (code.length === 13 && code.startsWith('0')) return [code, code.slice(1)];
  if (code.length === 12) return [code, '0' + code];
  return [code];
}
function mediaProblem(error, device) {
  if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')
    return '브라우저에서 ' + device + ' 권한을 허용하고 다시 시도해 주세요.';
  if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return '사용 가능한 ' + device + '를 찾지 못했어요.';
  if (error.name === 'NotReadableError') return '다른 앱에서 ' + device + '를 사용 중인지 확인해 주세요.';
  return device + '를 켜지 못했어요. 다시 시도해 주세요.';
}

export function createMedia({ $, api, issue, getStore, getSelection, dialogOpen, scanningAllowed, canListen, cameraMode, barcodeSelected, ask, feedback, labelButton }) {
  const video = $('camera-preview');
  const canvas = document.createElement('canvas');
  const capture = canvas.getContext('2d', { willReadFrequently: true });
  let camera;
  let voice;
  let meterFrame;

  function updateCameraStatus(text, { aim = false, retry = false } = {}) {
    $('camera-status').textContent = text;
    $('aim-guide').hidden = !aim;
    $('retry-camera').hidden = !retry;
  }
  async function lookupBarcode(value, signal) {
    const store = getStore();
    for (const code of candidateCodes(value)) {
      const query = new URLSearchParams({ q: code, limit: '2', store_id: store });
      const data = await api('/v1/products?' + query, { signal });
      if (store !== getStore()) return null;
      const confirmed = (data.items ?? []).filter(item => {
        if (item.barcode === code && item.barcode_observation) return true;
        const match = item.identifier_match;
        const observation = item.official_detail_observation;
        if (match?.value !== code || observation?.sku_code !== code) return false;
        if (match.kind === 'verified_package_barcode')
          return match.physical_barcode_verified === true && observation.package_barcode?.code === code;
        return match.kind === 'official_app_sku' && match.physical_barcode_verified === false;
      });
      if (confirmed.length === 1) return confirmed[0];
      if (confirmed.length > 1) return null;
    }
    return null;
  }
  function barcodeDone() {
    camera?.lookup?.abort();
    updateCameraStatus('');
  }
  function frame() {
    if (!capture || video.readyState < 2 || !video.videoWidth || !video.clientWidth) return false;
    const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
    const width = Math.min(video.videoWidth, video.clientWidth / scale * 0.93);
    const height = Math.min(video.videoHeight, video.clientHeight / scale * 0.60);
    const centerY = (video.clientHeight * 0.42 - video.clientHeight / 2) / scale + video.videoHeight / 2;
    const y = Math.max(0, Math.min(video.videoHeight - height, centerY - height / 2));
    canvas.width = Math.round(Math.min(940, width));
    canvas.height = Math.max(1, Math.round(canvas.width * height / width));
    capture.drawImage(video, (video.videoWidth - width) / 2, y, width, height, 0, 0, canvas.width, canvas.height);
    return true;
  }
  async function readFrame(run) {
    if (!frame()) return null;
    if (run.native) {
      try {
        const detections = await run.native.detect(canvas);
        const codes = [...new Set(detections.filter(value => value.format !== 'upc_e').map(value => validBarcode(value.rawValue)).filter(Boolean))];
        return codes.length === 1 ? codes[0] : null;
      } catch {
        run.native = null;
      }
    }
    if (!run.fallback) {
      const zxing = await loadFallbackDecoder();
      run.fallback = new zxing.BrowserMultiFormatOneDReader();
      if (camera !== run) return null;
    }
    try {
      const result = run.fallback.decodeFromCanvas(canvas);
      return validBarcode(result.getText());
    } catch {
      return null;
    }
  }
  function activeScan(run) {
    return camera === run && !document.hidden && !dialogOpen() && !voice && scanningAllowed();
  }
  function scheduleScan(run, delay = 260) {
    if (camera !== run) return;
    clearTimeout(run.timer);
    run.timer = setTimeout(() => { void scan(run); }, delay);
  }
  async function scan(run) {
    if (!activeScan(run)) {
      scheduleScan(run);
      return;
    }
    let code;
    try {
      code = await readFrame(run);
    } catch {
      if (camera === run) updateCameraStatus('바코드를 읽기 어려워요. 번호를 직접 입력해 주세요.', { retry: true });
      return;
    }
    if (!activeScan(run) || !code || (code === run.lastCode && Date.now() - run.lastAt < 5500)) {
      scheduleScan(run);
      return;
    }
    if (run.previous !== code) {
      run.previous = code;
      scheduleScan(run, 115);
      return;
    }
    run.previous = null;
    run.lastCode = code;
    run.lastAt = Date.now();
    const lookup = new AbortController();
    run.lookup = lookup;
    updateCameraStatus('읽는 중…', { aim: true });
    try {
      const item = await lookupBarcode(code, lookup.signal);
      if (!activeScan(run) || lookup.signal.aborted) return;
      if (!item) {
        updateCameraStatus('일치하는 등록 상품을 찾지 못했어요.', { aim: true });
        return;
      }
      barcodeSelected(item);
      updateCameraStatus('');
    } catch (error) {
      if (camera === run && !lookup.signal.aborted) updateCameraStatus(issue(error), { aim: true, retry: true });
    } finally {
      if (run.lookup === lookup) run.lookup = null;
      scheduleScan(run);
    }
  }
  function stopCamera(updateMode = true) {
    stopVoice();
    const run = camera;
    camera = null;
    if (run) {
      clearTimeout(run.timer);
      run.lookup?.abort();
      stopTracks(run.stream);
    }
    video.pause();
    video.srcObject = null;
    if (updateMode) cameraMode(false);
  }
  async function startCamera() {
    stopCamera(false);
    cameraMode(true);
    updateCameraStatus('카메라 준비 중');
    if (!navigator.mediaDevices?.getUserMedia || !capture) {
      updateCameraStatus('HTTPS 브라우저에서 카메라를 켜거나 번호를 입력해 주세요.', { retry: true });
      return;
    }
    const run = {};
    camera = run;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false,
      });
      if (camera !== run || document.hidden) {
        stopTracks(stream);
        return;
      }
      run.stream = stream;
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
        if (camera !== run) return;
        stopCamera(false);
        updateCameraStatus('카메라 연결이 끊겼어요. 다시 시도해 주세요.', { retry: true });
      }, { once: true });
      video.srcObject = stream;
      await video.play();
      if (camera !== run) return;
      run.native = await nativeDetector();
      if (camera !== run) return;
      updateCameraStatus(getSelection() ? '' : '바코드를 비춰주세요', { aim: !getSelection() });
      scheduleScan(run, 10);
    } catch (error) {
      if (camera !== run) return;
      stopCamera(false);
      updateCameraStatus(mediaProblem(error, '카메라'), { retry: true });
    }
  }
  function rescan() {
    if (!camera?.stream) { void startCamera(); return; }
    camera.lookup?.abort();
    camera.previous = null;
    camera.lastCode = null;
    updateCameraStatus('바코드를 비춰주세요', { aim: true });
    scheduleScan(camera, 60);
  }

  const meter = $('voice-meter').querySelector('canvas');
  const paint = meter.getContext('2d');
  function drawMeter(level = 0) {
    if (!paint) return;
    paint.clearRect(0, 0, meter.width, meter.height);
    paint.fillStyle = '#172d50';
    const gains = [0.34, 0.55, 0.83, 1, 0.7, 0.5, 0.28];
    for (const [index, gain] of gains.entries()) {
      const height = Math.round(2 + 15 * gain * Math.min(1, level * 13));
      paint.fillRect(5 + index * 13, (18 - height) / 2, 5, height);
    }
  }
  function voiceUI(text = '', level = 0) {
    $('voice-state').hidden = !text;
    $('voice-status').textContent = text;
    drawMeter(level);
    const cameraButton = $('camera-mic');
    const composerButton = $('composer-mic');
    for (const [control, isCamera] of [[cameraButton, true], [composerButton, false]]) {
      const active = Boolean(voice && voice.continuous === isCamera);
      const isRecording = active && voice.phase === 'recording';
      const label = active ? isRecording && !isCamera ? '녹음 끝내기' : '음성 중지'
        : isCamera ? '음성 대화 시작' : '음성 질문 시작';
      labelButton(control, active ? 'stop' : 'mic', label);
      control.classList.toggle('voice-active', active);
    }
  }
  function releaseCapture(run) {
    clearTimeout(run.timer);
    run.disconnect?.();
    run.disconnect = null;
    stopTracks(run.stream);
    run.stream = null;
  }
  function stopVoice() {
    const run = voice;
    if (!run) return;
    voice = null;
    releaseCapture(run);
    run.controller.abort();
    if (run.speaker) {
      try { run.speaker.stop(); } catch {}
    }
    if (run.context.state !== 'closed') void run.context.close().catch(() => {});
    cancelAnimationFrame(meterFrame);
    voiceUI();
  }
  function nextListen(run) {
    if (voice !== run) return;
    if (!run.continuous || document.hidden || !canListen()) {
      stopVoice();
      return;
    }
    void startRecording(run);
  }
  async function sayAnswer(run, answer) {
    run.phase = 'speech';
    voiceUI('답변 음성을 준비하고 있어요…');
    const data = await api('/v1/voice/speech', {
      data: { text: answer.slice(0, 4000), requestId: crypto.randomUUID() }, signal: run.controller.signal, audio: true,
    });
    if (voice !== run) return;
    const buffer = await run.context.decodeAudioData(data);
    if (voice !== run) return;
    const analyzer = run.context.createAnalyser();
    const samples = new Float32Array(analyzer.fftSize);
    const speaker = run.context.createBufferSource();
    run.speaker = speaker;
    speaker.buffer = buffer;
    speaker.connect(analyzer).connect(run.context.destination);
    voiceUI('답변을 읽고 있어요');
    const animate = () => {
      if (voice !== run || run.speaker !== speaker) return;
      analyzer.getFloatTimeDomainData(samples);
      drawMeter(rms(samples));
      meterFrame = requestAnimationFrame(animate);
    };
    speaker.onended = () => {
      if (voice !== run) return;
      run.speaker = null;
      speaker.disconnect();
      analyzer.disconnect();
      cancelAnimationFrame(meterFrame);
      nextListen(run);
    };
    speaker.start();
    animate();
  }
  async function finishRecording(run) {
    if (voice !== run || run.phase !== 'recording') return;
    run.phase = 'transcribe';
    releaseCapture(run);
    if (run.frames < run.context.sampleRate * 0.22 || !run.speechDetected) {
      stopVoice();
      feedback('음성이 잘 들리지 않았어요. 마이크를 눌러 다시 말해 주세요.');
      return;
    }
    voiceUI('말씀을 확인하고 있어요…');
    try {
      const selectedProductId = getSelection();
      const result = await api('/v1/voice/transcribe', {
        data: {
          audioBase64: waveBase64(run.chunks, run.context.sampleRate),
          storeId: getStore(),
          requestId: crypto.randomUUID(),
          ...(selectedProductId ? { selectedProductId } : {}),
        },
        signal: run.controller.signal,
      });
      if (voice !== run) return;
      if (!result.text?.trim()) throw new Error('음성을 확인하지 못했어요. 다시 말해 주세요.');
      run.phase = 'answer';
      voiceUI('답변을 확인하고 있어요…');
      const answer = await ask(result.text, run.controller.signal);
      if (voice !== run) return;
      if (!answer) { stopVoice(); return; }
      await sayAnswer(run, answer);
    } catch (error) {
      if (voice !== run) return;
      const playbackFailed = run.phase === 'speech';
      stopVoice();
      feedback(playbackFailed ? '음성 재생이 어려워요. 화면의 답변을 확인해 주세요.' : issue(error));
    }
  }
  function collect(run, samples) {
    if (voice !== run || run.phase !== 'recording') return;
    const level = rms(samples);
    const rate = run.context.sampleRate;
    const loud = level >= 0.012;
    run.speechDetected ||= loud;
    run.chunks.push(samples);
    run.frames += samples.length;
    run.silence = loud ? 0 : run.silence + samples.length;
    drawMeter(level);
    if (run.frames >= rate * 18 || (run.continuous && run.speechDetected && run.frames > rate * 0.5 && run.silence >= rate * 0.85)) {
      void finishRecording(run);
    }
  }
  async function startRecording(run) {
    run.phase = 'starting';
    voiceUI('마이크 준비 중…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      if (voice !== run || document.hidden) { stopTracks(stream); return; }
      run.stream = stream;
      run.chunks = [];
      run.frames = 0;
      run.silence = 0;
      run.speechDetected = false;
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => {
        if (voice !== run || run.stream !== stream) return;
        stopVoice();
        feedback('마이크 연결이 끊겼어요. 다시 눌러 주세요.');
      }, { once: true });
      const disconnect = await connectCapture(run.context, stream, samples => collect(run, samples));
      if (voice !== run) { disconnect(); stopTracks(stream); return; }
      run.disconnect = disconnect;
      run.phase = 'recording';
      voiceUI(run.continuous ? '듣고 있어요' : '녹음 중 · 다시 누르면 전송');
      run.timer = setTimeout(() => { void finishRecording(run); }, 18000);
    } catch (error) {
      if (voice !== run) return;
      stopVoice();
      feedback(mediaProblem(error, '마이크'));
    }
  }
  function toggleVoice(continuous) {
    if (voice) {
      if (!continuous && !voice.continuous && voice.phase === 'recording') void finishRecording(voice);
      else stopVoice();
      return;
    }
    if (continuous && !canListen()) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !navigator.mediaDevices?.getUserMedia) {
      feedback('이 브라우저에서 음성 녹음을 사용할 수 없어요. 글로 질문해 주세요.');
      return;
    }
    feedback('');
    try {
      const context = new Audio();
      const run = { context, continuous, controller: new AbortController() };
      voice = run;
      void context.resume().catch(() => {
        if (voice !== run) return;
        stopVoice();
        feedback('음성 기능을 시작하지 못했어요. 다시 눌러 주세요.');
      });
      void startRecording(run);
    } catch {
      feedback('음성 기능을 시작하지 못했어요. 다시 눌러 주세요.');
    }
  }
  voiceUI();
  return { startCamera, stopCamera, rescan, lookupBarcode, barcodeDone, toggleVoice, stopVoice };
}
