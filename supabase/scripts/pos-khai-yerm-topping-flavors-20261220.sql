-- Owner 2026-12-20: split the egg rice toppings by flavour. ลาบ and plain หมูกรอบ go in "อื่นๆ".
-- The POS limit is per group, so each group allows one pick. Option rows are moved, not recreated.
DO $$
DECLARE old uuid; mid uuid := '147f490d-ce57-46da-9046-f217474ace58'; g record; gid uuid; n int; moved int := 0;
BEGIN
  SELECT id INTO old FROM addon_groups WHERE name='ท็อปปิ้ง ข้าวไข่ข้น · Egg rice topping';
  IF old IS NULL OR (SELECT count(*) FROM addon_options WHERE addon_group_id=old) <> 14
     OR EXISTS (SELECT 1 FROM menu_addons WHERE group_id=old AND menu_id<>mid) THEN RAISE EXCEPTION 'guard: khai yerm flavors'; END IF;
  FOR g IN SELECT * FROM (VALUES
     (1,'ไข่ข้น: กระเพรา · Basil','กระเพรา', array['กะเพราหมูสับใบกะเพรากรอบ','กะเพราไก่สับ','กะเพราหมูกรอบ']),
     (2,'ไข่ข้น: กระเทียม · Garlic','กระเทียม', array['หมูสับผัดกระเทียม','ไก่สับผัดกระเทียม','หมูกรอบผัดกระเทียม']),
     (3,'ไข่ข้น: คั่วพริกเกลือ · Salt & chilli','คั่วพริกเกลือ', array['หมูสับคั่วพริกเกลือ','ไก่คั่วพริกเกลือ','หมูกรอบคั่วพริกเกลือ (ไข่ข้น)']),
     (4,'ไข่ข้น: ต้มยำ · Tom yum','ต้มยำ', array['ไก่ต้มยำแห้ง','หมูกรอบต้มยำแห้ง']),
     (5,'ไข่ข้น: อื่นๆ · Others','อื่นๆ', array['ลาบหมูทอด','ลาบไก่สับทอด','หมูกรอบ'])
  ) v(ord, name, kitchen, opts) ORDER BY ord LOOP
    INSERT INTO addon_groups (name, kitchen_name, max_select, created_at) VALUES (g.name, g.kitchen, 1, now() + (g.ord || ' seconds')::interval) RETURNING id INTO gid;
    UPDATE addon_options SET addon_group_id=gid WHERE addon_group_id=old AND name = ANY(g.opts);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> array_length(g.opts,1) THEN RAISE EXCEPTION 'guard: group % got %', g.kitchen, n; END IF;
    moved := moved + n;
    INSERT INTO menu_addons (menu_id, group_id, created_at) VALUES (mid, gid, now() + (g.ord || ' seconds')::interval);
  END LOOP;
  IF moved <> 14 THEN RAISE EXCEPTION 'moved %', moved; END IF;
  DELETE FROM menu_addons WHERE group_id=old;
  DELETE FROM addon_groups WHERE id=old;
END $$;
