const express = require('express');
const { Pool } = require('pg');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const { rateLimit } = require('express-rate-limit');
const { createHmac, randomInt, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { registerCustomerApi } = require('./customer-api');
const { createAssistantRouter } = require('./assistant-api');
const { createWeatherRouter } = require('./weather-api');
require('dotenv').config();

// Create express app
const app = express();

// Trust Render's reverse proxy in production
if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}

const port = process.env.PORT || 3000;

// Set up view engine and static files directory
app.set("view engine", "ejs");
app.use(express.static('public'));
// app.use(express.json());
// app.use(express.urlencoded({ extended: false }));

// Create database pool
const pool = new Pool({
    user: process.env.PSQL_USER,
    host: process.env.PSQL_HOST,
    database: process.env.PSQL_DATABASE,
    password: process.env.PSQL_PASSWORD,
    port: process.env.PSQL_PORT,
    ssl: { rejectUnauthorized: false }
});

const appOrigin = process.env.APP_ORIGIN;
const sessionSecret = process.env.SESSION_SECRET;
const passwordHashPattern = /^[a-f0-9]{32}:[a-f0-9]{128}$/i;
// Validate required environment variables for machine translation
const azureTranslatorKey = process.env.AZURE_TRANSLATOR_KEY;
const azureTranslatorEndpoint = process.env.AZURE_TRANSLATOR_ENDPOINT;
const azureTranslatorRegion = process.env.AZURE_TRANSLATOR_REGION;

if (!azureTranslatorKey || !azureTranslatorEndpoint || !azureTranslatorRegion) {
    throw new Error('Missing Azure Translator configuration in .env.');
}

if (!appOrigin ||
    !/^[a-f0-9]{64}$/i.test(sessionSecret ?? '') ||
    !passwordHashPattern.test(process.env.MANAGER_PASSWORD_HASH ?? '') ||
    !passwordHashPattern.test(process.env.KITCHEN_PASSWORD_HASH ?? '')) {
    throw new Error('Check APP_ORIGIN, SESSION_SECRET, MANAGER_PASSWORD_HASH, and KITCHEN_PASSWORD_HASH in .env.');
}

const appUrl = new URL(appOrigin);
const secureCookie = appUrl.protocol === 'https:';
if (appUrl.origin !== appOrigin ||
    !['http:', 'https:'].includes(appUrl.protocol) ||
    (process.env.NODE_ENV === 'production' && !secureCookie)) {
    throw new Error('APP_ORIGIN must be the site origin. Production requires HTTPS.');
}

// Add-on prices in cents; keep in sync with ADD_ONS in public/js/client.js
const ADD_ON_PRICES = {
    'boba': 50,
    'grass-jelly': 50,
    'pudding': 50,
    'aloe-vera': 50,
    'lychee-jelly': 50,
    'coconut-jelly': 50,
    'crystal-boba': 50,
    'cheese-foam': 100,
    'crema': 50
};

const MYSTERY_PRICE_CENTS = 850;
const CUP_SIZE_PRICE_CENTS = { small: 0, medium: 50, large: 100 };
const MYSTERY_CATEGORIES = ['Milk Tea', 'Fruit & Green Tea', 'Slush & Latte', 'Seasonal'];
const SUGAR_LEVELS = ['0%', '25%', '50%', '75%', '100%'];
const ICE_LEVELS = ['No ice', 'Less ice', 'Regular ice', 'Extra ice'];
const TEMPERATURES = ['Cold', 'Hot'];

function isWaterItem(item) {
    return /\bwater\b/i.test(String(item?.name ?? '').trim());
}

function isSlushItem(item) {
    return /\bslush(?:ie|ee|y)?s?\b/i.test(String(item?.name ?? '').trim());
}

function supportsHotTemperature(item) {
    return !isSlushItem(item) && !/\bice(?:d)?\b/i.test(String(item?.name ?? '').trim());
}

app.use('/api/kiosk/assistant', createAssistantRouter({
    pool,
    appOrigin,
    sugarLevels: SUGAR_LEVELS,
    iceLevels: ICE_LEVELS,
    addOnPrices: ADD_ON_PRICES
}));
app.use('/api/kiosk/weather', createWeatherRouter());

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

function parsePasswordHash(value) {
    const [saltHex, hashHex] = value.split(':');
    return { salt: Buffer.from(saltHex, 'hex'), hash: Buffer.from(hashHex, 'hex') };
}

const deriveKey = promisify(scrypt);
// Each staff area gets its own password, sign-in page, and session length.
const staffRoles = {
    manager: {
        password: parsePasswordHash(process.env.MANAGER_PASSWORD_HASH),
        sessionMs: 15 * 60 * 1000,
        view: 'manager',
        allowedRoles: ['manager']
    },
    kitchen: {
        password: parsePasswordHash(process.env.KITCHEN_PASSWORD_HASH),
        sessionMs: 12 * 60 * 60 * 1000, // a kitchen screen stays signed in for a shift
        view: 'kitchen',
        allowedRoles: ['kitchen', 'manager'] // managers can open the kitchen, not the reverse
    }
};
const staffPaths = [...Object.keys(staffRoles).map(role => `/${role}`), '/cashier'];
const cookieName = 'pos.manager.sid';
const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: secureCookie
};

app.use(staffPaths, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        req.get('Origin') !== appOrigin) {
        return res.sendStatus(403);
    }
    next();
});

app.use(staffPaths, session({
    name: cookieName,
    secret: sessionSecret,
    store: new PgStore({
        pool,
        createTableIfMissing: process.env.NODE_ENV !== 'production'
    }),
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookieOptions, maxAge: staffRoles.manager.sessionMs }
}));

for (const [role, { password: expected, sessionMs, view, allowedRoles }] of Object.entries(staffRoles)) {
    const home = `/${role}`;
    const untilKey = `${role}Until`;
    const hasAccess = req => allowedRoles.some(r => req.session?.[`${r}Until`] > Date.now());
    const renderLogin = (res, status = 200, loginError = null) =>
        res.status(status).render(view, { [`${role}Unlocked`]: false, loginError });

    app.get(`${home}/login`, (req, res) => {
        if (hasAccess(req)) return res.redirect(303, home);
        return renderLogin(res);
    });

    // Separate limiter per role so kitchen typos never lock out the manager
    const limitLogin = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 5,
        message: 'Too many sign-in attempts. Try again in 15 minutes.'
    });

    app.post(`${home}/login`, limitLogin, async (req, res, next) => {
        const password = req.body?.password;
        if (typeof password !== 'string' ||
            password.length === 0 ||
            Buffer.byteLength(password, 'utf8') > 1024) {
            return renderLogin(res, 400, 'Enter a valid password.');
        }

        const hash = await deriveKey(password, expected.salt, expected.hash.length, {
            N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024
        });

        if (!timingSafeEqual(hash, expected.hash)) {
            return renderLogin(res, 401, 'Incorrect password.');
        }

        req.session.regenerate((err) => {
            if (err) return next(err);
            req.session[untilKey] = Date.now() + sessionMs;
            req.session.cookie.maxAge = sessionMs;
            req.session.save((saveErr) => {
                if (saveErr) return next(saveErr);
                return res.redirect(303, home);
            });
        });
    });

    app.post(`${home}/logout`, (req, res, next) => {
        req.session.destroy((err) => {
            if (err) return next(err);
            res.clearCookie(cookieName, cookieOptions);
            return res.redirect(303, `${home}/login`);
        });
    });

    app.use(home, (req, res, next) => {
        if (hasAccess(req)) return next();
        if (req.method === 'GET' || req.method === 'HEAD') {
            return res.redirect(303, `${home}/login`);
        }
        return res.status(401).send('Sign-in required.');
    });
}

app.use('/cashier', (req, res, next) => {
    if (req.session?.managerUntil > Date.now()) return next();
    if (req.method === 'GET' || req.method === 'HEAD') {
        return res.redirect(303, '/manager/login');
    }
    return res.status(401).send('Staff sign-in required.');
});

const { registerSalesReport } = require('./sales-report');
registerSalesReport(app, pool);



// -----------------------------------------
// Azure Translator API
// -----------------------------------------

const supportedLanguages = ['es', 'fr', 'zh-Hans', 'ja'];

const limitTranslationRequests = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false
});

app.post('/api/translate', limitTranslationRequests, async (req, res) => {
    const targetLanguage = req.body?.to;

    // Support both the old single-text format and the new batch format.
    const isBatchRequest = Array.isArray(req.body?.texts);

    const texts = isBatchRequest
        ? req.body.texts
        : [req.body?.text];

    // Validate the incoming request.
    if (
        !supportedLanguages.includes(targetLanguage) ||
        !Array.isArray(texts) ||
        texts.length === 0 ||
        texts.length > 100 ||
        !texts.every(text =>
            typeof text === 'string' &&
            text.trim().length > 0 &&
            text.length <= 5000
        )
    ) {
        return res.status(400).json({
            error: 'Invalid translation request.'
        });
    }

    try {
        const endpoint = azureTranslatorEndpoint.replace(/\/+$/, '');

        const translationUrl = new URL('/translate', endpoint);
        translationUrl.searchParams.set('api-version', '3.0');
        translationUrl.searchParams.set('to', targetLanguage);

        // Send every text string in one Azure request.
        const azureResponse = await fetch(translationUrl, {
            signal: AbortSignal.timeout(20000),
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Ocp-Apim-Subscription-Key': azureTranslatorKey,
                'Ocp-Apim-Subscription-Region': azureTranslatorRegion
            },
            body: JSON.stringify(
                texts.map(text => ({ Text: text }))
            )
        });

        if (!azureResponse.ok) {
            const errorDetails = await azureResponse.text();

            console.error(
                'Azure Translator error:',
                azureResponse.status,
                errorDetails
            );

            // Preserve throttling information for the frontend.
            if (azureResponse.status === 429) {
                const retryAfter = azureResponse.headers.get('Retry-After');

                if (retryAfter) {
                    res.set('Retry-After', retryAfter);
                }

                return res.status(429).json({
                    error: 'Translation service is temporarily busy. Please try again shortly.'
                });
            }

            return res.status(502).json({
                error: 'Translation service is currently unavailable.'
            });
        }

        const result = await azureResponse.json();

        // Azure returns translations in the same order as the input texts.
        const translations = result.map(item =>
            item?.translations?.[0]?.text
        );

        if (
            translations.length !== texts.length ||
            !translations.every(text => typeof text === 'string')
        ) {
            throw new Error('Unexpected Azure Translator response.');
        }

        // Preserve compatibility with existing single-text requests.
        if (!isBatchRequest) {
            return res.json({
                translatedText: translations[0],
                language: targetLanguage
            });
        }

        return res.json({
            translations,
            language: targetLanguage
        });

    } catch (err) {
        console.error('Translation request failed:', err);

        return res.status(500).json({
            error: 'Could not translate the requested text.'
        });
    }
});



// Add process hook to gracefully shutdown pool
process.on('SIGINT', function() {
    pool.end();
    console.log('Application successfully shutdown');
    process.exit(0);
});

// Routes
app.get('/', (req, res) => {
    res.render('portal', {
        vendor: process.env.VENDOR_NAME || '80s Bubble Tea',
        team: process.env.TEAM_NAME || 'Squad 80'
    });
});

app.get('/kiosk', async (req, res) => {
    try {
        const query_res = await pool.query('SELECT * FROM menuitem ORDER BY menu_item_id;');
        const items = query_res.rows;

        // Extract unique, non-null categories from the database items
        const categories = [...new Set([...items.map(item => item.category).filter(Boolean), 'Seasonal'])];

        const data = { 
            name: 'menu_items', 
            items: items,
            categories: categories, 
            mysteryPriceCents: MYSTERY_PRICE_CENTS
        };

        res.render('index', data);
    } catch (err) {
        console.error('Error executing query:', err);
        res.status(500).send('Server error retrieving menu items from database.');
    }
});

app.get('/checkout', (req, res) => {
    res.render('checkout');
});



const GUEST_CUSTOMER_ID = 0;
const DEFAULT_EMPLOYEE_ID = 1;
const REWARDS_POINTS_PER_DOLLAR = 10;
const REWARDS_POINTS_PER_DRINK = 500;
const REWARDS_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signMysteryDrink(id, sugar, ice, addons) {
    return createHmac('sha256', sessionSecret)
        .update(JSON.stringify(['mystery-drink', Number(id), sugar, ice, [...addons].sort()]))
        .digest('hex');
}

app.get('/api/kiosk/mystery-drink', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
        const { rows } = await pool.query(
            `SELECT menu_item_id, name, category
             FROM menuitem
             WHERE category = ANY($1)
               AND is_available = 1
               AND quantity_in_stock > 0
               AND lower(btrim(name)) <> 'mystery drink'
             ORDER BY menu_item_id`,
            [MYSTERY_CATEGORIES]
        );

        const eligibleRows = rows.filter(item => !isWaterItem(item));
        const categories = MYSTERY_CATEGORIES.filter(category =>
            eligibleRows.some(item => item.category === category)
        );

        if (!categories.length) {
            return res.status(409).json({ error: 'Mystery Drink is sold out.' });
        }

        const pick = options => options[randomInt(options.length)];
        const category = pick(categories);
        const drinks = eligibleRows.filter(item => item.category === category);
        const drink = pick(drinks);
        const sugar = pick(SUGAR_LEVELS);
        const iceOptions = isSlushItem(drink)
            ? ICE_LEVELS.filter(level => level !== 'Less ice')
            : ICE_LEVELS;
        const ice = pick(iceOptions);
        const addonOptions = Object.keys(ADD_ON_PRICES);
        const remaining = [...addonOptions];
        const count = randomInt(1, 5);
        const addons = Array.from(
            { length: count },
            () => remaining.splice(randomInt(remaining.length), 1)[0]
        );
        const id = String(drink.menu_item_id);

        res.json({
            categories,
            category,
            drinks: drinks.map(item => ({
                id: String(item.menu_item_id),
                name: item.name,
                supportsHot: supportsHotTemperature(item),
                isSlush: isSlushItem(item)
            })),
            sugarOptions: SUGAR_LEVELS,
            iceOptions,
            addonOptions,
            line: {
                id,
                name: `Mystery Drink · ${drink.name}`,
                baseCents: MYSTERY_PRICE_CENTS,
                size: 'small',
                temperature: 'Cold',
                supportsHot: supportsHotTemperature(drink),
                isSlush: isSlushItem(drink),
                sugar,
                ice,
                addons,
                quantity: 1,
                mysteryToken: signMysteryDrink(id, sugar, ice, addons)
            }
        });
    } catch (error) {
        console.error('Error preparing Mystery Drink:', error);
        res.status(500).json({ error: 'Could not load the wheel. Please try again.' });
    }
});

function normalizeRewardsEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    return Buffer.byteLength(email, 'utf8') <= 254 && REWARDS_EMAIL_PATTERN.test(email)
        ? email
        : null;
}


// Place an order and automatically deduct inventory
async function handleOrder(req, res, customerAccountId = null) {

    const lines = req.body?.items;

    if (!Array.isArray(lines) || lines.length === 0) {
        return res.status(400).json({
            error: 'Order has no items.'
        });
    }

    // Paid orders require the same cash/card details from the cashier or kiosk.
    const payment = req.body?.payment;
    const paymentMethod = payment?.method ?? null;
    const tenderedCents = paymentMethod === 'cash' ? payment.tenderedCents : null;
    const rewards = req.body?.rewards;
    const rewardsEmail = rewards == null ? null : normalizeRewardsEmail(rewards.email);
    const rewardsRedeemCount = rewards?.redeemCount ?? 0;
    if (
        (payment !== undefined && paymentMethod !== 'cash' && paymentMethod !== 'card') ||
        (paymentMethod === 'cash' && (!Number.isInteger(tenderedCents) || tenderedCents < 0 || tenderedCents > 1000000))
    ) {
        return res.status(400).json({
            error: 'Invalid payment.'
        });
    }

    if (
        (rewards !== undefined && rewards !== null && !rewardsEmail) ||
        !Number.isSafeInteger(rewardsRedeemCount) ||
        rewardsRedeemCount < 0 ||
        (rewardsEmail && (paymentMethod === null || customerAccountId !== null))
    ) {
        return res.status(400).json({ error: 'Invalid rewards selection.' });
    }

    // -----------------------------------------
    // 1. Validate incoming order information
    // -----------------------------------------

    const parsed = [];

    for (const line of lines) {

        const menuItemId = Number(line?.id);
        const quantity = Number(line?.quantity);
        const addons = line?.addons === undefined
            ? []
            : Array.isArray(line.addons) ? line.addons : null;
        const sugar = line?.sugar ?? '100%';
        const ice = line?.ice ?? 'Regular ice';
        const size = line?.size ?? 'small';
        const temperature = line?.temperature ?? 'Cold';
        const mysteryIce = line?.mysteryIce ?? ice;

        if (
            !Number.isInteger(menuItemId) ||
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 99 ||
            !addons ||
            !addons.every(id => Object.hasOwn(ADD_ON_PRICES, id))
        ) {
            return res.status(400).json({
                error: 'Order contains an invalid item.'
            });
        }

        const addonCents = [...new Set(addons)].reduce(
            (sum, id) => sum + ADD_ON_PRICES[id],
            0
        );

        if (
            !SUGAR_LEVELS.includes(sugar) ||
            !ICE_LEVELS.includes(ice) ||
            !Object.hasOwn(CUP_SIZE_PRICE_CENTS, size) ||
            !TEMPERATURES.includes(temperature)
        ) {
            return res.status(400).json({
                error: 'Order contains invalid customization choices.'
            });
        }

        const mystery = line.mysteryToken !== undefined;

        if (mystery && (
            typeof line.mysteryToken !== 'string' ||
            typeof mysteryIce !== 'string' ||
            !ICE_LEVELS.includes(mysteryIce) ||
            !/^[a-f0-9]{64}$/.test(line.mysteryToken) ||
            !timingSafeEqual(
                Buffer.from(line.mysteryToken, 'hex'),
                Buffer.from(signMysteryDrink(menuItemId, sugar, mysteryIce, addons), 'hex')
            )
        )) {
            return res.status(400).json({
                error: 'The Mystery Drink selection is invalid. Please spin again.'
            });
        }

        parsed.push({
            menuItemId,
            mystery,
            quantity,
            addonCents,
            sugar,
            ice,
            size,
            temperature,
            mysteryIce,
            addons: [...new Set(addons)]
        });
    }

    // -----------------------------------------
    // 2. Combine quantities for duplicate items
    // -----------------------------------------

    // Example:
    // Taro Milk Tea x2
    // Taro Milk Tea x3
    // 
    // Inventory deduction = 5

    const requestedByItem = new Map();

    for (const line of parsed) {

        requestedByItem.set(
            line.menuItemId,
            (requestedByItem.get(line.menuItemId) || 0) + line.quantity
        );
    }

    // -----------------------------------------
    // 3. Begin database transaction
    // -----------------------------------------

    const client = await pool.connect();

    try {

        await client.query('BEGIN');

        // Preserve your existing order ID generation strategy.
        await client.query(
            'LOCK TABLE orders, orderdetail IN EXCLUSIVE MODE'
        );

        // -----------------------------------------
        // 4. Retrieve item prices and availability
        // -----------------------------------------

        const ids = [...requestedByItem.keys()];

        const priceRes = await client.query(
            `SELECT
                menu_item_id,
                name,
                current_price,
                quantity_in_stock
             FROM menuitem
             WHERE menu_item_id = ANY($1)
               AND is_available = 1
             FOR UPDATE`,
            [ids]
        );

        const itemMap = new Map(
            priceRes.rows.map(item => [item.menu_item_id, item])
        );

        // Ensure every requested item exists and is available.
        if (itemMap.size !== ids.length) {

            await client.query('ROLLBACK');

            return res.status(400).json({
                error: 'An item in your order is no longer available.'
            });
        }

        for (const line of parsed) {
            const item = itemMap.get(line.menuItemId);
            line.isWater = isWaterItem(item);
            line.isSlush = isSlushItem(item);

            if (line.isWater) {
                line.size = 'small';
                line.temperature = 'Cold';
                line.sugar = '100%';
                line.ice = 'No ice';
                line.addons = [];
                line.addonCents = 0;
                continue;
            }

            if (
                (line.temperature === 'Hot' &&
                    (!supportsHotTemperature(item) || line.ice !== 'No ice')) ||
                (line.isSlush && line.ice === 'Less ice')
            ) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: 'That temperature or ice choice is not available for this drink.'
                });
            }
        }

        // -----------------------------------------
        // 5. Check and deduct inventory
        // -----------------------------------------

        for (const [menuItemId, requestedQuantity] of requestedByItem) {

            const item = itemMap.get(menuItemId);

            const currentStock = Number(item.quantity_in_stock);

            // Check whether sufficient inventory exists.
            if (currentStock < requestedQuantity) {

                await client.query('ROLLBACK');

                return res.status(409).json({
                    error: `Insufficient inventory for ${item.name}. Only ${currentStock} remaining.`
                });
            }

            // Deduct inventory from the database.
            await client.query(
                `UPDATE menuitem
                 SET quantity_in_stock = quantity_in_stock - $1
                 WHERE menu_item_id = $2`,
                [requestedQuantity, menuItemId]
            );
        }

        // -----------------------------------------
        // 6. Calculate order prices
        // -----------------------------------------

        const baseCents = new Map(
            priceRes.rows.map(item => [
                item.menu_item_id,
                isWaterItem(item) ? 0 : Math.round(Number(item.current_price) * 100)
            ])
        );

        const pricedDetails = parsed.map(line => ({
            ...line,
            unitCents: line.isWater
                ? 0
                : line.mystery
                ? MYSTERY_PRICE_CENTS + CUP_SIZE_PRICE_CENTS[line.size]
                : baseCents.get(line.menuItemId) + CUP_SIZE_PRICE_CENTS[line.size] + line.addonCents
        }));

        let rewardsAccount = null;
        if (rewardsEmail) {
            const accountRes = await client.query(
                `SELECT rewards_account_id, points_balance
                 FROM rewards_accounts
                 WHERE email = $1
                 FOR UPDATE`,
                [rewardsEmail]
            );

            if (accountRes.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    error: 'Rewards account not found. Look up or enroll this email again.'
                });
            }

            rewardsAccount = accountRes.rows[0];
        }

        const drinkCount = pricedDetails
            .filter(line => !line.isWater)
            .reduce((sum, line) => sum + line.quantity, 0);
        if (rewardsRedeemCount > drinkCount) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'There are not enough drinks in this order to redeem.' });
        }

        if (rewardsRedeemCount > Math.floor(Number(rewardsAccount?.points_balance ?? 0) / REWARDS_POINTS_PER_DRINK)) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'This rewards account does not have enough points.' });
        }

        const freeQuantities = new Map();
        let rewardsDiscountCents = 0;
        if (rewardsRedeemCount > 0) {
            const redemptionCandidates = [];
            pricedDetails.forEach((line, lineIndex) => {
                if (line.isWater) return;
                for (let unit = 0; unit < line.quantity; unit++) {
                    redemptionCandidates.push({ lineIndex, unitCents: line.unitCents });
                }
            });
            redemptionCandidates.sort((a, b) => a.unitCents - b.unitCents || a.lineIndex - b.lineIndex);

            for (const candidate of redemptionCandidates.slice(0, rewardsRedeemCount)) {
                freeQuantities.set(candidate.lineIndex, (freeQuantities.get(candidate.lineIndex) || 0) + 1);
                rewardsDiscountCents += candidate.unitCents;
            }
        }

        const details = pricedDetails.map((line, lineIndex) => ({
            ...line,
            freeQuantity: freeQuantities.get(lineIndex) || 0
        }));
        const grossTotalCents = pricedDetails.reduce(
            (sum, line) => sum + line.unitCents * line.quantity,
            0
        );
        const totalCents = grossTotalCents - rewardsDiscountCents;

        if (totalCents > 0 && paymentMethod === null) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Choose a payment method before placing this order.' });
        }

        if (paymentMethod === 'cash' && tenderedCents < totalCents) {

            await client.query('ROLLBACK');

            return res.status(400).json({
                error: `Cash tendered is less than the $${(totalCents / 100).toFixed(2)} total.`
            });
        }

        // -----------------------------------------
        // 7. Insert order into database
        // -----------------------------------------

        const cashTendered = tenderedCents === null ? null : tenderedCents / 100;

        const orderRes = await client.query(
            `INSERT INTO orders (
                order_id,
                customer_id,
                customer_account_id,
                rewards_account_id,
                employee_id,
                total_cost,
                payment_method,
                cash_tendered,
                rewards_discount_cents,
                rewards_drinks_redeemed
            )
            SELECT
                COALESCE(MAX(order_id), 0) + 1,
                $1, $2, $3, $4, $5, $6, $7, $8, $9
            FROM orders
            RETURNING order_id`,
            [
                GUEST_CUSTOMER_ID,
                customerAccountId,
                rewardsAccount?.rewards_account_id ?? null,
                DEFAULT_EMPLOYEE_ID,
                totalCents / 100,
                paymentMethod,
                cashTendered,
                rewardsDiscountCents,
                rewardsRedeemCount
            ]
        );

        const orderId = orderRes.rows[0].order_id;

        // -----------------------------------------
        // 8. Insert individual order details
        // -----------------------------------------

        for (const line of details) {
            const orderLines = [
                { quantity: line.quantity - line.freeQuantity, unitCents: line.unitCents, isReward: false },
                { quantity: line.freeQuantity, unitCents: 0, isReward: true }
            ].filter(orderLine => orderLine.quantity > 0);

            for (const orderLine of orderLines) {
                await client.query(
                    `INSERT INTO orderdetail (
                        order_detail_id,
                        order_id,
                        menu_item_id,
                        quantity,
                        unit_price,
                        sugar_level,
                        ice_level,
                        cup_size,
                        temperature,
                        addons,
                        is_reward_redemption
                    )
                    SELECT
                        COALESCE(MAX(order_detail_id), 0) + 1,
                        $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10
                    FROM orderdetail`,
                    [
                        orderId,
                        line.menuItemId,
                        orderLine.quantity,
                        orderLine.unitCents / 100,
                        line.sugar,
                        line.ice,
                        line.size,
                        line.temperature,
                        JSON.stringify(line.addons),
                        orderLine.isReward
                    ]
                );
            }
        }

        const pointsEarned = rewardsAccount ? Math.floor(totalCents * REWARDS_POINTS_PER_DOLLAR / 100) : 0;
        let rewardsPointsBalance = null;
        if (rewardsAccount) {
            const pointsRedeemed = rewardsRedeemCount * REWARDS_POINTS_PER_DRINK;
            if (pointsRedeemed > 0) {
                await client.query(
                    `INSERT INTO rewards_points_ledger
                        (rewards_account_id, order_id, entry_type, points_delta)
                     VALUES ($1, $2, 'redeem', $3)`,
                    [rewardsAccount.rewards_account_id, orderId, -pointsRedeemed]
                );
            }
            if (pointsEarned > 0) {
                await client.query(
                    `INSERT INTO rewards_points_ledger
                        (rewards_account_id, order_id, entry_type, points_delta)
                     VALUES ($1, $2, 'earn', $3)`,
                    [rewardsAccount.rewards_account_id, orderId, pointsEarned]
                );
            }

            const balanceRes = await client.query(
                `UPDATE rewards_accounts
                 SET points_balance = points_balance - $2 + $3
                 WHERE rewards_account_id = $1
                 RETURNING points_balance`,
                [rewardsAccount.rewards_account_id, pointsRedeemed, pointsEarned]
            );
            rewardsPointsBalance = Number(balanceRes.rows[0].points_balance);
        }

        // -----------------------------------------
        // 9. Commit transaction
        // -----------------------------------------

        await client.query('COMMIT');

        return res.status(201).json({
            orderId,
            totalCents,
            changeCents: tenderedCents === null ? null : tenderedCents - totalCents,
            rewards: rewardsAccount ? {
                pointsEarned,
                pointsBalance: rewardsPointsBalance,
                drinksRedeemed: rewardsRedeemCount,
                discountCents: rewardsDiscountCents
            } : null
        });

    } catch (err) {

        // Any failure reverses both the order and inventory changes.
        await client.query('ROLLBACK').catch(() => {});

        console.error('Error placing order:', err);

        return res.status(500).json({
            error: 'Could not place your order. Please try again.'
        });

    } finally {

        client.release();

    }
}

const limitRewardsRequests = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false
});

app.use('/api/rewards', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('Origin') !== appOrigin) {
        return res.sendStatus(403);
    }
    next();
});

app.post('/api/rewards/lookup', limitRewardsRequests, async (req, res) => {
    const email = normalizeRewardsEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });

    try {
        const result = await pool.query(
            `SELECT email, points_balance, created_at
             FROM rewards_accounts
             WHERE email = $1`,
            [email]
        );
        const row = result.rows[0];
        return res.json({
            account: row ? {
                email: row.email,
                pointsBalance: Number(row.points_balance),
                createdAt: row.created_at
            } : null
        });
    } catch (err) {
        console.error('Error looking up rewards account:', err);
        return res.status(500).json({ error: 'Could not look up the rewards account.' });
    }
});

app.post('/api/rewards/accounts', limitRewardsRequests, async (req, res) => {
    const email = normalizeRewardsEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });

    try {
        const result = await pool.query(
            `INSERT INTO rewards_accounts (email)
             VALUES ($1)
             ON CONFLICT (email) DO NOTHING
             RETURNING email, points_balance, created_at`,
            [email]
        );
        const created = result.rowCount > 0;
        const account = created ? result.rows[0] : (await pool.query(
            `SELECT email, points_balance, created_at
             FROM rewards_accounts
             WHERE email = $1`,
            [email]
        )).rows[0];
        return res.status(created ? 201 : 200).json({
            created,
            account: {
                email: account.email,
                pointsBalance: Number(account.points_balance),
                createdAt: account.created_at
            }
        });
    } catch (err) {
        console.error('Error creating rewards account:', err);
        return res.status(500).json({ error: 'Could not create the rewards account.' });
    }
});

app.post('/api/orders', (req, res) => handleOrder(req, res));

registerCustomerApi(app, {
    pool,
    appOrigin,
    sessionSecret,
    secureCookie,
    placeOrder: handleOrder
});


// Recent Orders Page
async function renderRecentOrders(req, res) {
    try {
        const query_res = await pool.query(
            `SELECT o.order_id, o.total_cost, o.rewards_discount_cents, o.rewards_drinks_redeemed,
                    to_char(o.order_timestamp, 'Mon FMDD, YYYY FMHH12:MI AM') AS placed_at,
                    json_agg(json_build_object(
                        'name', m.name,
                        'quantity', d.quantity,
                        'unit_price', d.unit_price,
                        'cup_size', d.cup_size,
                        'temperature', d.temperature,
                        'is_reward_redemption', d.is_reward_redemption
                    ) ORDER BY d.order_detail_id) AS items
             FROM (SELECT * FROM orders ORDER BY order_id DESC LIMIT 25) o
             JOIN orderdetail d ON d.order_id = o.order_id
             JOIN menuitem m ON m.menu_item_id = d.menu_item_id
             GROUP BY o.order_id, o.order_timestamp, o.total_cost,
                      o.rewards_discount_cents, o.rewards_drinks_redeemed
             ORDER BY o.order_id DESC;`
        );

        const managerView = req.path === '/manager/orders';

        const orders = managerView
            ? query_res.rows
            : query_res.rows.map(order => ({
                order_id: order.order_id,
                placed_at: order.placed_at,
                items: order.items.map(item => ({
                    name: item.name,
                    quantity: item.quantity,
                    cup_size: item.cup_size,
                    temperature: item.temperature
                }))
            }));

        res.render('orders', {
            orders,
            managerView
        });
    } catch (err) {
        console.error('Error executing query:', err);
        res.status(500).send('Server error retrieving orders from database.');
    }
}

app.get('/orders', renderRecentOrders);
app.get('/manager/orders', renderRecentOrders);
// Manager Menu Page
app.get('/manager', async (req, res) => {
    try {
        const query_res = await pool.query('SELECT * FROM menuitem ORDER BY category, menu_item_id;');
        res.render('manager', {
            managerUnlocked: true,
            items: query_res.rows,
            savedId: Number(req.query.saved) || null,
            errorId: Number(req.query.error) || null,
            restockedId: Number(req.query.restocked) || null,
            stockErrorId: Number(req.query.stockError) || null
        });
    } catch (err) {
        console.error('Error executing query:', err);
        res.status(500).send('Server error retrieving menu items from database.');
    }
});

// Add a new menu item
app.post('/manager/items/add', async (req, res) => {
    const name = String(req.body.name ?? '').trim();
    const category = String(req.body.category ?? '').trim();
    const priceText = String(req.body.price ?? '');
    const price = Number(priceText);
    const isAvailable = req.body.is_available === 'on' ? 1 : 0;

    if (
        !name ||
        !category ||
        !/^\d{1,3}(\.\d{1,2})?$/.test(priceText) ||
        price > 100
    ) {
        return res.status(400).send('Invalid drink information.');
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        await client.query('LOCK TABLE menuitem IN EXCLUSIVE MODE');

        await client.query(
            `INSERT INTO menuitem
                (menu_item_id, name, category, current_price, is_available)
             SELECT
                COALESCE(MAX(menu_item_id), 0) + 1,
                $1, $2, $3, $4
             FROM menuitem`,
            [name, category, isWaterItem({ name }) ? 0 : price, isAvailable]
        );

        await client.query('COMMIT');

        res.redirect('/manager');

    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error adding menu item:', err);
        res.status(500).send('Server error adding menu item.');
    } finally {
        client.release();
    }
});

// Add inventory to an existing menu item without overwriting its current stock.
app.post('/manager/items/:id/restock', async (req, res) => {
    const menuItemId = Number(req.params.id);
    const quantityText = String(req.body.quantity ?? '').trim();
    const quantity = Number(quantityText);

    if (
        !Number.isInteger(menuItemId) ||
        menuItemId < 1 ||
        !/^\d+$/.test(quantityText) ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > 1000000
    ) {
        return res.redirect(`/manager?stockError=${menuItemId}#item-${menuItemId}`);
    }

    try {
        const result = await pool.query(
            `UPDATE menuitem
             SET quantity_in_stock = quantity_in_stock + $1
             WHERE menu_item_id = $2
             RETURNING quantity_in_stock`,
            [quantity, menuItemId]
        );

        if (result.rowCount === 0) {
            return res.status(404).send('Menu item not found.');
        }

        return res.redirect(`/manager?restocked=${menuItemId}#item-${menuItemId}`);
    } catch (err) {
        console.error('Error restocking menu item:', err);
        return res.status(500).send('Server error restocking menu item.');
    }
});

// Update a menu item's price and availability
app.post('/manager/items/:id', async (req, res) => {
    const menuItemId = Number(req.params.id);
    const price = Number(req.body.price);
    const isAvailable = req.body.is_available === 'on' ? 1 : 0;

    if (!Number.isInteger(menuItemId)) {
        return res.status(400).send('Invalid menu item.');
    }
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(req.body.price ?? '') || price > 100) {
        return res.redirect(`/manager?error=${menuItemId}#item-${menuItemId}`);
    }

    try {
        const itemRes = await pool.query(
            'SELECT name FROM menuitem WHERE menu_item_id = $1',
            [menuItemId]
        );
        const savedPrice = isWaterItem(itemRes.rows[0]) ? 0 : price;
        await pool.query(
            'UPDATE menuitem SET current_price = $1, is_available = $2 WHERE menu_item_id = $3;',
            [savedPrice, isAvailable, menuItemId]
        );
        res.redirect(`/manager?saved=${menuItemId}#item-${menuItemId}`);
    } catch (err) {
        console.error('Error updating menu item:', err);
        res.status(500).send('Server error updating menu item.');
    }
});

// Kitchen display: open orders oldest first, polled by public/js/kitchen.js
app.get('/kitchen', (req, res) => {
    res.render('kitchen', { kitchenUnlocked: true });
});

app.get('/kitchen/orders', async (req, res) => {
    const [open, recent] = await Promise.all([
        pool.query(
            `SELECT o.order_id,
                    EXTRACT(EPOCH FROM LOCALTIMESTAMP - o.order_timestamp)::int AS age_seconds,
                    o.started_at IS NOT NULL AS started,
                    json_agg(json_build_object(
                        'id', d.order_detail_id,
                        'name', m.name,
                        'quantity', d.quantity,
                        'cupSize', d.cup_size,
                        'temperature', d.temperature,
                        'sugar', d.sugar_level,
                        'ice', d.ice_level,
                        'addons', d.addons,
                        'done', d.completed_at IS NOT NULL
                    ) ORDER BY d.order_detail_id) AS items
             FROM orders o
             JOIN orderdetail d ON d.order_id = o.order_id
             JOIN menuitem m ON m.menu_item_id = d.menu_item_id
             WHERE o.completed_at IS NULL
             GROUP BY o.order_id, o.order_timestamp, o.started_at
             ORDER BY o.order_id
             LIMIT 100;`
        ),
        pool.query(
            `SELECT o.order_id,
                    EXTRACT(EPOCH FROM LOCALTIMESTAMP - o.completed_at)::int AS done_seconds_ago,
                    string_agg(d.quantity || '× ' || m.name, ', ' ORDER BY d.order_detail_id) AS summary
             FROM orders o
             JOIN orderdetail d ON d.order_id = o.order_id
             JOIN menuitem m ON m.menu_item_id = d.menu_item_id
             WHERE o.completed_at > LOCALTIMESTAMP - INTERVAL '1 hour'
             GROUP BY o.order_id, o.completed_at
             ORDER BY o.completed_at DESC
             LIMIT 10;`
        )
    ]);
    const kitchenOrders = open.rows.map(order => ({
        ...order,
        items: order.items.map(item => ({
            ...item,
            isWater: isWaterItem(item)
        }))
    }));
    res.json({ open: kitchenOrders, recent: recent.rows });
});

// Each kitchen action updates one row by id: 204 when it changed, 404 when it no longer applies
function kitchenAction(path, sql) {
    app.post(path, async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
            return res.status(400).json({ error: 'Invalid id.' });
        }
        const result = await pool.query(sql, [id]);
        res.sendStatus(result.rowCount ? 204 : 404);
    });
}

kitchenAction('/kitchen/orders/:id/start',
    'UPDATE orders SET started_at = LOCALTIMESTAMP WHERE order_id = $1 AND completed_at IS NULL AND started_at IS NULL;');

kitchenAction('/kitchen/orders/:id/complete',
    'UPDATE orders SET completed_at = LOCALTIMESTAMP WHERE order_id = $1 AND completed_at IS NULL;');

// Recall a finished order; limited to the last hour so history can't be reopened
kitchenAction('/kitchen/orders/:id/reopen',
    `UPDATE orders SET completed_at = NULL
     WHERE order_id = $1 AND completed_at > LOCALTIMESTAMP - INTERVAL '1 hour';`);

// Check a single drink off (or back on) while its order is still open
kitchenAction('/kitchen/items/:id/toggle',
    `UPDATE orderdetail d
     SET completed_at = CASE WHEN d.completed_at IS NULL THEN LOCALTIMESTAMP END
     FROM orders o
     WHERE d.order_detail_id = $1 AND o.order_id = d.order_id AND o.completed_at IS NULL;`);

// Cashier Behind-the-Counter Interface
app.get('/cashier', async (req, res) => {
    try {
        const query_res = await pool.query('SELECT * FROM menuitem WHERE is_available = 1 ORDER BY category, menu_item_id;');
        const items = query_res.rows;
        const categories = [...new Set(items.map(item => item.category).filter(Boolean))];

        // Query total orders for today. 
        const count_res = await pool.query(
            "SELECT COUNT(*) as count FROM orders WHERE DATE(order_timestamp) = CURRENT_DATE;"
        );
        const todayCount = parseInt(count_res.rows[0]?.count) || 0;

        res.render('cashier', {
            vendor: process.env.VENDOR_NAME || '80s Bubble Tea',
            items: items,
            categories: categories,
            todayCount: todayCount
        });
    } catch (err) {
        console.error('Error loading cashier interface:', err);
        res.status(500).send('Server error loading cashier interface.');
    }
});

app.listen(port, () => {
    console.log(`Example app listening at http://localhost:${port}`);
});