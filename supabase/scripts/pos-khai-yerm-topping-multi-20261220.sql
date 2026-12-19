-- Owner 2026-12-20: customers may pick more than one topping (was 1).
UPDATE addon_groups SET max_select = 15 WHERE name = 'ท็อปปิ้ง ข้าวไข่ข้น · Egg rice topping' AND max_select = 1;
