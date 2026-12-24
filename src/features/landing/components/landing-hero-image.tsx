const WIDTHS = [480, 768, 1080, 1392] as const;

function buildSrcSet(theme: "light" | "dark", format: "avif" | "webp") {
  return WIDTHS.map((width) => `/landing/hero-${theme}-${width}.${format} ${width}w`).join(", ");
}

const DARK_ALT =
  "Silhouette of a lone hiker standing on a rocky peak overlooking layered mountain ranges, dense evergreen forests, and rolling valley clouds at twilight";
const LIGHT_ALT =
  "Sunlit alpine morning with a lone hiker silhouette standing on a rocky peak overlooking layered mountain ranges, green evergreen forests, and soft valley clouds";

const IMAGE_CLASS = "h-full w-full object-cover object-[76%_22%] md:object-right xl:object-center";

/**
 * Theme-specific, pre-optimized hero images. The inactive theme image is
 * display:none, so only the active image paints. Both themes are eager with
 * high priority because either one can be the LCP element depending on the
 * visitor's theme; the AVIF files are only 4-29 KB per width.
 */
export function LandingHeroImage() {
  return (
    <>
      <picture className="absolute inset-0 hidden dark:block">
        <source type="image/avif" srcSet={buildSrcSet("dark", "avif")} sizes="100vw" />
        <source type="image/webp" srcSet={buildSrcSet("dark", "webp")} sizes="100vw" />
        <img
          src="/landing/hero-dark-1392.webp"
          alt={DARK_ALT}
          width={1392}
          height={752}
          loading="eager"
          fetchPriority="high"
          decoding="sync"
          className={IMAGE_CLASS}
        />
      </picture>
      <picture className="absolute inset-0 block dark:hidden">
        <source type="image/avif" srcSet={buildSrcSet("light", "avif")} sizes="100vw" />
        <source type="image/webp" srcSet={buildSrcSet("light", "webp")} sizes="100vw" />
        <img
          src="/landing/hero-light-1392.webp"
          alt={LIGHT_ALT}
          width={1392}
          height={752}
          loading="eager"
          fetchPriority="high"
          decoding="sync"
          className={IMAGE_CLASS}
        />
      </picture>
    </>
  );
}
