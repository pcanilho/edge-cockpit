# TEMPORARY (removed before merge): crops each test screenshot to the band one tap grabs.
import os, struct, sys
from PIL import Image
T = os.environ["RUNNER_TEMP"]
F = [
    ("a/test_fixtures/Aegis/capture_2026-04-14_21-19-35.png", 21425), ("a/test_fixtures/Aegis/capture_2026-04-14_21-19-41.png", 21425),
    ("a/test_fixtures/Aegis/capture_2026-04-14_21-20-59.png", 15600), ("a/test_fixtures/Aegis/capture_2026-04-14_21-22-40.png", 15600),
    ("a/test_fixtures/Anvil/capture_2026-04-14_22-47-47.png", 15600), ("a/test_fixtures/Anvil/capture_2026-04-14_22-48-05.png", 3385),
    ("a/test_fixtures/Anvil/capture_2026-04-14_22-48-25.png", 2000), ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-29-17-745.jpg", 21500),
    ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-41-04-183.jpg", 10800), ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-41-10-7E8.jpg", 10800),
    ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-43-01-95C.jpg", 6800), ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-43-03-2C0.jpg", 6800),
    ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-43-15-18D.jpg", 6800), ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-43-16-3E7.jpg", 6800),
    ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-43-20-2F2.jpg", 6800), ("a/test_fixtures/Argo/ScreenShot-2026-04-17_19-46-03-316.jpg", 0),
    ("a/test_fixtures/Argo/Umgebung_1.jpg", 0), ("a/test_fixtures/Argo/Umgebung_2.jpg", 0),
    ("b/tests/SC_TestImage_Anvil_Arrow.jpg", 7800), ("b/tests/SC_TestImage_Drake_Cutlass.jpg", 7200),
]
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
for i, (f, truth) in enumerate(F):
    im = Image.open(os.path.join(T, f)).convert("RGB")
    W, H = im.size
    x, y, w, h = int(W / 2 - 0.40 * H), int(H / 2 - 0.32 * H), int(0.80 * H), int(0.30 * H)
    c = im.crop((x, y, x + w, y + h))
    with open(os.path.join(out, f"{i:02d}_{truth}.band"), "wb") as fh:
        fh.write(struct.pack("<IIII", c.width, c.height, W, H) + c.tobytes())
