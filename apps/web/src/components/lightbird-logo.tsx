import Image from "next/image";

export function LightBirdLogo({ size }: { size: number | string }) {
  return (
    <Image
      src="/lightbird-logo.png"
      alt=""
      width={192}
      height={192}
      unoptimized
      className="shrink-0"
      style={{ width: size, height: size }}
    />
  );
}
