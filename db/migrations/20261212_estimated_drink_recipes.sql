BEGIN;

LOCK TABLE menuitem IN EXCLUSIVE MODE;
LOCK TABLE inventoryitem IN SHARE ROW EXCLUSIVE MODE;

-- Demo opening counts for new rows only. Replace with measured counts for actual service.
-- Match the supplier of a comparable existing ingredient for these demo records.
WITH new_stock(name, unit, on_hand, reorder_at, supplier_from) AS (
    VALUES ('Brewed Espresso', 'ml', 6000, 1200, 'Black Tea'),
           ('Cinnamon Glaze', 'ml', 3000, 600, 'Brown Sugar Syrup'),
           ('Pumpkin Spice Syrup', 'ml', 3500, 700, 'Brown Sugar Syrup'),
           ('Bamboo Charcoal Powder', 'g', 500, 100, 'Matcha Powder')
),
available_ids AS (
    SELECT COALESCE(MAX(inventory_item_id), 0) AS last_id FROM inventoryitem
)
INSERT INTO inventoryitem (
    inventory_item_id, name, unit, quantity_on_hand, reorder_level, supplier_id, is_supply
)
SELECT ids.last_id + ROW_NUMBER() OVER (ORDER BY stock.name),
       stock.name, stock.unit, stock.on_hand, stock.reorder_at, existing.supplier_id, FALSE
FROM new_stock stock
JOIN inventoryitem existing ON existing.name = stock.supplier_from
CROSS JOIN available_ids ids
ON CONFLICT (name) DO NOTHING;

CREATE TEMP TABLE estimated_drink_portions (
    menu_name TEXT NOT NULL,
    ingredient_name TEXT NOT NULL,
    unit TEXT NOT NULL,
    portion NUMERIC(10, 2) NOT NULL,
    PRIMARY KEY (menu_name, ingredient_name)
) ON COMMIT DROP;

INSERT INTO estimated_drink_portions VALUES
    ('Cinnamon Glazed Americano', 'Brewed Espresso', 'ml', 60),
    ('Cinnamon Glazed Americano', 'Cinnamon Glaze', 'ml', 20),
    ('Cinnamon Glazed Americano', 'Ice', 'g', 90),
    ('Pumpkin Spice Matcha', 'Matcha Powder', 'g', 18),
    ('Pumpkin Spice Matcha', 'Whole Milk', 'ml', 100),
    ('Pumpkin Spice Matcha', 'Pumpkin Spice Syrup', 'ml', 35),
    ('Pumpkin Spice Matcha', 'Ice', 'g', 90),
    ('Bamboo Charcoal Milk Tea', 'Black Tea', 'ml', 220),
    ('Bamboo Charcoal Milk Tea', 'Whole Milk', 'ml', 100),
    ('Bamboo Charcoal Milk Tea', 'Bamboo Charcoal Powder', 'g', 2),
    ('Bamboo Charcoal Milk Tea', 'Ice', 'g', 90);

-- Fail instead of silently installing a partial recipe.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM estimated_drink_portions portion
        WHERE NOT EXISTS (SELECT 1 FROM menuitem m WHERE m.name = portion.menu_name)
           OR NOT EXISTS (
               SELECT 1 FROM inventoryitem i
               WHERE i.name = portion.ingredient_name AND i.unit = portion.unit AND NOT i.is_supply
           )
    ) THEN
        RAISE EXCEPTION 'A seasonal drink or an ingredient with the expected unit is missing.';
    END IF;
END
$$;

INSERT INTO menuingredient (
    menu_item_id, inventory_item_id, quantity_per_serving, inventory_item_name, menu_item_name
)
SELECT m.menu_item_id, i.inventory_item_id, portion.portion, i.name, m.name
FROM estimated_drink_portions portion
JOIN menuitem m ON m.name = portion.menu_name
JOIN inventoryitem i ON i.name = portion.ingredient_name
ON CONFLICT (menu_item_id, inventory_item_id) DO NOTHING;

COMMIT;
