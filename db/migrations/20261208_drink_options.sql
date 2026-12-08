ALTER TABLE orderdetail
    ADD COLUMN IF NOT EXISTS cup_size TEXT NOT NULL DEFAULT 'small'
        CHECK (cup_size IN ('small', 'medium', 'large')),
    ADD COLUMN IF NOT EXISTS temperature TEXT NOT NULL DEFAULT 'Cold'
        CHECK (temperature IN ('Cold', 'Hot'));

INSERT INTO menuitem (menu_item_id, name, category, current_price, is_available)
SELECT COALESCE(MAX(menu_item_id), 0) + 1, 'Water', 'Water', 0, 1
FROM menuitem
WHERE NOT EXISTS (
    SELECT 1
    FROM menuitem
    WHERE name ~* '(^|[^[:alnum:]])water([^[:alnum:]]|$)'
);
