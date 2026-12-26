/* Framecut — Tactile Studio Interactions */
(() => {
  'use strict';

  /* 1. Scroll-linked navbar timeline ruler & live timecode */
  const head = document.getElementById('head');
  const tc = document.getElementById('tc');
  const floatCta = document.getElementById('floatCta');
  function onScroll() {
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const p = Math.max(0, Math.min(1, window.scrollY / max));
    if (head) head.style.left = `${(p * 100).toFixed(2)}%`;
    if (tc) {
      const totalSec = p * 90;
      const m = Math.floor(totalSec / 60);
      const s = Math.floor(totalSec % 60);
      const f = Math.floor((totalSec - Math.floor(totalSec)) * 24);
      tc.textContent = `00:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}:${String(f).padStart(2,'0')}`;
    }
    if (floatCta) floatCta.classList.toggle('show', window.scrollY > 520);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* 2. Reveal on scroll + count-up */
  const reveals = document.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('in');
        const counter = e.target.querySelector('[data-count]');
        if (counter && !counter.dataset.done) {
          counter.dataset.done = '1';
          const target = parseInt(counter.dataset.count, 10) || 294;
          const start = performance.now();
          const step = (now) => {
            const k = Math.min(1, (now - start) / 900);
            counter.textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
            if (k < 1) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }
        io.unobserve(e.target);
      }
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('in'));
  }

  /* 3. Hero Monitor Shot Switcher */
  const monImg = document.getElementById('monMainImg');
  document.querySelectorAll('[data-mon-src]').forEach((img) => {
    img.addEventListener('click', () => {
      if (monImg) monImg.src = img.getAttribute('data-mon-src');
      document.querySelectorAll('[data-mon-src]').forEach((x) => x.classList.toggle('active', x === img));
    });
  });

  /* 4. Interactive 5-Spot Zoomable Tour */
  const tourZoom = document.getElementById('tourZoom');
  const spots = document.querySelectorAll('.spot');
  const steps = document.querySelectorAll('.tour-steps li');
  function focusStep(idx) {
    steps.forEach((li, i) => li.classList.toggle('active', i === idx));
    spots.forEach((sp, i) => sp.classList.toggle('active', i === idx));
    const li = steps[idx];
    if (!tourZoom || !li) return;
    const z = li.getAttribute('data-zoom');
    if (!z || z === 'reset') {
      tourZoom.style.transformOrigin = '50% 50%';
      tourZoom.style.transform = 'scale(1)';
      return;
    }
    const [x, y, s] = z.split(' ');
    tourZoom.style.transformOrigin = `${x}% ${y}%`;
    tourZoom.style.transform = `scale(${s})`;
  }
  spots.forEach((sp) => sp.addEventListener('click', () => focusStep(parseInt(sp.dataset.step, 10))));
  steps.forEach((li) => {
    li.addEventListener('click', () => focusStep(parseInt(li.dataset.step, 10)));
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusStep(parseInt(li.dataset.step, 10)); }
    });
  });
  tourZoom?.addEventListener('click', (e) => {
    if (!e.target.classList.contains('spot')) {
      tourZoom.style.transform = 'scale(1)';
      steps.forEach((li) => li.classList.remove('active'));
      spots.forEach((sp) => sp.classList.remove('active'));
    }
  });

  /* 5. Looks Bento Tile Live Filter Switcher */
  const looksImg = document.getElementById('looksImg');
  const looksMap = {
    cinema: 'contrast(1.16) saturate(1.26)',
    noir: 'grayscale(1) contrast(1.25)',
    teal: 'hue-rotate(-8deg) saturate(1.38) contrast(1.1)',
    warm: 'sepia(0.26) contrast(1.08) saturate(1.25)'
  };
  document.querySelectorAll('[data-look]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.look;
      if (looksImg) looksImg.style.filter = looksMap[k] || 'none';
      document.querySelectorAll('[data-look]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  /* 6. Dark Room Assistant Interactive Prompt Switcher */
  const aiPrompts = {
    golden: {
      user: 'Trim the first two seconds, put “golden hour” on the opening shot, and fade the music out at the end.',
      items: [
        '<b>Trimmed</b> 2.0s from the start of clip 1',
        '<b>Added title</b> “golden hour” from 00:00 to 00:04',
        '<b>Faded out</b> the soundtrack over the final 3s'
      ]
    },
    captions: {
      user: 'Transcribe this clip in English, highlight punch words in lime, and export an SRT beside the video.',
      items: [
        '<b>Transcribed</b> 42 words locally (Parakeet)',
        '<b>Styled</b> active keywords in electric lime',
        '<b>Exported</b> captions.srt next to project file'
      ]
    },
    grade: {
      user: 'Match clip 2 to the sunset shot, isolate my voice from street noise, and export 4K H.264.',
      items: [
        '<b>Color-matched</b> exposure &amp; warmth across clips',
        '<b>Isolated voice</b> (-14 LUFS loudness target)',
        '<b>Queued export</b> 3840×2160 MP4 · no watermark'
      ]
    }
  };
  const chatUser = document.getElementById('chatUser');
  const chatList = document.getElementById('chatList');
  document.querySelectorAll('[data-ai]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const d = aiPrompts[btn.dataset.ai];
      if (!d) return;
      document.querySelectorAll('[data-ai]').forEach((b) => b.classList.toggle('active', b === btn));
      if (chatUser) chatUser.textContent = d.user;
      if (chatList) chatList.innerHTML = d.items.map((x) => `<li>${x}</li>`).join('');
    });
  });

  /* 7. Live Postgres Waitlist Form */
  const form = document.getElementById('wlForm');
  const status = document.getElementById('wlStatus');
  const api = 'https://framecut-ai-video.hatchable.site/api';
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('wlEmail').value.trim();
    const platform = document.getElementById('wlPlatform').value;
    const btn = document.getElementById('wlBtn');
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Reserving your spot…';
    try {
      const r = await fetch(`${api}/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, platform })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not save');
      if (status) status.textContent = d.message;
      if (!d.duplicate) form.reset();
    } catch (err) {
      if (status) status.textContent = err.message;
    } finally {
      if (btn) btn.disabled = false;
    }
  });
})();
