import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMediaCaches } from "../lib/imagePreload";
import { Lightbox, type LightboxImage } from "./Lightbox";

const IMAGES: LightboxImage[] = [
  { src: "/api/v1/media/a/content", alt: "A" },
  { src: "/api/v1/media/b/content", alt: "B" },
  { src: "/api/v1/media/c/content", alt: "C" },
];

function Wrapper({ images, initial = 0 }: { images: LightboxImage[]; initial?: number }) {
  const [idx, setIdx] = useState(initial);
  return <Lightbox images={images} index={idx} onIndex={setIdx} onClose={() => {}} />;
}

describe("Lightbox", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    await clearMediaCaches();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reuses the exact same img DOM node when sliding to the next photo without scale(0.96)", () => {
    render(<Wrapper images={IMAGES} initial={0} />);

    const imgBBefore = document.querySelector<HTMLImageElement>(
      'img[data-lightbox-img="/api/v1/media/b/content"]',
    );
    expect(imgBBefore).not.toBeNull();
    expect(screen.getByText("1 / 3")).toBeTruthy();

    // Ensure no adjacent slide shrinks to scale(0.96)
    expect(document.body.innerHTML).not.toContain("scale(0.96)");

    fireEvent.click(screen.getByRole("button", { name: /Next photo|Следующее фото/i }));
    act(() => {
      vi.advanceTimersByTime(360);
    });

    expect(screen.getByText("2 / 3")).toBeTruthy();
    const imgBAfter = document.querySelector<HTMLImageElement>(
      'img[data-lightbox-img="/api/v1/media/b/content"]',
    );
    expect(imgBAfter).toBe(imgBBefore);
  });

  it("shows thumb placeholder immediately before full-res loads and reveals full on load", () => {
    render(
      <Wrapper
        images={[
          {
            src: "/api/v1/media/x/content",
            thumbSrc: "/api/v1/media/x/content?v=2&variant=thumb",
            alt: "X",
          },
        ]}
      />,
    );

    const thumb = document.querySelector<HTMLImageElement>(
      'img[data-lightbox-thumb="/api/v1/media/x/content"]',
    );
    const full = document.querySelector<HTMLImageElement>(
      'img[data-lightbox-img="/api/v1/media/x/content"]',
    );
    expect(thumb).not.toBeNull();
    expect(full).not.toBeNull();
    expect(getComputedStyle(thumb!).opacity).toBe("1");
    expect(getComputedStyle(full!).opacity).toBe("0");

    fireEvent.load(full!);

    expect(
      document.querySelector('img[data-lightbox-thumb="/api/v1/media/x/content"]'),
    ).toBeNull();
    expect(getComputedStyle(full!).opacity).toBe("1");
  });
});
