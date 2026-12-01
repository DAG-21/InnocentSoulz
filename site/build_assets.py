"""Builds the coming-soon page's image assets from the artwork in data/.

The artwork has its headline, tagline, email box and button baked in. To make them real (selectable, accessible,
working) text, the centre of the picture is repainted with a smooth sky gradient sampled from the picture itself,
then the page puts live HTML on top. Run: python site/build_assets.py
"""
import numpy as np
from PIL import Image, ImageFilter

SRC = "data/AnimalRescue.online Coming Soon.png"
OUT = "site/coming-soon"

img = Image.open(SRC).convert("RGB")
W, H = img.size  # 1586 x 992
a = np.asarray(img).astype(np.float32)

# Areas to repaint, kept clear of the tree, the little heart, the route line and the hospital roof.
rects = [(540, 14, 1215, 112), (350, 112, 1232, 556), (405, 556, 1162, 712)]

# Sky colour per row, sampled from a clean band just right of the text and smoothed vertically.
band = a[:, 1236:1262, :]
col = np.median(band, axis=1)  # (H, 3)
k = 31
pad = np.pad(col, ((k, k), (0, 0)), mode="edge")
kernel = np.ones(2 * k + 1) / (2 * k + 1)
col = np.stack([np.convolve(pad[:, c], kernel, mode="valid") for c in range(3)], axis=1)
# Below y 630 the sample band runs into the hospital, so keep the last clean sky colour for those rows.
col[630:] = col[630]

mask = np.zeros((H, W), np.float32)
for x0, y0, x1, y1 in rects:
    mask[y0:y1, x0:x1] = 1.0
mask = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10))).astype(np.float32) / 255.0

fill = np.broadcast_to(col[:, None, :], (H, W, 3))
clean = a * (1 - mask[..., None]) + fill * mask[..., None]
clean_img = Image.fromarray(np.clip(clean, 0, 255).astype(np.uint8))

clean_img.save(f"{OUT}/bg.webp", "WEBP", quality=82, method=6)
# Phone layout: the dog and cat strip at the bottom, and the tree in the top-left corner.
clean_img.crop((0, 470, 800, H)).save(f"{OUT}/scene-mobile.webp", "WEBP", quality=82, method=6)
clean_img.crop((0, 0, 470, 470)).save(f"{OUT}/tree.webp", "WEBP", quality=82, method=6)
# Link preview card (the original artwork, resized).
img.resize((1200, int(1200 * H / W)), Image.LANCZOS).save(f"{OUT}/og.jpg", "JPEG", quality=85, optimize=True)
clean_img.save("site/_preview_clean.png")
print("done", clean_img.size)
