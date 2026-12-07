function toBillingMonth(value) {
  const s = String(value ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{4})$/);
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : s;
}

// Kỳ cước theo giờ máy; toISOString() dùng UTC nên tháng có thể lệch.
function currentBillingMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function toMonthText(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  return m ? `${m[2]}/${m[1]}` : String(month ?? '');
}
