/*
 * 本地离线测试用的云端 SDK 替身（仅在 tests/_harness.html 中加载，不参与正式页面）。
 * 目的：在没有真实登录凭据的无头浏览器里，验证「已登录」之后的前端全链路：
 *   - 读取知识库 / 景区资料
 *   - 检索 → 拒答 / 问候本地应答 / 流式回答渲染
 *   - 写入对话记录、新增/删除资料、保存景区设置
 *   - 模型报错（login_required / quota / empty）与中止（停止生成）分支
 */
(function () {
  var USER = { id: 'mock-user-1', name: '测试游客', email: 'tester@example.com', phone: '', avatarUrl: '', isAnonymous: false, raw: {} };
  var DB_KEY = 'shanyu.mock.db.v1';
  var session = { accessToken: 'mock-token', refreshToken: 'mock-refresh', expiresAt: Date.now() + 3600 * 1000, user: USER };

  function seed() {
    var now = '2026-12-01T02:00:00.000Z';
    return {
      scenic_profile: [
        {
          id: 1, name: '天目湖', tagline: '一湖碧水，万亩竹海', city: '江苏 · 常州 · 溧阳',
          greeting: '你好，我是天目湖的 AI 导游「小溧」。', wake_word: '小溧',
          suggestions: ['天目湖一日游怎么安排最顺？', '南山竹海怎么玩最省力？', '山水园游船和门票怎么买划算？', '带老人小孩玩，哪条路线最轻松？', '御水温泉几点开门，要带什么？', '天目湖砂锅鱼头哪家好吃？'],
          cover_url: 'assets/tianmuhu-cover.webp', updated_by: 'system', updated_at: now
        }
      ],
      kb_documents: (window.__MOCK_SEED && window.__MOCK_SEED.kb || []).map(function (d, i) {
        return {
          id: i + 1, owner_id: 'system', title: d.title, category: d.category, content: d.content,
          source: d.source || '示例知识库', is_demo: true, created_at: now, updated_at: now
        };
      }),
      chat_messages: [],
      _seq: 1000
    };
  }

  function loadDb() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    var db = seed();
    saveDb(db);
    return db;
  }
  function saveDb(db) {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { /* ignore */ }
  }
  function nextId(db, table) {
    db._seq = (db._seq || 1000) + 1;
    var max = 0;
    (db[table] || []).forEach(function (r) { if (+r.id > max) max = +r.id; });
    return Math.max(db._seq, max + 1);
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function run(q) {
    return sleep(q.delay || 90).then(function () {
      var db = loadDb();
      var table = q.table;
      var rows = db[table] || (db[table] = []);
      var match = function (r) {
        return q.filters.every(function (f) {
          var v = r[f[0]];
          if (f[1] === null) return v === null || v === undefined;
          return String(v) === String(f[1]);
        });
      };
      var result;
      if (q.op === 'select') {
        result = rows.filter(match).map(function (r) { return JSON.parse(JSON.stringify(r)); });
        q.orders.forEach(function (o) {
          var key = o[0], dir = o[1];
          result.sort(function (a, b) {
            var av = a[key], bv = b[key];
            if (av === bv) return 0;
            return (av > bv ? 1 : -1) * dir;
          });
        });
        if (q.lim != null) result = result.slice(0, q.lim);
        if (q.single) result = result[0] || null;
      } else if (q.op === 'insert') {
        var inserted = q.rows.map(function (r) {
          var row = JSON.parse(JSON.stringify(r));
          row.id = nextId(db, table);
          if (table === 'kb_documents') {
            if (!row.owner_id) row.owner_id = USER.id;
            if (row.is_demo == null) row.is_demo = false;
          }
          if (table === 'chat_messages') {
            if (!row.owner_id) row.owner_id = USER.id;
            if (!row.created_at) row.created_at = new Date().toISOString();
          }
          if (table === 'kb_documents' && !row.created_at) row.created_at = new Date().toISOString();
          rows.push(row);
          return JSON.parse(JSON.stringify(row));
        });
        result = q.returning ? inserted : null;
      } else if (q.op === 'upsert') {
        var out = [];
        q.rows.forEach(function (r) {
          var row = JSON.parse(JSON.stringify(r));
          if (table === 'scenic_profile') {
            var idx = rows.findIndex(function (x) { return String(x.id) === String(row.id); });
            if (idx >= 0) rows[idx] = row; else rows.push(row);
          } else {
            row.id = nextId(db, table);
            rows.push(row);
          }
          out.push(JSON.parse(JSON.stringify(row)));
        });
        result = q.returning ? out : null;
      } else if (q.op === 'update') {
        var updated = [];
        rows.forEach(function (r) {
          if (match(r)) { Object.assign(r, JSON.parse(JSON.stringify(q.patch))); updated.push(JSON.parse(JSON.stringify(r))); }
        });
        result = q.returning ? updated : null;
      } else if (q.op === 'delete') {
        var removed = [];
        db[table] = rows.filter(function (r) {
          if (match(r)) { removed.push(JSON.parse(JSON.stringify(r))); return false; }
          return true;
        });
        result = q.returning ? removed : null;
      }
      saveDb(db);
      return { data: result, error: null };
    });
  }

  function from(table) {
    var q = { table: table, op: 'select', cols: '*', filters: [], orders: [], lim: null, single: null, rows: null, patch: null, returning: false, delay: 90 };
    var api = {
      select: function (cols) {
        if (q.op !== 'select') { q.returning = true; q.cols = cols || '*'; }
        else q.cols = cols || '*';
        return api;
      },
      eq: function (c, v) { q.filters.push([c, v]); return api; },
      order: function (c, o) { q.orders.push([c, o && o.ascending === false ? -1 : 1]); return api; },
      limit: function (n) { q.lim = n; return api; },
      maybeSingle: function () { q.single = 'maybe'; return api; },
      single: function () { q.single = 'one'; return api; },
      insert: function (rows) { q.op = 'insert'; q.rows = Array.isArray(rows) ? rows : [rows]; return api; },
      upsert: function (row) { q.op = 'upsert'; q.rows = Array.isArray(row) ? row : [row]; return api; },
      update: function (patch) { q.op = 'update'; q.patch = patch; return api; },
      delete: function () { q.op = 'delete'; return api; },
      then: function (res, rej) {
        var p = run(q);
        window.__mock.calls.push({ table: q.table, op: q.op, filters: q.filters, rows: q.rows ? q.rows.length : 0, at: Date.now() });
        return p.then(res, rej);
      }
    };
    return api;
  }

  function llmCreate(opts) {
    window.__mock.llmCalls.push({
      model: opts.model,
      stream: opts.stream,
      temperature: opts.temperature,
      conversationId: opts.conversationId,
      system: (opts.messages[0] && opts.messages[0].role) + ':' + String(opts.messages[0] && opts.messages[0].content || '').slice(0, 60),
      roles: opts.messages.map(function (m) { return m.role; }),
      last: opts.messages[opts.messages.length - 1].content
    });
    var msgs = opts.messages || [];
    var last = String(msgs[msgs.length - 1] && msgs[msgs.length - 1].content || '');
    var signal = opts.signal;

    return (async function* () {
      if (!msgs.length || msgs[0].role !== 'system') {
        var e0 = new Error('messages[0] must be a system message');
        e0.code = 'request_invalid';
        throw e0;
      }
      await sleep(150);
      if (last.indexOf('ERR_LOGIN') >= 0) {
        var e1 = new Error('login required');
        e1.code = 'login_required'; e1.status = 401;
        throw e1;
      }
      if (last.indexOf('ERR_QUOTA') >= 0) {
        var e2 = new Error('quota rate limited');
        e2.code = 'quota_rate_limited'; e2.status = 429;
        throw e2;
      }
      if (last.indexOf('ERR_EMPTY') >= 0) {
        return;
      }
      var slow = last.indexOf('SLOW') >= 0;
      if (last.indexOf('ERR_MID') >= 0) {
        // 先输出一段再报错，验证“保留已生成内容”的分支
        for (var k = 0; k < 4; k++) {
          yield { choices: [{ delta: { content: '天目湖游船' } }] };
          await sleep(60);
        }
        var e3 = new Error('gateway upstream closed');
        e3.code = 'gateway_upstream_error'; e3.status = 502;
        throw e3;
      }
      var answer = slow
        ? '这是一段用于测试停止生成的较长回答。天目湖山水园的游船串联龙兴岛和中国茶岛，可以按时间、码头和预算来挑选。'.repeat(6)
        : '天目湖一日游可以这样安排[资料1]：\n\n- **上午**：到山水园大门，先逛海洋世界再到游船码头坐船去龙兴岛[资料1]\n- **下午**：乘船到中国茶岛，逛茶文化苑、品天目湖白茶[资料2]\n- **傍晚**：出园后沿环湖绿道散步，晚上去桂林村夜市\n\n票价和开放时间请以景区官方当日公示为准。';
      var step = slow ? 6 : 8;
      for (var i = 0; i < answer.length; i += step) {
        if (signal && signal.aborted) {
          var ab = new Error('The operation was aborted.');
          ab.name = 'AbortError';
          throw ab;
        }
        yield { choices: [{ delta: { content: answer.slice(i, i + step) } }] };
        await sleep(slow ? 55 : 45);
      }
      yield { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 50 } };
    })();
  }

  /*
   * 语音识别 / 语音合成替身（仅离屏测试用）：
   * 无头浏览器里没有可用的麦克风与中文语音包，这里用可编程的假识别结果驱动语音唤醒流程：
   *   __mockSpeech.say('小溧')              对当前所有正在监听的识别实例说一句最终结果
   *   __mockSpeech.say('天目湖', {interim:true})  只出中间结果
   *   __mockSpeech.silence()                模拟静音超时（no-speech）
   *   __mockSpeech.dropAll()                模拟常驻识别被浏览器自动断开（验证自动重启）
   */
  var speechRecs = [];
  var speechActive = [];
  function removeActive(rec) { var i = speechActive.indexOf(rec); if (i >= 0) speechActive.splice(i, 1); }

  function MockSpeechRecognition() {
    this.lang = ''; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1;
    this.onstart = null; this.onresult = null; this.onerror = null; this.onend = null;
    this._active = false; this._rows = [];
    speechRecs.push(this);
  }
  MockSpeechRecognition.prototype.start = function () {
    if (this._active) { var e = new Error('recognition has already started'); e.name = 'InvalidStateError'; throw e; }
    var self = this;
    var speech = window.__mockSpeech;
    if (speech && speech.autoFailNext) {
      // 测试用：模拟浏览器拒绝启动（如页面刚打开、还没点按时的 not-allowed）
      var code = speech.autoFailNext === true ? 'not-allowed' : String(speech.autoFailNext);
      speech.autoFailNext = null;
      this._active = true; this._rows = [];
      setTimeout(function () {
        if (!self._active) return;
        self._active = false; removeActive(self);
        if (typeof self.onerror === 'function') self.onerror({ error: code });
        if (typeof self.onend === 'function') self.onend({ type: 'end' });
      }, 25);
      return;
    }
    this._active = true; this._rows = [];
    speechActive.push(this);
    setTimeout(function () { if (self._active && typeof self.onstart === 'function') self.onstart({ type: 'start' }); }, 20);
  };
  MockSpeechRecognition.prototype.stop = function () {
    if (!this._active) return;
    var self = this;
    this._active = false; removeActive(this);
    setTimeout(function () { if (typeof self.onend === 'function') self.onend({ type: 'end' }); }, 30);
  };
  MockSpeechRecognition.prototype.abort = function () {
    if (!this._active) return;
    var self = this;
    this._active = false; removeActive(this);
    setTimeout(function () {
      if (typeof self.onerror === 'function') self.onerror({ error: 'aborted' });
      if (typeof self.onend === 'function') self.onend({ type: 'end' });
    }, 10);
  };
  MockSpeechRecognition.prototype._emit = function () {
    var results = this._rows.map(function (r) {
      var arr = [{ transcript: r.text, confidence: 0.92 }];
      arr.isFinal = !!r.final;
      return arr;
    });
    // 与浏览器一致：resultIndex 指向本次新增/变化的那一条结果
    var from = typeof this._changedIndex === 'number' ? this._changedIndex : 0;
    if (typeof this.onresult === 'function') this.onresult({ resultIndex: from, results: results, type: 'result' });
  };
  MockSpeechRecognition.prototype._say = function (text, opts) {
    opts = opts || {};
    var last = this._rows[this._rows.length - 1];
    if (opts.interim) {
      if (last && !last.final) { last.text = text; this._changedIndex = this._rows.length - 1; }
      else { this._rows.push({ text: text, final: false }); this._changedIndex = this._rows.length - 1; }
      this._emit();
      return;
    }
    if (last && !last.final) { last.text = text; last.final = true; this._changedIndex = this._rows.length - 1; }
    else { this._rows.push({ text: text, final: true }); this._changedIndex = this._rows.length - 1; }
    this._emit();
  };
  function finishRec(rec, withError) {
    if (!rec._active) return;
    rec._active = false; removeActive(rec);
    setTimeout(function () {
      if (withError && typeof rec.onerror === 'function') rec.onerror({ error: withError });
      if (typeof rec.onend === 'function') rec.onend({ type: 'end' });
    }, 10);
  }
  window.__mockSpeech = {
    recs: speechRecs,
    autoFailNext: null,
    active: function () {
      return speechActive.map(function (r) { return { continuous: !!r.continuous, interimResults: !!r.interimResults, lang: r.lang }; });
    },
    say: function (text, opts) {
      opts = opts || {};
      var list = speechActive.slice();
      list.forEach(function (rec) { rec._say(text, opts); });
      if (opts.end !== false) {
        // 单次识别（continuous=false）说完后浏览器会自动结束本次会话；连续识别则继续监听
        setTimeout(function () {
          list.forEach(function (rec) { if (!rec.continuous) finishRec(rec); });
        }, opts.endDelay == null ? 240 : opts.endDelay);
      }
    },
    silence: function () {
      speechActive.slice().forEach(function (rec) { finishRec(rec, 'no-speech'); });
    },
    dropAll: function () {
      speechActive.slice().forEach(function (rec) { finishRec(rec); });
    }
  };
  window.SpeechRecognition = MockSpeechRecognition;
  window.webkitSpeechRecognition = MockSpeechRecognition;

  function MockUtterance(text) {
    this.text = String(text == null ? '' : text);
    this.lang = ''; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1;
    this.onstart = null; this.onend = null; this.onerror = null;
  }
  var synthState = { current: null, startTimer: null, timer: null };
  var mockSynth = {
    speaking: false, paused: false, pending: false,
    getVoices: function () { return [{ name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN', default: true }]; },
    addEventListener: function () {},
    removeEventListener: function () {},
    resume: function () {},
    pause: function () {},
    cancel: function () {
      if (synthState.startTimer) { clearTimeout(synthState.startTimer); synthState.startTimer = null; }
      if (synthState.timer) { clearTimeout(synthState.timer); synthState.timer = null; }
      synthState.current = null;
      mockSynth.speaking = false;
    },
    speak: function (utt) {
      var self = this;
      this.cancel();
      synthState.current = utt;
      var text = String(utt.text || '');
      var dur = Math.max(50, Math.min(text.length * 8, 900));
      synthState.startTimer = setTimeout(function () {
        synthState.startTimer = null;
        if (synthState.current !== utt) return;
        self.speaking = true;
        if (typeof utt.onstart === 'function') utt.onstart({ type: 'start', utterance: utt });
        synthState.timer = setTimeout(function () {
          synthState.timer = null;
          if (synthState.current !== utt) return;
          synthState.current = null;
          self.speaking = false;
          if (typeof utt.onend === 'function') utt.onend({ type: 'end', utterance: utt });
        }, dur);
      }, 2);
    }
  };
  window.SpeechSynthesisUtterance = MockUtterance;
  try {
    Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true, writable: true });
  } catch (err) {
    window.speechSynthesis = mockSynth;
  }

  window.__mock = { calls: [], llmCalls: [] };

  window.WorkBuddyCloud = {
    createWorkBuddyCloud: function (config) {
      window.__mock.config = config;
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: session, error: null }); },
          getUser: function () { return Promise.resolve({ data: USER, error: null }); },
          signOut: function () { session = null; return Promise.resolve({ data: null, error: null }); },
          getAccessToken: function () { return Promise.resolve(session ? session.accessToken : undefined); },
          sendOtp: function () { return Promise.resolve({ data: { verificationId: 'mock-v', isExistingUser: false }, error: null }); },
          verifyOtp: function () { return Promise.resolve({ data: session, error: null }); },
          signInWithOAuth: function () { return Promise.resolve({ data: null, error: { kind: 'unauthenticated', message: 'mock oauth 不可用' } }); },
          handleWorkBuddyCallback: function () { return Promise.resolve({ data: null, error: null }); },
          handleWechatWebCallback: function () { return Promise.resolve({ data: null, error: null }); }
        },
        database: { from: from },
        llm: {
          models: {
            list: function () { return Promise.resolve([{ id: 'mock-auto', enabled: true, disabled: false }]); }
          },
          chat: {
            completions: { create: llmCreate }
          }
        }
      };
    }
  };
})();
