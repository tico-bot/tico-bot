#!/usr/bin/env python3
"""Remove the image background with the local rembg CPU model."""

from pathlib import Path
import sys


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: remove-image-background.py INPUT OUTPUT", file=sys.stderr)
        return 2

    input_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    if not input_path.is_file():
        print("Input image does not exist.", file=sys.stderr)
        return 2

    from rembg import new_session, remove

    # u2netp keeps CPU memory and model downloads small enough for Render.
    session = new_session("u2netp")
    result = remove(
        input_path.read_bytes(),
        session=session,
        post_process_mask=True,
        force_return_bytes=True,
    )
    if not isinstance(result, bytes) or len(result) < 16:
        raise RuntimeError("rembg returned an empty or invalid image.")

    output_path.write_bytes(result)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"Background removal failed: {error}", file=sys.stderr)
        raise SystemExit(1)
