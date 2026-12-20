-- ALREADY APPLIED to production 2026-12-20. Record only; do not run again.
-- 5 egg rice flavour menus = 59; each topping adds its own price; max 3.
UPDATE addon_options o SET price = CASE WHEN o.name LIKE '%(ลาบทอด)' THEN 40 WHEN o.name LIKE 'หมูกรอบ%' THEN 110 ELSE 50 END
  FROM addon_groups g WHERE g.id = o.addon_group_id AND g.kitchen_name = 'เนื้อ';
UPDATE addon_groups SET max_select = 3 WHERE kitchen_name = 'เนื้อ';
UPDATE menus m SET price = 59 FROM menu_addons a JOIN addon_groups g ON g.id = a.group_id
  WHERE a.menu_id = m.id AND g.kitchen_name = 'เนื้อ';
