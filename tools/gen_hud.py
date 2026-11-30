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
line = Image.new("RGBA", (64, 1))
a, b = (170, 80, 255), (60, 220, 255)
for x in range(64):
    t = x / 63
    line.putpixel((x, 0), tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3)) + (255,))
line.save(os.path.join(T, "board_line.png"))

MARK = "§s§b"
POS = {  # marker digit: (anchor, offset)
    "1": ("right_middle", [-3, -10]),
    "2": ("left_middle", [3, -10]),
    "3": ("top_right", [-3, 3]),
    "4": ("top_left", [3, 30]),
}

def glob(name):
    return {"binding_name": name, "binding_type": "global"}

def view(src, target):
    return {"binding_type": "view", "source_property_name": src, "target_property_name": target}

def board(marker, anchor, offset):
    return {
        "type": "image", "texture": "textures/smp/board_bg", "anchor_from": anchor, "anchor_to": anchor,
        "offset": offset, "size": ["100%c + 12px", "100%c + 10px"], "layer": 40,
        "bindings": [glob("#hud_title_text_string"),
                     view(f"(not ((#hud_title_text_string - '{marker}') = #hud_title_text_string))", "#visible")],
        "controls": [{"content": {
            "type": "stack_panel", "orientation": "vertical", "size": ["100%c", "100%c"],
            "anchor_from": "center", "anchor_to": "center", "layer": 1,
            "controls": [
                {"header_panel": {"type": "panel", "size": ["100%sm", "100%c"], "controls": [{"header": {
                    "type": "label", "anchor_from": "center", "anchor_to": "center", "size": ["default", "default"],
                    "text": "#text", "shadow": True, "text_alignment": "center", "layer": 2, "localize": False,
                    "bindings": [glob("#hud_title_text_string"),
                                 view(f"(#hud_title_text_string - '{marker}')", "#text")]}}]}},
                {"gap1": {"type": "panel", "size": ["100%sm", 3]}},
                {"line": {"type": "image", "texture": "textures/smp/board_line", "size": ["100%sm", 1], "layer": 2}},
                {"gap2": {"type": "panel", "size": ["100%sm", 3]}},
                {"body": {
                    "type": "label", "size": ["default", "default"], "text": "#text", "shadow": True,
                    "layer": 2, "localize": False, "font_type": "smooth" if False else "default",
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
        "value": [{f"smp_board_{d}": board(MARK + "§" + d, a, o)} for d, (a, o) in POS.items()],
    }]},
}
json.dump(ui, open(os.path.join(RP, "ui", "hud_screen.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
print("hud ok")
