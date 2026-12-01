(() => {
    const toggle = document.getElementById('cashier-accessibility-toggle');
    const panel = document.getElementById('cashier-accessibility-panel');
    const decrease = document.getElementById('cashier-text-decrease');
    const increase = document.getElementById('cashier-text-increase');
    const sizeLabel = document.getElementById('cashier-text-size');
    const contrastToggle = document.getElementById('cashier-contrast-toggle');
    const reset = document.getElementById('cashier-accessibility-reset');
    if (!toggle || !panel || !decrease || !increase || !sizeLabel || !contrastToggle || !reset) return;

    const root = document.documentElement;
    const sizes = [100, 125, 150, 175, 200];
    const SIZE_KEY = 'cashier-text-size';
    const CONTRAST_KEY = 'cashier-high-contrast';

    // Storage can throw (private mode, blocked site data); settings still work for this page.
    function read(key) {
        try { return localStorage.getItem(key); } catch { return null; }
    }
    function save(key, value) {
        try { localStorage.setItem(key, String(value)); } catch {}
    }

    let size = sizes.includes(Number(read(SIZE_KEY))) ? Number(read(SIZE_KEY)) : 100;
    let highContrast = read(CONTRAST_KEY) === 'true';

    function render() {
        root.style.fontSize = `${size}%`;
        root.dataset.cashierTextSize = String(size);
        sizeLabel.value = `${size}%`;
        decrease.disabled = size === sizes[0];
        increase.disabled = size === sizes.at(-1);
        root.toggleAttribute('data-cashier-high-contrast', highContrast);
        contrastToggle.setAttribute('aria-pressed', String(highContrast));
        contrastToggle.textContent = highContrast ? 'High contrast on' : 'High contrast';
        save(SIZE_KEY, size);
        save(CONTRAST_KEY, highContrast);
    }

    function setPanelOpen(open) {
        panel.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        if (open) {
            panel.querySelector('button:not(:disabled)')?.focus();
        } else {
            toggle.focus();
        }
    }

    function step(direction) {
        const next = sizes[sizes.indexOf(size) + direction];
        if (next === undefined) return;
        size = next;
        render();
        // The button just pressed can become disabled at the end of the range; keep focus in the panel.
        if (document.activeElement?.disabled) (direction > 0 ? decrease : increase).focus();
    }

    toggle.addEventListener('click', () => setPanelOpen(panel.hidden));
    decrease.addEventListener('click', () => step(-1));
    increase.addEventListener('click', () => step(1));
    contrastToggle.addEventListener('click', () => {
        highContrast = !highContrast;
        render();
    });
    reset.addEventListener('click', () => {
        size = 100;
        highContrast = false;
        render();
        increase.focus();
    });

    document.addEventListener('keydown', event => {
        // Only when focus is in the panel, so Escape still closes the payment/rewards dialogs.
        if (event.key === 'Escape' && !panel.hidden &&
            (panel.contains(document.activeElement) || document.activeElement === toggle)) {
            event.preventDefault();
            setPanelOpen(false);
        }
    });

    render();
})();
