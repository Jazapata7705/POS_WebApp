# 331-squad-80-pos
Jira Board:
https://csce-project3.atlassian.net/jira/software/projects/CWPA/boards/4/backlog

## Website
https://squad-80-pos.onrender.com/

## Kitchen display (`/kitchen`)
- Database columns (`orders.completed_at`, `orders.started_at`, `orderdetail.completed_at`) are already added to the shared `squad_80_db`. `db/2026-11-09-kitchen-completed-at.sql` records the change; run it only on a fresh database.

## Staff sign-in

- Manager requires Google sign-in. Kitchen and Cashier accept Google sign-in or their configured password. Google sign-in requires the verified email `reveille.bubbletea@gmail.com`.
- Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_ORIGIN` in the local `.env` or the Render web service environment. All three interfaces use the same callback at `/manager/auth/google/callback` on that origin.
- Set `KITCHEN_PASSWORD_HASH` to the original kitchen hash. Set `CASHIER_PASSWORD_HASH` to the previous manager hash if retaining the password formerly used to access Cashier. Both use the original scrypt format: 32 hex characters of salt, a colon, and 128 hex characters of hash (N=131072, r=8, p=1). A missing or invalid hash leaves that interface's Google option available.
- Kitchen and Cashier sessions are scoped to their interface. Manager sessions can open all three. `MANAGER_PASSWORD_HASH` is unused.
