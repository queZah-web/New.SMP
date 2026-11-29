"""Independent check of the final shop prices for money exploits.

Usage: python3 tools/audit_prices.py <bedrock-samples checkout>
Checks:
  1. sell < buy for every item (buy -> sell is always a loss)
  2. every crafting / smelting / stonecutting / smithing recipe: selling the result
     never gives more than buying the ingredients
  3. villager trades: shop -> villager -> shop never pays (both directions)
  4. auction house bots: bots buy below what they sell for, and above what the shop pays
  5. sugar cane farm fuel: extra loot from 1 fuel is worth less than the fuel's shop price
"""
import json, os, re, runpy, sys, io, contextlib

ROOT = os.path.join(os.path.dirname(__file__), "..")
cat = open(os.path.join(ROOT, "NewSMP_BP", "scripts", "catalog.js")).read()
CAT = json.loads(cat[cat.index("CATALOG = ") + 10: cat.rindex("]") + 1])
BUY = {n[10:]: b for c in CAT for n, b, s in c["items"]}
SELL = {n[10:]: s for c in CAT for n, b, s in c["items"]}

# reuse the recipe parser + villager tables of the generator (without re-writing files)
sys.argv = ["x", sys.argv[1]]
src = open(os.path.join(ROOT, "tools", "gen_catalog.py")).read().split("# ---- ordering inside a category")[0]
g = {"__file__": os.path.join(ROOT, "tools", "gen_catalog.py")}
with contextlib.redirect_stdout(io.StringIO()):
    exec(compile(src, "gen_catalog", "exec"), g)
recipes, VB, VS = g["recipes"], g["VILLAGER_BUYS"], g["VILLAGER_SELLS"]

problems = []
# 1
for k in BUY:
    if SELL[k] >= BUY[k]: problems.append(f"sell >= buy: {k} ({SELL[k]} >= {BUY[k]})")
# 2
checked = 0
for out, n, ings, extra in recipes:
    if out not in SELL or not ings or any(i is None or i not in BUY for i, _ in ings): continue
    checked += 1
    cost_in = sum(BUY[i] * q for i, q in ings) + extra
    if SELL[out] * n > cost_in + 1e-9:
        problems.append(f"recipe profit: {[(i, q) for i, q in ings]} -> {n}x {out}: sell {SELL[out] * n} > cost {cost_in}")
# 3
if "emerald" in SELL:
    for i, q in VB:
        if i in BUY and i != "emerald" and BUY[i] * q <= SELL["emerald"]:
            problems.append(f"villager loop: buy {q}x {i} (${BUY[i] * q}) -> emerald sells ${SELL['emerald']}")
    for i, q, e in VS:
        if i in SELL and SELL[i] * q >= BUY["emerald"] * e:
            problems.append(f"villager loop: {e} emerald (${BUY['emerald'] * e}) -> {q}x {i} sells ${SELL[i] * q}")
# 4
ah = open(os.path.join(ROOT, "NewSMP_BP", "scripts", "auction.js")).read()
smin = float(re.search(r"BOT_SELL_MIN = ([\d.]+)", ah).group(1))
bmax = float(re.search(r"BOT_BUY_MAX = ([\d.]+)", ah).group(1))
max_shop_ratio = max(SELL[k] / BUY[k] for k in BUY)
if not bmax < smin: problems.append(f"AH: bots buy up to {bmax} but sell from {smin}")
if not max_shop_ratio < smin: problems.append(f"AH: shop pays up to {max_shop_ratio:.2f} of buy, bots sell from {smin}")
# 5
farms = open(os.path.join(ROOT, "NewSMP_BP", "scripts", "farmdata.js")).read()
FARMS = json.loads(farms[farms.index("= ") + 2: farms.rindex(";")])
for f in FARMS:
    if "fuel" not in f: continue
    v = sum((lo + hi) / 2 * ch * SELL.get(i[10:], 0) for i, lo, hi, ch in f["loot"])
    unit = min(BUY[i[10:]] / u for i, u in f["fuel"].items() if i[10:] in BUY)
    gain = (f["boost"] - 1) * v
    if gain >= unit: problems.append(f"{f['name']}: 1 fuel gives ${gain:.2f} of loot but costs ${unit:.2f} (capped in game)")

print(f"items: {len(BUY)}   recipes checked: {checked}   villager trades: {len(VB) + len(VS)}")
print(f"highest sell/buy ratio: {max_shop_ratio:.2f}   AH bots: sell >= {smin}, buy <= {bmax}")
print("PROBLEMS:" if problems else "OK — no money exploits found.")
for p in problems: print("  -", p)
