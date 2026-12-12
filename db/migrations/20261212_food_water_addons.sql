BEGIN;

LOCK TABLE menuitem IN EXCLUSIVE MODE;
LOCK TABLE inventoryitem IN SHARE ROW EXCLUSIVE MODE;

-- Ingredient opening counts and portions are estimates for the demo.
-- The plate opening count and reorder level were provided separately.
-- Demo supplier links come from comparable existing stock items.
CREATE TEMP TABLE additional_inventory_portions (
    name TEXT PRIMARY KEY,
    unit TEXT NOT NULL,
    on_hand NUMERIC(12, 2) NOT NULL,
    reorder_at NUMERIC(12, 2) NOT NULL,
    supplier_from TEXT NOT NULL,
    is_supply BOOLEAN NOT NULL,
    menu_name TEXT,
    addon_id TEXT,
    portion NUMERIC(10, 2) NOT NULL,
    CHECK ((menu_name IS NULL) <> (addon_id IS NULL))
) ON COMMIT DROP;

INSERT INTO additional_inventory_portions VALUES
    ('Waffle Batter', 'g', 12000, 2400, 'Taro Powder', FALSE, 'Bubble Waffle', NULL, 120),
    ('Disposable Plate', 'each', 100, 10, 'Plastic Cup', TRUE, 'Bubble Waffle', NULL, 1),
    ('Drinking Water', 'ml', 35000, 7000, 'Green Tea', FALSE, 'Water', NULL, 350),
    ('Grass Jelly', 'g', 4500, 900, 'Lychee Jelly', FALSE, NULL, 'grass-jelly', 45),
    ('Pudding', 'g', 4500, 900, 'Lychee Jelly', FALSE, NULL, 'pudding', 45),
    ('Aloe Vera', 'g', 4500, 900, 'Coconut Jelly', FALSE, NULL, 'aloe-vera', 45),
    ('Crystal Boba', 'g', 4500, 900, 'Tapioca Pearls', FALSE, NULL, 'crystal-boba', 45),
    ('Cheese Foam', 'g', 3000, 600, 'Whole Milk', FALSE, NULL, 'cheese-foam', 30),
    ('Crema', 'g', 3000, 600, 'Whole Milk', FALSE, NULL, 'crema', 30);

WITH available_ids AS (
    SELECT COALESCE(MAX(inventory_item_id), 0) AS last_id FROM inventoryitem
)
INSERT INTO inventoryitem (
    inventory_item_id, name, unit, quantity_on_hand, reorder_level, supplier_id, is_supply
)
SELECT ids.last_id + ROW_NUMBER() OVER (ORDER BY stock.name),
       stock.name, stock.unit, stock.on_hand, stock.reorder_at, existing.supplier_id, stock.is_supply
FROM additional_inventory_portions stock
JOIN inventoryitem existing ON existing.name = stock.supplier_from
CROSS JOIN available_ids ids
ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM additional_inventory_portions portion
        WHERE (
            portion.menu_name IS NOT NULL
            AND NOT EXISTS (
                SELECT 1 FROM menuitem m WHERE lower(btrim(m.name)) = lower(portion.menu_name)
            )
        ) OR NOT EXISTS (
            SELECT 1 FROM inventoryitem i
            WHERE i.name = portion.name AND i.unit = portion.unit AND i.is_supply = portion.is_supply
        )
    ) THEN
        RAISE EXCEPTION 'A menu item or inventory item with the required unit and type is missing.';
    END IF;
END
$$;

INSERT INTO menuingredient (
    menu_item_id, inventory_item_id, quantity_per_serving, inventory_item_name, menu_item_name
)
SELECT m.menu_item_id, i.inventory_item_id, portion.portion, i.name, m.name
FROM additional_inventory_portions portion
JOIN menuitem m ON lower(btrim(m.name)) = lower(portion.menu_name)
JOIN inventoryitem i ON i.name = portion.name
ON CONFLICT (menu_item_id, inventory_item_id) DO NOTHING;

INSERT INTO addon_inventory_recipe (addon_id, inventory_item_id, quantity_per_serving)
SELECT portion.addon_id, i.inventory_item_id, portion.portion
FROM additional_inventory_portions portion
JOIN inventoryitem i ON i.name = portion.name
WHERE portion.addon_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM addon_inventory_recipe existing WHERE existing.addon_id = portion.addon_id)
ON CONFLICT (addon_id, inventory_item_id) DO NOTHING;

COMMIT;
