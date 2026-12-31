import { expect, it } from "vitest";

import { pack, unpack } from "./draftStore";

it("фото в черновике хранится байтами и возвращается файлом на любой глубине", async () => {
  const file = new File(["abc"], "a.png", { type: "image/png" });
  // jsdom не умеет File.arrayBuffer
  file.arrayBuffer = async () => new TextEncoder().encode("abc").buffer as ArrayBuffer;
  const packed = (await pack({ text: "x", none: null, photos: [{ file, url: "blob:1" }] })) as {
    photos: { file: unknown }[];
  };
  expect(packed.photos[0].file).not.toBeInstanceOf(File);
  const back = unpack(packed) as { text: string; none: null; photos: { file: File; url: string }[] };
  expect(back).toMatchObject({ text: "x", none: null, photos: [{ url: "blob:1" }] });
  expect(back.photos[0].file).toBeInstanceOf(File);
  expect([back.photos[0].file.name, back.photos[0].file.type, back.photos[0].file.size]).toEqual(["a.png", "image/png", 3]);
});
