-- POS: topping add-on group for ข้าวไข่ข้น (owner request 2026-12-20). Choose at most one.
-- Option names equal Manager option_mappings exactly, so Import from POS deducts them.
DO $$
DECLARE n int; gid uuid; mid uuid := '147f490d-ce57-46da-9046-f217474ace58';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM menus WHERE id=mid AND name_th='ข้าวไข่ข้น' AND price=59)
     OR EXISTS (SELECT 1 FROM menu_addons WHERE menu_id=mid)
     OR EXISTS (SELECT 1 FROM addon_groups WHERE name LIKE 'ท็อปปิ้ง ข้าวไข่ข้น%') THEN RAISE EXCEPTION 'guard: khai yerm topping'; END IF;
  INSERT INTO addon_groups (name, kitchen_name, max_select) VALUES ('ท็อปปิ้ง ข้าวไข่ข้น · Egg rice topping','ท็อปปิ้ง ข้าวไข่ข้น',1) RETURNING id INTO gid;
  INSERT INTO addon_options (addon_group_id, name, price, sort_order)
  SELECT gid, v.name, v.price, v.ord FROM (VALUES
    ('ลาบหมูทอด',40,0),('กะเพราหมูสับใบกะเพรากรอบ',50,1),('หมูสับผัดกระเทียม',50,2),('หมูสับคั่วพริกเกลือ',50,3),('หมูสามชั้นคั่วพริกเกลือ',80,4),
    ('ลาบไก่สับทอด',40,5),('กะเพราไก่สับ',50,6),('ไก่สับผัดกระเทียม',60,7),('ไก่คั่วพริกเกลือ',50,8),('ไก่ต้มยำแห้ง',50,9),
    ('หมูกรอบ',110,10),('กะเพราหมูกรอบ',110,11),('หมูกรอบคั่วพริกเกลือ (ไข่ข้น)',110,12),('หมูกรอบผัดกระเทียม',110,13),('หมูกรอบต้มยำแห้ง',110,14)
  ) v(name, price, ord);
  GET DIAGNOSTICS n = ROW_COUNT; IF n<>15 THEN RAISE EXCEPTION 'options %', n; END IF;
  INSERT INTO menu_addons (menu_id, group_id) VALUES (mid, gid);
END $$;
