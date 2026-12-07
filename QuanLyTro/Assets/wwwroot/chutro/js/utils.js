function toBillingMonth(value) {
  const s = String(value ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{4})$/);
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : s;
}

// Kỳ cước hiện tại theo giờ máy, không dùng toISOString() vì chuỗi đó là UTC:
// 00:00–07:00 giờ Việt Nam vẫn rơi vào tháng trước.
function currentBillingMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toMonthText(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  return m ? `${m[2]}/${m[1]}` : (month || '');
}
