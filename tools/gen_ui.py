"""Generates NewSMP_RP/ui/server_form.json and the glass pane textures.

Layout (button indexes sent by the script, see chestui.js):
   0-53  chest, 6 rows of 9
  54-62  unused gap buttons
  63-89  player inventory, 3 rows of 9
  90-98  player hotbar

Each row is a horizontal stack_panel bound to the "form_buttons" collection and every slot
has an explicit collection_index. Every control that reads button data also carries its own
"collection_details" binding (that is what makes explicit indexes work)."""
import json, os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_RP")
FLAG = "§c§h§e§s§t"
S = 18  # slot size, same as Java
PAD_X, PAD_TOP, PAD_BOTTOM = 7, 4, 5
LABEL_H = 9
TITLE_COLOR = [0.25, 0.25, 0.25]

DETAILS = {"binding_type": "collection_details", "binding_collection_name": "form_buttons"}
def coll(name, override=None):
    b = {"binding_name": name, "binding_type": "collection", "binding_collection_name": "form_buttons"}
    if override: b["binding_name_override"] = override
    return b
def view(src, target):
    return {"binding_type": "view", "source_property_name": src, "target_property_name": target}

# Item info panel: always shown at the same place, right next to the chest
# (works the same with mouse, touch and controller: hover or hold a slot).
INFO_W = 124
def row(first_index, y):
    # y = top of the row inside the slot area; each slot gets the offset that
    # moves its info panel to the right side of the chest window
    return {
        "type": "stack_panel", "orientation": "horizontal", "size": [S * 9, S],
        "collection_name": "form_buttons",
        "controls": [{f"s{i}@server_form.smp_slot": {
            "collection_index": first_index + i,
            "$slot_index": first_index + i,
            "$tip_offset": [9 * S - i * S + PAD_X + 4, -(PAD_TOP + y)]}} for i in range(9)],
    }

def gap(h):
    return {"type": "panel", "size": [S * 9, h]}

def label(text_or_binding, bound=False):
    l = {"type": "label", "size": [S * 9 - 16, LABEL_H], "color": TITLE_COLOR, "shadow": False, "layer": 2}
    if bound:
        l["text"] = "#text"
        l["bindings"] = [{"binding_name": "#title_text"}, view(f"(#title_text - '{FLAG}')", "#text")]
    else:
        l["text"] = text_or_binding
    return l

stack = [
    {"title": label(None, bound=True)},
    {"title_gap": gap(1)},
]
for r in range(6):
    stack.append({f"chest_row_{r}": row(r * 9, LABEL_H + 1 + r * S)})
stack += [{"inv_gap": gap(2)}, {"inv_title": label("container.inventory")}, {"inv_gap2": gap(1)}]
INV_Y = LABEL_H + 1 + 6 * S + 2 + LABEL_H + 1
for r in range(3):
    stack.append({f"inv_row_{r}": row(63 + r * 9, INV_Y + r * S)})
stack += [{"hotbar_gap": gap(2)}, {"hotbar_row": row(90, INV_Y + 3 * S + 2)}]

# exact content height -> background fits the slots tightly (no big white border)
CONTENT_H = (LABEL_H + 1) + 6 * S + (2 + LABEL_H + 1) + 3 * S + 2 + S
BG_W = PAD_X * 2 + 9 * S
BG_H = PAD_TOP + CONTENT_H + PAD_BOTTOM

ui = {
    "namespace": "server_form",
    "long_form": {
        "type": "panel", "size": ["100%", "100%"],
        "controls": [
            {"long_form@common_dialogs.main_panel_no_buttons": {
                "$title_panel": "common_dialogs.standard_title_label",
                "$title_size": ["100% - 14px", 10], "size": [225, 200],
                "$text_name": "#title_text", "$title_text_binding_type": "none",
                "$child_control": "server_form.long_form_panel", "layer": 2,
                "bindings": [{"binding_name": "#title_text"},
                             view(f"((#title_text - '{FLAG}') = #title_text)", "#visible")]}},
            {"smp_chest@server_form.smp_chest_screen": {
                "bindings": [{"binding_name": "#title_text"},
                             view(f"(not ((#title_text - '{FLAG}') = #title_text))", "#visible")]}},
        ],
    },
    "smp_chest_screen": {
        "type": "panel", "size": ["100%", "100%"], "layer": 2,
        "controls": [{
            "smp_bg": {
                "type": "image", "texture": "textures/ui/dialog_background_opaque",
                "size": [BG_W, BG_H], "layer": 1,
                "controls": [
                    {"smp_stack": {"type": "stack_panel", "orientation": "vertical",
                                   "anchor_from": "top_left", "anchor_to": "top_left", "offset": [PAD_X, PAD_TOP],
                                   "size": [S * 9, CONTENT_H], "layer": 1, "controls": stack}},
                    {"smp_close@common.close_button": {"anchor_from": "top_right", "anchor_to": "top_right",
                                                      "offset": [-3, 2], "layer": 5}},
                ],
            }
        }],
    },
    "smp_slot": {
        "type": "panel", "size": [S, S], "layer": 1,
        "controls": [
            {"cell": {"type": "image", "texture": "textures/ui/cell_image", "size": [S, S], "layer": 1}},
            {"icon": {"type": "image", "size": [16, 16], "layer": 2, "bindings": [
                coll("#form_button_texture", "#texture"),
                coll("#form_button_texture_file_system", "#texture_file_system"),
                DETAILS,
                view("(not ((#texture = '') or (#texture = 'loading')))", "#visible")]}},
            {"count": {"type": "label", "anchor_from": "bottom_right", "anchor_to": "bottom_right", "offset": [0, 0],
                       "size": ["default", "default"], "color": [1, 1, 1], "shadow": True, "layer": 6, "text": "#stack_size",
                       # '§z' keeps the value a string: a label shows nothing when the binding is a plain number
                       "bindings": [coll("#form_button_text"), DETAILS,
                                    view("('§z' + ('%.2s' * #form_button_text))", "#stack_size")]}},
            {"btn@server_form.smp_slot_button": {}},
        ],
    },
    "smp_slot_button@common.button": {
        "$pressed_button_name": "button.form_button_click",
        "size": [S, S], "layer": 5,
        "bindings": [coll("#form_button_text"), DETAILS],
        "default_control": "default", "hover_control": "hover", "pressed_control": "pressed",
        "controls": [
            {"default": {"type": "panel", "size": [S, S]}},
            {"hover": {"type": "panel", "size": [S, S], "controls": [
                {"hl@server_form.smp_highlight": {}}, {"tip@server_form.smp_hover_text": {}}]}},
            {"pressed": {"type": "panel", "size": [S, S], "controls": [
                {"hl@server_form.smp_highlight": {}}, {"tip@server_form.smp_hover_text": {}}]}},
        ],
    },
    "smp_highlight": {"type": "image", "texture": "textures/smp/highlight", "size": [16, 16], "layer": 3},
    # item info panel (name + lore), fixed at the right side of the chest
    "smp_hover_text": {
        # explicit collection_index: controls inside a button's hover/pressed state
        # don't reliably find the slot's index on their own
        "type": "image", "texture": "textures/smp/board_bg", "layer": 60,
        "collection_index": "$slot_index",
        "anchor_from": "top_left", "anchor_to": "top_left", "offset": "$tip_offset",
        "size": [INFO_W, "100%c + 8px"],
        "bindings": [coll("#form_button_text"), DETAILS,
                     view("(not ((#form_button_text - '~') = #form_button_text))", "#visible")],
        "controls": [{"info": {
            "type": "label", "anchor_from": "top_left", "anchor_to": "top_left", "offset": [4, 4],
            "size": [INFO_W - 8, "default"], "text": "#info", "shadow": True, "layer": 1, "localize": False,
            "collection_index": "$slot_index",
            "bindings": [coll("#form_button_text"), DETAILS,
                         view("(#form_button_text - ('%.3s' * #form_button_text))", "#info")]}}],
    },
}

with open(os.path.join(ROOT, "ui", "server_form.json"), "w", encoding="utf-8") as f:
    json.dump(ui, f, indent=2, ensure_ascii=False)

# ---- textures: glass panes like Java ----
os.makedirs(os.path.join(ROOT, "textures", "smp"), exist_ok=True)
def pane(name, rgb):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    r, g, b = rgb
    d.rectangle([0, 0, 15, 15], fill=(r, g, b, 255))
    d.rectangle([0, 0, 15, 15], outline=(max(r - 40, 0), max(g - 40, 0), max(b - 40, 0), 255))
    light = (min(r + 70, 255), min(g + 70, 255), min(b + 70, 255), 255)
    for i in range(3):
        d.point((3 + i, 5 - i), fill=light); d.point((9 + i, 12 - i), fill=light)
    im.save(os.path.join(ROOT, "textures", "smp", f"pane_{name}.png"))

for name, rgb in {"gray": (90, 90, 90), "black": (35, 35, 35), "lime": (110, 190, 40), "orange": (220, 120, 30),
                  "red": (190, 40, 40)}.items():
    pane(name, rgb)
# white hover highlight like Java
Image.new("RGBA", (16, 16), (255, 255, 255, 120)).save(os.path.join(ROOT, "textures", "smp", "highlight.png"))
print("ok, chest size", BG_W, "x", BG_H)
