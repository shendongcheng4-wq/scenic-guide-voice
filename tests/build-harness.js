/*
 * 生成离线联调页面 _harness.html：
 * 把 index.html 里的云端 SDK（CDN）替换为 tests/mock-cloud.js（内存数据库 + 模拟流式模型），
 * 用于在没有真实登录凭据的浏览器里验证「已登录之后」的前端全链路。
 *
 * 用法：node tests/build-harness.js   然后在项目根目录起静态服务，访问 /_harness.html
 * 注意：_harness.html 只用于测试，交付/发布前请删除。
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'index.html');
const fixturePath = path.join(__dirname, 'fixtures', 'kb.json');
const outPath = path.join(root, '_harness.html');

const CDN_TAG = '<script src="https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js"></script>';

let html = fs.readFileSync(htmlPath, 'utf8');
if (html.indexOf(CDN_TAG) === -1) {
  console.error('index.html 中找不到 SDK 的 CDN <script> 标签，无法生成 harness。');
  process.exit(1);
}
const kb = JSON.parse(fs.readFileSync(fixturePath, 'utf8')).map(function (d) {
  return { title: d.title, category: d.category, content: d.content, source: d.source };
});
const inject = '<script>window.__MOCK_SEED={kb:' + JSON.stringify(kb) + '};</script>\n  <script src="tests/mock-cloud.js"></script>';
html = html.replace(CDN_TAG, inject);
fs.writeFileSync(outPath, html);
console.log('已生成 ' + outPath + '（' + kb.length + ' 篇示例资料）');
