
(() => {
    'use strict';

    const toggle = document.getElementById('kitchen-accessibility-toggle');
    const panel = document.getElementById('kitchen-accessibility-panel');

    const decreaseButton = document.getElementById('kitchen-text-decrease');
    const increaseButton = document.getElementById('kitchen-text-increase');
    const textSizeOutput = document.getElementById('kitchen-text-size');

    const contrastButton = document.getElementById('kitchen-contrast-toggle');

    if (!toggle || !panel) return;

    const MIN_SCALE = 0.8;
    const MAX_SCALE = 1.5;
    const SCALE_STEP = 0.1;

    const SCALE_KEY = 'kitchen-accessibility-text-scale';
    const CONTRAST_KEY = 'kitchen-accessibility-high-contrast';

    function readStorage(key, fallback) {
        try {
            const value = localStorage.getItem(key);
            return value === null ? fallback : value;
        } catch {
            return fallback;
        }
    }

    function saveStorage(key, value) {
        try {
            localStorage.setItem(key, String(value));
        } catch {
            // Accessibility controls still work if storage is unavailable.
        }
    }

    let savedScale = Number(readStorage(SCALE_KEY, '1'));

    if (!Number.isFinite(savedScale)) {
        savedScale = 1;
    }

    let textScale = Math.min(
        MAX_SCALE,
        Math.max(MIN_SCALE, savedScale)
    );

    let highContrast =
        readStorage(CONTRAST_KEY, 'false') === 'true';

    function updateTextScale() {
        document.documentElement.style.setProperty(
            '--kitchen-text-scale',
            textScale
        );

        textSizeOutput.value = `${Math.round(textScale * 100)}%`;
        textSizeOutput.textContent = `${Math.round(textScale * 100)}%`;

        decreaseButton.disabled = textScale <= MIN_SCALE;
        increaseButton.disabled = textScale >= MAX_SCALE;

        saveStorage(SCALE_KEY, textScale);
    }

    function updateContrast() {
        document.body.classList.toggle(
            'kitchen-high-contrast',
            highContrast
        );

        contrastButton.setAttribute(
            'aria-pressed',
            String(highContrast)
        );

        contrastButton.textContent = highContrast
            ? 'High contrast on'
            : 'High contrast';

        saveStorage(CONTRAST_KEY, highContrast);
    }

    function setPanelOpen(open) {
        panel.hidden = !open;

        toggle.setAttribute(
            'aria-expanded',
            String(open)
        );
    }

    toggle.addEventListener('click', () => {
        setPanelOpen(panel.hidden);
    });

    decreaseButton.addEventListener('click', () => {
        textScale = Math.max(
            MIN_SCALE,
            Math.round((textScale - SCALE_STEP) * 10) / 10
        );

        updateTextScale();
    });

    increaseButton.addEventListener('click', () => {
        textScale = Math.min(
            MAX_SCALE,
            Math.round((textScale + SCALE_STEP) * 10) / 10
        );

        updateTextScale();
    });

    contrastButton.addEventListener('click', () => {
        highContrast = !highContrast;
        updateContrast();
    });

    // Close the panel when clicking outside the accessibility controls.
    document.addEventListener('click', event => {
        if (!event.target.closest('.kitchen-accessibility')) {
            setPanelOpen(false);
        }
    });

    // Escape closes the panel and returns focus to its toggle.
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) {
            setPanelOpen(false);
            toggle.focus();
        }
    });

    // Apply saved settings on page load.
    updateTextScale();
    updateContrast();
    setPanelOpen(false);
})();
