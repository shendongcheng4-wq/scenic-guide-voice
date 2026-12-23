/*
 * 山语 · 语音唤醒词解析（纯函数，不依赖浏览器 API）
 * 负责：文本归一化、唤醒词同音字容错、判断“是否在叫导游”、把唤醒词后面的话切成问题。
 * 浏览器中挂到 window.ScenicWake；Node 中可直接 require 做单测。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScenicWake = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /*
   * 普通话同音字分组：语音识别（ASR）几乎不可能稳定输出“溧”这种生僻字，
   * 用户说“小溧”常被识别成“小丽 / 小李 / 小莉 / 小力 / 小利”等。
   * 只要某个字出现在同一组里，就按同音处理（组内任意字互相匹配）。
   * 表里没有的字按“精确匹配”处理，配置新的唤醒词（如“小岚”“小竹”）也能直接用。
   */
  var HOMOPHONE_GROUPS = [
    '小晓筱肖笑孝校潇宵霄萧啸',          // xiao
    '溧丽莉力利李里礼立粒梨黎璃俐例历沥栗郦荔励砺砾', // li
    '岚蓝兰栏澜懒篮览揽榄烂',            // lan
    '语雨羽宇玉予愉鱼余于育誉遇瑜裕',    // yu
    '湖胡虎护户沪呼忽糊壶蝴葫琥狐',      // hu
    '竹住主注祝著猪珠株朱诸逐烛筑柱驻',  // zhu
    '天田甜填添恬',                      // tian
    '导岛倒到道刀盗稻祷蹈',              // dao
    '游友有又右由油优邮幽悠尤犹',        // you
    '景井静净镜敬竟境警睛晶颈',          // jing
    '区去趣取曲驱屈趋渠',                // qu
    '山删衫闪扇善汕珊',                  // shan
    '美梅每妹媒眉玫煤酶',                // mei
    '花华画话化划滑哗',                  // hua
    '城成程诚承乘橙盛',                  // cheng
    '宝保报抱堡饱',                      // bao
    '贝北背杯倍备被',                    // bei
    '可克科客课壳渴',                    // ke
    '乐了勒',                            // le
    '心新欣辛信星兴',                    // xin
    '月悦越乐跃阅',                      // yue
    '水谁睡税',                          // shui
    '文问闻温稳',                        // wen
    '慧惠会汇辉灰回',                    // hui
    '佳家加嘉价假',                      // jia
    '琪奇七期齐旗骑启气其',              // qi
    '婷听停庭亭挺',                      // ting
    '南难男楠',                          // nan
    '爱艾矮挨唉碍',                      // ai
    '艺一以已意义易亿议益忆衣依伊',      // yi
    '手首守受售兽瘦寿',                  // shou
    '阿啊呵',                            // a
    '度渡杜肚独读毒都',                  // du
    '智志知之直指纸至制治',              // zhi
    '能宁凝',                            // ning
    '云运允韵匀',                        // yun
    '溪西希熙曦汐夕喜',                  // xi
    '安按案岸暗',                        // an
    '平萍苹屏瓶凭',                      // ping
    '东冬动懂董',                        // dong
    '方芳放房防访',                      // fang
    '春纯唇',                            // chun
    '秋丘求球丘',                        // qiu
    '夏下吓',                            // xia
    '松颂送宋',                          // song
    '泉全权劝',                          // quan
    '石时十实史使世市式事',              // shi
    '林琳临邻淋霖',                      // lin
    '海还孩害',                          // hai
    '阳洋羊杨扬样',                      // yang
    '明名命鸣铭',                        // ming
    '亮量两良',                          // liang
    '星兴行形型姓性醒幸杏',              // xing
    '程成城诚承',                        // cheng
    '思丝司私斯',                        // si
    '念年粘',                            // nian
    '念',                                // nian
    '雪学穴',                            // xue
    '飞非肥费菲',                        // fei
    '航杭行',                            // hang
    '舟周州洲舟',                        // zhou
    '希西溪熙曦汐夕喜',                  // xi
    '微威为维伟尾',                      // wei
    '笑晓筱肖小校',                      // xiao
    '晓小筱肖笑孝校',                    // xiao
    '语雨羽宇玉',                        // yu
    '伴半办班版',                        // ban
    '旅绿律虑',                          // lv
    '行兴星',                            // xing
    '者这浙',                            // zhe
    '路鹿露陆录',                        // lu
    '通同童筒铜',                        // tong
    '问文闻温稳',                        // wen
    '答达大搭',                          // da
    '狐湖胡虎护户沪呼忽糊壶蝴葫琥',      // hu
    '山删衫闪扇善汕珊',                  // shan
    '海还孩害',                          // hai
    '岛导倒到道刀盗稻祷蹈',              // dao
    '水谁睡税',                          // shui
    '云运允韵匀',                        // yun
    '南难男楠',                          // nan
    '北贝背杯倍备被',                    // bei
    '京经精晶睛惊井景警静净'            // jing
  ];

  var HOMOPHONE_MAP = {};
  (function buildMap() {
    for (var i = 0; i < HOMOPHONE_GROUPS.length; i++) {
      var group = HOMOPHONE_GROUPS[i];
      for (var j = 0; j < group.length; j++) {
        var ch = group.charAt(j);
        if (!HOMOPHONE_MAP[ch]) HOMOPHONE_MAP[ch] = group;
      }
    }
  })();

  // 唤醒词前面允许出现的语气词/称呼（不算“带了别的话”）
  var PREFIX_OK_RE = /^(?:嗯|哎|诶|唉|喂|啊|哦|噢|呃|哈|你好|您好|那个|喂喂|在吗)*$/;
  // 唤醒词后面、问题前面可以忽略的口头语
  var LEAD_FILLER_RE = /^(?:请问|问一下|问下|我想问一下|我想问|我想知道|帮我查一下|帮我查查|帮我看看|帮我看一下|查一下|查查|麻烦问一下|那个|嗯+|哎+|喂+|诶+|啊+|哦+|呃+|哈+|你好|您好)+/;
  // 只有唤醒词时，忽略的尾音
  var TAIL_PARTICLE_RE = /^[的呀啊吧呢嘛哈哦呐哇]+/;
  // 唤醒后语音播报的应答语（如果被麦克风录进去，需要从问题里剔除）
  var PROMPT_ECHO_RE = /^(?:在的|我在|在呢|我在听|请讲|请说|你说|您说|你说吧|你说呀|你问|问吧)+/;

  function normalize(text) {
    var s = String(text == null ? '' : text).toLowerCase();
    // 全角字母数字 → 半角
    s = s.replace(/[\uff01-\uff5e]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    });
    // 只保留汉字、字母、数字；标点和空格全部去掉（“小溧，小溧”与“小溧小溧”等价）
    return s.replace(/[^\u4e00-\u9fa5a-z0-9]/g, '');
  }

  function homophones(ch) {
    return HOMOPHONE_MAP[ch] || ch;
  }

  function charClass(ch) {
    var group = homophones(ch);
    if (/^[a-z0-9]$/.test(ch)) {
      // 字母数字：同组只取同类字符，避免把数字当汉字
      var same = group.replace(/[^a-z0-9]/g, '') || ch;
      return '[' + same + ']';
    }
    var cjk = group.replace(/[^\u4e00-\u9fa5]/g, '') || ch;
    return '[' + cjk + ']';
  }

  /** 把一个唤醒词编译成正则源码（每个字允许同音字） */
  function wordSource(word) {
    var w = normalize(word);
    var out = '';
    for (var i = 0; i < w.length; i++) out += charClass(w.charAt(i));
    return out;
  }

  /** 配置值 → 唤醒词数组（支持用逗号、顿号、空格、斜杠分隔多个唤醒词） */
  function parseWords(value) {
    var raw = Array.isArray(value) ? value.join(',') : String(value == null ? '' : value);
    var parts = raw.split(/[,，、/\s|｜;；]+/);
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length; i++) {
      var w = normalize(parts[i]);
      if (!w || seen[w]) continue;
      seen[w] = true;
      out.push(w);
      if (out.length >= 4) break;
    }
    return out;
  }

  /** 当前位置是否刚好是一个唤醒词；是则返回匹配长度，否则 0 */
  function matchWordAt(text, words) {
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w) continue;
      var re = new RegExp('^' + wordSource(w));
      var m = re.exec(text);
      if (m) return m[0].length;
    }
    return 0;
  }

  /**
   * 判断一句话是否在叫导游，并切出后面的问题。
   * 返回 { woke, word, calls, question }。
   * 规则：
   *  - 句首（前面只有“嗯/哎/喂/你好”这类语气词）叫一次就唤醒；
   *  - 句中出现时，要同一句里连叫两次（“小溧，小溧”）才唤醒，避免“带小丽去玩”这类误唤醒；
   *  - 唤醒词后紧跟的话就是问题（“小溧，天目湖门票多少钱” → “天目湖门票多少钱”）。
   */
  function parse(text, wakeWords) {
    var norm = normalize(text);
    var result = { woke: false, word: '', calls: 0, question: '' };
    if (!norm) return result;
    var words = parseWords(wakeWords);
    if (!words.length) return result;

    var combined = new RegExp(words.map(wordSource).join('|'), 'g');
    var matches = [];
    var m;
    while ((m = combined.exec(norm)) !== null) {
      matches.push({ index: m.index, len: m[0].length });
      if (m.index === combined.lastIndex) combined.lastIndex++;
    }
    if (!matches.length) return result;

    var first = matches[0];
    var prefix = norm.slice(0, first.index);
    var atStart = PREFIX_OK_RE.test(prefix);
    var calls = matches.length;
    if (!atStart && calls < 2) return result;

    // 找出开头的“连续唤醒”部分（中间只隔语气词/你好这类词）
    var leading = [first];
    for (var k = 1; k < matches.length; k++) {
      var prev = leading[leading.length - 1];
      var gap = norm.slice(prev.index + prev.len, matches[k].index);
      if (gap.length <= 3 && /^[嗯哎诶唉喂啊哦噢呃哈你好在吗]*$/.test(gap)) leading.push(matches[k]);
      else break;
    }
    // 句首唤醒：切在开头连续唤醒之后（后面再提到导游名字不影响问题内容）；
    // 句中连叫两次唤醒（前面有别的话）：切在最后一声唤醒之后，避免把前面的话当成问题。
    var last = atStart ? leading[leading.length - 1] : matches[matches.length - 1];
    var cut = last.index + last.len;

    // 跳过问题前的口头语
    var guard = 0;
    while (cut < norm.length && guard++ < 6) {
      var rest = norm.slice(cut);
      var filler = LEAD_FILLER_RE.exec(rest);
      if (filler && filler[0].length) { cut += filler[0].length; continue; }
      break;
    }
    var question = norm.slice(cut).replace(TAIL_PARTICLE_RE, '');

    result.woke = true;
    result.word = words[0];
    result.calls = calls;
    result.question = question;
    return result;
  }

  /** 去掉文本里所有唤醒词（用于清理手动输入框里残留的“小溧小溧”） */
  function strip(text, wakeWords) {
    var norm = normalize(text);
    var words = parseWords(wakeWords);
    if (!norm || !words.length) return norm;
    var re = new RegExp(words.map(wordSource).join('|'), 'g');
    return norm.replace(re, '');
  }

  /** 去掉开头可能被麦克风录进去的应答语（“在的，请讲”）和口头语 */
  function stripPromptEcho(text) {
    var s = normalize(text);
    var guard = 0;
    while (s && guard++ < 6) {
      var before = s;
      var echo = PROMPT_ECHO_RE.exec(s);
      if (echo && echo[0].length) s = s.slice(echo[0].length);
      var filler = LEAD_FILLER_RE.exec(s);
      if (filler && filler[0].length) s = s.slice(filler[0].length);
      s = s.replace(TAIL_PARTICLE_RE, '');
      if (s === before) break;
    }
    return s;
  }

  function looksLikeWakeOnly(text, wakeWords) {
    var norm = normalize(text);
    if (!norm) return false;
    var words = parseWords(wakeWords);
    if (!words.length) return false;
    var re = new RegExp('^(?:' + words.map(wordSource).join('|') + '|[嗯哎诶唉喂啊哦噢呃哈你好在吗，,。.！!？?\\s])+$');
    return re.test(norm);
  }

  return {
    normalize: normalize,
    homophones: homophones,
    wordSource: wordSource,
    parseWords: parseWords,
    parse: parse,
    strip: strip,
    stripPromptEcho: stripPromptEcho,
    looksLikeWakeOnly: looksLikeWakeOnly
  };
});
