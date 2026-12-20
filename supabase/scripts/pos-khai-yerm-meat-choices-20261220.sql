-- Owner 2026-12-20: one egg rice menu per flavour, each with its own meat choice (pick one).
-- Option price is on top of the menu price. Old 5 flavour groups on the plain menu are removed.
DO $$
DECLARE plain uuid := '147f490d-ce57-46da-9046-f217474ace58'; g record; gid uuid; n int; old uuid[];
BEGIN
  SELECT array_agg(group_id) INTO old FROM menu_addons WHERE menu_id=plain;
  IF coalesce(array_length(old,1),0) <> 5 OR EXISTS (SELECT 1 FROM menu_addons WHERE group_id=ANY(old) AND menu_id<>plain)
     OR EXISTS (SELECT 1 FROM menu_addons WHERE menu_id IN ('d5f93d8a-55d9-42c7-8e8c-727598f41f69','ad529db7-2ced-45c6-9e3d-f1441b8730ed','2cf47368-adce-4088-882d-e5e727017331','c4b9d00a-37b9-4eb7-94aa-36105efed128','754e2d7b-a557-4db5-a07a-dccf2e3c7263'))
  THEN RAISE EXCEPTION 'guard: khai yerm meat choices'; END IF;
  FOR g IN SELECT * FROM (VALUES
    ('d5f93d8a-55d9-42c7-8e8c-727598f41f69'::uuid,'กะเพรา', array['หมูสับ','ไก่สับ','หมูกรอบ'], array[0,0,60]),
    ('ad529db7-2ced-45c6-9e3d-f1441b8730ed','กระเทียม', array['หมูสับ','ไก่สับ','หมูกรอบ'], array[0,10,60]),
    ('2cf47368-adce-4088-882d-e5e727017331','คั่วพริกเกลือ', array['หมูสับ','ไก่','หมูกรอบ'], array[0,0,60]),
    ('c4b9d00a-37b9-4eb7-94aa-36105efed128','ต้มยำแห้ง', array['ไก่','หมูกรอบ'], array[0,60]),
    ('754e2d7b-a557-4db5-a07a-dccf2e3c7263','ลาบทอด', array['หมู','ไก่สับ'], array[0,0])
  ) v(menu_id, flavor, meats, prices) LOOP
    INSERT INTO addon_groups (name, kitchen_name, max_select) VALUES ('เลือกเนื้อ ('||g.flavor||') · Choose meat', 'เนื้อ', 1) RETURNING id INTO gid;
    INSERT INTO addon_options (addon_group_id, name, price, sort_order)
    SELECT gid, m.meat||' ('||g.flavor||')', m.price, m.ord - 1 FROM unnest(g.meats, g.prices) WITH ORDINALITY m(meat, price, ord);
    INSERT INTO menu_addons (menu_id, group_id) VALUES (g.menu_id, gid);
  END LOOP;
  DELETE FROM menu_addons WHERE group_id = ANY(old);
  DELETE FROM addon_options WHERE addon_group_id = ANY(old);
  DELETE FROM addon_groups WHERE id = ANY(old);
  SELECT count(*) INTO n FROM addon_options o JOIN addon_groups a ON a.id=o.addon_group_id WHERE a.name LIKE 'เลือกเนื้อ (%';
  IF n <> 13 THEN RAISE EXCEPTION 'options %', n; END IF;
END $$;
