"""Loot tables for the tool upgrade (stars): the game only allows Efficiency up to V
from scripts, a loot table can give more. One table per tool and star:
loot_tables/smp/upgrade/<tool>_<star>.json gives the tool with Efficiency 5 + star."""
import json, os
OUT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_BP", "loot_tables", "smp", "upgrade")
os.makedirs(OUT, exist_ok=True)
n = 0
for mat in ("diamond", "netherite"):
    for kind in ("pickaxe", "axe", "shovel", "hoe"):
        for star in range(1, 6):
            lvl = 5 + star
            table = {"pools": [{"rolls": 1, "entries": [{"type": "item", "name": f"minecraft:{mat}_{kind}", "weight": 1,
                "functions": [{"function": "specific_enchants", "enchants": [{"id": "efficiency", "level": lvl}]}]}]}]}
            json.dump(table, open(os.path.join(OUT, f"{mat}_{kind}_{star}.json"), "w"), indent=1)
            n += 1
print("upgrade tables:", n)
