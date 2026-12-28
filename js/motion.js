// Slides, and pieces of the page that move into place as they come into view.
(() => {
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

  // Slides. They are a normal swipe row; this adds the dots, the pause button and the moving on.
  const box = document.querySelector('.slides');
  if (box) {
    const row = box.querySelector('.sl'), all = [...row.children], dots = [...box.querySelectorAll('.dots button')], pp = box.querySelector('.pp');
    // at: the slide that is playing. to: where a move by itself or by a dot is heading
    let at = -1, last = 0, to = null, x0 = 0;
    const show = (n) => {
      if (n === at) return; at = n; if (n >= 0) last = n;
      all.forEach((e, i) => e.classList.toggle('on', i === n));
      dots.forEach((d, i) => { d.classList.toggle('on', i === n); i === n ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current'); });
    };
    // the new slide starts its own movement at once, not after it has stopped
    // Own quick move: the browser's smooth scroll is slow and different on every phone.
    let run = 0;
    const stop = () => { cancelAnimationFrame(run); row.style.scrollSnapType = ''; };
    const go = (n) => {
      n = (n + all.length) % all.length; stop(); to = n; show(n);
      const a = row.scrollLeft, z = all[n].offsetLeft - all[0].offsetLeft;
      if (calm) { row.scrollLeft = z; return; }
      row.style.scrollSnapType = 'none';
      let t0 = 0;
      const tick = (t) => { t0 = t0 || t; const p = Math.min(1, (t - t0) / 150); row.scrollLeft = a + (z - a) * (1 - (1 - p) ** 3); if (p < 1) run = requestAnimationFrame(tick); else stop(); };
      run = requestAnimationFrame(tick);
    };
    const pause = (p) => { box.classList.toggle('paused', p); pp.setAttribute('aria-label', p ? 'Play slides' : 'Pause slides'); };
    box.querySelector('.ctl').hidden = false;
    row.addEventListener('scroll', () => {
      const x = row.scrollLeft / row.clientWidth, right = x > x0; x0 = x;
      if (to !== null) { if (Math.abs(x - to) < .02) to = null; return; }
      if (at >= 0) show(Math.max(0, Math.min(all.length - 1, right ? Math.ceil(x - .12) : Math.floor(x + .12)))); // by finger: as soon as the next one peeks in
    }, { passive: true });
    for (const k of ['touchstart', 'pointerdown', 'wheel', 'keydown']) row.addEventListener(k, () => { stop(); to = null; }, { passive: true });
    dots.forEach((d, i) => { d.onclick = () => go(i); d.addEventListener('animationend', () => { if (i === at) go(i + 1); }); });
    pp.onclick = () => pause(!box.classList.contains('paused'));
    pause(calm); if (calm) show(0);
    const why = new Set(['away']), hold = (k, on) => { on ? why.add(k) : why.delete(k); box.classList.toggle('hold', why.size > 0); };
    hold('away', true);
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => {
      const e = es[es.length - 1];
      if (e.intersectionRatio >= .12) { hold('away', false); show(last); } else if (!e.isIntersecting) { hold('away', true); if (!calm) show(-1); }
    }, { threshold: [0, .12] }).observe(row); else { hold('away', false); show(0); }
    row.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && hold('mouse', true)); row.addEventListener('pointerleave', () => hold('mouse', false));
    row.addEventListener('touchstart', () => hold('touch', true), { passive: true });
    for (const t of ['touchend', 'touchcancel']) row.addEventListener(t, () => hold('touch', false));
    box.addEventListener('focusin', (e) => hold('focus', e.target.matches(':focus-visible'))); box.addEventListener('focusout', () => hold('focus', false));
  }

  if (calm || !('IntersectionObserver' in window)) return;
  document.documentElement.classList.add('mo');
  // A piece plays when it is a little way inside the screen and resets only once it is fully off it.
  // The gap between the two lines means that stopping at an edge never makes it flicker.
  const turn = (e, back) => { if (e.matches('.list,.six,.steps,.facts,.faq')) [...e.children].forEach((c, i, a) => c.style.setProperty('--i', back ? a.length - 1 - i : i)); };
  const enter = new IntersectionObserver((es) => es.forEach(({ target: e, isIntersecting, boundingClientRect: r }) => {
    if (!isIntersecting || e.classList.contains('in')) return;
    turn(e, r.top < 0); // coming from below: the lowest line first
    e.classList.add('in'); e.classList.remove('off');
  }), { rootMargin: '-13% 0px -12% 0px' });
  const leave = new IntersectionObserver((es) => es.forEach(({ target: e, isIntersecting }) => {
    if (isIntersecting) return;
    e.classList.add(e.matches('.wrap') ? 'off' : 'mv'); e.classList.remove('in');
  }));
  document.querySelectorAll('main section:not(.phead):not(.slides) :is(h2,.lead,.six,.steps,.list,.facts,.faq,.docs,.three,.veh,.goods,.pane,.box,.band),section.drive,.hero>.wrap,.phead>.wrap').forEach((e) => {
    [...(e.matches('.docs') ? e.querySelectorAll('li') : e.matches('.vp') ? e.querySelectorAll('.vcard li') : e.matches('.wrap,section') ? [] : e.children)].forEach((c, i) => c.style.setProperty('--i', i));
    enter.observe(e); leave.observe(e);
  });
})();
