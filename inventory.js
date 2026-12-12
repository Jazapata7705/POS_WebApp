async function recordSupplyUsage(client, orderId, requestedByItem) {
    const quantities = [...requestedByItem.entries()];
    const { rows: shortages } = await client.query(
        `WITH demand AS (
            SELECT recipe.inventory_item_id,
                   SUM(recipe.quantity_per_serving * ordered.quantity) AS quantity
            FROM unnest($2::integer[], $3::integer[]) AS ordered(menu_item_id, quantity)
            JOIN menuingredient recipe USING (menu_item_id)
            JOIN inventoryitem item USING (inventory_item_id)
            WHERE item.is_supply
            GROUP BY recipe.inventory_item_id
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
        [orderId, quantities.map(([id]) => id), quantities.map(([, quantity]) => quantity)]
    );
    return shortages.map(({ name }) => name);
}

function registerInventory(app, pool) {
    app.get('/manager/inventory', async (req, res) => {
        try {
            const [stock, usage] = await Promise.all([
                pool.query(
                    `SELECT name, unit, quantity_on_hand, reorder_level, is_supply,
                            quantity_on_hand <= reorder_level AS low_stock
                     FROM inventoryitem
                     ORDER BY is_supply DESC, name`
                ),
                pool.query(
                    `SELECT usage.order_id, item.name, item.unit, usage.quantity_used
                     FROM order_supply_usage usage
                     JOIN inventoryitem item USING (inventory_item_id)
                     ORDER BY usage.order_id DESC, item.name
                     LIMIT 50`
                )
            ]);

            res.render('inventory', { stock: stock.rows, usage: usage.rows });
        } catch (err) {
            console.error('Error loading inventory:', err);
            res.status(500).send('Server error loading inventory.');
        }
    });
}

module.exports = { recordSupplyUsage, registerInventory };
