(async () => {
    const box = document.getElementById('kiosk-weather');
    if (!box) return;

    try {
        const response = await fetch('/api/kiosk/weather');
        if (!response.ok) return; // keep the widget hidden if weather is down
        const w = await response.json();

        const span = (text, i18n) => {
            const el = document.createElement('span');
            el.textContent = text;
            if (i18n) el.dataset.i18n = text;
            return el;
        };

        box.replaceChildren(
            span(`${w.temperature}°F `),
            span(w.condition, true),
            span(` · H ${w.high}° L ${w.low}° · `),
            span(w.suggestion, true)
        );
        box.hidden = false;
        window.POS_TRANSLATION?.translatePage?.(box);
    } catch (error) {
        console.warn('Could not load weather:', error);
    }
})();
