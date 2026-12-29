import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { ANIM, FRAME_PADDING, FULL_FRAME, SMALL_FRAME } from "./animAtlases.generated";
import { SESSION_ANIMATIONS } from "./sessionVisuals";

const atlasPath = (file: string) => fileURLToPath(new URL(`../../public/anim/${file}.png`, import.meta.url));

test("the loader frame counts and the easy running alias are preserved", () => {
  assert.deepEqual([ANIM.run.n, ANIM.walk.n, ANIM.idle.n], [28, 30, 36]);
  assert.deepEqual([ANIM.run.fps, ANIM.walk.fps, ANIM.idle.fps], [30, 20, 12]);
  assert.ok(ANIM.idle.pp);
  assert.equal(ANIM.easy, ANIM.run);
  assert.equal(ANIM.easy.asset, "run");
  assert.ok(!existsSync(atlasPath("easy")) && !existsSync(atlasPath("easy-s")));
  for (const { sprite } of Object.values(SESSION_ANIMATIONS)) {
    assert.ok(Object.hasOwn(ANIM, sprite), sprite);
  }
});

test("each atlas has the declared frames, transparent padding and mobile-safe dimensions", async () => {
  for (const spec of new Set(Object.values(ANIM))) {
    assert.ok(Number.isInteger(spec.still) && spec.still >= 0 && spec.still < spec.n, spec.asset);
    assert.ok(Number.isFinite(spec.fps) && spec.fps > 0, spec.asset);
    assert.equal(spec.d, (spec.pp ? 2 * spec.n - 2 : spec.n) / spec.fps, spec.asset);
    const rows = Math.ceil(spec.n / spec.columns);
    const fullFrame = "fullFrame" in spec ? spec.fullFrame : FULL_FRAME;
    const smallFrame = "smallFrame" in spec ? spec.smallFrame : SMALL_FRAME;
    for (const [suffix, [frameWidth, frameHeight]] of [["", fullFrame], ["-s", smallFrame]] as const) {
      const file = spec.asset + suffix;
      const cellWidth = frameWidth + 2 * FRAME_PADDING;
      const cellHeight = frameHeight + 2 * FRAME_PADDING;
      const { data: alpha, info } = await sharp(atlasPath(file)).extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.channels, 1, file);
      assert.equal(info.width, spec.columns * cellWidth, file);
      assert.equal(info.height, rows * cellHeight, file);
      assert.ok(Math.max(info.width, info.height) <= 4096, file);

      for (let frame = 0; frame < rows * spec.columns; frame++) {
        const x = frame % spec.columns * cellWidth;
        const y = Math.floor(frame / spec.columns) * cellHeight;
        let hasInk = false;
        for (let row = 0; row < cellHeight; row++) {
          const offset = (y + row) * info.width + x;
          const pixels = alpha.subarray(offset, offset + cellWidth);
          if (row < FRAME_PADDING || row >= cellHeight - FRAME_PADDING) {
            assert.ok(!pixels.some(Boolean), `${file} frame ${frame}: vertical padding`);
          } else {
            assert.ok(!pixels.subarray(0, FRAME_PADDING).some(Boolean), `${file} frame ${frame}: left padding`);
            assert.ok(!pixels.subarray(-FRAME_PADDING).some(Boolean), `${file} frame ${frame}: right padding`);
            hasInk ||= pixels.subarray(FRAME_PADDING, -FRAME_PADDING).some(Boolean);
          }
        }
        assert.equal(hasInk, frame < spec.n, `${file} frame ${frame}`);
      }
    }
  }
});
