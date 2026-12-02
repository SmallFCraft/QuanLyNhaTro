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

test('Landing có chuyển động hero và cuộn trang nhưng không phụ thuộc JavaScript để hiện nội dung', () => {
  const css = readFileSync(join(root, 'datlich.css'), 'utf8');
  assert.match(css, /@keyframes booking-photo-open/);
  assert.match(css, /@keyframes booking-scroll-reveal/);
  assert.match(css, /@supports\s*\(animation-timeline:\s*view\(\)\)/);
  assert.match(css, /animation-timeline:\s*view\(\)/);
  assert.match(css, /animation-timeline:\s*scroll\(root block\)/);
  assert.doesNotMatch(css, /\.booking-(?:rooms|form-card|bento)[^{]*\{[^}]*visibility:\s*hidden/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('Tiêu đề viết tay giữ nguyên nội dung và có bản tĩnh cho giảm chuyển động', () => {
  const title = html.match(/<h1\b[^>]*id="bookingTitle"[^>]*>([\s\S]*?)<\/h1>/)?.[1];
  assert.match(title, /<span class="booking-title-text">Xem phòng trọ quanh Ngũ Hành Sơn<\/span>/);
  assert.match(title, /<svg\b[^>]*aria-hidden="true"[^>]*>/);
  const lines = [...title.matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)].map(match => match[1]);
  assert.equal(lines.join(' '), 'Xem phòng trọ quanh Ngũ Hành Sơn');
  const css = readFileSync(join(root, 'datlich.css'), 'utf8');
  assert.match(css, /font-family: "Dancing Script"/);
  assert.ok(readFileSync(join(root, 'shared/fonts/dancing-script/DancingScript.ttf')).length > 1000);
  const staticCss = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.match(staticCss, /\.booking-handwriting\s*\{[^}]*display:\s*block/);
  assert.match(staticCss, /\.booking-handwriting text\s*\{[^}]*font-family:\s*"Dancing Script"[^}]*fill:\s*currentColor/);
  assert.match(css, /@keyframes booking-handwrite\s*\{[^}]*clip-path:\s*inset\(0 100% 0 0\)/);
  const handwritingAnimations = [...css.matchAll(/animation:\s*booking-handwrite\s+([\d.]+)s\s+linear\s+([\d.]+)s\s+both/g)];
  assert.equal(handwritingAnimations.length, 2);
  for (const [, duration, delay] of handwritingAnimations) assert.ok(Number(duration) + Number(delay) < 5);
  assert.doesNotMatch(css, /animation:\s*booking-handwrite[^;]*infinite/);
  assert.doesNotMatch(css.match(/@keyframes booking-handwrite\s*\{[\s\S]*?\n  \}/)?.[0] || '', /opacity:\s*0/);
  assert.match(css, /@keyframes booking-handwrite/);
  assert.match(css, /stroke-dashoffset:\s*0/);
  assert.match(css, /\.booking-handwriting text\s*\{[^}]*fill:\s*currentColor/);
  assert.doesNotMatch(css, /\.booking-hero h1\s*\{[^}]*animation:\s*booking-lift/);
  assert.match(css, /prefers-reduced-motion:\s*no-preference[\s\S]*booking-handwrite/);
});

test('Hiệu ứng chữ không có nút dừng và nghỉ khi ra ngoài màn hình hoặc ẩn trang', () => {
  const classes = new Set(), pageEvents = new Map();
  const handwriting = { classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) } };
  const noop = { classList: { toggle() {}, add() {} } };
  let intersection;
  const document = {
    hidden: false,
    querySelector: selector => selector === '.booking-handwriting' ? handwriting : selector === '#bookingMotionToggle' ? null : noop,
    addEventListener: (name, fn) => pageEvents.set(name, fn),
  };
  const window = {
    scrollY: 0, innerHeight: 800, addEventListener() {},
    IntersectionObserver: class {
      constructor(callback) { intersection = callback; }
      observe(target) { assert.equal(target, handwriting); }
    },
  };
  runInNewContext(readFileSync(join(root, 'datlich-nav.js'), 'utf8'), { window, document });
  assert.equal(typeof intersection, 'function', 'Hiệu ứng vẫn phải được theo dõi khi không còn nút dừng');
  intersection([{ isIntersecting: false }]);
  assert.equal(classes.has('is-motion-paused'), true);
  intersection([{ isIntersecting: true }]);
  assert.equal(classes.has('is-motion-paused'), false);
  document.hidden = true;
  pageEvents.get('visibilitychange')();
  assert.equal(classes.has('is-motion-paused'), true);
  document.hidden = false;
  pageEvents.get('visibilitychange')();
  assert.equal(classes.has('is-motion-paused'), false);
  assert.doesNotMatch(html, /bookingMotionToggle|booking-motion-toggle|Dừng hiệu ứng chữ/);
  assert.doesNotMatch(readFileSync(join(root, 'datlich-nav.js'), 'utf8'), /motionToggle|is-motion-stopped/);
  assert.doesNotMatch(readFileSync(join(root, 'datlich.css'), 'utf8'), /booking-motion-toggle|is-motion-stopped/);
});

test('Lời giới thiệu landing ngắn gọn, hướng tới người tìm phòng', () => {
  const hero = html.match(/<section\b[^>]*id="trang-chu"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.match(hero, /Tìm một nơi ở phù hợp, bắt đầu nhịp sống mới tại Ngũ Hành Sơn\./);
  assert.doesNotMatch(hero, /Không cần đăng nhập|gửi giờ bạn muốn đến xem/);
  assert.match(html, /Đã hẹn xem phòng\? Nhập mã tra cứu để xem thông tin lịch hẹn của bạn\./);
  assert.doesNotMatch(html, /Đã có tài khoản\? Đăng nhập để đặt|không tự ghép bằng SĐT/);
});

test('Đặt lịch khách giữ mã tra cứu riêng và không lộ mã nhận phòng', () => {
  assert.match(html, /maTraCuu/);
  assert.match(html, /DAT_LICH_TRA_CUU/);
  assert.match(html, /id="bookingReceipt"/);
  assert.match(html, /name="maTraCuu"/);
  assert.doesNotMatch(html, /tokenOrPin|KHACH_THUE_NHAN_PHONG_QR/);
});

test('Lịch cá nhân được tải trong shell khách thuê sau đăng nhập', () => {
  const tenant = readFileSync(join(root, 'khachthue/js/khach_thue.js'), 'utf8');
  assert.match(tenant, /DAT_LICH_CUA_TOI/);
  assert.match(html, /KHACH_THUE_DAT_LICH/);
  assert.doesNotMatch(html, /DAT_LICH_CUA_TOI/);
});

test('Header không chiếm sự kiện cuộn của trình duyệt', () => {
  const { handlers } = openNav();
  assert.equal(handlers.has('wheel'), false, 'Cuộn con lăn không được chờ xử lý JavaScript');
});
