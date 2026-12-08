function setupMysteryDrink(addToCart) {
    const dialog = document.getElementById('mystery-dialog');
    const opener = document.getElementById('open-mystery-drink');
    const wheel = document.getElementById('mystery-wheel');
    const options = document.getElementById('mystery-options');
    const heading = document.getElementById('mystery-step');
    const status = document.getElementById('mystery-status');
    const results = document.getElementById('mystery-results');
    const spin = document.getElementById('mystery-spin');
    const finishOptions = document.getElementById('mystery-finish-options');
    const cupSize = document.getElementById('mystery-cup-size');
    const temperature = document.getElementById('mystery-temperature');
    const palette = ['#F2B8C6', '#E9A3B8', '#F5C9D4', '#DF91AB', '#EFB0C3', '#D984A1'];

    let round = 0;
    let steps = [];
    let current = 0;
    let line;
    let animation;

    function updateFinalChoice() {
        if (!line) return;
        line.size = cupSize.value;
        line.temperature = temperature.value;
        line.mysteryIce ??= line.ice;
        line.ice = line.temperature === 'Hot' ? 'No ice' : line.mysteryIce;

        const iceResult = Array.from(results.children).find(item =>
            item.textContent.startsWith('Ice level:')
        );
        if (iceResult) iceResult.textContent = `Ice level: ${line.ice}`;

        if (!steps[current]) {
            const sizeExtra = CUP_SIZE_EXTRA_CENTS[line.size] || 0;
            spin.textContent = `Add to order · ${formatMoney(line.baseCents + sizeExtra)}`;
        }
    }

   function showStep() {
        const step = steps[current];
        wheel.replaceChildren();

        const hub = document.createElement('div');
        hub.className = 'mystery-wheel-hub';
        wheel.append(hub);

        options.replaceChildren();
        wheel.style.transform = '';

        if (!step) {
            wheel.parentElement.hidden = true;
            finishOptions.hidden = false;
            heading.textContent = 'Your drink is ready';
            updateFinalChoice();
            return;
        }

        finishOptions.hidden = true;
        wheel.parentElement.hidden = false;
        heading.textContent = step.title;
        spin.textContent = 'Spin';

        const angle = 360 / step.options.length;
        const segments = step.options.map((label, index) => {
            const item = document.createElement('li');
            item.textContent = label;
            options.append(item);

            const marker = document.createElement('span');
            marker.textContent = index + 1;
            const radians = (index + 0.5) * angle * Math.PI / 180;
            marker.style.left = `${50 + 36 * Math.sin(radians)}%`;
            marker.style.top = `${50 - 36 * Math.cos(radians)}%`;
            wheel.append(marker);

            const color = palette[index % palette.length];
            return `${color} ${index * angle}deg ${(index + 1) * angle}deg`;
        });

        wheel.style.background = `conic-gradient(${segments.join(',')})`;
    }

    async function loadWheel() {
        const activeRound = ++round;
        current = 0;
        steps = [];
        line = null;
        cupSize.value = 'small';
        temperature.value = 'Cold';
        const hotOption = [...temperature.options].find(option => option.value === 'Hot');
        hotOption.hidden = false;
        hotOption.disabled = false;
        finishOptions.hidden = true;
        results.replaceChildren();
        options.replaceChildren();
        wheel.parentElement.hidden = true;
        heading.textContent = 'Loading available drinks';
        status.textContent = '';
        spin.disabled = true;

        try {
            const response = await fetch('/api/kiosk/mystery-drink');
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            if (activeRound !== round) return;

            line = data.line;
            line.mysteryIce = line.ice;
            const hotOption = [...temperature.options].find(option => option.value === 'Hot');
            hotOption.hidden = !line.supportsHot;
            hotOption.disabled = !line.supportsHot;
            temperature.value = 'Cold';
            const drinkIndex = data.drinks.findIndex(drink => drink.id === line.id);
            const label = id => ADD_ONS_BY_ID.get(id).label;

            steps = [
                { title: 'Drink category', options: data.categories, result: data.category },
                {
                    title: 'Drink',
                    options: data.drinks.map(drink => drink.name),
                    result: data.drinks[drinkIndex].name,
                    winner: drinkIndex
                },
                { title: 'Sugar level', options: data.sugarOptions, result: line.sugar },
                { title: 'Ice level', options: data.iceOptions, result: line.ice },
                {
                    title: 'Number of add-ons',
                    options: ['1', '2', '3', '4'],
                    result: String(line.addons.length),
                    remaining: line.addons.length
                },
                ...line.addons.map((id, index) => ({
                    title: `Add-on ${index + 1} of ${line.addons.length}`,
                    options: data.addonOptions
                        .filter(option => !line.addons.slice(0, index).includes(option))
                        .map(label),
                    result: label(id),
                    remaining: line.addons.length - index - 1
                }))
            ];

            updateFinalChoice();

            showStep();
        } catch (error) {
            if (activeRound !== round) return;
            heading.textContent = 'Mystery Drink unavailable';
            status.textContent = error.message || 'Could not load the wheel.';
            spin.textContent = 'Try again';
        } finally {
            if (activeRound === round) spin.disabled = false;
        }
    }

    opener.addEventListener('click', () => {
        dialog.showModal();
        loadWheel();
    });

    cupSize.addEventListener('change', updateFinalChoice);
    temperature.addEventListener('change', updateFinalChoice);

    dialog.addEventListener('close', () => {
        round += 1;
        animation?.cancel();
    });

    spin.addEventListener('click', async () => {
        if (!line) {
            loadWheel();
            return;
        }

        const step = steps[current];

        if (!step) {
            updateFinalChoice();
            if (addToCart(line)) dialog.close();
            else status.textContent = 'Could not save your drink. Try adding it again.';
            return;
        }

        const activeRound = round;
        const winner = step.winner ?? step.options.indexOf(step.result);
        const rotation = 1800 - (winner + 0.5) * 360 / step.options.length;
        spin.disabled = true;
        status.textContent = 'Spinning';

        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            animation = wheel.animate(
                [{ transform: 'rotate(0deg)' }, { transform: `rotate(${rotation}deg)` }],
                { duration: 850, easing: 'cubic-bezier(.15,.65,.25,1)', fill: 'forwards' }
            );

            try {
                await animation.finished;
                await new Promise(resolve => setTimeout(resolve, 350));
            } catch {
                return;
            }
        }

        if (round !== activeRound || !dialog.open) return;
        animation?.cancel();

        const result = `${step.title}: ${step.result}`;
        const item = document.createElement('li');
        item.textContent = result;
        results.append(item);

        status.textContent = step.remaining === undefined
            ? result
            : `${result}. Add-ons remaining: ${step.remaining}.`;

        current += 1;
        showStep();
        spin.disabled = false;
        spin.focus();
    });
}