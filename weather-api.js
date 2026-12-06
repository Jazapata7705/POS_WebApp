const express = require('express');

// Open-Meteo needs no API key. Defaults to College Station, TX; override with WEATHER_LAT / WEATHER_LON.
const LAT = Number(process.env.WEATHER_LAT || 30.628);
const LON = Number(process.env.WEATHER_LON || -96.334);
const CACHE_MS = 10 * 60_000;

const CONDITIONS = [
    [0, 'Clear'], [3, 'Cloudy'], [48, 'Foggy'], [57, 'Drizzle'], [67, 'Rain'],
    [77, 'Snow'], [82, 'Rain showers'], [86, 'Snow showers'], [99, 'Thunderstorms']
];

// WMO weather code -> label (codes are grouped in ascending ranges).
function describe(code) {
    return (CONDITIONS.find(([max]) => code <= max) ?? [0, 'Unknown'])[1];
}

function suggest(temperature, condition) {
    if (/Rain|Drizzle|Thunder/.test(condition)) return 'Rainy day? Treat yourself to a warm milk tea.';
    if (temperature >= 85) return 'Hot out! Cool off with an iced fruit tea.';
    if (temperature <= 55) return 'Chilly today. Try a drink with less ice.';
    return 'Perfect weather for a bubble tea.';
}

function toWeather(data) {
    const temperature = data?.current?.temperature_2m;
    const code = data?.current?.weather_code;
    const high = data?.daily?.temperature_2m_max?.[0];
    const low = data?.daily?.temperature_2m_min?.[0];
    if (![temperature, code, high, low].every(Number.isFinite)) throw new Error('Unexpected weather response');
    const condition = describe(code);
    return {
        temperature: Math.round(temperature),
        high: Math.round(high),
        low: Math.round(low),
        condition,
        suggestion: suggest(temperature, condition)
    };
}

function createWeatherRouter() {
    const router = express.Router();
    let cached = null;
    let cachedAt = 0;

    router.get('/', async (req, res) => {
        res.set('Cache-Control', 'public, max-age=300');
        if (cached && Date.now() - cachedAt < CACHE_MS) return res.json(cached);

        const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
            latitude: LAT, longitude: LON,
            current: 'temperature_2m,weather_code',
            daily: 'temperature_2m_max,temperature_2m_min',
            temperature_unit: 'fahrenheit', timezone: 'auto', forecast_days: 1
        });

        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (!response.ok) throw new Error(`Open-Meteo ${response.status}`);
            cached = toWeather(await response.json());
            cachedAt = Date.now();
            res.json(cached);
        } catch (err) {
            console.error('Weather fetch failed:', err.message);
            // Serve the last good forecast rather than nothing.
            if (cached) return res.json(cached);
            res.set('Cache-Control', 'no-store').status(503).json({ error: 'Weather unavailable.' });
        }
    });

    return router;
}

module.exports = { createWeatherRouter, toWeather };
