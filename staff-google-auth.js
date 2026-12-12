const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const deriveKey = promisify(scrypt);
const passwordHashPattern = /^[a-f0-9]{32}:[a-f0-9]{128}$/i;

const STAFF_EMAIL = 'reveille.bubbletea@gmail.com';
const MANAGER_SESSION_MS = 15 * 60 * 1000;
const CALLBACK_PATH = '/manager/auth/google/callback';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const STAFF = {
    manager: { home: '/manager', sessionMs: MANAGER_SESSION_MS },
    kitchen: { home: '/kitchen', sessionMs: 12 * 60 * 60 * 1000 },
    cashier: { home: '/cashier', sessionMs: MANAGER_SESSION_MS }
};

function hasGoogleAccess(req, role) {
    return req.session?.[`${role}GoogleEmail`] === STAFF_EMAIL &&
        req.session[`${role}Until`] > Date.now();
}

function allowsLocalManagerPassword(req) {
    return req.app.locals.localManagerPasswordEnabled &&
        LOCAL_HOSTS.has(req.hostname) &&
        LOOPBACK_ADDRESSES.has(req.socket.remoteAddress);
}

function managerPasswordClaim(req) {
    if (allowsLocalManagerPassword(req)) return 'localManagerPasswordVerified';
    if (req.app.locals.renderManagerPasswordEnabled && req.secure) return 'renderManagerPasswordVerified';
    return null;
}

const hasManagerAccess = req => {
    if (hasGoogleAccess(req, 'manager')) return true;
    const claim = managerPasswordClaim(req);
    return claim !== null && req.session?.[claim] === true && req.session.managerUntil > Date.now();
};
function hasStaffAccess(req, role) {
    return hasManagerAccess(req) || hasGoogleAccess(req, role) || (
        role !== 'manager' &&
        req.session?.[`${role}PasswordVerified`] === true &&
        req.session[`${role}Until`] > Date.now()
    );
}

const hasCashierAccess = req => hasStaffAccess(req, 'cashier');
const hasKitchenAccess = req => hasStaffAccess(req, 'kitchen');

function startStaffSession(req, res, next, role, claims) {
    const { home, sessionMs } = STAFF[role];
    req.session.regenerate(err => {
        if (err) return next(err);
        Object.assign(req.session, claims);
        req.session[`${role}Until`] = Date.now() + sessionMs;
        req.session.cookie.maxAge = sessionMs;

        req.session.save(saveErr => {
            if (saveErr) return next(saveErr);
            return res.redirect(303, home);
        });
    });
}

function registerStaffGoogleAuth(app, { appOrigin, clientId, clientSecret, staffPasswordHashes, limitStaffLogin, logout }) {
    const redirectUri = appOrigin + CALLBACK_PATH;
    const configured = Boolean(clientId && clientSecret);
    const localOrigin = new URL(appOrigin);
    app.locals.localManagerPasswordEnabled = process.env.NODE_ENV !== 'production' &&
        !process.env.RENDER && localOrigin.protocol === 'http:' &&
        LOCAL_HOSTS.has(localOrigin.hostname);
    app.locals.renderManagerPasswordEnabled = process.env.RENDER === 'true' &&
        process.env.NODE_ENV === 'production' && localOrigin.protocol === 'https:' &&
        process.env.ALLOW_RENDER_MANAGER_PASSWORD === 'true' &&
        passwordHashPattern.test(staffPasswordHashes.manager ?? '');
    const passwordRoles = ['kitchen', 'cashier'];
    const managerPasswordEnabled = app.locals.localManagerPasswordEnabled ||
        app.locals.renderManagerPasswordEnabled;
    if (managerPasswordEnabled) passwordRoles.push('manager');
    const passwords = Object.fromEntries(passwordRoles.flatMap(role => {
        const value = staffPasswordHashes[role];
        if (!passwordHashPattern.test(value ?? '')) return [];

        const [salt, hash] = value.split(':');
        return [[role, { salt: Buffer.from(salt, 'hex'), hash: Buffer.from(hash, 'hex') }]];
    }));

    const passwordFor = (req, role) =>
        role !== 'manager' || managerPasswordClaim(req) ? passwords[role] : undefined;

    const renderLogin = (req, res, role, status = 200, loginError = null) =>
        res.status(status).render(role === 'cashier' ? 'cashier-login' : role, {
            [`${role}Unlocked`]: false,
            loginError,
            googleConfigured: configured,
            passwordConfigured: Boolean(passwordFor(req, role))
        });

    for (const [role, { home }] of Object.entries(STAFF)) {
        const hasAccess = req => hasStaffAccess(req, role);

        app.get(`${home}/login`, (req, res) => {
            if (hasAccess(req)) return res.redirect(303, home);
            if (!configured && !passwordFor(req, role)) {
                return renderLogin(req, res, role, 503, 'Sign-in is unavailable.');
            }
            return renderLogin(req, res, role);
        });

        app.post(`${home}/auth/google`, limitStaffLogin(), (req, res, next) => {
            if (!configured) return renderLogin(req, res, role, 503, 'Google sign-in is unavailable.');
            if (hasAccess(req)) return res.redirect(303, home);

            const state = randomBytes(32).toString('base64url');
            const verifier = randomBytes(32).toString('base64url');
            req.session.staffOAuth = { role, state, verifier, expiresAt: Date.now() + 10 * 60 * 1000 };

            const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
            authorizationUrl.search = new URLSearchParams({
                client_id: clientId,
                redirect_uri: redirectUri,
                response_type: 'code',
                scope: 'openid email',
                state,
                code_challenge: createHash('sha256').update(verifier).digest('base64url'),
                code_challenge_method: 'S256',
                prompt: 'select_account'
            });

            req.session.save(err => {
                if (err) return next(err);
                return res.redirect(303, authorizationUrl.toString());
            });
        });

        if (role !== 'manager' || managerPasswordEnabled) {
            app.post(`${home}/login`, limitStaffLogin(), async (req, res, next) => {
                const claim = role === 'manager' ? managerPasswordClaim(req) : `${role}PasswordVerified`;
                if (!claim) return res.sendStatus(401);
                if (hasAccess(req)) return res.redirect(303, home);

                const expected = passwordFor(req, role);
                if (!expected) return renderLogin(req, res, role, 503, 'Password sign-in is unavailable.');
                const password = req.body?.password;
                if (typeof password !== 'string' ||
                    password.length === 0 ||
                    Buffer.byteLength(password, 'utf8') > 1024) {
                    return renderLogin(req, res, role, 400, 'Enter a valid password.');
                }

                const hash = await deriveKey(password, expected.salt, expected.hash.length, {
                    N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024
                });
                if (!timingSafeEqual(hash, expected.hash)) {
                    return renderLogin(req, res, role, 401, 'Incorrect password.');
                }
                return startStaffSession(req, res, next, role, { [claim]: true });
            });
        }

        app.post(`${home}/logout`, logout(`${home}/login`));
    }

    app.get(CALLBACK_PATH, async (req, res, next) => {
        res.set('Referrer-Policy', 'no-referrer');
        const attempt = req.session.staffOAuth;
        const role = Object.hasOwn(STAFF, attempt?.role) ? attempt.role : 'manager';
        if (!configured) return renderLogin(req, res, role, 503, 'Google sign-in is unavailable.');
        if (!attempt || attempt.state !== req.query.state || attempt.expiresAt <= Date.now()) {
            return renderLogin(req, res, role, 400, 'This sign-in request expired or is invalid. Start again.');
        }

        delete req.session.staffOAuth;
        await new Promise((resolve, reject) => {
            req.session.save(err => err ? reject(err) : resolve());
        });

        if (req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
            return renderLogin(req, res, role, 400, 'Google sign-in was cancelled or did not complete.');
        }

        let profile;
        try {
            const response = await fetch('https://oauth2.googleapis.com/token', {
                method: 'POST',
                body: new URLSearchParams({
                    client_id: clientId,
                    client_secret: clientSecret,
                    redirect_uri: redirectUri,
                    grant_type: 'authorization_code',
                    code: req.query.code,
                    code_verifier: attempt.verifier
                }),
                redirect: 'error',
                signal: AbortSignal.timeout(8000)
            });

            if (!response.ok) throw new Error('Google token exchange failed');
            const { access_token: token } = await response.json();
            if (typeof token !== 'string' || !token) throw new Error('Missing Google access token');

            const userInfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
                headers: { Authorization: 'Bearer ' + token },
                redirect: 'error',
                signal: AbortSignal.timeout(8000)
            });

            if (!userInfo.ok) throw new Error('Google user info request failed');
            profile = await userInfo.json();
        } catch {
            return renderLogin(req, res, role, 502, 'Google sign-in failed. Try again.');
        }

        if (profile?.email_verified !== true || profile.email !== STAFF_EMAIL) {
            return renderLogin(req, res, role, 403, 'This Google account is not authorized for staff access.');
        }

        return startStaffSession(req, res, next, role, { [`${role}GoogleEmail`]: STAFF_EMAIL });
    });
}

module.exports = { hasManagerAccess, hasKitchenAccess, hasCashierAccess, MANAGER_SESSION_MS, registerStaffGoogleAuth };