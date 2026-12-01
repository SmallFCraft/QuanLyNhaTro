const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'datlich.html'), 'utf8');

function openNav(scrollY = 0) {
  const src = html.match(/<script\b[^>]*src="(datlich-nav\.js)(?:\?[^"]*)?"/)?.[1];
  assert.ok(src, 'Trang đặt lịch chưa nạp điều hướng riêng');
  const handlers = new Map();
  const classes = new Set(), backClasses = new Set();
  const element = set => ({ classList: { add: name => set.add(name), toggle: (name, on) => on ? set.add(name) : set.delete(name) } });
  const elements = { '.booking-top': element(classes), '.booking-back-top': element(backClasses) };
  const win = {
    scrollY, innerHeight: 800,
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    addEventListener: (name, fn) => handlers.set(name, fn),
  };
  const document = { querySelector: selector => elements[selector] };
  runInNewContext(readFileSync(join(root, src), 'utf8'), { window: win, document });
  return { classes, backClasses, handlers, win };
}

test('Nút về đầu trang theo ngưỡng ¾ màn hình khi cuộn, đổi cỡ hoặc mở lại', () => {
  const { backClasses, handlers, win } = openNav();
  const visible = () => backClasses.has('is-visible');
  assert.equal(visible(), false);
  for (const [y, shown] of [[599, false], [600, true], [599, false]]) {
    win.scrollY = y;
    handlers.get('scroll')();
    assert.equal(visible(), shown, `Vị trí cuộn ${y}px`);
  }
  win.innerHeight = 600;
  handlers.get('resize')();
  assert.equal(visible(), true);
  assert.ok(openNav(700).backClasses.has('is-visible'));

  const links = html.match(/<a\b[^>]*aria-label="Về đầu trang"[^>]*>/g) || [];
  assert.equal(links.length, 1);
  assert.match(links[0], /href="#trang-chu"/);
  assert.doesNotMatch(html.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)[0], /href="#trang-chu"/);
});

test('Header không đổi kiểu liên tục khi cuộn quanh điểm chuyển', () => {
  const { classes, handlers, win } = openNav();
  const overHero = () => classes.has('is-over-hero');
  assert.equal(overHero(), true);
  for (const [y, expected] of [[47, true], [49, true], [46, true], [65, false], [49, false], [47, false], [27, true], [49, true]]) {
    win.scrollY = y;
    handlers.get('scroll')();
    assert.equal(overHero(), expected, `Header tại vị trí cuộn ${y}px`);
  }
  assert.equal(openNav(180).classes.has('is-over-hero'), false, 'Tải lại ở đoạn giữa trang phải có nền sáng');
});

test('Phần mở đầu có ảnh riêng và dẫn đến phòng trống trước form', () => {
  const hero = html.match(/<section\b[^>]*id="trang-chu"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(hero, 'Thiếu phần mở đầu');
  assert.match(hero, /<img\b[^>]*src="assets\/hero-bg\.jpg"/, 'Ảnh cầu phải là ảnh riêng trong phần mở đầu');
  assert.equal((hero.match(/<a\b/g) || []).length, 1);
  assert.match(hero, /<a\b[^>]*href="#phong-trong"/);
  assert.doesNotMatch(hero, /<form\b/);
  assert.match(html, /id="trang-chu"[\s\S]*id="phong-trong"[\s\S]*id="dat-lich"/);
  assert.equal((html.match(/<form\b[^>]*id="publicBookingForm"/g) || []).length, 1);
  for (const id of ['bookHoTen', 'bookSdt', 'bookPhong', 'bookThoiGian']) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `Trường ${id} phải giữ nguyên và không nhân đôi`);
  }
  assert.doesNotMatch(html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/)[0], /<br\b/);
});

test('Header không chiếm sự kiện cuộn của trình duyệt', () => {
  const { handlers } = openNav();
  assert.equal(handlers.has('wheel'), false, 'Cuộn con lăn không được chờ xử lý JavaScript');
});
