const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(fetch) {
  const elements = new Map();
  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { textContent: '', disabled: false });
        return elements.get(id);
      },
      createElement(tag) { return { tag, append() {} }; },
    },
    URL, fetch, console,
  });
  vm.runInContext(fs.readFileSync('static/js/selection.js', 'utf8'), context);
  vm.runInContext("state.regions = [{region_id: 1, region_name: '서울'}, {region_id: 2, region_name: '부산'}]; state.regionId = '1'; renderSideNews = () => {}; renderNews = () => {};", context);
  return { context, elements };
}

test('실제 기사 링크와 검색 시간으로 화면 상태를 갱신한다', async () => {
  const article = { news_title: '뉴스', url: 'https://www.yna.co.kr/view/mock', source: '연합뉴스' };
  const { context, elements } = setup(async (url) => {
    assert.equal(url, '/api/live-news/1');
    return { ok: true, json: async () => ({ success: true, data: { articles: [article], checked_at: '2026-12-28T12:00:00+09:00' } }) };
  });
  await vm.runInContext('loadLiveNews()', context);
  assert.equal(vm.runInContext('state.news[0].url', context), article.url);
  assert.equal(elements.get('generateNewsButton').textContent, '최신 뉴스 새로고침');
});

test('지역을 바꿀 때 지난 지역의 기사를 표시하지 않는다', async () => {
  const replies = new Map();
  const { context } = setup((url) => new Promise(resolve => replies.set(url, resolve)));
  const first = vm.runInContext('loadLiveNews()', context);
  const second = vm.runInContext("state.regionId = '2'; loadLiveNews()", context);
  const reply = (title) => ({ ok: true, json: async () => ({ success: true, data: { articles: [{ news_title: title }], checked_at: 'now' } }) });
  replies.get('/api/live-news/2')(reply('부산'));
  await second;
  replies.get('/api/live-news/1')(reply('서울'));
  await first;
  assert.equal(vm.runInContext('state.news[0].news_title', context), '부산');
});

test('외부 기사 주소는 HTTPS 링크만 만든다', () => {
  const { context } = setup();
  const safe = vm.runInContext("articleLink({url:'https://www.yna.co.kr/view/mock'}, 'card')", context);
  const unsafe = vm.runInContext("articleLink({url:'javascript:alert(1)'}, 'card')", context);
  assert.equal(safe.target, '_blank');
  assert.equal(safe.rel, 'noopener noreferrer');
  assert.equal(unsafe.href, undefined);
});
