(function () {
  const track = document.getElementById('mkm-secnav-track');
  const row = track?.closest('.mkm-secnav-inner');
  const slider = document.getElementById('mkm-secnav-slider');
  const links = Array.from(document.querySelectorAll('.mkm-secnav-link[href^="#"]'));

  function moveSlider(active) {
    if (!track || !slider || !active) return;
    if (window.innerWidth <= 640) {
      const visible = row.getBoundingClientRect();
      const pill = active.getBoundingClientRect();
      if (pill.left < visible.left || pill.right > visible.right) {
        row.scrollTo({
          left: row.scrollLeft + (pill.left + pill.right - visible.left - visible.right) / 2,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
      }
      return;
    }

    track.classList.add('has-slider');
    slider.style.width = `${active.offsetWidth}px`;
    slider.style.transform = `translate3d(${active.offsetLeft - 4}px, 0, 0)`;
    slider.style.opacity = '1';
  }

  function setActive(link) {
    if (!link) return;
    links.forEach((l) => {
      const on = l === link;
      l.classList.toggle('is-active', on);
      if (on) l.setAttribute('aria-current', 'location');
      else l.removeAttribute('aria-current');
    });
    moveSlider(link);
  }

  function syncFromHash() {
    const hash = window.location.hash;
    if (!hash) return false;
    const match = links.find((l) => l.getAttribute('href') === hash);
    if (match) {
      setActive(match);
      return true;
    }
    return false;
  }

  const sections = links
    .map((l) => ({ link: l, el: document.querySelector(l.getAttribute('href')) }))
    .filter((s) => s.el);

  if (sections.length) {
    const syncAtRest = () => {
      const bottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      const line = document.querySelector('.mkm-topbar').offsetHeight + 20;
      const current = bottom ? links.at(-1) : links.filter(link =>
        document.getElementById(link.hash.slice(1)).getBoundingClientRect().top <= line
      ).at(-1) || links[0];
      setActive(current);
    };
    document.addEventListener('scrollend', syncAtRest);
    const atBottom = () => scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    document.addEventListener('scroll', () => {
      if (atBottom()) syncAtRest();
    }, { passive: true });
    let lockUntil = 0;
    links.forEach((l) => {
      l.addEventListener('click', () => {
        lockUntil = Date.now() + 700;
        setActive(l);
      });
    });

    if ('IntersectionObserver' in window) {
      const obs = new IntersectionObserver(
        (entries) => {
          if (atBottom()) return syncAtRest();
          if (Date.now() < lockUntil) return;
          const visible = entries
            .filter((e) => e.isIntersecting)
            .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
          if (visible[0]) {
            const match = sections.find((s) => s.el === visible[0].target);
            if (match) setActive(match.link);
          }
        },
        { rootMargin: '-20% 0px -65% 0px', threshold: [0, 0.25, 0.6] }
      );
      sections.forEach((s) => obs.observe(s.el));
    }

    const syncCurrent = () => {
      const current = links.find((l) => l.classList.contains('is-active')) || links[0];
      moveSlider(current);
    };

    window.addEventListener('resize', syncCurrent);
    window.addEventListener('load', () => {
      if (!syncFromHash()) syncCurrent();
    });
    window.addEventListener('hashchange', syncFromHash);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(syncCurrent);
    }

    requestAnimationFrame(() => {
      if (!syncFromHash()) setActive(links.find((l) => l.classList.contains('is-active')) || links[0]);
    });
  }

  const copyBtn = document.getElementById('copy-clone');
  const cloneCmd = document.getElementById('clone-cmd');
  if (copyBtn && cloneCmd) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cloneCmd.textContent.trim());
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1800);
      } catch {
        copyBtn.textContent = 'Select';
      }
    });
  }
})();
