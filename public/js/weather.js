
(async () => {
    const box = document.getElementById('kiosk-weather');
    if (!box) return;

    // Default location: College Station, TX
    const LAT = 30.628;
    const LON = -96.334;

    const CONDITIONS = [
        [0, 'Clear'],
        [3, 'Cloudy'],
        [48, 'Foggy'],
        [57, 'Drizzle'],
        [67, 'Rain'],
        [77, 'Snow'],
        [82, 'Rain showers'],
        [86, 'Snow showers'],
        [99, 'Thunderstorms']
    ];

    function describe(code) {
        return (
            CONDITIONS.find(([max]) => code <= max)
            ?? [0, 'Unknown']
        )[1];
    }

    function suggest(temperature, condition) {
        if (/Rain|Drizzle|Thunder/.test(condition)) {
            return 'Rainy day? Treat yourself to a warm milk tea.';
        }

        if (temperature >= 85) {
            return 'Hot out! Cool off with an iced fruit tea.';
        }

        if (temperature <= 55) {
            return 'Chilly today. Try a drink with less ice.';
        }

        return 'Perfect weather for a bubble tea.';
    }

    function toWeather(data) {
        const temperature = data?.current?.temperature_2m;
        const code = data?.current?.weather_code;
        const high = data?.daily?.temperature_2m_max?.[0];
        const low = data?.daily?.temperature_2m_min?.[0];

        if (![temperature, code, high, low].every(Number.isFinite)) {
            throw new Error('Unexpected weather response');
        }

        const condition = describe(code);

        return {
            temperature: Math.round(temperature),
            high: Math.round(high),
            low: Math.round(low),
            condition,
            suggestion: suggest(temperature, condition)
        };
    }

    // Fetch directly from Open-Meteo using the customer's browser.
    async function fetchDirectWeather() {
        const url =
            'https://api.open-meteo.com/v1/forecast?' +
            new URLSearchParams({
                latitude: LAT,
                longitude: LON,
                current: 'temperature_2m,weather_code',
                daily: 'temperature_2m_max,temperature_2m_min',
                temperature_unit: 'fahrenheit',
                timezone: 'auto',
                forecast_days: 1
            });

        const response = await fetch(url, {
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error(`Open-Meteo ${response.status}`);
        }

        return toWeather(await response.json());
    }

    // Retain the existing backend API as a fallback.
    async function fetchBackendWeather() {
        const response = await fetch('/api/kiosk/weather', {
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error(`Backend weather API ${response.status}`);
        }

        return response.json();
    }

    async function getWeather() {
        const CACHE_KEY = 'pos-kiosk-weather';
        const CACHE_MS = 10 * 60 * 1000;

        let cached = null;

        // Reuse recent weather data to reduce API requests.
        try {
            cached = JSON.parse(localStorage.getItem(CACHE_KEY));

            if (
                cached?.weather &&
                Date.now() - cached.timestamp < CACHE_MS
            ) {
                return cached.weather;
            }
        } catch (error) {
            console.warn('Weather cache unavailable:', error);
        }

        let weather;

        try {
            weather = await fetchDirectWeather();
        } catch (error) {
            console.warn('Direct weather request failed:', error);

            try {
                weather = await fetchBackendWeather();
            } catch (backendError) {
                console.warn('Backend weather request failed:', backendError);

                // Use recent cached data if both requests fail.
                if (
                    cached?.weather &&
                    Date.now() - cached.timestamp < 60 * 60 * 1000
                ) {
                    return cached.weather;
                }

                throw backendError;
            }
        }

        try {
            localStorage.setItem(
                CACHE_KEY,
                JSON.stringify({
                    weather,
                    timestamp: Date.now()
                })
            );
        } catch (error) {
            console.warn('Could not cache weather:', error);
        }

        return weather;
    }

    try {
        const w = await getWeather();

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
