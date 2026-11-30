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
# the first letter of a button's text: c / g = top rows (normal / green slot),
# d / h = lower rows (normal / green slot), x = nothing drawn
def Z(*zones):
    return "(" + " or ".join(f"(('%.1s' * #form_button_text) = '{z}')" for z in zones) + ")"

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

# ONE grid of 9 x 11 slots (button 0..98). The game gives every grid item its own index,
# which is what makes the hover / hold info box reliable (same method as Minecraft's own forms).
#   rows 0-5 chest, row 6 = the "Inventory" title (gap buttons, nothing drawn), rows 7-9 inventory, row 10 hotbar
stack = [
    {"title": label(None, bound=True)},
    {"title_gap": gap(1)},
    {"grid_area": {"type": "panel", "size": [S * 9, S * 11], "controls": [
        {"grid": {"type": "grid", "size": [S * 9, S * 11], "grid_dimensions": [9, 11],
                  "grid_item_template": "server_form.smp_slot", "collection_name": "form_buttons",
                  "anchor_from": "top_left", "anchor_to": "top_left", "layer": 1,
                  "bindings": [{"binding_name": "#form_button_length", "binding_name_override": "#maximum_grid_items"}]}},
        {"inv_title": {**label("container.inventory"), "anchor_from": "top_left", "anchor_to": "top_left",
                       "offset": [0, 6 * S + 6], "layer": 3}},
    ]}},
]

# exact content height -> background fits the slots tightly (no big white border)
CONTENT_H = (LABEL_H + 1) + 11 * S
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
        "bindings": [DETAILS],
        "controls": [
            # cell is hidden for the gap row (text starts with "g")
            {"cell": {"type": "image", "texture": "textures/ui/cell_image", "size": [S, S], "layer": 1, "bindings": [
                coll("#form_button_text"),
                view("((('%.1s' * #form_button_text) = 'c') or (('%.1s' * #form_button_text) = 'd'))", "#visible")]}},
            # green slot = something you picked (e.g. an enchantment you added)
            {"cell_g": {"type": "image", "texture": "textures/smp/cell_green", "size": [S, S], "layer": 1, "bindings": [
                coll("#form_button_text"),
                view("((('%.1s' * #form_button_text) = 'g') or (('%.1s' * #form_button_text) = 'h'))", "#visible")]}},
            {"icon": {"type": "image", "size": [16, 16], "layer": 2, "bindings": [
                coll("#form_button_texture", "#texture"),
                coll("#form_button_texture_file_system", "#texture_file_system"),
                view("(not ((#texture = '') or (#texture = 'loading')))", "#visible")]}},
            {"count": {"type": "label", "anchor_from": "bottom_right", "anchor_to": "bottom_right", "offset": [0, 0],
                       "size": ["default", "default"], "color": [1, 1, 1], "shadow": True, "layer": 6, "text": "#stack_size",
                       # '§z' keeps the value a string: a label shows nothing when the binding is a plain number
                       "bindings": [coll("#form_button_text"),
                                    view("('§z' + (((((('%.4s' * #form_button_text) - 'c') - 'g') - 'x') - 'd') - 'h'))", "#stack_size")]}},
            {"click": {
                "type": "button", "size": [S, S], "layer": 5,
                "$pressed_button_name": "button.form_button_click",
                "default_control": "n", "hover_control": "h", "pressed_control": "h",
                "controls": [{"n": {"type": "panel"}}, {"h@server_form.smp_hover": {}}],
                "button_mappings": [
                    {"from_button_id": "button.menu_select", "to_button_id": "$pressed_button_name", "mapping_type": "pressed"},
                    {"from_button_id": "button.menu_ok", "to_button_id": "$pressed_button_name", "mapping_type": "focused"}],
                "bindings": [DETAILS]}},
        ],
    },
    "smp_hover": {"type": "panel", "size": [S, S], "controls": [
        {"hl@server_form.smp_highlight": {}},
        # top rows: the box opens downwards, lower rows: upwards → it never leaves the screen
        {"tip_down@server_form.smp_hover_text": {"anchor_from": "top_right", "anchor_to": "top_left", "offset": [4, -2],
            "bindings": [coll("#form_button_text"),
                         view(f"((not ((#form_button_text - '~') = #form_button_text)) and {Z('c', 'g')})", "#visible")]}},
        {"tip_up@server_form.smp_hover_text": {"anchor_from": "bottom_right", "anchor_to": "bottom_left", "offset": [4, 2],
            "bindings": [coll("#form_button_text"),
                         view(f"((not ((#form_button_text - '~') = #form_button_text)) and {Z('d', 'h')})", "#visible")]}}]},
    "smp_highlight": {"type": "image", "texture": "textures/smp/highlight", "size": [16, 16], "layer": 3,
                      "bindings": [coll("#form_button_text"),
                                   view("(not ((#form_button_text - '~') = #form_button_text))", "#visible")]},
    # item info box next to the slot (like Java), sized by its text
    "smp_hover_text": {
        "type": "image", "texture": "textures/smp/board_bg", "layer": 60,
        "anchor_from": "right_middle", "anchor_to": "left_middle", "offset": [4, 0],
        "size": ["100%c + 8px", "100%c + 8px"],
        "bindings": [coll("#form_button_text"),
                     view("(not ((#form_button_text - '~') = #form_button_text))", "#visible")],
        "controls": [{"info": {
            "type": "label", "anchor_from": "center", "anchor_to": "center",
            "text": "#info", "shadow": True, "layer": 1, "localize": False, "color": [1, 1, 1],
            "bindings": [coll("#form_button_text"),
                         view("(#form_button_text - ('%.5s' * #form_button_text))", "#info")]}}],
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
                  "red": (190, 40, 40), "yellow": (230, 190, 40), "purple": (130, 50, 190), "cyan": (40, 160, 170),
                  "blue": (50, 80, 200), "magenta": (190, 60, 170)}.items():
    pane(name, rgb)
# green slot
g = Image.new("RGBA", (18, 18), (0, 0, 0, 0)); d = ImageDraw.Draw(g)
d.rectangle([0, 0, 17, 17], fill=(60, 150, 50, 255))
d.line([0, 0, 17, 0], fill=(30, 80, 25, 255)); d.line([0, 0, 0, 17], fill=(30, 80, 25, 255))
d.line([1, 17, 17, 17], fill=(150, 230, 120, 255)); d.line([17, 1, 17, 17], fill=(150, 230, 120, 255))
g.save(os.path.join(ROOT, "textures", "smp", "cell_green.png"))
# white hover highlight like Java
Image.new("RGBA", (16, 16), (255, 255, 255, 120)).save(os.path.join(ROOT, "textures", "smp", "highlight.png"))
print("ok, chest size", BG_W, "x", BG_H)
