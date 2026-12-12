BEGIN;

CREATE TABLE IF NOT EXISTS addon_inventory_recipe (
    addon_id TEXT NOT NULL,
    inventory_item_id INTEGER NOT NULL REFERENCES inventoryitem(inventory_item_id),
    quantity_per_serving NUMERIC(10, 2) NOT NULL CHECK (quantity_per_serving > 0),
    PRIMARY KEY (addon_id, inventory_item_id)
);

-- Reuse a portion only when existing recipes agree on the amount.
INSERT INTO addon_inventory_recipe (addon_id, inventory_item_id, quantity_per_serving)
SELECT mapping.addon_id, item.inventory_item_id, MIN(recipe.quantity_per_serving)
FROM (VALUES
    ('boba', 'Tapioca Pearls'),
    ('lychee-jelly', 'Lychee Jelly'),
    ('coconut-jelly', 'Coconut Jelly')
) AS mapping(addon_id, inventory_name)
JOIN inventoryitem item ON item.name = mapping.inventory_name
JOIN menuingredient recipe USING (inventory_item_id)
GROUP BY mapping.addon_id, item.inventory_item_id
HAVING MIN(recipe.quantity_per_serving) = MAX(recipe.quantity_per_serving)
ON CONFLICT (addon_id, inventory_item_id) DO NOTHING;

COMMIT;
