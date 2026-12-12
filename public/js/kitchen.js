
const POLL_MS = 5000;
const WARN_MINUTES = 5;
const LATE_MINUTES = 10;
const NEW_SECONDS = 30;
const SOUND_KEY = 'kitchen-sound-v1';

const board = document.getElementById('kitchen-board');
const empty = document.getElementById('kitchen-empty');
const count = document.getElementById('kitchen-count');
const status = document.getElementById('kitchen-status');
const undo = document.getElementById('kitchen-undo');
const soundButton = document.getElementById('kitchen-sound');
const recentList = document.getElementById('kitchen-recent-list');
const recentCount = document.getElementById('kitchen-recent-count');
const stats = document.getElementById('kitchen-stats');

let lastDoneId = null;
let loadedAt = performance.now();
let knownIds = null;
let audio = null;
let soundOn = true;
let latestOpen = [];
let latestRecent = [];
let lastUpdatedTime = '';
let renderVersion = 0;

try {
    soundOn = localStorage.getItem(SOUND_KEY) !== 'off';
} catch {
    // Keep the default setting if storage is unavailable.
}

async function T(text) {
    return window.POS_TRANSLATION?.translateText
        ? window.POS_TRANSLATION.translateText(
            text,
            window.POS_TRANSLATION.getLanguage()
        )
        : text;
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(className, text, key, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.dataset.key = key;
    node.addEventListener('click', onClick);
    return node;
}

async function showError(message) {
    status.textContent = await T(message);
    status.classList.add('kitchen-status-error');
}

function needsSignIn(res) {
    if (!res.redirected && res.status !== 401) return false;
    location.assign('/kitchen/login');
    return true;
}

document.addEventListener('pointerdown', () => {
    audio ??= new AudioContext();
    audio.resume();
});

function beep() {
    if (!soundOn || !audio) return;

    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.frequency.value = 880;
    gain.gain.value = 0.15;

    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.25);
}

async function renderSound() {
    soundButton.textContent = await T(soundOn ? 'Sound on' : 'Sound off');
    soundButton.setAttribute('aria-pressed', String(soundOn));
}

soundButton.addEventListener('click', async () => {
    soundOn = !soundOn;

    try {
        localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off');
    } catch {
        // The setting still works for this session.
    }

    renderSound();
});

function paintAge(ticket) {
    const seconds = Math.max(
        0,
        Number(ticket.dataset.ageSeconds) +
        Math.floor((performance.now() - loadedAt) / 1000)
    );

    const minutes = Math.floor(seconds / 60);
    const ageElement = ticket.querySelector('.kitchen-age');

    if (ageElement) {
        ageElement.textContent =
            `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    }

    if (minutes >= LATE_MINUTES) {
        ticket.dataset.age = 'late';
    } else if (minutes >= WARN_MINUTES) {
        ticket.dataset.age = 'warn';
    } else {
        delete ticket.dataset.age;
    }
}

async function renderTicket(order) {
    const ticket = el('li', 'kitchen-ticket');
    ticket.dataset.ageSeconds = order.age_seconds;

    if (order.age_seconds < NEW_SECONDS) {
        ticket.classList.add('kitchen-new');
    }

    if (order.started) {
        ticket.classList.add('kitchen-started');
    }

    const head = el('div', 'kitchen-ticket-head');
    const title = el('h2', '', `#${order.order_id}`);

    if (order.age_seconds < NEW_SECONDS) {
        title.append(el('span', 'kitchen-badge', await T('NEW')));
    }

    if (order.started) {
        title.append(
            el('span', 'kitchen-badge kitchen-badge-progress',
                await T('In progress'))
        );
    }

    const age = el('span', 'kitchen-age');
    head.append(title, age);

    const doneCount = order.items.filter(item => item.done).length;
    const progressText = await T('drinks done');
    const progress = el(
        'p',
        'kitchen-progress',
        `${doneCount}/${order.items.length} ${progressText}`
    );

    const bar = el('progress', 'kitchen-progress-bar');
    bar.max = order.items.length;
    bar.value = doneCount;
    bar.setAttribute('aria-hidden', 'true');
    progress.append(bar);

    const items = el('ul', 'kitchen-items');

    for (const item of order.items) {
        const mods = [];

        if (!item.isWater) {
            if (item.cupSize) {
                mods.push(await T(
                    `${item.cupSize[0].toUpperCase()}${item.cupSize.slice(1)}`
                ));
            }

            if (item.temperature) {
                mods.push(await T(item.temperature));
            }

            if (item.sugar) {
                mods.push(`${item.sugar} ${await T('sugar')}`);
            }

            if (item.ice && item.temperature !== 'Hot') {
                mods.push(await T(item.ice));
            }

            for (const addon of item.addons || []) {
                const addonName = addon === 'boba' ? 'Tapioca Pearls' : addon.replaceAll('-', ' ');
                mods.push(await T(addonName));
            }
        }

        const toggle = button(
            'kitchen-item',
            '',
            `item-${item.id}`,
            () => act(`/kitchen/items/${item.id}/toggle`, toggle)
        );

        toggle.setAttribute('aria-pressed', String(item.done));
        toggle.append(
            el('strong', 'kitchen-qty', `${item.quantity}×`),
            ` ${await T(item.name)}`
        );

        if (mods.length) {
            toggle.append(el('span', 'kitchen-mods', mods.join(' · ')));
        }

        const row = el('li');
        row.append(toggle);
        items.append(row);
    }

    const actions = el('div', 'kitchen-actions');

    if (!order.started) {
        actions.append(
            button(
                'kitchen-start',
                await T('Start'),
                `start-${order.order_id}`,
                event => act(
                    `/kitchen/orders/${order.order_id}/start`,
                    event.currentTarget
                )
            )
        );
    }

    const done = button(
        'kitchen-done',
        await T('Done'),
        `done-${order.order_id}`,
        () => complete(order.order_id, ticket, done)
    );

    done.setAttribute(
        'aria-label',
        await T(`Mark order ${order.order_id} done`)
    );

    actions.append(done);
    ticket.append(head, progress, items, actions);

    paintAge(ticket);
    return ticket;
}

async function renderRecent(order) {
    const row = el('li', 'kitchen-recent-row');
    const minutes = Math.floor(order.done_seconds_ago / 60);

    const text = el(
        'span',
        '',
        `#${order.order_id} · ${await T(order.summary)}`
    );

    const timeText = minutes < 1
        ? await T('just now')
        : `${minutes} ${await T('min ago')}`;

    text.append(el('span', 'kitchen-mods', timeText));

    row.append(
        text,
        button(
            'kitchen-signout',
            await T('Recall'),
            `recall-${order.order_id}`,
            event => act(
                `/kitchen/orders/${order.order_id}/reopen`,
                event.currentTarget
            )
        )
    );

    return row;
}

async function renderStats(open) {
    if (open.length === 0) {
        stats.textContent = '';
        return;
    }

    const avg = open.reduce(
        (sum, order) => sum + order.age_seconds,
        0
    ) / open.length;

    const oldest = open.reduce(
        (a, b) => b.age_seconds > a.age_seconds ? b : a
    );

    const averageText = await T('Avg wait');
    const oldestText = await T('Oldest');

    stats.textContent =
        `${averageText} ${Math.round(avg / 60)} ${await T('min')} · ` +
        `${oldestText} #${oldest.order_id} ` +
        `(${Math.floor(oldest.age_seconds / 60)} ${await T('min')})`;
}

async function renderBoard() {
    const thisRender = ++renderVersion;
    const focusedKey = document.activeElement?.dataset?.key;

    const tickets = await Promise.all(latestOpen.map(renderTicket));
    const recentRows = await Promise.all(latestRecent.map(renderRecent));

    if (thisRender !== renderVersion) return;

    board.replaceChildren(...tickets);
    recentList.replaceChildren(...recentRows);

    if (focusedKey) {
        document.querySelector(`[data-key="${focusedKey}"]`)?.focus();
    }

    count.textContent = latestOpen.length;
    recentCount.textContent = latestRecent.length;
    empty.hidden = latestOpen.length > 0;

    await renderStats(latestOpen);

    if (lastUpdatedTime) {
        status.textContent =
            `${await T('Updated')} ${lastUpdatedTime}`;
    }

    renderSound();
}

async function load() {
    try {
        const res = await fetch('/kitchen/orders', {
            headers: { Accept: 'application/json' }
        });

        if (needsSignIn(res)) return;

        if (!res.ok) {
            showError(
                `Server error (${res.status}). Check the server log. Retrying…`
            );
            return;
        }

        const { open, recent } = await res.json();

        loadedAt = performance.now();

        const ids = new Set(open.map(order => order.order_id));

        if (knownIds && open.some(order => !knownIds.has(order.order_id))) {
            beep();
        }

        knownIds = ids;
        latestOpen = open;
        latestRecent = recent;

        lastUpdatedTime = new Date().toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit'
        });

        await renderBoard();
        status.classList.remove('kitchen-status-error');

    } catch {
        showError('Connection lost. Retrying…');
    }
}

async function post(path) {
    const res = await fetch(path, { method: 'POST' });

    if (needsSignIn(res)) return null;
    return res;
}

async function act(path, control) {
    const key = control.dataset.key;
    control.disabled = true;

    try {
        const res = await post(path);
        if (!res) return;

        if (!res.ok && res.status !== 404) {
            throw new Error(res.status);
        }

        await load();

        if (key) {
            document.querySelector(`[data-key="${key}"]`)?.focus();
        }

    } catch {
        control.disabled = false;
        showError('That change did not save. Try again.');
    }
}

async function complete(orderId, ticket, doneButton) {
    doneButton.disabled = true;

    try {
        const res = await post(`/kitchen/orders/${orderId}/complete`);
        if (!res) return;

        if (!res.ok && res.status !== 404) {
            throw new Error(res.status);
        }

        ticket.classList.add('kitchen-leaving');

        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            await new Promise(resolve => setTimeout(resolve, 250));
        }

        ticket.remove();

        count.textContent = board.children.length;
        empty.hidden = board.children.length > 0;

        lastDoneId = orderId;
        undo.textContent = await T(`Undo #${orderId}`);
        undo.hidden = false;

        load();

    } catch {
        doneButton.disabled = false;
        showError(`Could not mark #${orderId} done. Try again.`);
    }
}

undo.addEventListener('click', async () => {
    if (lastDoneId === null) return;

    await act(`/kitchen/orders/${lastDoneId}/reopen`, undo);

    if (!undo.disabled) return;

    undo.hidden = true;
    undo.disabled = false;
    lastDoneId = null;
});

document.addEventListener('pos-language-changed', event => {
    if (event.detail?.phase === 'complete') {
        renderBoard();
    }
});

renderSound();
load();

setInterval(load, POLL_MS);

setInterval(() => {
    board.querySelectorAll('.kitchen-ticket').forEach(paintAge);
}, 1000);
