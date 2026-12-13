const IMAGE_PATTERN = /\.(?:jpe?g|png|webp)$/i;
const POSTER_PATTERN = /(?:^|\/)(?:poster|[^/]*-poster)\.(?:jpe?g|png|webp)$/i;

/** URL of the safe preview endpoint for a library-relative image path. */
export const mediaUrl = (path: string): string =>
  `/api/library/media?path=${encodeURIComponent(path)}`;

/** Whether the library API can preview the file as an image. */
export const isImagePath = (path: string): boolean => IMAGE_PATTERN.test(path);

/** Picks the poster among a video's associated files, if there is one. */
export const findPosterPath = (paths: string[]): string | undefined =>
  paths.find((path) => POSTER_PATTERN.test(path));

/** Short label for files that cannot be previewed as images. */
export const fileKindLabel = (path: string): string => {
  const extension = /\.([^./]+)$/.exec(path)?.[1];
  return extension ? extension.toUpperCase() : 'FILE';
};
