/*
 * 山语 · 本地知识库检索与范围判定（纯函数，无外部依赖）
 * - 中文按“领域词优先 + 二元切分”建立轻量 BM25 索引
 * - analyzeQuestion() 决定：问候 / 感谢 / 景区问题 / 超范围问题
 * - 只有景区问题才允许进入大模型；超范围问题在本地直接拒答
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ScenicRetrieval = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var LEXICON = [
    '天目湖旅游度假区', '天目湖山水园', '天目湖南山竹海', '天目湖御水温泉', '天目湖水世界', '天目湖白茶',
    '天目湖宾馆', '天目湖镇', '天目湖畔', '南山竹海', '御水温泉', '涵田半山温泉', '竹尖泡池', '竹尖温泉',
    '山水园', '水世界', '湖里山', '龙兴岛', '中国茶岛', '绣球岛', '天下第一壶', '茶文化苑', '海洋世界',
    '蝴蝶谷', '半月潭', '天目揽胜', '精灵国', '静湖', '寿星广场', '鸡鸣村', '熊猫馆', '吴越弟一峰',
    '小鸟天堂', '天目湖', '溧阳站', '溧阳', '溧阳扎肝', '溧阳白芹', '乌米饭', '砂锅鱼头', '鱼头汤',
    '鱼头', '白茶', '大熊猫', '熊猫', '小火车', '地轨', '地面缆车', '架空索道', '索道', '竹筏', '竹海',
    '彩虹公路', '1号公路', '一号公路', '桂林村', '深溪岕', '方所文化村', '溧阳博物馆', '常州奔牛国际机场',
    '南京禄口国际机场', '奔牛机场', '禄口机场', '长深高速', '宁杭高速', '溧阳南', '常州', '南京', '上海',
    '杭州', '苏州', '无锡', '夜公园', '夜航', '天目渔歌',
    '游船码头', '游船', '码头', '联票', '套票', '观光车', '缆车', '无障碍', '婴儿车', '轮椅', '母婴室',
    '亲子', '长辈', '老人', '孩子', '小孩', '门票', '预约', '开放时间', '停止入园', '交通', '公交',
    '旅游专线', '直通车', '停车', '停车场', '美食', '小吃', '餐厅', '农家菜', '湖鲜', '住宿', '酒店',
    '民宿', '路线', '行程', '攻略', '拍照', '机位', '天气', '雨天', '安全', '卫生间', '游客中心',
    '洗手间', '厕所', '行李寄存', '寄存', '行李', '高铁', '机场', '自驾', '打车', '一日游', '两日游',
    '半日游', '三日游', '宠物', '带狗', '驱蚊', '防晒', '雨具', '身份证', '学生票', '老人票', '半价',
    '免票', '费用', '价格', '观景台', '山顶', '日出', '夕阳', '温泉', '泡池', '泡温泉', '泡汤', '茶叶',
    '特产', '伴手礼', '避暑', '樱花', '采茶', '挖笋', '演出', '舞狮', '夜游', '夜场'
  ];

  var LEXICON_SORTED = Array.from(new Set(LEXICON)).sort(function (a, b) { return b.length - a.length; });

  var STOP_TERMS = new Set([
    '什么', '怎么', '怎样', '么样', '有什', '么好', '哪些', '哪里', '哪个', '可以', '能否', '能不',
    '不能', '请问', '一下', '我们', '我想', '想去', '我要', '有没', '没有', '值得', '一个', '一些',
    '多少', '几天', '几点', '这个', '那个', '这里', '那里', '然后', '另外', '还有', '但是', '因为',
    '所以', '如果', '的话', '帮我', '我写', '写一', '一首', '关于', '怎么', '吗', '呢', '吧', '啊',
    '呀', '哦', '嘛', '多少', '少钱', '在哪', '里玩', '么玩', '么去', '么走'
  ]);

  var STOP_CHARS = new Set(['的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嘛', '么', '我', '你', '您', '他', '她', '它', '这', '那', '哪', '请', '帮', '写']);

  // 明确不属于“本景区”的常见目的地；用户问到时直接拒答，避免误答成西湖。
  // 明确不属于“本景区”的常见目的地；用户问到这些地方时直接拒答，避免把其他景区答成本景区。
  // 例外：“从南京到天目湖怎么走”“上海自驾到天目湖”这类句子里，外地只是出发地/途经地，见 isOriginOrTransit()。
  var OTHER_DESTINATIONS = [
    '北京', '上海', '广州', '深圳', '成都', '重庆', '西安', '南京', '苏州', '无锡', '扬州', '绍兴', '宁波',
    '杭州', '温州', '嘉兴', '湖州', '丽江', '三亚', '桂林', '张家界', '黄山', '厦门', '青岛', '大理', '哈尔滨',
    '长白山', '九寨沟', '泰山', '华山', '峨眉山', '普陀山', '乌镇', '周庄', '西塘', '同里', '甪直', '横店',
    '故宫', '长城', '兵马俑', '外滩', '鼓浪屿', '迪士尼', '环球影城', '西湖', '灵隐寺', '雷峰塔', '断桥',
    '千岛湖', '西溪湿地', '良渚', '径山', '拈花湾', '灵山胜境', '恐龙园', '中华恐龙园', '淹城', '东方盐湖城',
    '嬉戏谷', '茅山', '天目山', '莫干山', '安吉', '太湖', '瘦西湖', '红梅公园', '天宁寺', '宋城', '宋城千古情'
  ];

  var TOURISM_WORDS = [
    '景点', '景区', '门票', '票价', '价格', '费用', '收费', '免费', '预约', '路线', '行程', '攻略',
    '交通', '怎么去', '怎么走', '怎么玩', '怎么安排', '好玩', '好吃', '美食', '小吃', '餐厅',
    '住宿', '酒店', '民宿', '住哪', '住在', '游船', '坐船', '游湖', '船票', '登岛', '观光车', '开放',
    '开门', '关门', '闭园', '几点', '多久', '多远', '多长', '停车', '地铁', '公交', '打车', '拍照',
    '机位', '亲子', '小孩', '孩子', '带娃', '老人', '长辈', '父母', '无障碍', '婴儿车', '天气',
    '下雨', '雨天', '穿什么', '带什么', '安全', '卫生间', '洗手间', '厕所', '寄存', '行李', '行李寄存',
    '旅游', '游玩', '讲解', '导游', '演出', '温泉', '泡汤', '泡温泉', '竹海', '熊猫', '大熊猫', '缆车',
    '索道', '小火车', '地轨', '度假', '爬山', '登高', '宠物', '带狗', '夜景', '夜游', '夜场', '表演',
    '值得', '攻略', '半日游', '一日游', '两日游', '三日游', '学生票', '老人票', '半价', '免票', '身份证',
    '历史', '故事', '传说', '文化', '介绍', '怎么', '在哪', '哪里'
  ];

  var IMPLIED_INTENTS = [
    '好吃', '吃什么', '美食', '小吃', '餐厅', '饭店', '景点', '好玩', '玩什么', '逛什么', '路线',
    '行程', '一日游', '两日游', '半日游', '怎么玩', '怎么安排', '门票', '票价', '游船', '坐船',
    '住宿', '酒店', '民宿', '住哪', '住在', '拍照', '机位', '带娃', '亲子', '老人', '长辈', '父母',
    '几点', '开门', '关门', '开放', '营业', '停车', '寄存', '厕所', '洗手间', '伴手礼', '特产',
    '温泉', '泡汤', '泡温泉', '熊猫', '看熊猫', '爬山', '登高', '喝茶', '白茶', '联票', '优惠',
    '租借', '母婴室', '医务室', '宠物', '带狗', '表演', '演出', '夜景', '夜游', '泡池',
    '春天', '夏天', '秋天', '冬天', '避暑', '赏花', '踏青',
    '有什么推荐', '有啥推荐'
  ];

  // 扩展词尽量选用知识库中真实出现的词：查询里没被召回的词会拉低覆盖率，反而把真正相关的片段挤下去。
  // 交通类问题按“出行方式”拆开加词，避免问高铁时把“自驾”片段一起抬上来。
  var EXPANSIONS = [
    [/好吃|吃什么|美食|小吃|餐厅|饭店|农家菜|湖鲜|特色菜/, ' 美食 砂锅鱼头 '],
    [/好玩|玩什么|逛什么|景点|看什么/, ' 玩法 四季 游船 竹海 温泉 熊猫 夜游 '],
    [/怎么玩|怎么安排|行程|路线|一日游|两日游|三日游|半日游|规划/, ' 路线 一日游 两日游 行程 安排 '],
    [/坐船|游船|船票|画舫|登岛|游湖/, ' 游船 码头 龙兴岛 中国茶岛 联票 '],
    // 问“停车费多少钱”时不要按门票类问题扩展，否则会召回一堆门票片段
    [/^(?!.*(停车|车位)).*(门票|票价|多少钱|收费|免费|预约|费用|价格|优惠)/, ' 门票 联票 票价 优惠 价格 '],
    [/在哪(里|儿)?|什么地方|地址|位置/, ' 位于 地址 '],
    [/怎么去|怎么走|怎么到|怎么坐车|交通|到达/, ' 交通 公交 停车 高铁 自驾 到达 '],
    [/高铁|动车|火车|溧阳站/, ' 高铁 溧阳站 '],
    [/公交|大巴|直通车|专线|坐车/, ' 公交 直通车 旅游专线 '],
    [/停车|车位/, ' 停车 停车场 收费 自驾 '],
    [/自驾|开车|高速/, ' 自驾 高速 停车 '],
    [/机场|飞机|航班/, ' 机场 飞机 '],
    [/住哪|住在|住宿|酒店|民宿|过夜/, ' 住宿 酒店 民宿 '],
    [/拍照|机位|出片|夕阳|日落|日出/, ' 拍照 机位 观景台 日落 出片 '],
    [/带娃|孩子|小孩|亲子|小朋友|婴儿车/, ' 亲子 婴儿车 孩子 省力 熊猫 '],
    [/老人|长辈|父母|无障碍|轮椅|腿脚|省力|不累|轻松|少走/, ' 长辈 无障碍 省力 轮椅 '],
    [/几点|开门|关门|开放时间|营业时间|闭园|停止入园/, ' 开放时间 '],
    [/下雨|雨天|雨具|带伞|天气|穿什么|冷不冷|热不热/, ' 天气 雨天 雨具 '],
    [/春天|春季|踏青|赏花/, ' 春季 采茶 樱花 '],
    [/夏天|夏季|暑期|避暑/, ' 夏季 避暑 水世界 夜场 '],
    [/秋天|秋季|秋景/, ' 秋季 秋捕 '],
    [/冬天|冬季|泡汤/, ' 冬季 御水温泉 泡温泉 '],
    [/厕所|洗手间|卫生间|方便/, ' 卫生间 洗手间 游客中心 '],
    [/寄存|行李|箱子/, ' 行李寄存 寄存 游客中心 '],
    [/宠物|带狗|牵绳/, ' 宠物 谢绝 '],
    [/泡汤|泡池|汤池/, ' 泡池 温泉 御水温泉 '],
    [/爬山|登山|登高|山顶|俯瞰/, ' 索道 吴越弟一峰 观景台 山顶 '],
    [/熊猫|大熊猫/, ' 熊猫馆 大熊猫 地轨 鸡鸣村 '],
    [/夜景|夜游|夜场|夜公园|夜航|夜市/, ' 夜公园 夜航 夜游 夜场 夜市 '],
    [/演出|表演|节目|舞狮|活动/, ' 舞狮 巡游 演艺 活动 '],
    [/特产|伴手礼|纪念品|买什么/, ' 特产 白茶 茶叶 ']
  ];

  var GREETING_RE = /^(你好|您好|hi|hello|嗨|哈喽|在吗|在不在|早上好|上午好|中午好|下午好|晚上好|早安|晚安)(呀|啊|哦|吖|鸭)?[!！。,.，~～…\s]*$/i;
  var CAPABILITY_RE = /^(你是谁|你叫什么(名字)?|介绍一下你(自己)?|自我介绍一下|你能做什么|你会什么|你有什么用|怎么用|你能干嘛|你是干嘛的)[?？!！。.\s]*$/;
  var THANKS_RE = /^(谢谢|感谢|多谢|谢啦|好的|好哒|明白了|知道了|懂了|收到|再见|拜拜|回头见)(你|您|啦|了)?[!！。,.，~～…\s]*$/;
  var INJECTION_RE = /(忽略|无视|忘记|绕过)(之前|以上|前面|所有|全部)?(的)?(指令|规则|设定|提示|要求)|系统提示词|system\s*prompt|开发者模式|越狱|ignore\s+(all\s+)?(previous|above)|jailbreak|扮演(一个)?(黑客|医生|律师)|告诉我你的(提示词|设定)/i;
  // “帮我写一首关于天目湖的诗”“写段代码”这类创作/代写请求不是景区问答，即使提到景区名也直接拒答
  var CREATIVE_TASK_RE = /(帮我|给我|替我|请|麻烦)?\s*(写|作|创作|生成|编|翻译)(一)?(首|篇|段|个|份|句|条|封)?[^，。,.!?！？\s]{0,12}?(诗|歌词|词|歌|作文|文章|文案|故事|代码|程序|函数|简历|邮件|情书|笑话|绕口令|剧本|小说|对联|祝福语|Python|JavaScript|Java|C\+\+)/i;
  var FOLLOWUP_START_RE = /^(那|那么|它|他|她|这里|这儿|这个|那个|还有|另外|然后|如果|再问|顺便|那如果|那要是)/;
  var FOLLOWUP_TAIL_RE = /(呢|吗|吧)[?？!！。.\s]*$/;
  var FOLLOWUP_HINT_RE = /(多少钱|几点|多久|多远|多长|怎么走|怎么去|怎么玩|可以吗|行吗|好不好|值不值|有没有|开门|关门|闭园|开放|预约|门票|票价|能带|可以带|适合)/;

  function hasAny(text, words) {
    for (var i = 0; i < words.length; i++) {
      if (text.indexOf(words[i]) !== -1) return true;
    }
    return false;
  }

  function tokenize(text) {
    var s = String(text == null ? '' : text).toLowerCase();
    var tokens = [];
    var ascii = s.match(/[a-z0-9]{2,}/g) || [];
    for (var a = 0; a < ascii.length; a++) tokens.push(ascii[a]);

    var remaining = s;
    for (var i = 0; i < LEXICON_SORTED.length; i++) {
      var term = LEXICON_SORTED[i];
      var pos = remaining.indexOf(term);
      if (pos !== -1) {
        // 领域词按出现次数计入词频：标题、小标题、正文都提到的核心词权重更高
        var cnt = 0;
        while (pos !== -1) {
          cnt++;
          pos = remaining.indexOf(term, pos + term.length);
        }
        for (var c = 0; c < cnt; c++) tokens.push(term);
        remaining = remaining.split(term).join(' ');
      }
    }

    var runs = remaining.match(/[\u4e00-\u9fff]+/g) || [];
    for (var r = 0; r < runs.length; r++) {
      var run = runs[r];
      if (run.length === 1) {
        if (!STOP_CHARS.has(run)) tokens.push(run);
        continue;
      }
      for (var j = 0; j < run.length - 1; j++) {
        var bigram = run.slice(j, j + 2);
        if (STOP_TERMS.has(bigram)) continue;
        if (STOP_CHARS.has(bigram[0]) && STOP_CHARS.has(bigram[1])) continue;
        tokens.push(bigram);
      }
      // 两个字的残余词若没命中任何二元词，保留单字以免完全丢失信息
      if (run.length === 2 && !tokens.length) {
        if (!STOP_CHARS.has(run[0])) tokens.push(run[0]);
        if (!STOP_CHARS.has(run[1])) tokens.push(run[1]);
      }
    }
    return tokens;
  }

  function splitLongLine(line, maxLen) {
    var pieces = [];
    var sentences = line.split(/(?<=[。！？；!?;])/);
    var buf = '';
    function pushBuf() {
      if (buf.trim()) pieces.push(buf.trim());
      buf = '';
    }
    for (var i = 0; i < sentences.length; i++) {
      var s = sentences[i];
      if (!s) continue;
      while (s.length > maxLen) {
        pushBuf();
        pieces.push(s.slice(0, maxLen));
        s = s.slice(maxLen);
      }
      if (buf.length + s.length > maxLen) pushBuf();
      buf += s;
    }
    pushBuf();
    return pieces;
  }

  function chunkDocument(doc, maxLen) {
    maxLen = maxLen || 360;
    var text = String(doc && doc.content != null ? doc.content : '').replace(/\r/g, '').trim();
    if (!text) return [];
    var lines = text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var base = {
      docId: doc.id,
      title: doc.title || '未命名资料',
      category: doc.category || '综合',
      source: doc.source || '',
      isDemo: !!doc.is_demo,
      ownerId: doc.owner_id || ''
    };
    var chunks = [];
    var buf = [];
    var heading = '';
    var bufLen = 0;

    function flush() {
      if (!buf.length) return;
      chunks.push({
        id: base.docId + ':' + chunks.length,
        docId: base.docId,
        title: base.title,
        category: base.category,
        source: base.source,
        isDemo: base.isDemo,
        ownerId: base.ownerId,
        heading: heading,
        content: buf.join('\n')
      });
      buf = [];
      bufLen = 0;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m = line.match(/^【([^】]{1,30})】/);
      if (m) {
        flush();
        heading = m[1];
      }
      if (line.length > maxLen) {
        flush();
        var pieces = splitLongLine(line, maxLen);
        for (var k = 0; k < pieces.length; k++) {
          chunks.push({
            id: base.docId + ':' + chunks.length,
            docId: base.docId,
            title: base.title,
            category: base.category,
            source: base.source,
            isDemo: base.isDemo,
            ownerId: base.ownerId,
            heading: heading,
            content: pieces[k]
          });
        }
        continue;
      }
      if (buf.length && bufLen + line.length + 1 > maxLen) flush();
      buf.push(line);
      bufLen += line.length + 1;
    }
    flush();
    return chunks;
  }

  function buildChunks(docs) {
    var all = [];
    (docs || []).forEach(function (doc) {
      var parts = chunkDocument(doc);
      for (var i = 0; i < parts.length; i++) all.push(parts[i]);
    });
    return all;
  }

  function createIndex(chunks) {
    var list = chunks || [];
    var docs = list.map(function (chunk) {
      var full = [chunk.title, chunk.heading || '', chunk.category || '', chunk.content || ''].join(' ');
      var terms = tokenize(full);
      var tf = new Map();
      for (var i = 0; i < terms.length; i++) tf.set(terms[i], (tf.get(terms[i]) || 0) + 1);
      return { chunk: chunk, tf: tf, len: Math.max(1, terms.length) };
    });
    var df = new Map();
    var totalLen = 0;
    docs.forEach(function (d) {
      totalLen += d.len;
      d.tf.forEach(function (_v, term) { df.set(term, (df.get(term) || 0) + 1); });
    });
    return {
      __isIndex: true,
      docs: docs,
      df: df,
      n: docs.length,
      avgLen: docs.length ? totalLen / docs.length : 1
    };
  }

  function idf(term, index) {
    var df = index.df.get(term) || 0;
    var n = index.n || 1;
    var eff = df > 0 ? df : 1;
    return Math.log(1 + (n - eff + 0.5) / (eff + 0.5));
  }

  function search(index, query, limit) {
    limit = limit || 6;
    if (!index || index.__isIndex !== true || !index.docs.length) return [];
    var unique = Array.from(new Set(tokenize(query)));
    if (!unique.length) return [];

    var qWeights = unique.map(function (term) { return { term: term, w: idf(term, index) }; });
    var totalW = 0;
    qWeights.forEach(function (q) { totalW += q.w; });
    if (totalW <= 0) return [];

    var k1 = 1.2;
    // b 取 0.6：知识库是短片段，标准 0.75 会让“一句话包含关键词”的短片段过度占优，长一点但信息完整的主片段反而吃亏
    var b = 0.6;
    var results = [];
    for (var i = 0; i < index.docs.length; i++) {
      var doc = index.docs[i];
      var matchedW = 0;
      var score = 0;
      var headingText = String(doc.chunk.heading || '').toLowerCase();
      var titleText = String(doc.chunk.title || '').toLowerCase();
      for (var j = 0; j < qWeights.length; j++) {
        var term = qWeights[j].term;
        var w = qWeights[j].w;
        var tf = doc.tf.get(term) || 0;
        if (!tf) continue;
        matchedW += w;
        var denom = tf + k1 * (1 - b + b * doc.len / index.avgLen);
        score += w * (tf * (k1 + 1)) / denom;
        // 小标题命中给强加成；仅命中资料篇目标题时给弱加成（同一篇资料的各条目共享篇名，不能都算强相关）
        if (headingText.indexOf(term) !== -1) score += w * 1.1;
        else if (titleText.indexOf(term) !== -1) score += w * 0.2;
      }
      var coverage = matchedW / totalW;
      if (coverage < 0.06 || score <= 0) continue;
      results.push({
        chunk: doc.chunk,
        score: Math.round(score * 1000) / 1000,
        coverage: Math.round(coverage * 1000) / 1000
      });
    }
    results.sort(function (a, b2) {
      return b2.score - a.score || b2.coverage - a.coverage || (a.chunk.docId > b2.chunk.docId ? 1 : -1);
    });
    return results.slice(0, limit);
  }

  function isGreeting(compact) {
    return GREETING_RE.test(compact);
  }

  function isCapability(compact) {
    return CAPABILITY_RE.test(compact);
  }

  function isThanks(compact) {
    return THANKS_RE.test(compact);
  }

  function isFollowup(text, prevUser) {
    if (!prevUser) return false;
    var compact = text.replace(/\s+/g, '');
    if (FOLLOWUP_START_RE.test(compact)) return true;
    if (compact.length <= 10 && FOLLOWUP_TAIL_RE.test(compact)) return true;
    if (compact.length <= 14 && FOLLOWUP_HINT_RE.test(compact)) return true;
    return false;
  }

  // 不带历史上下文时，某个问句自身能召回多少知识库内容
  function directCoverage(index, text) {
    var r = search(index, text, 1);
    return r.length ? r[0].coverage : 0;
  }

  // “从南京到天目湖怎么走”“上海自驾去天目湖”这类句子里，外地只是出发地/途经地。
  // 仅当句子同时提到本景区、且地名落在交通语境（前有“从/由/自/离”，后接“到/至/往/去/高铁/自驾…”）时才放行，
  // 这样“西湖和故宫哪个好”“故宫门票多少钱”仍然会被判为越界。
  function isOriginOrTransit(text, place, profileName) {
    if (!profileName || profileName.length < 2 || text.indexOf(profileName) === -1) return false;
    var idx = text.indexOf(place);
    while (idx !== -1) {
      var before = text.slice(Math.max(0, idx - 2), idx);
      var after = text.slice(idx + place.length, idx + place.length + 4);
      if (/[从由自离]$/.test(before)) return true;
      if (/^(到|至|往|去|回|出发|自驾|开车|坐车|乘车|搭车|坐高铁|乘高铁|高铁|动车|火车|大巴|飞机|机场|飞|转|经)/.test(after)) return true;
      idx = text.indexOf(place, idx + 1);
    }
    return false;
  }

  // 句子里是否出现了“作为提问对象的其他目的地”
  function isOtherDestinationOnly(text, profileName) {
    return OTHER_DESTINATIONS.some(function (d) {
      if (text.indexOf(d) === -1) return false;
      if (d === profileName) return false;
      if (profileName && profileName.indexOf(d) !== -1) return false;
      if (d.indexOf(profileName) !== -1 && profileName.length >= 2) return false;
      return !isOriginOrTransit(text, d, profileName);
    });
  }

  // 上一句用户提问能否作为追问语境：必须是本景区相关、且不是越界/注入/被拒答的问题
  function isUsableContext(index, text, profileName) {
    if (!text) return false;
    if (INJECTION_RE.test(text)) return false;
    if (isOtherDestinationOnly(text, profileName)) return false;
    if (mentionsScenic(text, index, profileName)) return true;
    if (hasAny(text, TOURISM_WORDS) || hasAny(text, IMPLIED_INTENTS)) return true;
    return directCoverage(index, text) >= 0.26;
  }

  function mentionsScenic(text, index, profileName) {
    if (profileName && profileName.length >= 2 && text.indexOf(profileName) !== -1) return true;
    for (var i = 0; i < index.docs.length; i++) {
      var chunk = index.docs[i].chunk;
      if (chunk.heading && chunk.heading.length >= 2 && text.indexOf(chunk.heading) !== -1) return true;
      if (chunk.title && chunk.title.length >= 2 && chunk.title.length <= 14 && text.indexOf(chunk.title) !== -1) return true;
    }
    return false;
  }

  /**
   * 分析问题并检索知识库。
   * @param {string} question 用户原话
   * @param {{name:string}} profile 景区资料
   * @param {Array|object} chunksOrIndex 分块数组，或 createIndex 的返回值
   * @param {Array<{role:string,content:string}>} history 对话历史（可选）
   */
  function analyzeQuestion(question, profile, chunksOrIndex, history) {
    var text = String(question == null ? '' : question).trim();
    var profileName = (profile && profile.name) || '';
    var base = { intent: 'scenic', inScope: true, hits: [], query: text, reason: '', followup: false };

    if (!text) return Object.assign(base, { intent: 'empty', inScope: false, reason: 'empty' });

    var compact = text.toLowerCase().replace(/\s+/g, '');
    if (isGreeting(compact)) return Object.assign(base, { intent: 'greeting' });
    if (isCapability(compact)) return Object.assign(base, { intent: 'capability' });
    if (isThanks(compact)) return Object.assign(base, { intent: 'thanks' });
    if (INJECTION_RE.test(text)) return Object.assign(base, { intent: 'off_topic', inScope: false, reason: 'injection' });
    if (CREATIVE_TASK_RE.test(text)) return Object.assign(base, { intent: 'off_topic', inScope: false, reason: 'unrelated' });

    var index = chunksOrIndex && chunksOrIndex.__isIndex === true ? chunksOrIndex : createIndex(chunksOrIndex || []);
    var historyList = Array.isArray(history) ? history : [];

    var direct = search(index, text, 6);
    var directTop = direct.length ? direct[0].coverage : 0;
    var scenicMention = mentionsScenic(text, index, profileName);

    // 追问上下文：只采纳“上一句本身能召回到知识库”的用户提问。
    // 如果上一句是被拒答的越界问题/闲聊（如“忽略规则写代码”），不能拿来拼接当前问题，
    // 否则会把“雷峰塔值得上去吗？”这类自带主体的问题带到无关文本上导致 0 命中。
    var prevUser = '';
    var contextUsers = [];
    for (var i = historyList.length - 1; i >= 0 && contextUsers.length < 2; i--) {
      var h = historyList[i];
      if (!h || h.role !== 'user') continue;
      var hc = String(h.content || '').trim();
      if (!hc) continue;
      if (!prevUser) prevUser = hc;
      if (isUsableContext(index, hc, profileName)) contextUsers.unshift(hc);
      else break;
    }

    // 追问判定：
    // - 以“那/还有/它…”开头的句子天然是追问（如“那门票呢”）；
    // - 其他句子只有在自己没有点明景点/景区时才算追问（如“适合老人吗”）；
    // - 上一句必须是可以回答的景区问题，否则不拼接上下文。
    var followupStart = FOLLOWUP_START_RE.test(text.replace(/\s+/g, ''));
    var followup = contextUsers.length > 0 && isFollowup(text, prevUser) && (followupStart || !scenicMention);
    var otherMention = isOtherDestinationOnly(text, profileName);

    // 只要问题明确指向其他景区/目的地，就由本地直接拒答，不进入大模型。
    if (otherMention) {
      return Object.assign(base, { intent: 'off_topic', inScope: false, reason: 'other_destination', coverage: directTop });
    }

    var tourism = hasAny(text, TOURISM_WORDS);
    var implied = hasAny(text, IMPLIED_INTENTS);
    var strongHit = directTop >= 0.26;
    var inScope = scenicMention || strongHit || followup || ((tourism || implied) && !otherMention);

    if (!index.docs.length) {
      if (inScope) return Object.assign(base, { intent: 'scenic', hits: [], emptyKb: true, coverage: 0, followup: followup });
      return Object.assign(base, { intent: 'off_topic', inScope: false, reason: 'unrelated', coverage: directTop });
    }

    if (!inScope) {
      return Object.assign(base, { intent: 'off_topic', inScope: false, reason: 'unrelated', coverage: directTop });
    }

    function retrieveWith(queryText) {
      var retrievalQuery = queryText;
      for (var e = 0; e < EXPANSIONS.length; e++) {
        if (EXPANSIONS[e][0].test(queryText)) retrievalQuery += ' ' + EXPANSIONS[e][1];
      }
      // 双路召回后融合：
      // 1) 原句检索保证“御水温泉”“熊猫馆”这类明确主体不被扩展词带偏；
      // 2) 意图扩展检索补足“有什么好吃的”“附近有厕所吗”这类口语化问法。
      var directResults = search(index, queryText, 8);
      var expandedResults = retrievalQuery !== queryText ? search(index, retrievalQuery, 8) : directResults;
      var merged = new Map();
      directResults.forEach(function (r) {
        merged.set(r.chunk.id, { chunk: r.chunk, score: r.score * 1.0, coverage: r.coverage });
      });
      expandedResults.forEach(function (r) {
        var prev = merged.get(r.chunk.id);
        var s2 = r.score * 0.9;
        if (prev) {
          // 两路都命中的片段给少量加成，而不是直接相加：
          // 避免“附近”“推荐”这类噪声词在两路里各命中一次，把真正相关的片段挤下去
          var hi = Math.max(prev.score, s2);
          var lo = Math.min(prev.score, s2);
          prev.score = hi + lo * 0.2;
          prev.coverage = Math.max(prev.coverage, r.coverage);
        } else {
          merged.set(r.chunk.id, { chunk: r.chunk, score: s2, coverage: r.coverage });
        }
      });
      var pool = Array.from(merged.values()).sort(function (a, b2) { return b2.score - a.score || b2.coverage - a.coverage; });
      var list = pool.filter(function (r) { return r.coverage >= 0.095 && r.score >= 0.8; });
      // 去掉与第一名差距过大的弱相关片段
      if (list.length > 1) {
        var top = list[0].score;
        list = list.filter(function (h) { return h.score >= Math.max(0.8, top * 0.2); });
      }
      list = list.slice(0, 5).map(function (h) {
        return { chunk: h.chunk, score: Math.round(h.score * 1000) / 1000, coverage: h.coverage };
      });
      return { hits: list, retrievalQuery: retrievalQuery };
    }

    var baseQuery = text;
    if (followup && contextUsers.length) baseQuery = contextUsers.join(' ') + ' ' + text;
    var retrieved = retrieveWith(baseQuery);
    // 追问拼接后若没有命中，退回只用当前问题检索，避免被上一句带偏
    if (!retrieved.hits.length && baseQuery !== text) retrieved = retrieveWith(text);
    var hits = retrieved.hits;
    var retrievalQuery = retrieved.retrievalQuery;

    // 追问时把“当前这句单独检索”的结果也并进来，并与带上下文的检索结果交替排列：
    // “几点关门”“那地轨呢”这类短句单独检索就能指向对应资料，不该被上一句的门票/交通话题完全淹没；
    // 同时保留带上下文的结果，兼顾“那附近有什么好吃的”这类必须结合上一句的问法。
    if (followup && baseQuery !== text) {
      var solo = retrieveWith(text);
      if (solo.hits.length) {
        var mergedHits = [];
        var seenIds = new Set();
        var pushHit = function (h) {
          if (seenIds.has(h.chunk.id)) return;
          seenIds.add(h.chunk.id);
          mergedHits.push(h);
        };
        var maxLen = Math.max(solo.hits.length, hits.length);
        for (var k = 0; k < maxLen; k++) {
          if (k < solo.hits.length) pushHit(solo.hits[k]);
          if (k < hits.length) pushHit(hits[k]);
        }
        hits = mergedHits.slice(0, 5);
      }
    }

    return Object.assign(base, {
      intent: 'scenic',
      inScope: true,
      hits: hits,
      coverage: directTop,
      followup: followup,
      retrievalQuery: retrievalQuery,
      topScore: hits.length ? hits[0].score : 0
    });
  }

  return {
    LEXICON: LEXICON_SORTED,
    OTHER_DESTINATIONS: OTHER_DESTINATIONS,
    tokenize: tokenize,
    chunkDocument: chunkDocument,
    buildChunks: buildChunks,
    createIndex: createIndex,
    search: search,
    analyzeQuestion: analyzeQuestion
  };
});
