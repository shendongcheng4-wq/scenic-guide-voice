/*
 * 山语 · 景区 AI 语音导游
 * 公共配置：仅包含可安全暴露在前端的 publicConfig。
 */
(function () {
  'use strict';

  window.SCENIC_CONFIG = {
    appName: '山语',
    publicConfig: {
      resourceId: 'wbcs_uXGKoLtpfmv8z0J54TrPXW',
      endpoint: 'https://scenic-guide-voice.app.workbuddy.host',
      oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
      publishableKey: 'wbpk_zLDORyy8yxjAx7q0SuKRib_ORo8B61j91b06gwqdq2kZ16MK4pbw700'
    },
    limits: {
      maxQuestionChars: 500,
      maxDocChars: 20000,
      maxDocs: 80,
      maxHistoryMessages: 8,
      maxUploadBytes: 1024 * 1024,
      requestTimeoutMs: 90000
    },
    storageKeys: {
      autoSpeak: 'shanyu.autoSpeak',
      wakeEnabled: 'shanyu.wakeEnabled',
      wakeIntro: 'shanyu.wakeIntro',
      activeConversation: 'shanyu.activeConversation'
    }
  };

  window.SCENIC_DEFAULTS = {
    profile: {
      id: 1,
      name: '天目湖',
      tagline: '一湖碧水，万亩竹海',
      city: '江苏 · 常州 · 溧阳',
      greeting: '你好，我是天目湖的 AI 导游「小溧」。关于天目湖的景点、路线、门票、交通和美食，都可以问我；我只回答与天目湖景区相关的问题。',
      wake_word: '小溧',
      suggestions: [
        '天目湖一日游怎么安排最顺？',
        '南山竹海怎么玩最省力？',
        '山水园游船和门票怎么买划算？',
        '带老人小孩玩，哪条路线最轻松？',
        '御水温泉几点开门，要带什么？',
        '天目湖砂锅鱼头哪家好吃？'
      ],
      cover_url: 'assets/tianmuhu-cover.webp'
    },
    categories: ['景点', '路线', '票务', '交通', '美食', '住宿', '玩法', '服务', '概况', '综合']
  };
})();
