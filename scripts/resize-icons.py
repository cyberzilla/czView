import os
import sys
from PIL import Image, ImageFilter

SIZES = [16, 32, 48, 128]


def prepare_square_master(source_path: str) -> Image.Image:
    src = Image.open(source_path).convert('RGBA')
    r, g, b, a = src.split()
    # Clean faint alpha <= 8 residue left by background removal
    cleaned_a = a.point(lambda v: 0 if v <= 8 else v)
    cleaned = Image.merge('RGBA', (r, g, b, cleaned_a))

    bbox = cleaned_a.getbbox()
    if not bbox:
        return cleaned

    cropped = cleaned.crop(bbox)
    cw, ch = cropped.size
    # ~6% padding per side keeps edges unclipped at 16px and aligns with CWS 128px padding
    canvas_side = round(max(cw, ch) * 1.14)
    canvas = Image.new('RGBA', (canvas_side, canvas_side), (0, 0, 0, 0))
    offset_x = (canvas_side - cw) // 2
    offset_y = (canvas_side - ch) // 2
    canvas.paste(cropped, (offset_x, offset_y), cropped)
    return canvas


def resize_icon(master: Image.Image, size: int) -> Image.Image:
    # Premultiply alpha before Lanczos resampling to avoid edge haloing
    premul = master.convert('RGBa')
    resized = premul.resize((size, size), Image.Resampling.LANCZOS).convert('RGBA')
    if size <= 32:
        # Sharpen RGB channels only so alpha edge anti-aliasing stays smooth
        r, g, b, a = resized.split()
        rgb = Image.merge('RGB', (r, g, b)).filter(
            ImageFilter.UnsharpMask(radius=0.5, percent=45, threshold=4)
        )
        sr, sg, sb = rgb.split()
        resized = Image.merge('RGBA', (sr, sg, sb, a))
    return resized


def main() -> int:
    if len(sys.argv) != 3:
        print('usage: resize-icons.py <source.png> <out_dir>', file=sys.stderr)
        return 2

    source_path = sys.argv[1]
    out_dir = sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)

    master = prepare_square_master(source_path)
    for size in SIZES:
        icon = resize_icon(master, size)
        target = os.path.join(out_dir, f'icon-{size}.png')
        icon.save(target, format='PNG', optimize=True)
        print(f'Generated {target} ({icon.width}x{icon.height})')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
