# 331-squad-80-pos
Jira Board:
https://csce-project3.atlassian.net/jira/software/projects/CWPA/boards/4/backlog

## Website
https://squad-80-pos.onrender.com/

## Kitchen display (`/kitchen`)
- Database columns (`orders.completed_at`, `orders.started_at`, `orderdetail.completed_at`) are already added to the shared `squad_80_db`. `db/2026-11-09-kitchen-completed-at.sql` records the change; run it only on a fresh database.

## Staff sign-in

- Manager is Google-only on Render by default. Kitchen and Cashier accept Google sign-in or their configured password. Google sign-in requires the verified email `reveille.bubbletea@gmail.com`.
- Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_ORIGIN` in the local `.env` or the Render web service environment. All three interfaces use the same callback at `/manager/auth/google/callback` on that origin.
- Set `KITCHEN_PASSWORD_HASH` to the original kitchen hash. Set `CASHIER_PASSWORD_HASH` to the previous manager hash if retaining the password formerly used to access Cashier. Both use the original scrypt format: 32 hex characters of salt, a colon, and 128 hex characters of hash (N=131072, r=8, p=1). A missing or invalid hash leaves that interface's Google option available.
- Kitchen and Cashier sessions are scoped to their interface. Manager sessions can open all three. Locally, Manager also accepts the password for `MANAGER_PASSWORD_HASH`, or the cashier password if the manager hash is unset. This option requires a loopback HTTP origin and a loopback connection.
- For temporary testing on the Render web service, set `ALLOW_RENDER_MANAGER_PASSWORD=true` to allow Manager to use the existing `CASHIER_PASSWORD_HASH`. While the flag is enabled, the cashier password grants Manager access when entered on the Manager sign-in page. Keep the HTTPS `APP_ORIGIN` and production settings. Remove the flag and redeploy before submission to restore Google-only Manager access and block Manager sessions established using the cashier password.

## Manager inventory

Apply `db/migrations/20261211_supply_inventory.sql` before deploying the updated server. The migration marks the existing non-food inventory items and adds a per-order usage table. In Manager, open **Inventory** to see stock, reorder thresholds, and recent supply usage. Orders deduct supplies using the quantities in `menuingredient`. If a required supply is short, checkout rolls back the entire order. Takeout bags are visible in inventory and are deducted only if a recipe maps them to an ordered item.

Apply `db/migrations/20261212_ingredient_inventory.sql` after the supply migration and before deploying the ingredient update. Checkout deducts ingredients and supplies from the stored base recipe and adds any configured portions for selected add-ons. No-ice orders skip the Ice recipe line. Cup size, sugar level, and other ice levels use the stored base quantities until size- or option-specific recipe data is available. Menu items without ingredient recipe rows and add-ons without an inventory recipe cannot deduct those ingredients.

The migration seeds boba, lychee jelly, and coconut jelly from existing recipe quantities where they agree. To track another add-on, confirm its stock item and portion with the team, then insert its `addon_id`, `inventory_item_id`, and `quantity_per_serving` into `addon_inventory_recipe`. Use the unit in `inventoryitem.unit` for that stock item. An add-on can have more than one inventory recipe row.

**Food and water stock** displays the existing sellable counts for items in the Food category and for Water. Checkout already deducts those counts when an order succeeds. Recent inventory usage also shows the finished quantities sold, alongside any mapped ingredients and supplies. Water uses the existing packaging recipe. Waffle batter and water volume require recipe rows and measured inventory quantities before they can be deducted separately.
