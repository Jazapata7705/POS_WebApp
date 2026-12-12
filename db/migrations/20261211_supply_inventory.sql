BEGIN;

ALTER TABLE inventoryitem
    ADD COLUMN IF NOT EXISTS is_supply BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE inventoryitem
SET is_supply = TRUE
WHERE name IN ('Plastic Cup', 'Sealing Film', 'Wide Straw', 'Napkin', 'Takeout Bag');

-- Fill gaps using the same packaging quantities as the existing drink recipes.
INSERT INTO menuingredient
    (menu_item_id, inventory_item_id, quantity_per_serving, inventory_item_name, menu_item_name)
SELECT m.menu_item_id, i.inventory_item_id, 1, i.name, m.name
FROM menuitem m
CROSS JOIN inventoryitem i
WHERE m.name IN ('Pumpkin Spice Matcha', 'Cinnamon Glazed Americano', 'Mystery Drink',
                 'Bamboo Charcoal Milk Tea', 'Water')
  AND i.name IN ('Plastic Cup', 'Sealing Film', 'Wide Straw', 'Napkin')
ON CONFLICT (menu_item_id, inventory_item_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS order_supply_usage (
    order_id INTEGER NOT NULL REFERENCES orders(order_id),
    inventory_item_id INTEGER NOT NULL REFERENCES inventoryitem(inventory_item_id),
    quantity_used NUMERIC(12, 2) NOT NULL CHECK (quantity_used > 0),
    PRIMARY KEY (order_id, inventory_item_id)
);

COMMIT;
