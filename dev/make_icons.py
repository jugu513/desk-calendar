"""生成桌面日程图标（PNG + ICO）。用法：python3 dev/make_icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
ICONS.mkdir(parents=True, exist_ok=True)

SIZE = 512
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 阴影
d.rounded_rectangle((60, 76, 464, 472), radius=64, fill=(92, 70, 38, 50))
# 日历纸张
d.rounded_rectangle((48, 56, 464, 456), radius=60, fill=(255, 251, 242, 255))
# 顶部暖色页眉
d.rounded_rectangle((48, 56, 464, 196), radius=60, fill=(214, 122, 62, 255))
d.rectangle((48, 140, 464, 196), fill=(214, 122, 62, 255))
# 装订环
for x in (156, 356):
    d.rounded_rectangle((x - 17, 24, x + 17, 104), radius=16, fill=(74, 52, 34, 255))
    d.rounded_rectangle((x - 8, 34, x + 8, 94), radius=8, fill=(255, 244, 224, 255))
# 页眉上的小点（周末提示）
for x in (92, 128, 384, 420):
    d.ellipse((x - 9, 112, x + 9, 130), fill=(255, 240, 220, 235))
# 数字 31
try:
    font = ImageFont.load_default(size=210)
except Exception:
    font = ImageFont.load_default()
text = "31"
bbox = d.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
tx = (SIZE - tw) // 2 - bbox[0]
ty = 214 + (232 - th) // 2 - bbox[1]
d.text((tx, ty), text, font=font, fill=(58, 46, 34, 255))
# 底部小圆点
for i, x in enumerate((196, 256, 316)):
    color = (214, 122, 62, 255) if i == 1 else (196, 182, 162, 255)
    d.ellipse((x - 12, 412, x + 12, 436), fill=color)

img.resize((512, 512), Image.LANCZOS).save(ICONS / "icon.png")
for size, name in (
    (32, "32x32.png"),
    (128, "128x128.png"),
    (256, "128x128@2x.png"),
    (256, "256x256.png"),
    (512, "512x512.png"),
):
    img.resize((size, size), Image.LANCZOS).save(ICONS / name)
img.resize((256, 256), Image.LANCZOS).save(
    ICONS / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
)
print("icons written to", ICONS)
