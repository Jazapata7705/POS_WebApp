const CART_KEY = 'drink-cart-v1';
const CONFIRMED_ORDER_KEY = 'drink-confirmed-order-v1';

const ADD_ONS = [
    { id: 'boba', label: 'Tapioca Pearls', priceCents: 50 },
    { id: 'grass-jelly', label: 'Grass jelly', priceCents: 50 },
    { id: 'pudding', label: 'Pudding', priceCents: 50 },
    { id: 'aloe-vera', label: 'Aloe vera', priceCents: 50 },
    { id: 'lychee-jelly', label: 'Lychee jelly', priceCents: 50 },
    { id: 'coconut-jelly', label: 'Coconut jelly', priceCents: 50 },
    { id: 'crystal-boba', label: 'Crystal boba', priceCents: 50 },
    { id: 'cheese-foam', label: 'Cheese foam', priceCents: 100 },
    { id: 'crema', label: 'Crema', priceCents: 50 }
];

const ADD_ONS_BY_ID = new Map(ADD_ONS.map(addon => [addon.id, addon]));
const CUP_SIZE_EXTRA_CENTS = { small: 0, medium: 50, large: 100 };

function isWaterName(name) {
    return /\bwater\b/i.test(String(name ?? '').trim());
}

function isSlushName(name) {
    return /\bslush(?:ie|ee|y)?s?\b/i.test(String(name ?? '').trim());
}

function supportsHotName(name) {
    return !isSlushName(name) && !/\bice(?:d)?\b/i.test(String(name ?? '').trim());
}

let cartStorageUnavailable = false;


/* --------------------------------------------------
   DYNAMIC TRANSLATION SUPPORT
-------------------------------------------------- */

function getCurrentLanguage() {
    return window.POS_TRANSLATION?.getLanguage?.() || 'en';
}

function getRuntimeAttributeKey(attribute) {
    return `runtimeI18n${attribute
        .split('-')
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join('')}`;
}

function registerRuntimeText(element, sourceText) {
    if (!element || typeof sourceText !== 'string') return;

    if (!element.dataset.runtimeI18n) {
        element.dataset.runtimeI18n = sourceText;
    }
}

function registerRuntimeAttribute(element, attribute, sourceText) {
    if (!element || typeof sourceText !== 'string') return;

    const key = getRuntimeAttributeKey(attribute);

    if (!element.dataset[key]) {
        element.dataset[key] = sourceText;
    }
}

function setRuntimeText(element, sourceText) {
    if (!element) return;

    element.dataset.runtimeI18n = String(sourceText);
    element.textContent = String(sourceText);

    translateRuntimeElement(
        element,
        'textContent',
        String(sourceText)
    );
}

function setRuntimeAttribute(element, attribute, sourceText) {
    if (!element) return;

    const key = getRuntimeAttributeKey(attribute);

    element.dataset[key] = String(sourceText);
    element.setAttribute(attribute, String(sourceText));

    translateRuntimeElement(
        element,
        attribute,
        String(sourceText)
    );
}

async function translateRuntimeElement(element, target, sourceText) {
    if (!element || typeof sourceText !== 'string') return;

    const language = getCurrentLanguage();

    if (language === 'en') {
        if (target === 'textContent') {
            element.textContent = sourceText;
        } else {
            element.setAttribute(target, sourceText);
        }

        return;
    }

    const translate = window.POS_TRANSLATION?.translateText;

    if (typeof translate !== 'function') return;

    try {
        const translated = await translate(sourceText, language);

        if (getCurrentLanguage() !== language) return;

        const currentSource = target === 'textContent'
            ? element.dataset.runtimeI18n
            : element.dataset[getRuntimeAttributeKey(target)];

        if (currentSource !== sourceText) return;
        if (typeof translated !== 'string') return;

        if (target === 'textContent') {
            element.textContent = translated;
        } else {
            element.setAttribute(target, translated);
        }
    } catch (error) {
        console.error('Dynamic translation failed:', error);
    }
}


/*
 * Batch translation for dynamically generated content.
 * Uses the existing Azure translation batch function.
 */
async function translateRuntimeElements(root = document) {
    const language = getCurrentLanguage();
    const entries = [];

    function addTextEntry(element, sourceText) {
        if (!element || typeof sourceText !== 'string') return;

        entries.push({
            element,
            target: 'textContent',
            sourceText
        });
    }

    function addAttributeEntry(element, attribute, sourceText) {
        if (!element || typeof sourceText !== 'string') return;

        entries.push({
            element,
            target: attribute,
            sourceText
        });
    }

    const textElements = [];

    if (
        root instanceof Element &&
        root.matches('[data-runtime-i18n]')
    ) {
        textElements.push(root);
    }

    if (root.querySelectorAll) {
        textElements.push(
            ...root.querySelectorAll('[data-runtime-i18n]')
        );
    }

    textElements.forEach(element => {
        addTextEntry(
            element,
            element.dataset.runtimeI18n
        );
    });

    const attributes = [
        'aria-label',
        'title',
        'placeholder',
        'alt'
    ];

    attributes.forEach(attribute => {
        const key = getRuntimeAttributeKey(attribute);

        const selector = `[data-${key.replace(
            /[A-Z]/g,
            letter => `-${letter.toLowerCase()}`
        )}]`;

        const elements = [];

        if (
            root instanceof Element &&
            root.matches(selector)
        ) {
            elements.push(root);
        }

        if (root.querySelectorAll) {
            elements.push(
                ...root.querySelectorAll(selector)
            );
        }

        elements.forEach(element => {
            addAttributeEntry(
                element,
                attribute,
                element.dataset[key]
            );
        });
    });

    if (entries.length === 0) return;

    // Restore original English text without API requests.
    if (language === 'en') {
        entries.forEach(({ element, target, sourceText }) => {
            if (target === 'textContent') {
                element.textContent = sourceText;
            } else {
                element.setAttribute(target, sourceText);
            }
        });

        return;
    }

    const translateTexts = window.POS_TRANSLATION?.translateTexts;

    if (typeof translateTexts !== 'function') {
        console.warn('Batch translation is not available.');
        return;
    }

    const sourceTexts = entries.map(entry => entry.sourceText);

    try {
        const translatedTexts = await translateTexts(
            sourceTexts,
            language
        );

        // Ignore results if the selected language changed mid-request.
        if (getCurrentLanguage() !== language) return;

        entries.forEach((entry, index) => {
            const {
                element,
                target,
                sourceText
            } = entry;

            const currentSource = target === 'textContent'
                ? element.dataset.runtimeI18n
                : element.dataset[getRuntimeAttributeKey(target)];

            if (currentSource !== sourceText) return;

            const translated = translatedTexts[index];

            if (typeof translated !== 'string') return;

            if (target === 'textContent') {
                element.textContent = translated;
            } else {
                element.setAttribute(target, translated);
            }
        });
    } catch (error) {
        console.error('Dynamic batch translation failed:', error);
    }
}


/* --------------------------------------------------
   REGISTER DATABASE-GENERATED MENU TEXT
-------------------------------------------------- */

function registerMenuTranslations() {
    // Category navigation tabs.
    document.querySelectorAll('.category-tab').forEach(button => {
        registerRuntimeText(
            button,
            button.dataset.category || button.textContent.trim()
        );
    });

    // Category cards and their accessible labels.
    document.querySelectorAll('.category-card').forEach(card => {
        const category = card.dataset.category;

        if (!category) return;

        const name = card.querySelector('.category-name');

        registerRuntimeText(name, category);

        registerRuntimeAttribute(
            card,
            'aria-label',
            `Browse ${category}`
        );
    });

    // Category headings inside each category menu.
    document.querySelectorAll('[data-category-view]').forEach(section => {
        const category = section.dataset.categoryView;
        const heading = section.querySelector('h1');

        if (category && heading) {
            registerRuntimeText(heading, category);
        }
    });

    // Drink names, descriptions, and accessibility labels.
    document.querySelectorAll('.item-card[data-item-id]').forEach(card => {
        const drinkName = card.dataset.itemName;
        const title = card.querySelector('.item-title');
        const description = card.querySelector('.item-desc');
        const selectButton = card.querySelector('.item-select');
        const art = card.querySelector('.item-art');

        if (title) {
            registerRuntimeText(
                title,
                drinkName || title.textContent.trim()
            );
        }

        if (description) {
            registerRuntimeText(
                description,
                description.textContent.trim()
            );
        }

        if (drinkName && selectButton) {
            registerRuntimeAttribute(
                selectButton,
                'aria-label',
                card.classList.contains('sold-out')
                    ? `${drinkName} is sold out`
                    : String(card.dataset.itemCategory || '').trim().toLowerCase() === 'food'
                        ? `Add ${drinkName}`
                        : `Customize ${drinkName}`
            );
        }

        if (drinkName && art) {
            registerRuntimeAttribute(
                art,
                'aria-label',
                `${drinkName} illustration`
            );
        }
    });

    translateRuntimeElements();
}


/*
 * Watch for menu elements added after initial page load.
 * This is useful when database-generated menu content is inserted
 * asynchronously or refreshed without reloading the page.
 */
function setupMenuTranslationObserver() {
    const menuRoot =
        document.getElementById('category-view') ||
        document.getElementById('menu-category-nav') ||
        document.body;

    if (!menuRoot || !window.MutationObserver) return;

    let registrationScheduled = false;

    const observer = new MutationObserver(mutations => {
        const addedElements = mutations.some(mutation =>
            Array.from(mutation.addedNodes).some(node =>
                node.nodeType === Node.ELEMENT_NODE
            )
        );

        if (!addedElements || registrationScheduled) return;

        registrationScheduled = true;

        queueMicrotask(() => {
            registrationScheduled = false;
            registerMenuTranslations();
        });
    });

    observer.observe(menuRoot, {
        childList: true,
        subtree: true
    });
}


// translation.js dispatches this event on DOCUMENT.
document.addEventListener('pos-language-changed', event => {
    if (event.detail?.phase !== 'complete') return;

    registerMenuTranslations();
});


/* --------------------------------------------------
   INITIALIZATION
-------------------------------------------------- */

document.addEventListener('DOMContentLoaded', () => {
    setupKioskAccessibility();
    setupKioskContrast();

    const cart = readCart();

    if (document.body.dataset.page === 'menu') {
        setupMenu(cart);
        setupMenuTranslationObserver();
    }

    if (document.body.dataset.page === 'checkout') {
        const confirmedOrder = readConfirmedOrder();
        const checkoutItems = confirmedOrder
            ? confirmedOrder.items
            : cart;

        renderCheckout(checkoutItems, confirmedOrder);
        updateCartBadge(confirmedOrder ? [] : cart);
    }

    registerMenuTranslations();
});


/* --------------------------------------------------
   CART STORAGE
-------------------------------------------------- */

function readCart() {
    let saved;

    try {
        saved = sessionStorage.getItem(CART_KEY);
        cartStorageUnavailable = false;
    } catch {
        cartStorageUnavailable = true;
        return [];
    }

    if (!saved) return [];

    try {
        const stored = JSON.parse(saved);

        if (!Array.isArray(stored)) return [];

        return normalizeCart(stored);
    } catch {
        return [];
    }
}

function normalizeCart(stored) {
    if (!Array.isArray(stored)) return [];

    return stored.filter(line =>
        line &&
        typeof line.id === 'string' &&
        typeof line.name === 'string' &&
        Number.isInteger(line.baseCents) &&
        line.baseCents >= 0 &&
        Number.isInteger(line.quantity) &&
        line.quantity > 0 &&
        typeof line.sugar === 'string' &&
        typeof line.ice === 'string' &&
        Array.isArray(line.addons)
    ).map(line => {
        const water = isWaterName(line.name);
        const menuCard = document.querySelector(
            `.item-card[data-item-id="${CSS.escape(line.id)}"]`
        );
        const food = Boolean(line.isFood) ||
            String(menuCard?.dataset.itemCategory || '').trim().toLowerCase() === 'food';
        const slush = isSlushName(line.name);
        const supportsHot = supportsHotName(line.name);
        const temperature = !water && !food && supportsHot && line.temperature === 'Hot'
            ? 'Hot'
            : 'Cold';
        return {
            ...line,
            baseCents: water ? 0 : line.baseCents,
            isWater: water,
            isFood: food,
            isSlush: slush,
            supportsHot,
            size: water || food
                ? 'small'
                : Object.hasOwn(CUP_SIZE_EXTRA_CENTS, line.size) ? line.size : 'small',
            temperature,
            sugar: water || food ? '100%' : line.sugar,
            ice: water || food || temperature === 'Hot'
                ? 'No ice'
                : slush && line.ice === 'Less ice' ? 'Regular ice' : line.ice,
            addons: water || food ? [] : [...new Set(
                line.addons.filter(id => ADD_ONS_BY_ID.has(id))
            )]
        };
    });
}

function readConfirmedOrder() {
    let saved;

    try {
        saved = sessionStorage.getItem(CONFIRMED_ORDER_KEY);
    } catch {
        cartStorageUnavailable = true;
        return null;
    }

    if (!saved) return null;

    try {
        const order = JSON.parse(saved);
        const items = normalizeCart(order?.items);

        if (items.length === 0) return null;

        return {
            items,
            orderId: order.orderId ?? null
        };
    } catch {
        return null;
    }
}

function saveCart(cart) {
    try {
        sessionStorage.setItem(CART_KEY, JSON.stringify(cart));
        sessionStorage.removeItem(CONFIRMED_ORDER_KEY);

        cartStorageUnavailable = false;
        return true;
    } catch {
        cartStorageUnavailable = true;
        return false;
    }
}

function saveConfirmedOrder(cart, orderId) {
    try {
        sessionStorage.setItem(
            CONFIRMED_ORDER_KEY,
            JSON.stringify({
                items: cart,
                orderId
            })
        );

        sessionStorage.removeItem(CART_KEY);

        cartStorageUnavailable = false;
        return true;
    } catch {
        try {
            sessionStorage.removeItem(CONFIRMED_ORDER_KEY);
        } catch {
            // Keep the confirmation attempt failed if storage is unavailable.
        }

        cartStorageUnavailable = true;
        return false;
    }
}
/* --------------------------------------------------
   PRICING
-------------------------------------------------- */

function formatMoney(cents) {
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD'
    }).format(cents / 100);
}

function addonsTotalCents(addonIds) {
    return addonIds.reduce(
        (sum, id) =>
            sum + (ADD_ONS_BY_ID.get(id)?.priceCents || 0),
        0
    );
}

function configuredPriceCents(line) {
    if (line.isWater || isWaterName(line.name)) return 0;
    if (line.isFood) return line.baseCents;
    return line.baseCents +
        (CUP_SIZE_EXTRA_CENTS[line.size] || 0) +
        (line.mysteryToken ? 0 : addonsTotalCents(line.addons));
}

function configurationKey(line) {
    if (line.isFood) return JSON.stringify([line.id, 'food']);
    return JSON.stringify([
        line.id,
        Boolean(line.mysteryToken),
        line.size,
        line.temperature,
        line.sugar,
        line.ice,
        [...line.addons].sort()
    ]);
}


/* --------------------------------------------------
   CUSTOMER MENU
-------------------------------------------------- */

function setupMenu(cart) {
    const categoryView = document.getElementById('category-view');
    const categoryButtons = Array.from(
        document.querySelectorAll('.category-card')
    );
    const categoryTabs = Array.from(
        document.querySelectorAll('.category-tab')
    );
    const categoryNav = document.getElementById('menu-category-nav');
    const menuViews = Array.from(
        document.querySelectorAll('[data-category-view]')
    );
    const cartItemsList = document.getElementById('cart-items-list');
    const cartTotal = document.getElementById('cart-total-price');
    const dialog = document.getElementById('customization-dialog');
    const form = document.getElementById('customization-form');
    const storageError = document.getElementById('cart-storage-error');

    let selectedDrink = null;
    let editingIndex = null;
    let lastCategoryButton = null;

    function showCategory(category, sourceButton) {
        const view = menuViews.find(
            section => section.dataset.categoryView === category
        );

        if (!view) return;

        if (sourceButton?.classList.contains('category-card')) {
            lastCategoryButton = sourceButton;
        }

        categoryView.hidden = true;
        categoryNav.hidden = false;

        menuViews.forEach(section => {
            section.hidden = section !== view;
        });

        categoryTabs.forEach(button => {
            button.setAttribute(
                'aria-pressed',
                String(button.dataset.category === category)
            );
        });

        view.querySelector('h1')?.focus();

        window.scrollTo({
            top: 0,
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'instant'
                : 'smooth'
        });
    }

    categoryButtons.forEach(button => {
        button.addEventListener('click', () => {
            showCategory(button.dataset.category, button);
        });
    });

    categoryTabs.forEach(button => {
        button.addEventListener('click', () => {
            showCategory(button.dataset.category, button);
        });
    });

    document.querySelectorAll('.back-to-categories').forEach(button => {
        button.addEventListener('click', () => {
            menuViews.forEach(section => {
                section.hidden = true;
            });

            categoryNav.hidden = true;
            categoryView.hidden = false;

            lastCategoryButton?.focus();

            window.scrollTo({
                top: 0,
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth'
            });
        });
    });

    /* Item customization and editing */

    const submitButton = form.querySelector('button[type="submit"]');
    const addLabel = submitButton?.dataset.i18n ||
        submitButton?.textContent;
    const cupSizeSelect = document.getElementById('cup-size');
    const temperatureSelect = document.getElementById('drink-temperature');
    const iceSelect = document.getElementById('ice-level');
    const iceGroup = document.getElementById('ice-level-group');
    let rememberedColdIce = 'Regular ice';

    function syncIceForTemperature() {
        const hotOption = [...temperatureSelect.options].find(option => option.value === 'Hot');
        const lessIceOption = [...iceSelect.options].find(option => option.value === 'Less ice');
        const supportsHot = selectedDrink?.supportsHot !== false;
        const isSlush = Boolean(selectedDrink?.isSlush);

        hotOption.hidden = !supportsHot;
        hotOption.disabled = !supportsHot;
        lessIceOption.hidden = isSlush;
        lessIceOption.disabled = isSlush;

        if (!supportsHot) temperatureSelect.value = 'Cold';
        if (isSlush && iceSelect.value === 'Less ice') iceSelect.value = 'Regular ice';

        const hot = temperatureSelect.value === 'Hot';
        if (hot) {
            if (iceSelect.value !== 'No ice') rememberedColdIce = iceSelect.value;
            iceSelect.value = 'No ice';
            iceGroup.hidden = true;
        } else {
            iceGroup.hidden = false;
            if (iceSelect.value === 'No ice' && rememberedColdIce !== 'No ice') {
                iceSelect.value = rememberedColdIce;
            }
        }
    }

    function drinkFromCard(card) {
        const isWater = isWaterName(card.dataset.itemName);
        return {
            id: card.dataset.itemId,
            name: card.dataset.itemName,
            baseCents: isWater ? 0 : Number(card.dataset.baseCents) || 0,
            artId: card.dataset.itemArt,
            isWater,
            isFood: String(card.dataset.itemCategory || '').trim().toLowerCase() === 'food',
            isSlush: isSlushName(card.dataset.itemName),
            supportsHot: supportsHotName(card.dataset.itemName)
        };
    }

    function openCustomization(drink, line = null, index = null) {
        selectedDrink = drink;
        editingIndex = index;

        form.reset();

        setRuntimeText(
            document.getElementById('dialog-item-name'),
            drink.name
        );

        setRuntimeAttribute(
            document.getElementById('dialog-art'),
            'aria-label',
            `${drink.name} illustration`
        );

        document.getElementById('dialog-art-use').setAttribute(
            'href',
            `/images/menu-drinks.svg#${drink.artId}`
        );

        document.getElementById('dialog-base-price').textContent =
            formatMoney(drink.baseCents);

        if (line) {
            cupSizeSelect.value = line.size;
            temperatureSelect.value = line.temperature;
            document.getElementById('sugar-level').value = line.sugar;
            iceSelect.value = line.ice;
            rememberedColdIce = line.temperature === 'Hot' ? 'Regular ice' : line.ice;

            form.querySelectorAll('input[name="addons"]').forEach(input => {
                input.checked = line.addons.includes(input.value);
            });
        } else {
            cupSizeSelect.value = 'small';
            temperatureSelect.value = 'Cold';
            rememberedColdIce = 'Regular ice';
        }

        syncIceForTemperature();

        if (submitButton) {
            setRuntimeText(
                submitButton,
                line ? 'Save changes' : addLabel
            );
        }

        updateDialogPrice();
        dialog.showModal();
    }

    function editLine(index) {
        const line = cart[index];

        if (!line || line.mysteryToken || line.isWater || line.isFood || isWaterName(line.name)) return;

        const card = document.querySelector(
            `.item-card[data-item-id="${CSS.escape(line.id)}"]`
        );

        if (!card || card.classList.contains('sold-out')) return;

        openCustomization(drinkFromCard(card), line, index);
    }

    document.querySelectorAll('.item-card[data-item-id]').forEach(card => {
        card.addEventListener('click', () => {
            if (card.classList.contains('sold-out')) return;

            const drink = drinkFromCard(card);

            if (drink.isWater || drink.isFood) {
                storeLine({
                    id: drink.id,
                    name: drink.name,
                    baseCents: drink.isWater ? 0 : drink.baseCents,
                    isWater: drink.isWater,
                    isFood: drink.isFood,
                    size: 'small',
                    temperature: 'Cold',
                    sugar: '100%',
                    ice: 'No ice',
                    addons: [],
                    quantity: 1
                }, null);
            } else {
                openCustomization(drink);
            }
        });
    });

    document.getElementById('close-customization').addEventListener('click', () => {
        dialog.close();
    });

    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });

    dialog.addEventListener('close', () => {
        editingIndex = null;
    });

    form.addEventListener('change', event => {
        if (event.target === temperatureSelect) syncIceForTemperature();
        if (event.target === iceSelect && temperatureSelect.value === 'Cold') {
            rememberedColdIce = iceSelect.value;
        }
        updateDialogPrice();
    });

    form.addEventListener('submit', event => {
        event.preventDefault();

        if (!selectedDrink) return;

        const editedIndex = editingIndex;

        const line = {
            id: selectedDrink.id,
            name: selectedDrink.name,
            baseCents: selectedDrink.baseCents,
            size: cupSizeSelect.value,
            temperature: temperatureSelect.value,
            sugar: document.getElementById('sugar-level').value,
            ice: document.getElementById('ice-level').value,
            addons: Array.from(
                form.querySelectorAll('input[name="addons"]:checked'),
                input => input.value
            ).sort(),
            quantity: editedIndex !== null
                ? cart[editedIndex].quantity
                : 1
        };

        if (!storeLine(line, editedIndex)) {
            storageError.hidden = false;
            return;
        }

        storageError.hidden = true;
        dialog.close();

        if (editedIndex !== null) {
            const rows = cartItemsList.querySelectorAll('.cart-item-row');

            rows[Math.min(editedIndex, rows.length - 1)]
                ?.querySelectorAll('button')[2]
                ?.focus();
        }
    });

    setupMysteryDrink(line => storeLine(line, null));

    function storeLine(line, editedIndex) {
        const nextCart = cart.map(item => ({
            ...item,
            addons: [...item.addons]
        }));

        if (editedIndex !== null) {
            nextCart.splice(editedIndex, 1);
        }

        const key = configurationKey(line);

        const existingLine = nextCart.find(
            item => configurationKey(item) === key
        );

        if (existingLine) {
            existingLine.quantity += line.quantity;
        } else if (editedIndex !== null) {
            nextCart.splice(editedIndex, 0, line);
        } else {
            nextCart.push(line);
        }

        if (!saveCart(nextCart)) return false;

        cart.splice(0, cart.length, ...nextCart);

        renderMenuCart(
            cartItemsList,
            cartTotal,
            cart,
            changeQuantity,
            editLine
        );

        updateCartBadge(cart);

        return true;
    }

    function changeQuantity(index, delta, buttonIndex) {
        const next = cart.map(line => ({
            ...line,
            addons: [...line.addons]
        }));

        next[index].quantity += delta;

        const removed = next[index].quantity <= 0;

        if (removed) {
            next.splice(index, 1);
        }

        const error = document.getElementById('menu-cart-error');

        if (!saveCart(next)) {
            error.hidden = false;
            return;
        }

        error.hidden = true;

        cart.splice(0, cart.length, ...next);

        renderMenuCart(
            cartItemsList,
            cartTotal,
            cart,
            changeQuantity,
            editLine
        );

        updateCartBadge(cart);

        const rows = cartItemsList.querySelectorAll('.cart-item-row');

        const targetRow = rows[Math.min(index, rows.length - 1)];

        const targetButton = targetRow?.querySelectorAll('button')[
            removed ? 0 : buttonIndex
        ];

        (targetButton ?? document.getElementById('cart-heading'))?.focus();
    }

    function updateDialogPrice() {
        if (!selectedDrink) return;

        const checkedAddons = Array.from(
            form.querySelectorAll('input[name="addons"]:checked'),
            input => input.value
        );

        document.getElementById('dialog-total-price').textContent =
            formatMoney(
                selectedDrink.baseCents +
                (CUP_SIZE_EXTRA_CENTS[cupSizeSelect.value] || 0) +
                addonsTotalCents(checkedAddons)
            );
    }

    /* Edit existing cart item from URL */

    const editParam = new URLSearchParams(window.location.search).get('edit');

    if (editParam !== null) {
        history.replaceState(null, '', window.location.pathname);
        editLine(Number(editParam));
    }

    renderMenuCart(
        cartItemsList,
        cartTotal,
        cart,
        changeQuantity,
        editLine
    );

    updateCartBadge(cart);
}
/* --------------------------------------------------
   CART BADGE
-------------------------------------------------- */

function updateCartBadge(cart) {
    const badge = document.getElementById('cart-count');

    if (!badge) return;

    const quantity = cart.reduce(
        (sum, line) => sum + line.quantity,
        0
    );

    badge.textContent = String(quantity);

    setRuntimeAttribute(
        badge,
        'aria-label',
        `${quantity} ${quantity === 1 ? 'item' : 'items'} in order`
    );
}


/* --------------------------------------------------
   MENU CART RENDERING
-------------------------------------------------- */

function renderMenuCart(list, total, cart, changeQuantity, editLine) {
    if (!list || !total) return;

    list.replaceChildren();

    if (cart.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty-cart-msg';

        setRuntimeText(empty, 'Your order is empty.');

        list.append(empty);
        total.textContent = '$0.00';

        return;
    }

    let totalCents = 0;

    cart.forEach((line, index) => {
        const lineTotal = configuredPriceCents(line) * line.quantity;

        totalCents += lineTotal;

        const row = document.createElement('li');
        row.className = 'cart-item-row';

        const details = document.createElement('span');
        details.className = 'cart-item-name';

        const name = document.createElement('span');
        setRuntimeText(name, line.name);

        const quantity = document.createElement('span');
        quantity.textContent = ` ×${line.quantity}`;

        details.append(name, quantity);

        const customizations = document.createElement('span');
        customizations.className = 'cart-item-customizations';

        const customizationParts = line.isWater || line.isFood ? [] : [
            `Cup size: ${line.size[0].toUpperCase()}${line.size.slice(1)}`,
            `Temperature: ${line.temperature}`,
            `Sugar: ${line.sugar}`,
            ...(line.temperature === 'Hot' ? [] : [`Ice: ${line.ice}`]),
            ...line.addons
                .map(id => ADD_ONS_BY_ID.get(id)?.label)
                .filter(Boolean)
        ];

        customizationParts.forEach((part, partIndex) => {
            if (partIndex > 0) {
                customizations.append(
                    document.createTextNode(' · ')
                );
            }

            const partElement = document.createElement('span');

            setRuntimeText(partElement, part);

            customizations.append(partElement);
        });

        details.append(customizations);

        const price = document.createElement('span');
        if (line.isWater) setRuntimeText(price, 'Free');
        else price.textContent = formatMoney(lineTotal);

        const controls = document.createElement('div');
        controls.className = 'quantity-controls';

        const addonNames = line.addons
            .map(id => ADD_ONS_BY_ID.get(id)?.label)
            .filter(Boolean);

        const description = line.isWater
            ? `${line.name}, free`
            : line.isFood
                ? `${line.name}, ${formatMoney(configuredPriceCents(line))}`
                : `${line.name}, ${line.size[0].toUpperCase()}${line.size.slice(1)}, ` +
                `${line.temperature}, ${line.sugar}, ` +
                `${line.temperature === 'Hot' ? '' : `${line.ice}, `}` +
                `${addonNames.join(', ') || 'no add-ons'}`;

        const buttonDefinitions = [
            ['-', 'Decrease quantity of', () => changeQuantity(index, -1, 0)],
            ['+', 'Increase quantity of', () => changeQuantity(index, 1, 1)],
            ['Edit', 'Edit', () => editLine(index)],
            ['Remove', 'Remove', () => changeQuantity(index, -line.quantity, 3)]
        ];

        buttonDefinitions.forEach(([label, action, onClick]) => {
            const button = document.createElement('button');

            button.type = 'button';

            setRuntimeText(button, label);

            button.hidden = label === 'Edit' &&
                (Boolean(line.mysteryToken) || Boolean(line.isWater) || Boolean(line.isFood));

            setRuntimeAttribute(
                button,
                'aria-label',
                `${action} ${description}`
            );

            button.addEventListener('click', onClick);

            controls.append(button);
        });

        details.append(controls);
        row.append(details, price);
        list.append(row);
    });

    total.textContent = formatMoney(totalCents);
}


/* --------------------------------------------------
   CHECKOUT RENDERING
-------------------------------------------------- */

function renderCheckout(cart, confirmedOrder = null) {
    const confirmed = Boolean(confirmedOrder);

    const itemsContainer = document.getElementById('checkout-items');
    const emptyState = document.getElementById('checkout-empty');
    const totalRow = document.getElementById('checkout-total');
    const totalPrice = document.getElementById('checkout-total-price');
    const storageError = document.getElementById('checkout-storage-error');
    const confirmation = document.getElementById('order-confirmation');
    const eyebrow = document.getElementById('checkout-eyebrow');
    const heading = document.getElementById('checkout-heading');
    const actions = document.getElementById('checkout-actions');
    const confirmButton = document.getElementById('confirm-order-btn');
    const startNewOrder = document.getElementById('start-new-order');
    const orderNumber = document.getElementById('order-number');

    if (!itemsContainer || !emptyState || !totalRow || !totalPrice) return;

    itemsContainer.replaceChildren();

    emptyState.hidden = cart.length > 0;
    itemsContainer.hidden = cart.length === 0;
    totalRow.hidden = cart.length === 0;
    if (confirmation) confirmation.hidden = !confirmed;
    if (orderNumber) orderNumber.textContent = confirmedOrder?.orderId ? `#${confirmedOrder.orderId}` : '';
    if (eyebrow) eyebrow.textContent = confirmed ? 'Receipt' : 'Almost ready';
    if (heading) heading.textContent = confirmed ? 'Your receipt' : 'Review your order';
    if (actions) actions.hidden = cart.length === 0;
    if (confirmButton) confirmButton.hidden = confirmed || cart.length === 0;
    if (startNewOrder) startNewOrder.hidden = !confirmed;
    if (storageError) storageError.hidden = !cartStorageUnavailable;
    let orderTotalCents = 0;

    cart.forEach((line, index) => {
        const addonTotal = line.mysteryToken
            ? 0
            : addonsTotalCents(line.addons);

        const perDrinkTotal = configuredPriceCents(line);
        const lineTotal = perDrinkTotal * line.quantity;

        orderTotalCents += lineTotal;

        const article = document.createElement('article');
        article.className = 'checkout-item';

        const details = document.createElement('div');

        const itemHeading = document.createElement('div');
        itemHeading.className = 'checkout-item-heading';

        const name = document.createElement('h2');
        setRuntimeText(name, line.name);

        const quantity = document.createElement('span');
        quantity.className = 'checkout-quantity';

        setRuntimeText(
            quantity,
            `Quantity: ${line.quantity}`
        );

        itemHeading.append(name, quantity);

        if (!confirmed && !line.mysteryToken && !line.isWater && !line.isFood) {
            const edit = document.createElement('a');

            edit.className = 'checkout-edit';
            edit.href = `/kiosk?edit=${index}`;

            setRuntimeText(edit, 'Edit');

            setRuntimeAttribute(
                edit,
                'aria-label',
                `Edit ${line.name}`
            );

            itemHeading.append(edit);
        }

        details.append(itemHeading);

        if (!line.isWater && !line.isFood) {
            const choices = document.createElement('ul');
            choices.className = 'checkout-customizations';

            const displaySize = `${line.size[0].toUpperCase()}${line.size.slice(1)}`;
            appendChoice(choices, `Cup size: ${displaySize}`);
            appendChoice(choices, `Temperature: ${line.temperature}`);
            appendChoice(choices, `Sugar: ${line.sugar} · Free`);
            if (line.temperature === 'Cold') {
                appendChoice(choices, `Ice: ${line.ice} · Free`);
            }

            line.addons.forEach(id => {
                const addon = ADD_ONS_BY_ID.get(id);
                if (!addon) return;
                const price = line.mysteryToken
                    ? 'Included'
                    : `+${formatMoney(addon.priceCents)}`;
                appendChoice(choices, `${addon.label} · ${price}`);
            });

            const breakdown = document.createElement('div');
            breakdown.className = 'price-breakdown';
            appendBreakdown(breakdown, 'Small price', formatMoney(line.baseCents));
            appendBreakdown(
                breakdown,
                `Cup size (${displaySize})`,
                formatMoney(CUP_SIZE_EXTRA_CENTS[line.size] || 0)
            );
            appendBreakdown(breakdown, 'Add-ons per drink', formatMoney(addonTotal));
            appendBreakdown(breakdown, 'Price per drink', formatMoney(perDrinkTotal));
            details.append(choices, breakdown);
        }

        const linePrice = document.createElement('div');
        linePrice.className = 'checkout-line-total';

        const linePriceLabel = document.createElement('span');

        setRuntimeText(linePriceLabel, 'Line total');

        const linePriceAmount = document.createElement('strong');
        if (line.isWater) setRuntimeText(linePriceAmount, 'Free');
        else linePriceAmount.textContent = formatMoney(lineTotal);

        linePrice.append(linePriceLabel, linePriceAmount);

        article.append(details, linePrice);
        itemsContainer.append(article);
    });

    totalPrice.textContent = formatMoney(orderTotalCents);
    if (!confirmed && orderTotalCents > 0) setupCheckoutRewards();
    if (!confirmed && confirmButton) {
        setRuntimeText(
            confirmButton,
            orderTotalCents === 0 ? 'Place free order' : 'Continue to payment'
        );
    }

    const paymentDialog = document.getElementById('checkout-payment-dialog');
    const paymentForm = document.getElementById('checkout-payment-form');
    const paymentError = document.getElementById('checkout-payment-error');
    const paymentSubmit = document.getElementById('checkout-payment-submit');
    const cashInput = document.getElementById('checkout-cash-tendered');
    let paymentMethod = 'cash';
    let isSubmitting = false;

    const quickCashAmounts = cents => [...new Set([
        cents,
        Math.ceil(cents / 100) * 100,
        ...[500, 1000, 2000, 5000, 10000].filter(amount => amount > cents)
    ])].slice(0, 5);

    function tenderedCents() {
        const amount = Number.parseFloat(cashInput.value);
        return Number.isFinite(amount) && amount >= 0
            ? Math.round(amount * 100)
            : null;
    }

    function updatePaymentForm() {
        const cash = paymentMethod === 'cash';
        document.querySelectorAll('#checkout-payment-methods button').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.method === paymentMethod));
        });

        document.getElementById('checkout-cash-panel').hidden = !cash;
        document.getElementById('checkout-card-panel').hidden = cash;

        const tendered = tenderedCents();
        document.getElementById('checkout-change-due').textContent = tendered === null
            ? '—'
            : tendered >= orderTotalCents
                ? formatMoney(tendered - orderTotalCents)
                : `${formatMoney(orderTotalCents - tendered)} short`;

        setRuntimeText(
            paymentSubmit,
            cash ? 'Complete cash payment' : 'Record card payment'
        );
        paymentSubmit.disabled = isSubmitting || (
            cash && (tendered === null || tendered < orderTotalCents)
        );
    }

    async function submitOrder(payment) {
        if (cart.length === 0 || isSubmitting) return;
        isSubmitting = true;
        confirmButton.disabled = true;
        paymentSubmit.disabled = true;
        paymentError.textContent = '';

        if (paymentDialog.open) {
            setRuntimeText(paymentSubmit, 'Processing…');
        } else {
            setRuntimeText(confirmButton, 'Placing order…');
        }

        const orderRequest = {
            items: cart,
            rewards: payment && checkoutRewardsEmail
                ? { email: checkoutRewardsEmail, redeemCount: 0 }
                : null
        };
        if (payment) orderRequest.payment = payment;

        let result;
        let errorMessage;
        try {
            const response = await fetch('/api/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(orderRequest)
            });
            result = await response.json().catch(() => ({}));
            if (!response.ok) {
                errorMessage = result.error || 'Could not place your order. Please try again.';
            }
        } catch (error) {
            errorMessage = error instanceof TypeError
                ? 'Could not reach the server. Check your connection and try again.'
                : 'Could not place your order. Please try again.';
        }

        if (errorMessage) {
            isSubmitting = false;
            confirmButton.disabled = false;
            if (paymentDialog.open) {
                paymentError.textContent = errorMessage;
                updatePaymentForm();
            } else if (storageError) {
                setRuntimeText(storageError, errorMessage);
                storageError.hidden = false;
                setRuntimeText(
                    confirmButton,
                    orderTotalCents === 0 ? 'Place free order' : 'Continue to payment'
                );
            }
            return;
        }

        saveConfirmedOrder(cart, result.orderId);
        checkoutRewardsEmail = null;
        if (storageError) storageError.hidden = true;
        if (orderNumber) orderNumber.textContent = `#${result.orderId}`;
        if (confirmation) confirmation.hidden = false;
        if (eyebrow) setRuntimeText(eyebrow, 'Receipt');
        if (heading) setRuntimeText(heading, 'Your receipt');

        const confirmationMessage = document.getElementById('order-confirmation-message');
        const message = payment?.method === 'cash'
            ? `Payment accepted. Change due: ${formatMoney(result.changeCents || 0)}.`
            : payment?.method === 'card'
                ? 'Card payment recorded. Your card was not charged in this demo.'
                : 'No payment was due for this free order.';
        setRuntimeText(confirmationMessage, message);

        if (paymentDialog.open) paymentDialog.close();
        confirmButton.hidden = true;
        if (startNewOrder) startNewOrder.hidden = false;
        updateCartBadge([]);
        heading?.focus();
    }

    confirmButton?.addEventListener('click', () => {
        if (cart.length === 0 || confirmButton.disabled) return;
        if (orderTotalCents === 0) {
            submitOrder(null);
            return;
        }

        document.getElementById('checkout-payment-due').textContent =
            formatMoney(orderTotalCents);
        paymentMethod = 'cash';
        cashInput.value = '';
        paymentError.textContent = '';
        const quickCash = document.getElementById('checkout-quick-cash');
        quickCash.replaceChildren(...quickCashAmounts(orderTotalCents).map(cents => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.cents = String(cents);
            button.textContent = cents === orderTotalCents ? 'Exact' : formatMoney(cents);
            return button;
        }));
        updatePaymentForm();
        paymentDialog.showModal();
        window.POS_TRANSLATION?.translatePage?.(paymentDialog);
        cashInput.focus();
    });

    document.getElementById('checkout-payment-methods').addEventListener('click', event => {
        const button = event.target.closest('button[data-method]');
        if (!button || isSubmitting) return;
        paymentMethod = button.dataset.method;
        updatePaymentForm();
        if (paymentMethod === 'cash') cashInput.focus();
    });

    document.getElementById('checkout-quick-cash').addEventListener('click', event => {
        const button = event.target.closest('button[data-cents]');
        if (!button) return;
        cashInput.value = (Number(button.dataset.cents) / 100).toFixed(2);
        updatePaymentForm();
    });

    cashInput.addEventListener('input', updatePaymentForm);
    document.getElementById('checkout-payment-cancel').addEventListener('click', () => {
        if (!isSubmitting) paymentDialog.close();
    });
    paymentDialog.addEventListener('cancel', event => {
        if (isSubmitting) event.preventDefault();
    });
    paymentForm.addEventListener('submit', event => {
        event.preventDefault();
        if (isSubmitting || paymentSubmit.disabled) return;
        const payment = paymentMethod === 'cash'
            ? { method: 'cash', tenderedCents: tenderedCents() }
            : { method: 'card' };
        submitOrder(payment);
    });

    /* Start a new order */

    startNewOrder?.addEventListener('click', event => {
        event.preventDefault();

        try {
            sessionStorage.removeItem(CART_KEY);
            sessionStorage.removeItem(CONFIRMED_ORDER_KEY);

            window.location.assign(startNewOrder.href);
        } catch {
            if (storageError) {
                setRuntimeText(
                    storageError,
                    'Your browser could not reset this demo order. Allow storage for this site, then try again.'
                );

                storageError.hidden = false;
            }
        }
    });
}
let checkoutRewardsEmail = null;

function setupCheckoutRewards() {
    const dialog = document.getElementById('checkout-rewards-dialog');
    const emailInput = document.getElementById('checkout-rewards-email');
    const status = document.getElementById('checkout-rewards-status');
    const accountPanel = document.getElementById('checkout-rewards-account');
    const joinPanel = document.getElementById('checkout-rewards-join');
    const continueButton = document.getElementById('checkout-rewards-continue');

    checkoutRewardsEmail = null;

    function showAccount(account, created = false) {
        checkoutRewardsEmail = account.email;
        accountPanel.hidden = false;
        joinPanel.hidden = true;
        document.getElementById('checkout-rewards-balance').textContent =
            `${account.email}: ${account.pointsBalance} points. ` +
            (account.pointsBalance >= 500
                ? `${Math.floor(account.pointsBalance / 500)} free drink${account.pointsBalance >= 1000 ? 's' : ''} available.`
                : `${500 - account.pointsBalance} points until a free drink.`);
        status.textContent = created ? 'Rewards account created.' : 'Rewards account found.';
        continueButton.disabled = false;
    }

    document.getElementById('checkout-rewards-skip').addEventListener('click', () => {
        checkoutRewardsEmail = null;
        dialog.close();
    });
    continueButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        checkoutRewardsEmail = null;
        dialog.close();
    });

    document.getElementById('checkout-rewards-lookup').addEventListener('submit', async event => {
        event.preventDefault();
        accountPanel.hidden = true;
        joinPanel.hidden = true;
        continueButton.disabled = true;
        status.textContent = '';
        const button = event.currentTarget.querySelector('button[type="submit"]');
        button.disabled = true;

        try {
            const response = await fetch('/api/rewards/lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: emailInput.value.trim() })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                status.textContent = data.error || 'Could not look up that email.';
            } else if (data.account) {
                emailInput.value = data.account.email;
                showAccount(data.account);
            } else {
                joinPanel.hidden = false;
            }
        } catch {
            status.textContent = 'Network error looking up rewards.';
        } finally {
            button.disabled = false;
        }
    });

    document.getElementById('checkout-rewards-create').addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        status.textContent = '';

        try {
            const response = await fetch('/api/rewards/accounts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: emailInput.value.trim() })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                status.textContent = data.error || 'Could not create the rewards account.';
            } else {
                emailInput.value = data.account.email;
                showAccount(data.account, data.created);
            }
        } catch {
            status.textContent = 'Network error creating rewards account.';
        } finally {
            button.disabled = false;
        }
    });

    dialog.showModal();
    emailInput.focus();
}

function appendChoice(list, text) {
    const item = document.createElement('li');

    setRuntimeText(item, text);

    list.append(item);
}

function appendBreakdown(container, label, amount) {
    const row = document.createElement('div');
    row.className = 'price-breakdown-row';

    const name = document.createElement('span');

    setRuntimeText(name, label);

    const price = document.createElement('strong');
    price.textContent = amount;

    row.append(name, price);
    container.append(row);
}


/* --------------------------------------------------
   KIOSK TEXT ACCESSIBILITY
-------------------------------------------------- */

function setupKioskAccessibility() {
    const key = 'kiosk-text-size';
    const sizes = [100, 125, 150, 175, 200];

    const controls = document.querySelector('.kiosk-text-controls');

    if (!controls) return;

    const status = controls.querySelector('output');

    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');

    setRuntimeAttribute(status, 'aria-label', 'Text size');

    const decrease = controls.querySelector('[data-text-change="-1"]');
    const increase = controls.querySelector('[data-text-change="1"]');

    let size = 100;

    function render() {
        document.documentElement.style.fontSize = `${size}%`;
        document.documentElement.dataset.kioskTextSize = size;

        status.value = `${size}%`;

        decrease.setAttribute(
            'aria-disabled',
            String(size === sizes[0])
        );

        increase.setAttribute(
            'aria-disabled',
            String(size === sizes.at(-1))
        );
    }

    function restore() {
        try {
            const saved = Number(localStorage.getItem(key));

            size = sizes.includes(saved) ? saved : sizes[0];
        } catch {
            // Keep the current size if browser storage is unavailable.
        }

        render();
    }

    for (const button of [decrease, increase]) {
        button.addEventListener('click', () => {
            const next = sizes[
                sizes.indexOf(size) +
                Number(button.dataset.textChange)
            ];

            if (next === undefined) return;

            size = next;
            render();

            try {
                localStorage.setItem(key, String(size));
            } catch {
                // Text resizing still works without storage.
            }
        });
    }

    restore();

    controls.hidden = false;

    window.addEventListener('pageshow', event => {
        if (event.persisted) restore();
    });
}


/* --------------------------------------------------
   KIOSK HIGH CONTRAST
-------------------------------------------------- */

function setupKioskContrast() {
    const button = document.getElementById('kiosk-high-contrast');

    if (!button) return;

    const storageKey = 'kiosk-high-contrast';
    const root = document.documentElement;

    function applyContrast(enabled) {
        root.toggleAttribute(
            'data-kiosk-high-contrast',
            enabled
        );

        setRuntimeText(
            button,
            enabled ? 'Low contrast' : 'High contrast'
        );

        setRuntimeAttribute(
            button,
            'aria-label',
            enabled
                ? 'Switch to low contrast mode'
                : 'Switch to high contrast mode'
        );

        button.removeAttribute('aria-pressed');
    }

    function restoreContrast() {
        try {
            applyContrast(
                localStorage.getItem(storageKey) === 'true'
            );
        } catch {
            // Keep the current setting if browser storage is unavailable.
        }
    }

    button.addEventListener('click', () => {
        const enabled = !root.hasAttribute(
            'data-kiosk-high-contrast'
        );

        applyContrast(enabled);

        try {
            localStorage.setItem(storageKey, String(enabled));
        } catch {
            // The toggle still works on the current page.
        }
    });

    restoreContrast();

    window.addEventListener('pageshow', event => {
        if (event.persisted) restoreContrast();
    });
}