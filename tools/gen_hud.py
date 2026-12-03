"""Builds the dashboard (side panel on the HUD).

The script sends each player a title that starts with a hidden marker:
   title    = marker + server name      (header)
   subtitle = the player's stats         (body)
The resource pack hides the normal title when it starts with "§s§b" and draws
the panel instead, at the position the marker says:
   §s§b§1 right   §s§b§2 left   §s§b§3 top right   §s§b§4 top left   §s§b§0 hidden
Writes NewSMP_RP/ui/hud_screen.json and the panel textures."""
import json, os
from PIL import Image

RP = os.path.join(os.path.dirname(__file__), "..", "NewSMP_RP")
T = os.path.join(RP, "textures", "smp")
os.makedirs(T, exist_ok=True)

# ---- textures: dark glass panel with a thin border, and an accent line (purple -> cyan)
bg = Image.new("RGBA", (16, 16), (12, 8, 24, 165))
px = bg.load()
for i in range(16):
    for j in (0, 15):
        px[i, j] = (120, 70, 200, 200); px[j, i] = (120, 70, 200, 200)
bg.save(os.path.join(T, "board_bg.png"))
json.dump({"nineslice_size": 2, "base_size": [16, 16]}, open(os.path.join(T, "board_bg.json"), "w"))
# dashboard box: plain black, drawn at 50% (same look as the owner's other SMP add-on)
# rounded corners (9-slice so the corners keep their shape at any size)
blk = Image.new("RGBA", (12, 12), (0, 0, 0, 255))
for (x, y) in [(0, 0), (1, 0), (0, 1), (11, 0), (10, 0), (11, 1), (0, 11), (1, 11), (0, 10), (11, 11), (10, 11), (11, 10)]:
    blk.putpixel((x, y), (0, 0, 0, 0))
for (x, y) in [(2, 0), (0, 2), (1, 1), (9, 0), (11, 2), (10, 1), (2, 11), (0, 9), (1, 10), (9, 11), (11, 9), (10, 10)]:
    blk.putpixel((x, y), (0, 0, 0, 140))
blk.save(os.path.join(T, "board_black.png"))
json.dump({"nineslice_size": 4, "base_size": [12, 12]}, open(os.path.join(T, "board_black.json"), "w"))
line = Image.new("RGBA", (64, 1))
a, b = (170, 80, 255), (60, 220, 255)
for x in range(64):
    t = x / 63
    line.putpixel((x, 0), tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3)) + (255,))
line.save(os.path.join(T, "board_line.png"))

MARK = "§s§b"
HIDE_HEARTS = "§u§q§u"  # /settings → Extra Hearts OFF (scripts/dashboard.js)
POS = {  # marker digit: (anchor, offset)
    "1": ("right_middle", [-8, 9]),
    "2": ("left_middle", [8, 9]),
    "3": ("top_right", [-8, 3]),
    "4": ("top_left", [3, 30]),
}

def glob(name):
    return {"binding_name": name, "binding_type": "global"}

def view(src, target):
    return {"binding_type": "view", "source_property_name": src, "target_property_name": target}

# panel widths: the script measures the text and picks the smallest width
# that fits, and adds its letter to the marker (§s§b§<pos>§<w>)
WIDTHS = {ch: 50 + 13 * i for i, ch in enumerate("ghijklmnopqrstuv")}  # 50 .. 245 px
HEAD_SCALE, BODY_SCALE = 1.0, 0.92  # the text a bit smaller (was 1.1 / 0.97) ...
BODY_PAD, HEAD_GAP = 0.95, 2         # ... in a panel of exactly the same size as before (was 0.5 / 1)

def board(marker, anchor, offset, w):
    return {
        "type": "image", "texture": "textures/smp/board_black", "alpha": 0.5, "keep_ratio": False,
        "anchor_from": anchor, "anchor_to": anchor,
        "offset": offset, "size": [w + 8, "100%c + 6px"], "layer": 40,
        "bindings": [glob("#hud_title_text_string"),
                     view(f"(not ((#hud_title_text_string - '{marker}') = #hud_title_text_string))", "#visible")],
        # (alpha only fades the black box, not the text inside)
        "controls": [{"content": {
            "type": "stack_panel", "orientation": "vertical", "size": [w, "100%c"],
            "anchor_from": "center", "anchor_to": "center", "layer": 1,
            "controls": [
                {"header_panel": {"type": "panel", "size": [w, "100%c"], "controls": [{"header": {
                    "type": "label", "anchor_from": "center", "anchor_to": "center", "size": ["default", "default"],
                    "text": "#text", "shadow": True, "text_alignment": "center", "layer": 2, "localize": False,
                    "font_scale_factor": HEAD_SCALE,
                    "bindings": [glob("#hud_title_text_string"),
                                 view(f"(((#hud_title_text_string - ('%.44s' * #hud_title_text_string)) - '{marker}') - '{HIDE_HEARTS}')", "#text")]}}]}},
                {"gap1": {"type": "panel", "size": [w, HEAD_GAP]}},
                {"line": {"type": "image", "texture": "textures/smp/board_line", "size": [w, 1], "layer": 2}},
                {"gap2": {"type": "panel", "size": [w, 3]}},
                {"body": {
                    "type": "label", "size": [w, "default"], "text": "#text", "shadow": True,
                    "layer": 2, "localize": False, "font_scale_factor": BODY_SCALE, "line_padding": BODY_PAD,
                    "bindings": [{"binding_name": "#hud_subtitle_text_string", "binding_name_override": "#text",
                                  "binding_type": "global"}]}},
            ]}}],
    }

ui = {
    "namespace": "hud",
    # hide the normal title/subtitle while the dashboard is using them
    "hud_title_text": {
        "bindings": [glob("#hud_title_text_string"),
                     view(f"((#hud_title_text_string - '{MARK}') = #hud_title_text_string)", "#visible")],
    },
    "root_panel": {"modifications": [{
        "array_name": "controls", "operation": "insert_back",
        "value": [{f"smp_board_{d}{ch}": board(MARK + "§" + d + "§" + ch, a, o, w)}
                  for d, (a, o) in POS.items() for ch, w in WIDTHS.items()],
    }]},
}

# ---------------------------------------------------------------- Java saturation bar
# The script (scripts/regen.js) starts every actionbar text with "!js.NN"
# (NN = saturation + 10, always 2 digits) and puts the message after it.
#  * the yellow outlines are drawn exactly over the 10 food icons (9x9, 8 px apart,
#    81 x 9), only in survival
#  * the normal actionbar is never drawn (only the code is sent on it)
# (same reading method as the "Java Saturation" add-on: '%.Ns' cuts the text)
KEY = "!js."
is_ours = f"(('%.4s' * $atext) = '{KEY}')"
value = f"(('%.6s' * $atext) - ('%.4s' * $atext))"      # "10".."30"
def at_least(n):  # saturation >= n
    return f"({is_ours} and ({value} > {n + 9}))"
sat_icons = []
for k in range(10):                      # k = 0 is the leftmost icon (points 19-20)
    base = {"type": "image", "size": [9, 9], "offset": [8 * k, 0], "anchor_from": "top_left", "anchor_to": "top_left",
            "texture": "textures/smp/saturation", "layer": 3}
    sat_icons.append({f"full{k}": {**base, "visible": at_least(20 - 2 * k)}})
    sat_icons.append({f"half{k}": {**base, "clip_direction": "right", "clip_ratio": 0.5,
                                   "visible": f"({at_least(19 - 2 * k)} and (not {at_least(20 - 2 * k)}))"}})
ui["smp_sat_icons"] = {"type": "panel", "size": [81, 9], "$atext": "$actionbar_text", "controls": sat_icons}
def sat_area(anchor, offset):
    return {"type": "panel", "size": [81, 9], "anchor_from": anchor, "anchor_to": anchor, "offset": offset, "layer": 5,
            "bindings": [{"binding_name": "#show_survival_ui", "binding_name_override": "#visible"}],
            "factory": {"name": "hud_actionbar_text_factory", "control_ids": {"hud_actionbar_text": "smp_sat@hud.smp_sat_icons"}}}
# same place as the food bar of each HUD layout (vanilla hud_screen.json):
#   centered (180 wide): food icons x 100..181, y 9..18   touch (200 wide): x 120..201
#   top right (not centered): right edge 2 px from the side, y 2
for panel, area in [("centered_gui_elements_at_bottom_middle", sat_area("top_left", [100, 9])),
                    ("centered_gui_elements_at_bottom_middle_touch", sat_area("top_left", [120, 9])),
                    ("not_centered_gui_elements", sat_area("top_right", [-2, 2]))]:
    ui[panel] = {"modifications": [{"array_name": "controls", "operation": "insert_back", "value": [{"smp_saturation": area}]}]}

# the normal actionbar is never drawn (its fade goes 0 -> 0, like the Java Saturation
# add-on); our copy below draws every message instead (ours without the code)
ui["anim_actionbar_text_alpha_out"] = {"anim_type": "alpha", "easing": "in_expo", "duration": 3, "from": 0, "to": 0,
                                       "destroy_at_end": "hud_actionbar_text", "end_event": "hud_actionbar_text_complete"}
ui["anim_actionbar_text_background_alpha_out"] = {"anim_type": "alpha", "easing": "in_expo", "duration": 3, "from": 0, "to": 0,
                                                  "destroy_at_end": "hud_actionbar_text", "end_event": "hud_actionbar_text_complete"}
# ---------------------------------------------------------------- notifications
# The title starts with "QN" + kind + step + 40 characters (scripts/notify.js),
# the dashboard part comes after it. One line just above the hearts and the food
# bar: the colour of the kind, more transparent at each fade step (1..8).
NOTE_COLORS = {"g": [0.33, 1, 0.33], "r": [1, 0.36, 0.36], "y": [1, 0.82, 0.2], "p": [1, 0.45, 1], "b": [0.35, 1, 1], "w": [1, 1, 1]}
T = "#hud_title_text_string"
note_text = f"(('%.44s' * {T}) - ('%.4s' * {T}))"
notes = []
for kind, col in NOTE_COLORS.items():
    for k in range(9):
        notes.append({f"n_{kind}{k}": {
            "type": "label", "text": "#text", "color": col, "shadow": True, "localize": False,
            "anchor_from": "center", "anchor_to": "center", "text_alignment": "center", "size": ["default", "default"],
            "alpha": round(1 - k / 9, 3), "layer": 2,
            "bindings": [glob(T),
                         view(note_text, "#text"),
                         view(f"(not (({T} - 'QN{kind}{k}') = {T}))", "#visible")]}})
ui["root_panel"]["modifications"][0]["value"].append({"smp_notes": {
    "type": "panel", "size": [300, 12], "anchor_from": "bottom_middle", "anchor_to": "bottom_middle", "offset": [0, -62],
    "layer": 45, "controls": notes}})

# ---------------------------------------------------------------- lifesteal hearts: 2 rows at most
# The health bar is cut to its first 2 rows (20 hearts). Hearts above 20 are
# shown as a small red number at the top right of the hearts. The number comes
# with the saturation code on the actionbar: "!js.NN" + "HH" (HH = hearts above 20).
# (vanilla: the hearts start at x -1, y 9 of the 180 / 200 wide panel; row 2 is 10 px higher)
# /settings → Extra Hearts OFF: the title carries HIDE_HEARTS (scripts/dashboard.js) and
# only the normal first row (10 hearts) is drawn, without the number — the hearts stay.
has_hide = f"(not ((#hud_title_text_string - '{HIDE_HEARTS}') = #hud_title_text_string))"
def hearts_clip():
    return {"type": "panel", "size": [86, 20], "anchor_from": "top_left", "anchor_to": "top_left", "offset": [-2, -1],
            "clips_children": True, "layer": 1,
            "bindings": [glob("#hud_title_text_string"), view(f"(not {has_hide})", "#visible")],
            "controls": [{"heart_rend@hud.heart_renderer": {"anchor_from": "top_left", "anchor_to": "top_left", "offset": [1, 10]}}]}
def hearts_clip1():
    return {"type": "panel", "size": [86, 10], "anchor_from": "top_left", "anchor_to": "top_left", "offset": [-2, 9],
            "clips_children": True, "layer": 1,
            "bindings": [glob("#hud_title_text_string"), view(has_hide, "#visible")],
            "controls": [{"heart_rend1@hud.heart_renderer": {"anchor_from": "top_left", "anchor_to": "top_left", "offset": [1, 0]}}]}
extra_labels = []
for h in range(1, 100):
    extra_labels.append({f"x{h}": {
        "type": "label", "text": str(h), "color": [1, 0.33, 0.33], "shadow": True, "localize": False,
        "font_scale_factor": 0.75, "anchor_from": "top_left", "anchor_to": "top_left", "layer": 4,
        "visible": f"({is_ours} and ((('%.8s' * $atext) - ('%.6s' * $atext)) = '{h:02d}'))"}})
ui["smp_heart_extra"] = {"type": "panel", "size": [24, 8], "$atext": "$actionbar_text", "controls": extra_labels,
                         "bindings": [glob("#hud_title_text_string"), view(f"(not {has_hide})", "#visible")]}
def extra_area():
    return {"type": "panel", "size": [24, 8], "anchor_from": "top_left", "anchor_to": "top_left", "offset": [82, -3], "layer": 6,
            "bindings": [{"binding_name": "#show_survival_ui", "binding_name_override": "#visible"}],
            "factory": {"name": "hud_actionbar_text_factory", "control_ids": {"hud_actionbar_text": "smp_hx@hud.smp_heart_extra"}}}
for panel in ("centered_gui_elements_at_bottom_middle", "centered_gui_elements_at_bottom_middle_touch"):
    ui[panel]["modifications"] += [
        {"array_name": "controls", "operation": "replace", "control_name": "heart_rend", "value": {"smp_hearts_clip": hearts_clip()}},
        {"array_name": "controls", "operation": "insert_back", "value": [{"smp_hearts_clip1": hearts_clip1()}]},
        {"array_name": "controls", "operation": "insert_back", "value": [{"smp_heart_extra": extra_area()}]},
    ]

json.dump(ui, open(os.path.join(RP, "ui", "hud_screen.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
print("hud ok")
