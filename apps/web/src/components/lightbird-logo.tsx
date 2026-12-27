import Image from "next/image";
import { cn } from "@/lib/utils";

/** `data-*` attributes forwarded to an element, e.g. `data-scene-keeper` for the background scene. */
export type DataAttributes = { [name: `data-${string}`]: string | boolean | undefined };

type LightBirdLogoProps = DataAttributes & {
  /** Rendered width and height: a pixel number or any CSS length. */
  size: number | string;
  /** Load it ahead of other images. For the one mark that is on screen when the page opens. */
  priority?: boolean;
  className?: string;
};

/** The LightBird mark. Decorative: pair it with visible or accessible text. */
export function LightBirdLogo({ size, priority, className, ...data }: LightBirdLogoProps) {
  return (
    <Image
      src="/lightbird-logo.png"
      alt=""
      width={192}
      height={192}
      unoptimized
      draggable={false}
      priority={priority}
      className={cn("shrink-0", className)}
      style={{ width: size, height: size }}
      {...data}
    />
  );
}
