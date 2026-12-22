"""Generate the extension icons (PNG) with Pillow. Run by tools/build.py."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "extension", "icons")


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def draw_icon(size=512, ss=4):
    S = size * ss
    # diagonal gradient: violet -> blue -> cyan
    c0 = (124, 108, 255)
    c1 = (79, 156, 255)
    c2 = (34, 211, 238)
    grad = Image.new("RGB", (S, S))
    px = grad.load()
    for y in range(S):
        for x in range(S):
            t = (x + y) / float(2 * S - 2)
            if t < 0.5:
                col = lerp(c0, c1, t / 0.5)
            else:
                col = lerp(c1, c2, (t - 0.5) / 0.5)
            px[x, y] = col

    # rounded-square mask
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    r = int(S * 0.23)
    md.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=255)

    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)

    # soft top-left highlight
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-S * 0.35, -S * 0.55, S * 0.75, S * 0.45], fill=(255, 255, 255, 34))
    glow.putalpha(Image.composite(glow.split()[3], Image.new("L", (S, S), 0), mask))
    img = Image.alpha_composite(img, glow)

    # paper plane
    d = ImageDraw.Draw(img)
    P = lambda x, y: (int(x * S), int(y * S))
    # main wing (bright white)
    d.polygon([P(0.16, 0.50), P(0.84, 0.20), P(0.64, 0.82), P(0.48, 0.585)], fill=(255, 255, 255, 255))
    # lower fold (soft blue-white for depth)
    d.polygon([P(0.48, 0.585), P(0.84, 0.20), P(0.64, 0.82)], fill=(215, 246, 255, 255))
    # thin shadow line between wing and fold
    d.line([P(0.48, 0.585), P(0.84, 0.20)], fill=(196, 228, 255, 255), width=max(2, int(S * 0.006)))

    # downscale with high-quality Lanczos
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    base = draw_icon(512, 4)
    for s in (16, 32, 48, 128):
        out = base.resize((s, s), Image.LANCZOS)
        path = os.path.join(OUT, "icon%d.png" % s)
        out.save(path, "PNG", optimize=True)
        print("wrote", path)
    # multi-size .ico for the Windows installer executable
    build_dir = os.path.join(ROOT, "build")
    os.makedirs(build_dir, exist_ok=True)
    ico_path = os.path.join(build_dir, "installer.ico")
    base.resize((256, 256), Image.LANCZOS).save(
        ico_path, format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("wrote", ico_path)


if __name__ == "__main__":
    main()
