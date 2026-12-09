const slides = [...document.querySelectorAll('.slide')];
const counter = document.querySelector('#slide-counter');
const progress = document.querySelector('#progress-fill');
const chapter = document.querySelector('#chapter-label');
const announcer = document.querySelector('#slide-announcer');
const previousButton = document.querySelector('#prev-slide');
const nextButton = document.querySelector('#next-slide');
const fullscreenButton = document.querySelector('#fullscreen');
let activeIndex = Math.max(0, slides.findIndex((slide) => `#${slide.id}` === window.location.hash));
let touchStart = null;

function setSlide(index, { updateHash = true } = {}) {
  activeIndex = Math.max(0, Math.min(slides.length - 1, index));
  slides.forEach((slide, slideIndex) => {
    const active = slideIndex === activeIndex;
    slide.classList.toggle('active', active);
    slide.setAttribute('aria-hidden', String(!active));
  });

  const current = slides[activeIndex];
  const displayIndex = String(activeIndex + 1).padStart(2, '0');
  counter.innerHTML = `${displayIndex} <i>/</i> ${String(slides.length).padStart(2, '0')}`;
  progress.style.width = `${((activeIndex + 1) / slides.length) * 100}%`;
  chapter.textContent = current.dataset.chapter;
  announcer.textContent = `${current.querySelector('h1, h2')?.textContent.replace(/\s+/g, ' ').trim() || ''} · 슬라이드 ${activeIndex + 1}/${slides.length}`;
  previousButton.disabled = activeIndex === 0;
  nextButton.disabled = activeIndex === slides.length - 1;
  if (updateHash && window.location.hash !== `#${current.id}`) {
    history.replaceState(null, '', `#${current.id}`);
  }
  current.scrollTop = 0;
}

previousButton.addEventListener('click', () => setSlide(activeIndex - 1));
nextButton.addEventListener('click', () => setSlide(activeIndex + 1));

document.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
  if (typing || event.altKey || event.ctrlKey || event.metaKey) return;
  if (['ArrowRight', 'PageDown', ' '].includes(event.key)) {
    event.preventDefault();
    setSlide(activeIndex + 1);
  } else if (['ArrowLeft', 'PageUp'].includes(event.key)) {
    event.preventDefault();
    setSlide(activeIndex - 1);
  } else if (event.key === 'Home') {
    event.preventDefault();
    setSlide(0);
  } else if (event.key === 'End') {
    event.preventDefault();
    setSlide(slides.length - 1);
  } else if (event.key.toLowerCase() === 'f') {
    toggleFullscreen();
  } else if (event.key === 'Escape' && document.fullscreenElement) {
    document.exitFullscreen?.();
  }
});

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.();
  }
}
fullscreenButton.addEventListener('click', toggleFullscreen);

document.addEventListener('touchstart', (event) => {
  if (event.touches.length === 1) touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });
document.addEventListener('touchend', (event) => {
  if (!touchStart || !event.changedTouches.length) return;
  const deltaX = event.changedTouches[0].clientX - touchStart.x;
  const deltaY = event.changedTouches[0].clientY - touchStart.y;
  if (Math.abs(deltaX) > 65 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) {
    setSlide(activeIndex + (deltaX < 0 ? 1 : -1));
  }
  touchStart = null;
}, { passive: true });

window.addEventListener('hashchange', () => {
  const targetIndex = slides.findIndex((slide) => `#${slide.id}` === window.location.hash);
  if (targetIndex >= 0 && targetIndex !== activeIndex) setSlide(targetIndex, { updateHash: false });
});

setSlide(activeIndex, { updateHash: false });
