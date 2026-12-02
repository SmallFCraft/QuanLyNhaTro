(() => {
  const header = document.querySelector('.booking-top');
  const backTop = document.querySelector('.booking-back-top');
  let overHero = window.scrollY < 48;

  function updateHeader() {
    backTop.classList.toggle('is-visible', window.scrollY >= window.innerHeight * .75);
    const next = window.scrollY < (overHero ? 64 : 28);
    if (next === overHero) return;
    overHero = next;
    header.classList.add('has-scrolled');
    header.classList.toggle('is-over-hero', overHero);
  }

  window.addEventListener('scroll', updateHeader, { passive: true });
  window.addEventListener('resize', updateHeader);
  header.classList.toggle('is-over-hero', overHero);
  updateHeader();

  const handwriting = document.querySelector('.booking-handwriting');
  const motionToggle = document.querySelector('#bookingMotionToggle');
  if (!handwriting || !motionToggle) return;
  motionToggle.hidden = false;
  motionToggle.addEventListener('click', () => {
    const stopped = motionToggle.getAttribute('aria-pressed') !== 'true';
    motionToggle.setAttribute('aria-pressed', String(stopped));
    handwriting.classList.toggle('is-motion-stopped', stopped);
  });
  let inView = true;
  const syncMotion = () => handwriting.classList.toggle('is-motion-paused', document.hidden || !inView);
  document.addEventListener('visibilitychange', syncMotion);
  if (window.IntersectionObserver) {
    new window.IntersectionObserver(entries => {
      inView = entries[0].isIntersecting;
      syncMotion();
    }).observe(handwriting);
  }
  syncMotion();
})();
