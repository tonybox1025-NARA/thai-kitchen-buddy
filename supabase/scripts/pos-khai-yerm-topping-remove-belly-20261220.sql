-- Owner 2026-12-20: drop the pork belly topping.
DELETE FROM addon_options o USING addon_groups g WHERE o.addon_group_id=g.id AND g.name='ท็อปปิ้ง ข้าวไข่ข้น · Egg rice topping' AND o.name='หมูสามชั้นคั่วพริกเกลือ';
-- Undo: insert name 'หมูสามชั้นคั่วพริกเกลือ', price 80, sort_order 4 into the same group.
