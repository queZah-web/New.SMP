"""Generates NewSMP_RP/ui/server_form.json and the glass pane textures.
Every slot is placed explicitly (Java double chest layout 176x222) and all sizes are
percentages, so the chest scales to fit any screen."""
import json, os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_RP")
FLAG = "§c§h§e§s§t"
S = 16                     # slot size (Java uses 18; 16 keeps the whole chest on phone screens)
PAD = 7
CHEST_Y = 16
INV_LABEL_Y = CHEST_Y + 6 * S + 3
INV_Y = INV_LABEL_Y + 11
HOTBAR_Y = INV_Y + 3 * S + 3
W = PAD * 2 + 9 * S
H = HOTBAR_Y + S + 6
px = py = lambda v: v
coll = {"binding_type": "collection", "binding_collection_name": "form_buttons"}

slots = []
def add_slot(index, x, y):
    slots.append({f"smp_slot_{index}@server_form.smp_chest_slot": {
        "collection_index": index, "offset": [px(x), py(y)]}})

for i in range(54):                       # chest 6x9
    add_slot(i, PAD + (i % 9) * S, CHEST_Y + (i // 9) * S)
for i in range(27):                       # inventory (buttons 63-89)
    add_slot(63 + i, PAD + (i % 9) * S, INV_Y + (i // 9) * S)
for i in range(9):                        # hotbar (buttons 90-98)
    add_slot(90 + i, PAD + i * S, HOTBAR_Y)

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
          {"binding_type": "view", "source_property_name": f"((#title_text - '{FLAG}') = #title_text)", "target_property_name": "#visible"}]}},
      {"smp_chest@server_form.smp_chest_screen": {
        "bindings": [{"binding_name": "#title_text"},
          {"binding_type": "view", "source_property_name": f"(not ((#title_text - '{FLAG}') = #title_text))", "target_property_name": "#visible"}]}}
    ]
  },
  "smp_chest_screen": {
    "type": "panel",
    "size": [W, H],
    "layer": 2,
    "controls": [
      {"smp_bg": {"type": "image", "texture": "textures/ui/dialog_background_opaque", "size": ["100%", "100%"], "layer": 0}},
      {"smp_title": {"type": "label", "anchor_from": "top_left", "anchor_to": "top_left",
        "offset": [8, 4], "size": [W - 30, 10], "color": [0.25, 0.25, 0.25], "shadow": False, "layer": 1,
        "text": "#text", "bindings": [{"binding_name": "#title_text"},
          {"binding_type": "view", "source_property_name": f"(#title_text - '{FLAG}')", "target_property_name": "#text"}]}},
      {"smp_inv_title": {"type": "label", "anchor_from": "top_left", "anchor_to": "top_left",
        "offset": [8, INV_LABEL_Y], "size": ["default", 10], "color": [0.25, 0.25, 0.25], "shadow": False,
        "layer": 1, "text": "Inventory"}},
      {"smp_close@common.close_button": {"anchor_from": "top_right", "anchor_to": "top_right", "offset": [-2, 2], "layer": 5}},
      {"smp_slots": {"type": "panel", "size": ["100%", "100%"], "layer": 1,
        "collection_name": "form_buttons", "controls": slots}}
    ]
  },
  "smp_chest_slot": {
    "type": "panel", "anchor_from": "top_left", "anchor_to": "top_left",
    "size": [S, S],
    # links this slot (and everything inside it) to its button in the form
    "bindings": [{"binding_type": "collection_details", "binding_collection_name": "form_buttons"}],
    "controls": [
      {"smp_cell": {"type": "image", "texture": "textures/ui/cell_image", "size": ["100%", "100%"], "layer": 1}},
      {"smp_icon": {"type": "image", "size": [S - 2, S - 2], "layer": 2, "bindings": [
        dict(coll, binding_name="#form_button_texture", binding_name_override="#texture"),
        dict(coll, binding_name="#form_button_texture_file_system", binding_name_override="#texture_file_system"),
        {"binding_type": "view", "source_property_name": "(not ((#texture = '') or (#texture = 'loading')))", "target_property_name": "#visible"}]}},
      {"smp_count": {"type": "label", "anchor_from": "bottom_right", "anchor_to": "bottom_right", "offset": [0, 1],
        "size": ["default", "default"], "color": [1, 1, 1], "shadow": True, "layer": 3, "text": "#text",
        "bindings": [dict(coll, binding_name="#form_button_text"),
          {"binding_type": "view", "source_property_name": "('%.2s' * #form_button_text)", "target_property_name": "#text"}]}},
      {"smp_button@server_form.smp_slot_button": {}}
    ]
  },
  "smp_slot_button": {
    "type": "button", "size": ["100%", "100%"], "layer": 4,
    "default_control": "default", "hover_control": "hover", "pressed_control": "pressed",
    "sound_name": "random.click", "sound_volume": 1.0,
    "button_mappings": [
      {"from_button_id": "button.menu_select", "to_button_id": "button.form_button_click", "mapping_type": "pressed"},
      {"from_button_id": "button.menu_ok", "to_button_id": "button.form_button_click", "mapping_type": "focused"}],
    "bindings": [{"binding_type": "collection_details", "binding_collection_name": "form_buttons"}],
    "controls": [
      {"default": {"type": "panel"}},
      {"hover": {"type": "panel", "controls": [{"smp_highlight@server_form.smp_highlight": {}}, {"smp_tooltip@server_form.smp_tooltip": {}}]}},
      {"pressed": {"type": "panel", "controls": [{"smp_highlight@server_form.smp_highlight": {}}, {"smp_tooltip@server_form.smp_tooltip": {}}]}}
    ]
  },
  "smp_highlight": {"type": "image", "texture": "textures/smp/highlight", "size": [S - 2, S - 2], "layer": 1},
  "smp_tooltip": {
    "type": "image", "texture": "textures/ui/purpleBorder", "anchor_from": "top_right", "anchor_to": "top_left",
    "offset": [2, -8], "size": ["100%c + 8px", "100%c + 8px"], "layer": 60,
    "bindings": [dict(coll, binding_name="#form_button_text"),
      {"binding_type": "view", "source_property_name": "(not ((#form_button_text - ('%.3s' * #form_button_text)) = ''))", "target_property_name": "#visible"}],
    "controls": [{"smp_tooltip_text": {"type": "label", "anchor_from": "center", "anchor_to": "center",
      "size": ["default", "default"], "max_size": [200, 200], "color": [1, 1, 1], "shadow": True, "layer": 1, "text": "#text",
      "bindings": [dict(coll, binding_name="#form_button_text"),
        {"binding_type": "view", "source_property_name": "(#form_button_text - ('%.3s' * #form_button_text))", "target_property_name": "#text"}]}}]
  }
}

with open(os.path.join(ROOT, "ui", "server_form.json"), "w", encoding="utf-8") as f:
    json.dump(ui, f, indent=2, ensure_ascii=False)

# ---- textures: glass panes (like Java) + slot highlight ----
def pane(name, rgb):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    r, g, b = rgb
    d.rectangle([0, 0, 15, 15], fill=(r, g, b, 255))
    dark = (max(r - 40, 0), max(g - 40, 0), max(b - 40, 0), 255)
    d.rectangle([0, 0, 15, 15], outline=dark)
    light = (min(r + 70, 255), min(g + 70, 255), min(b + 70, 255), 255)
    for i in range(3):   # glass shine streaks
        d.point((3 + i, 5 - i), fill=light); d.point((9 + i, 12 - i), fill=light)
    d.point((4, 5), fill=light); d.point((10, 12), fill=light)
    im.save(os.path.join(ROOT, "textures", "smp", f"pane_{name}.png"))

for name, rgb in {"gray": (90, 90, 90), "black": (35, 35, 35), "lime": (110, 190, 40), "orange": (220, 120, 30)}.items():
    pane(name, rgb)
Image.new("RGBA", (16, 16), (255, 255, 255, 110)).save(os.path.join(ROOT, "textures", "smp", "highlight.png"))
print("ok", len(slots), "slots, size", W, "x", H)
