/*
 * 山语 · 语音交互控制器
 * 语音识别：Web Speech API（SpeechRecognition）
 * 语音合成：Web Speech API（speechSynthesis）
 * 不依赖任何第三方服务；浏览器不支持时由界面引导改用文字输入。
 */
(function () {
  'use strict';

  var ERROR_MESSAGES = {
    'not-allowed': '麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试。',
    'service-not-allowed': '当前浏览器未开放语音识别服务，请改用文字输入。',
    'audio-capture': '没有检测到可用的麦克风，请检查设备连接。',
    'network': '语音识别网络异常，请检查网络，或直接输入文字。',
    'language-not-supported': '当前浏览器不支持中文语音识别，请改用文字输入。',
    'no-speech': '没有听清你在说什么，可以再点一次麦克风。'
  };

  function VoiceController(options) {
    options = options || {};
    this.onState = options.onState || function () {};
    this.onToast = options.onToast || function () {};
    this.onInterim = options.onInterim || function () {};
    this.onFinal = options.onFinal || function () {};

    this.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.synth = ('speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined') ? window.speechSynthesis : null;
    this.recognitionSupported = !!this.SpeechRecognition;
    this.synthSupported = !!this.synth;
    this.autoSpeak = true;

    this.listening = false;
    this.speaking = false;
    this.recognition = null;
    this._recogActive = false;
    this._manualStop = false;
    this._discard = false;
    this._finalText = '';
    this._interimText = '';
    this._error = null;

    this.voice = null;
    this._speakToken = 0;
    this._streamToken = 0;
    this._queue = [];
    this._currentUtt = null;
    this._streamBuf = '';
    this._cancelledAt = 0;

    this._initVoices();
  }

  VoiceController.prototype._emit = function () {
    this.onState({
      listening: this.listening,
      speaking: this.speaking,
      synthSupported: this.synthSupported,
      recognitionSupported: this.recognitionSupported
    });
  };

  VoiceController.prototype._setSpeaking = function (value) {
    if (this.speaking === value) return;
    this.speaking = value;
    this._emit();
  };

  /* ---------------- 语音合成 ---------------- */

  VoiceController.prototype._initVoices = function () {
    if (!this.synth) return;
    var self = this;
    var load = function () {
      try {
        self.voice = self._pickVoice(self.synth.getVoices() || []);
      } catch (err) {
        self.voice = null;
      }
    };
    load();
    if (typeof this.synth.addEventListener === 'function') {
      this.synth.addEventListener('voiceschanged', load);
    } else {
      this.synth.onvoiceschanged = load;
    }
  };

  VoiceController.prototype._pickVoice = function (voices) {
    var list = Array.prototype.slice.call(voices || []);
    var zh = list.filter(function (v) {
      return /^zh([-_](CN|Hans|SG))?/i.test(v.lang || '') || /Chinese|中文|普通话|國語|国语/i.test(v.name || '');
    });
    var prefer = ['Xiaoxiao', 'Xiaoyi', 'Huihui', 'YaoYao', 'Tingting', 'Meijia', 'Yunxi', 'Yunjian', 'Google 普通话', 'Microsoft Xiaoxiao'];
    for (var i = 0; i < prefer.length; i++) {
      for (var j = 0; j < zh.length; j++) {
        if ((zh[j].name || '').indexOf(prefer[i]) !== -1) return zh[j];
      }
    }
    for (var k = 0; k < zh.length; k++) {
      if (/^zh[-_]?CN/i.test(zh[k].lang || '')) return zh[k];
    }
    return zh[0] || null;
  };

  VoiceController.prototype._cleanForSpeech = function (text) {
    var s = String(text == null ? '' : text);
    s = s.replace(/\[\s*(?:资料|来源|参考)?\s*\d+\s*\]/g, '');
    s = s.replace(/https?:\/\/\S+/g, '');
    s = s.replace(/[*_`#>]+/g, '');
    s = s.replace(/^\s*[-•·]\s*/gm, '');
    s = s.replace(/^\s*\d+[.、)]\s*/gm, '');
    s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '');
    s = s.replace(/\s*\n+\s*/g, '，');
    s = s.replace(/[ \t\u3000]+/g, ' ');
    s = s.replace(/，{2,}/g, '，');
    s = s.replace(/^[，。；、\s]+|[，\s]+$/g, '');
    return s.trim();
  };

  VoiceController.prototype._splitForSpeech = function (text) {
    var parts = [];
    var s = this._cleanForSpeech(text);
    if (!s) return parts;
    var pieces = s.split(/(?<=[。！？!?；;])/);
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i].trim();
      if (!p) continue;
      while (p.length > 160) {
        var cut = p.lastIndexOf('，', 150);
        if (cut < 60) cut = 150;
        parts.push(p.slice(0, cut + 1));
        p = p.slice(cut + 1).trim();
      }
      if (p) parts.push(p);
    }
    return parts;
  };

  VoiceController.prototype._pump = function (token) {
    if (token !== this._speakToken) return;
    if (this._currentUtt) return;
    var text = this._queue.shift();
    if (!text) {
      this._setSpeaking(false);
      return;
    }
    if (!this.synth) {
      this._queue = [];
      this._setSpeaking(false);
      return;
    }
    var self = this;
    // Chrome / Edge 在 cancel() 之后立刻 speak() 偶尔不会真正开口，稍等一拍再播
    if (this._cancelledAt && Date.now() - this._cancelledAt < 70) {
      window.setTimeout(function () { self._pump(token); }, 80);
      return;
    }
    try {
      if (this.synth.paused) this.synth.resume();
    } catch (err) { /* ignore */ }

    var utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    if (this.voice) utterance.voice = this.voice;
    utterance.rate = 1.04;
    utterance.pitch = 1;
    utterance.volume = 1;

    // 每个句子都有看门狗：部分浏览器（无语音包、后台标签页、长时间朗读）不会触发 onstart / onend，
    // 没有兜底会让界面一直停在“正在为你朗读”。所有回调都核对「是否仍是当前这句」，避免过期回调串台。
    var timer = null;
    var started = false;
    var isCurrent = function () { return token === self._speakToken && self._currentUtt === utterance; };
    var clearTimer = function () { if (timer) { window.clearTimeout(timer); timer = null; } };
    var finish = function () {
      if (!isCurrent()) return;
      clearTimer();
      self._currentUtt = null;
      self._pump(token);
    };
    var armEndGuard = function () {
      clearTimer();
      // 中文语速约每秒 4~5 字，按 0.42 秒/字并留足余量估算最长朗读时间
      var limit = Math.max(9000, text.length * 420 + 5000);
      timer = window.setTimeout(function () {
        if (!isCurrent()) return;
        finish();
      }, limit);
    };

    utterance.onstart = function () {
      if (!isCurrent()) return;
      started = true;
      self._setSpeaking(true);
      armEndGuard();
    };
    utterance.onend = function () {
      if (!isCurrent()) return;
      finish();
    };
    utterance.onerror = function (event) {
      if (!isCurrent()) return;
      var reason = event && event.error;
      if (reason !== 'interrupted' && reason !== 'canceled') {
        // 某些浏览器在没有中文语音包时会报 synthesis-failed，静默降级为文字，不打断对话。
        try { console.warn('[山语] 语音播报失败：' + (reason || 'unknown')); } catch (err) { /* ignore */ }
        if (reason === 'not-allowed') {
          self.onToast('浏览器阻止了语音播报，请点击回答下方的“朗读”按钮重试。', 'info');
          clearTimer();
          self._currentUtt = null;
          self._queue = [];
          self._setSpeaking(false);
          return;
        }
      }
      finish();
    };

    this._currentUtt = utterance;
    // 开始守卫：4 秒内浏览器没有任何“开始朗读”的动静，就认为本环境无法播报，悄悄退回文字模式
    timer = window.setTimeout(function () {
      if (!isCurrent() || started) return;
      clearTimer();
      self._currentUtt = null;
      self._queue = [];
      self._setSpeaking(false);
    }, 4000);
    try {
      this.synth.speak(utterance);
    } catch (err) {
      clearTimer();
      this._currentUtt = null;
      this._queue = [];
      this._setSpeaking(false);
    }
  };

  VoiceController.prototype._enqueue = function (text, token) {
    var parts = this._splitForSpeech(text);
    for (var i = 0; i < parts.length; i++) this._queue.push(parts[i]);
    if (parts.length) this._pump(token);
  };

  /** 停止播报并清空队列 */
  VoiceController.prototype.stopSpeaking = function () {
    this._speakToken++;
    this._streamToken = 0;
    this._queue = [];
    this._currentUtt = null;
    this._streamBuf = '';
    this._cancelledAt = Date.now();
    if (this.synth) {
      try { this.synth.cancel(); } catch (err) { /* ignore */ }
    }
    this._setSpeaking(false);
  };

  /** 整段朗读（用于即时应答或点击“朗读”） */
  VoiceController.prototype.speakText = function (text, force) {
    if (!this.synthSupported) {
      if (force) this.onToast('当前浏览器不支持语音播报，建议使用 Edge 或 Chrome。', 'error');
      return;
    }
    if (!force && !this.autoSpeak) return;
    this.stopSpeaking();
    var token = ++this._speakToken;
    this._streamToken = token;
    this._enqueue(text, token);
  };

  /** 开始一段流式回答的播报准备（不立即发声，等第一句完整的话） */
  VoiceController.prototype.beginAnswerSpeech = function () {
    if (!this.synthSupported || !this.autoSpeak) {
      this._streamToken = 0;
      return;
    }
    this.stopSpeaking();
    var token = ++this._speakToken;
    this._streamToken = token;
    this._streamBuf = '';
    this._queue = [];
  };

  /** 流式追加文本：遇到句末标点就送入朗读队列，让第一句话尽早开口 */
  VoiceController.prototype.feedAnswerSpeech = function (delta) {
    var token = this._streamToken;
    if (!token || token !== this._speakToken) return;
    this._streamBuf += String(delta || '');
    var guard = 0;
    while (guard++ < 30) {
      var match = /[。！？!?；;\n]/.exec(this._streamBuf);
      if (!match) break;
      var cut = match.index + 1;
      var sentence = this._streamBuf.slice(0, cut);
      this._streamBuf = this._streamBuf.slice(cut);
      this._enqueue(sentence, token);
    }
    if (this._streamBuf.length > 190) {
      var comma = this._streamBuf.lastIndexOf('，', 170);
      if (comma > 50) {
        var head = this._streamBuf.slice(0, comma + 1);
        this._streamBuf = this._streamBuf.slice(comma + 1);
        this._enqueue(head, token);
      }
    }
  };

  VoiceController.prototype.endAnswerSpeech = function () {
    var token = this._streamToken;
    if (!token || token !== this._speakToken) return;
    if (this._streamBuf.trim()) this._enqueue(this._streamBuf, token);
    this._streamBuf = '';
    this._streamToken = 0;
    // 若最后一个句子被清理成空（例如只有引用标记），不会触发 onend，需要主动收尾。
    if (!this._currentUtt && !this._queue.length) this._setSpeaking(false);
  };

  /* ---------------- 语音识别 ---------------- */

  VoiceController.prototype.toggleListening = function () {
    if (this.listening) {
      this.stopListening();
    } else {
      this.startListening();
    }
  };

  VoiceController.prototype.startListening = function () {
    if (!this.recognitionSupported) {
      this.onToast('当前浏览器不支持语音识别，请使用最新版 Edge / Chrome，或直接输入文字。', 'error');
      return;
    }
    if (this.listening || this._recogActive) return;

    if (this.speaking) this.stopSpeaking();

    var self = this;
    var Recognition = this.SpeechRecognition;
    var rec;
    try {
      rec = new Recognition();
    } catch (err) {
      this.onToast('语音识别初始化失败，请刷新页面或改用文字输入。', 'error');
      return;
    }

    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    this.recognition = rec;
    this._manualStop = false;
    this._discard = false;
    this._finalText = '';
    this._interimText = '';
    this._error = null;

    rec.onstart = function () {
      if (self.recognition !== rec) return;
      self.listening = true;
      self._emit();
    };

    rec.onresult = function (event) {
      if (self.recognition !== rec) return;
      var finalText = '';
      var interimText = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var result = event.results[i];
        var transcript = (result[0] && result[0].transcript) ? result[0].transcript : '';
        if (result.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      if (finalText) self._finalText += finalText;
      self._interimText = interimText;
      var shown = (self._finalText + interimText).trim();
      self.onInterim(shown, !interimText && !!self._finalText);
    };

    rec.onerror = function (event) {
      if (self.recognition !== rec) return;
      var code = event && event.error ? event.error : 'unknown';
      self._error = code;
      if (code === 'aborted') return;
      var message = ERROR_MESSAGES[code] || '语音识别出了点问题，请再试一次，或直接输入文字。';
      self.onToast(message, code === 'no-speech' ? 'info' : 'error');
    };

    rec.onend = function () {
      if (self.recognition !== rec) return;
      var text = (self._finalText || self._interimText || '').trim();
      var error = self._error;
      var discard = self._discard;
      var manual = self._manualStop;

      self.listening = false;
      self._recogActive = false;
      self.recognition = null;
      self._discard = false;
      self._manualStop = false;
      self._error = null;
      self._finalText = '';
      self._interimText = '';
      self._emit();

      if (discard) return;
      if (text && (!error || error === 'aborted' || error === 'no-speech')) {
        self.onFinal(text);
        return;
      }
      if (!error && !manual) {
        self.onToast('没有听清你在说什么，可以再点一次麦克风。', 'info');
      }
    };

    this._recogActive = true;
    try {
      rec.start();
    } catch (err) {
      this._recogActive = false;
      this.recognition = null;
      this.onToast('无法启动语音识别，请稍后重试或直接输入文字。', 'error');
    }
  };

  /** 手动停止：保留已经识别的文字并提交 */
  VoiceController.prototype.stopListening = function () {
    if (!this.recognition) {
      this.listening = false;
      this._emit();
      return;
    }
    this._manualStop = true;
    try {
      this.recognition.stop();
    } catch (err) {
      try { this.recognition.abort(); } catch (err2) { /* ignore */ }
    }
  };

  /** 取消并丢弃识别结果（切换会话、退出登录、发送消息时调用） */
  VoiceController.prototype.cancelListening = function () {
    if (!this.recognition) return;
    this._discard = true;
    this._recogActive = false;
    try { this.recognition.abort(); } catch (err) { /* ignore */ }
    this.recognition = null;
    this.listening = false;
    this._emit();
  };

  /** 一次性彻底停止语音（切换会话、退出登录等场景） */
  VoiceController.prototype.cancelAll = function () {
    this.cancelListening();
    this.stopSpeaking();
  };

  /* ======================================================================
   * 语音唤醒：常驻监听（continuous + 自动重启）
   * 只负责“把听到的话持续交给上层”，是否唤醒、何时算说完由 app.js 的 ScenicWake 状态机决定。
   * ====================================================================== */

  function WakeListener(options) {
    options = options || {};
    this.onStatus = options.onStatus || function () {};
    this.onResult = options.onResult || function () {};
    this.onError = options.onError || function () {};

    this.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.supported = !!this.SpeechRecognition;
    this.running = false;
    this.listening = false;
    this.recognition = null;
    this.finalText = '';
    this.interimText = '';
    this._finalCount = 0;
    this._fails = 0;
    this._restartTimer = null;
  }

  WakeListener.prototype.start = function () {
    if (!this.supported || this.running) return;
    this.running = true;
    this._fails = 0;
    this._launch();
  };

  WakeListener.prototype._launch = function () {
    if (!this.running) return;
    var self = this;
    var rec;
    try {
      rec = new this.SpeechRecognition();
    } catch (err) {
      this._scheduleRestart(800);
      return;
    }
    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    this.recognition = rec;
    this.finalText = '';
    this.interimText = '';
    this._finalCount = 0;

    rec.onstart = function () {
      if (self.recognition !== rec) return;
      self.listening = true;
      self._fails = 0;
      self.onStatus('listening');
    };

    rec.onresult = function (event) {
      if (self.recognition !== rec) return;
      var finals = '';
      var interims = '';
      var finalCount = 0;
      // 本次新增/变化的那一句（从 resultIndex 起）：唤醒判断只看“当前这一句”，
      // 否则常驻监听里更早说过的话会一直拼在前面，导致后面单独叫“小溧”被当成句中出现而不唤醒。
      var latest = '';
      var results = (event && event.results) || [];
      var from = (event && typeof event.resultIndex === 'number') ? event.resultIndex : 0;
      for (var i = 0; i < results.length; i++) {
        var result = results[i];
        var transcript = (result && result[0] && result[0].transcript) ? result[0].transcript : '';
        if (i >= from) latest += transcript;
        if (result && result.isFinal) { finals += transcript; finalCount++; }
        else interims += transcript;
      }
      var finalChanged = finalCount > self._finalCount;
      self._finalCount = finalCount;
      self.finalText = finals;
      self.interimText = interims;
      self.onResult({
        finalText: finals,
        interimText: interims,
        combined: latest.trim(),
        finalChanged: finalChanged
      });
    };

    rec.onerror = function (event) {
      if (self.recognition !== rec) return;
      var code = (event && event.error) ? event.error : 'unknown';
      if (code === 'aborted') return;
      if (code === 'no-speech') return; // 静音超时属于正常现象，onend 后自动重启
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture' || code === 'language-not-supported') {
        self._hardStop(code);
        return;
      }
      // network 等软错误：累计失败次数，按退避重启
      self._fails++;
      if (self._fails >= 6) { self._hardStop('unstable'); return; }
      self.onError(code, self._fails);
    };

    rec.onend = function () {
      if (self.recognition !== rec) return;
      self.recognition = null;
      self.listening = false;
      self.finalText = '';
      self.interimText = '';
      self._finalCount = 0;
      if (!self.running) return;
      self.onStatus('restarting');
      // 浏览器常驻识别每隔几十秒会自动结束一次，这里静默续上；连续失败时逐步拉长间隔
      var delay = self._fails > 1 ? Math.min(1000 * Math.pow(2, self._fails - 1), 12000) : 260;
      self._scheduleRestart(delay);
    };

    try {
      rec.start();
    } catch (err) {
      this.recognition = null;
      this.listening = false;
      if (this.running) this._scheduleRestart(700);
    }
  };

  WakeListener.prototype._scheduleRestart = function (delay) {
    if (!this.running) return;
    var self = this;
    if (this._restartTimer) window.clearTimeout(this._restartTimer);
    this._restartTimer = window.setTimeout(function () {
      self._restartTimer = null;
      if (self.running && !self.recognition) self._launch();
    }, delay);
  };

  WakeListener.prototype._hardStop = function (code) {
    var wasRunning = this.running;
    this.running = false;
    if (this._restartTimer) { window.clearTimeout(this._restartTimer); this._restartTimer = null; }
    var rec = this.recognition;
    this.recognition = null;
    this.listening = false;
    this.finalText = '';
    this.interimText = '';
    this._finalCount = 0;
    if (rec) { try { rec.abort(); } catch (err) { /* ignore */ } }
    this.onStatus('idle');
    if (wasRunning) this.onError(code, this._fails);
  };

  WakeListener.prototype.stop = function () {
    this.running = false;
    if (this._restartTimer) { window.clearTimeout(this._restartTimer); this._restartTimer = null; }
    var rec = this.recognition;
    this.recognition = null;
    this.listening = false;
    this.finalText = '';
    this.interimText = '';
    this._finalCount = 0;
    if (rec) { try { rec.abort(); } catch (err) { /* ignore */ } }
    this.onStatus('idle');
  };

  /* ======================================================================
   * 提示音（WebAudio 合成，不依赖音频文件）
   * ====================================================================== */

  var audioCtx = null;
  function getAudioCtx() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try { audioCtx.resume(); } catch (err) { /* ignore */ }
      }
      return audioCtx;
    } catch (err) {
      return null;
    }
  }

  function playTone(ctx, freq, startAt, duration, volume) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + duration + 0.03);
  }

  /** kind: 'wake' 唤醒应答（上行二音）| 'off' 关闭（下行二音）| 其他：轻点提示 */
  function playChime(kind) {
    var ctx = getAudioCtx();
    if (!ctx) return;
    try {
      var t = ctx.currentTime + 0.02;
      if (kind === 'wake') {
        playTone(ctx, 880, t, 0.14, 0.10);
        playTone(ctx, 1318.5, t + 0.11, 0.24, 0.09);
      } else if (kind === 'off') {
        playTone(ctx, 660, t, 0.12, 0.07);
        playTone(ctx, 440, t + 0.1, 0.16, 0.06);
      } else {
        playTone(ctx, 988, t, 0.1, 0.08);
      }
    } catch (err) { /* 提示音失败不影响功能 */ }
  }

  window.ScenicVoice = { VoiceController: VoiceController, WakeListener: WakeListener, playChime: playChime };
})();
