async function recordInventoryUsage(client, orderId, lines) {
    const orderLines = lines.map(({ menuItemId, quantity, ice, addons }) => ({
        menu_item_id: menuItemId,
        quantity,
        no_ice: ice === 'No ice',
        addons
    }));
    const { rows: shortages } = await client.query(
        `WITH ordered AS (
            SELECT menu_item_id, quantity, no_ice, addons
            FROM jsonb_to_recordset($2::jsonb) AS line(
                menu_item_id integer, quantity integer, no_ice boolean, addons jsonb
            )
        ),
        portions AS (
            SELECT recipe.inventory_item_id,
                   recipe.quantity_per_serving * ordered.quantity AS quantity
            FROM ordered
            JOIN menuingredient recipe USING (menu_item_id)
            JOIN inventoryitem item USING (inventory_item_id)
            WHERE NOT (ordered.no_ice AND item.name = 'Ice')

            UNION ALL

            SELECT recipe.inventory_item_id,
                   recipe.quantity_per_serving * ordered.quantity AS quantity
            FROM ordered
            CROSS JOIN LATERAL jsonb_array_elements_text(ordered.addons) AS addon(id)
            JOIN addon_inventory_recipe recipe ON recipe.addon_id = addon.id
        ),
        demand AS (
            SELECT inventory_item_id, SUM(quantity) AS quantity
            FROM portions
            GROUP BY inventory_item_id
        ),
        deducted AS (
            UPDATE inventoryitem item
            SET quantity_on_hand = item.quantity_on_hand - demand.quantity
            FROM demand
            WHERE item.inventory_item_id = demand.inventory_item_id
              AND item.quantity_on_hand >= demand.quantity
            RETURNING item.inventory_item_id, demand.quantity
        ),
        recorded AS (
            INSERT INTO order_supply_usage (order_id, inventory_item_id, quantity_used)
            SELECT $1, inventory_item_id, quantity FROM deducted
            RETURNING inventory_item_id
        )
        SELECT item.name
        FROM demand
        JOIN inventoryitem item USING (inventory_item_id)
        LEFT JOIN recorded USING (inventory_item_id)
        WHERE recorded.inventory_item_id IS NULL
        ORDER BY item.name`,
        [orderId, JSON.stringify(orderLines)]
    );
    return shortages.map(({ name }) => name);
}

function registerInventory(app, pool) {
    const isFoodOrWater = "lower(btrim(menu.category)) = 'food' OR menu.name ~* '(^|[^[:alnum:]_])water([^[:alnum:]_]|$)'";
    app.get('/manager/inventory', async (req, res) => {
        try {
            const [stock, usage, foodAndWater] = await Promise.all([
                pool.query(
                    `SELECT inventory_item_id, name, unit, quantity_on_hand, reorder_level, is_supply,
                            quantity_on_hand <= reorder_level AS low_stock
                     FROM inventoryitem
                     ORDER BY is_supply DESC, name`
                ),
                pool.query(
                    `SELECT order_id, name, unit, quantity_used
                     FROM (
                         SELECT usage.order_id, item.name, item.unit, usage.quantity_used
                         FROM order_supply_usage usage
                         JOIN inventoryitem item USING (inventory_item_id)

                         UNION ALL

                         SELECT detail.order_id, menu.name, 'each', SUM(detail.quantity)
                         FROM orderdetail detail
                         JOIN menuitem menu USING (menu_item_id)
                         WHERE ${isFoodOrWater}
                         GROUP BY detail.order_id, menu.menu_item_id, menu.name
                     ) AS recent
                     ORDER BY order_id DESC, name, unit
                     LIMIT 50`
                ),
                pool.query(
                    `SELECT name, quantity_in_stock, low_stock_threshold,
                            quantity_in_stock <= low_stock_threshold AS low_stock
                     FROM menuitem menu
                     WHERE ${isFoodOrWater}
                     ORDER BY name`
                )
            ]);

            res.render('inventory', {
                stock: stock.rows,
                usage: usage.rows,
                foodAndWater: foodAndWater.rows,
                restockedId: Number(req.query.restocked) || null,
                stockErrorId: Number(req.query.stockError) || null
            });
        } catch (err) {
            console.error('Error loading inventory:', err);
            res.status(500).send('Server error loading inventory.');
        }
    });

    // Add stock to an ingredient or supply without overwriting its current count.
    app.post('/manager/inventory/:id/restock', async (req, res) => {
        const itemId = Number(req.params.id);
        const quantityText = String(req.body.quantity ?? '').trim();
        const quantity = Number(quantityText);

        if (!Number.isInteger(itemId) || itemId < 1) {
            return res.status(404).send('Inventory item not found.');
        }
        if (
            !/^\d+$/.test(quantityText) ||
            !Number.isSafeInteger(quantity) ||
            quantity < 1 ||
            quantity > 1000000
        ) {
            return res.redirect(`/manager/inventory?stockError=${itemId}#stock-${itemId}`);
        }

        try {
            const result = await pool.query(
                `UPDATE inventoryitem
                 SET quantity_on_hand = quantity_on_hand + $1
                 WHERE inventory_item_id = $2`,
                [quantity, itemId]
            );
            if (result.rowCount === 0) {
                return res.status(404).send('Inventory item not found.');
            }
            return res.redirect(`/manager/inventory?restocked=${itemId}#stock-${itemId}`);
        } catch (err) {
            console.error('Error restocking inventory item:', err);
            return res.status(500).send('Server error restocking inventory item.');
        }
    });
}

module.exports = { recordInventoryUsage, registerInventory };
