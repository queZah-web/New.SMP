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
POS = {  # marker digit: (anchor, offset)
    "1": ("right_middle", [-8, 18]),
    "2": ("left_middle", [8, 18]),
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
HEAD_SCALE, BODY_SCALE = 1.1, 0.97  # smaller text so the panel takes little space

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
                    "type": "label", "anchor_from": "center", "anchor_to": "center", "size": [w, "default"],
                    "text": "#text", "shadow": True, "text_alignment": "center", "layer": 2, "localize": False,
                    "font_scale_factor": HEAD_SCALE,
                    "bindings": [glob("#hud_title_text_string"),
                                 view(f"(#hud_title_text_string - '{marker}')", "#text")]}}]}},
                {"gap1": {"type": "panel", "size": [w, 1]}},
                {"line": {"type": "image", "texture": "textures/smp/board_line", "size": [w, 1], "layer": 2}},
                {"gap2": {"type": "panel", "size": [w, 3]}},
                {"body": {
                    "type": "label", "size": [w, "default"], "text": "#text", "shadow": True,
                    "layer": 2, "localize": False, "font_scale_factor": BODY_SCALE, "line_padding": 0.5,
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
json.dump(ui, open(os.path.join(RP, "ui", "hud_screen.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
print("hud ok")
