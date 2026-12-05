// Bộ chọn ngày/giờ gốc theo locale vi-VN: giữ value ISO, chỉ gắn lang và nhắc định dạng hiển thị.
(function () {
  const labels = { date: 'Định dạng dd/MM/yyyy', 'datetime-local': 'dd/MM/yyyy, giờ và phút', month: 'Chọn tháng và năm', time: 'Chọn giờ và phút' };
  const selector = Object.keys(labels).map(type => `input[type="${type}"]`).join(',');

  function stamp(input) {
    input.lang = 'vi-VN';
    if (!input.title) input.title = labels[input.type];
  }

  function stampAll(scope) {
    if (scope.matches?.(selector)) stamp(scope);
    scope.querySelectorAll(selector).forEach(stamp);
  }

  const apply = () => stampAll(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
    if (node.nodeType === 1) stampAll(node);
  }))).observe(document.documentElement, { childList: true, subtree: true });
})();
