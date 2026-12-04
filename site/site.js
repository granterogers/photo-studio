// Photo Studio website: menu, reveal on scroll, copy buttons, latest version, and a screenshot lightbox.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // Nav border once scrolled; mobile menu.
  const nav = $('#nav');
  const onScroll = () => nav && nav.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  const menu = $('[data-menu]');
  const links = $('[data-links]');
  if (menu && links) {
    menu.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      menu.setAttribute('aria-expanded', String(open));
    });
    links.addEventListener('click', (e) => e.target.closest('a') && links.classList.remove('open'));
  }

  // Reveal sections (and tilt the hero window flat) as they come into view.
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))), { threshold: 0.12 })
    : null;
  $$('.reveal, [data-showcase]').forEach((el) => (io ? io.observe(el) : el.classList.add('in')));

  // Copy buttons.
  $$('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      const text = $(b.dataset.copy).textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const r = document.createRange();
        r.selectNodeContents($(b.dataset.copy));
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        document.execCommand('copy');
      }
      b.textContent = 'Copied';
      b.classList.add('done');
      setTimeout(() => ((b.textContent = 'Copy'), b.classList.remove('done')), 1800);
    }),
  );

  // The latest version and its download, from GitHub (cached for an hour; the page works without it).
  const show = (tag, exe) => {
    $$('[data-version]').forEach((el) => (el.textContent = tag));
    $$('[data-version-small]').forEach((el) => (el.textContent = tag));
    $$('[data-version-plain]').forEach((el) => (el.textContent = tag));
    if (exe) $$('[data-download]').forEach((a) => (a.href = exe));
  };
  try {
    const cached = JSON.parse(localStorage.getItem('ps-latest') || 'null');
    if (cached && Date.now() - cached.at < 3600e3) show(cached.tag, cached.exe);
    else
      fetch('https://api.github.com/repos/granterogers/photo-studio/releases/latest')
        .then((r) => (r.ok ? r.json() : null))
        .then((rel) => {
          if (!rel) return;
          const exe = (rel.assets || []).find((a) => /\.exe$/i.test(a.name))?.browser_download_url || null;
          show(rel.tag_name, exe);
          try {
            localStorage.setItem('ps-latest', JSON.stringify({ tag: rel.tag_name, exe, at: Date.now() }));
          } catch {}
        })
        .catch(() => {});
  } catch {}

  // Lightbox for every [data-zoom] (or .tile) image, with arrows, swipe and Esc.
  const lb = $('[data-lightbox]');
  if (!lb) return;
  const img = $('img', lb);
  const cap = $('.cap', lb);
  let items = [];
  let at = 0;
  const visible = () => $$('[data-zoom]').filter((el) => el.offsetParent !== null);
  const open = (el) => {
    items = visible();
    at = Math.max(0, items.indexOf(el));
    render();
    lb.classList.add('open');
    document.body.style.overflow = 'hidden';
    $('[data-lb-close]', lb).focus();
  };
  const render = () => {
    const el = items[at];
    img.src = el.dataset.zoom;
    img.alt = el.querySelector('img')?.alt || '';
    cap.textContent = el.dataset.cap || img.alt;
  };
  const close = () => {
    lb.classList.remove('open');
    document.body.style.overflow = '';
    items[at]?.focus?.();
  };
  const step = (d) => {
    at = (at + d + items.length) % items.length;
    render();
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-zoom]');
    if (el) open(el);
  });
  $$('[data-zoom]').forEach((el) => {
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open(el)));
  });
  $('[data-lb-close]', lb).addEventListener('click', close);
  $('[data-lb-prev]', lb).addEventListener('click', () => step(-1));
  $('[data-lb-next]', lb).addEventListener('click', () => step(1));
  lb.addEventListener('click', (e) => e.target === lb && close());
  addEventListener('keydown', (e) => {
    if (!lb.classList.contains('open')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
  });
  let x0 = null;
  lb.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
  lb.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    x0 = null;
  });
})();
