(() => {
  const root = document.documentElement;

  for (const btn of document.querySelectorAll('[data-copy-target]')) {
    let resetTimer = null;
    const defaultLabel = btn.textContent;
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(target.textContent.trim());
        btn.textContent = 'Copied';
        btn.classList.add('copied');
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.textContent = defaultLabel;
          btn.classList.remove('copied');
        }, 1600);
      } catch {
        btn.textContent = 'Copy failed';
      }
    });
  }

  const tabRoots = document.querySelectorAll('[data-tabs]');
  if (tabRoots.length > 0) root.classList.add('js-tabs');

  for (const container of tabRoots) {
    const buttons = Array.from(container.querySelectorAll('[role="tab"]'));
    const panels = Array.from(container.querySelectorAll('[role="tabpanel"]'));
    const activate = (nextId) => {
      for (const btn of buttons) {
        const selected = btn.getAttribute('aria-controls') === nextId;
        btn.setAttribute('aria-selected', String(selected));
        btn.tabIndex = selected ? 0 : -1;
      }
      for (const panel of panels) {
        panel.hidden = panel.id !== nextId;
      }
    };
    if (buttons[0]) activate(buttons[0].getAttribute('aria-controls'));
    for (const btn of buttons) {
      btn.addEventListener('click', () => activate(btn.getAttribute('aria-controls')));
      btn.addEventListener('keydown', (e) => {
        const idx = buttons.indexOf(btn);
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = buttons[(idx + step + buttons.length) % buttons.length];
        next.focus();
        activate(next.getAttribute('aria-controls'));
      });
    }
  }
})();
