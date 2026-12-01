"""Structures for the tool upgrade (stars).

Scripts can't give Efficiency above V, and loot tables are clamped to V too.
A structure file is not: each .mcstructure is ONE chest holding the tool with
Efficiency 5 + star. upgrade.js places it for a moment, takes the tool out and
puts the block back.

Writes NewSMP_BP/structures/smp/up_<tool>_<star>.mcstructure  (id "smp:up_<tool>_<star>")"""
import os, struct

OUT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_BP", "structures", "smp")
os.makedirs(OUT, exist_ok=True)

# ---- tiny little-endian NBT writer (Bedrock format)
END, BYTE, SHORT, INT, LONG, FLOAT, DOUBLE, BARR, STRING, LIST, COMPOUND = range(11)
def s_(t): b = t.encode(); return struct.pack("<H", len(b)) + b
class Tag:
    def __init__(self, kind, value, sub=None): self.kind, self.value, self.sub = kind, value, sub
def B(v): return Tag(BYTE, v)
def S(v): return Tag(SHORT, v)
def I(v): return Tag(INT, v)
def T(v): return Tag(STRING, v)
def L(sub, items): return Tag(LIST, items, sub)
def C(d): return Tag(COMPOUND, d)
def payload(t):
    if t.kind == BYTE: return struct.pack("<b", t.value)
    if t.kind == SHORT: return struct.pack("<h", t.value)
    if t.kind == INT: return struct.pack("<i", t.value)
    if t.kind == STRING: return s_(t.value)
    if t.kind == LIST:
        return struct.pack("<bi", t.sub if t.value else END, len(t.value)) + b"".join(payload(x) for x in t.value)
    if t.kind == COMPOUND:
        out = b""
        for k, v in t.value.items(): out += struct.pack("<b", v.kind) + s_(k) + payload(v)
        return out + struct.pack("<b", END)
    raise ValueError(t.kind)
def write(path, root):
    open(path, "wb").write(struct.pack("<b", COMPOUND) + s_("") + payload(root))

EFFICIENCY = 15  # Bedrock enchantment id
n = 0
for mat in ("diamond", "netherite"):
    for kind in ("pickaxe", "axe", "shovel", "hoe"):
        for star in range(1, 6):
            item = C({
                "Count": B(1), "Damage": S(0), "Name": T(f"minecraft:{mat}_{kind}"), "Slot": B(0), "WasPickedUp": B(0),
                "tag": C({"ench": L(COMPOUND, [C({"id": S(EFFICIENCY), "lvl": S(5 + star)})])}),
            })
            chest = C({
                "id": T("Chest"), "Items": L(COMPOUND, [item]), "isMovable": B(1), "Findable": B(0),
                "x": I(0), "y": I(0), "z": I(0),
            })
            root = C({
                "format_version": I(1),
                "size": L(INT, [I(1), I(1), I(1)]),
                "structure_world_origin": L(INT, [I(0), I(0), I(0)]),
                "structure": C({
                    "block_indices": L(LIST, [L(INT, [I(0)]), L(INT, [I(-1)])]),
                    "entities": L(COMPOUND, []),
                    "palette": C({"default": C({
                        "block_palette": L(COMPOUND, [C({"name": T("minecraft:chest"), "states": C({"minecraft:cardinal_direction": T("north")}), "version": I(18100737)})]),
                        "block_position_data": C({"0": C({"block_entity_data": chest})}),
                    })}),
                }),
            })
            write(os.path.join(OUT, f"up_{mat}_{kind}_{star}.mcstructure"), root)
            n += 1
print("upgrade structures:", n)
