import { fileKindLabel, findPosterPath, isImagePath, mediaUrl } from '../media';

describe('detail media helpers', () => {
  it('builds an encoded preview URL', () => {
    expect(mediaUrl('Film (2000)/poster 1.jpg')).toBe(
      '/api/library/media?path=Film%20(2000)%2Fposter%201.jpg',
    );
  });

  it('recognizes previewable images only', () => {
    expect(isImagePath('a/poster.JPG')).toBe(true);
    expect(isImagePath('a/fanart.webp')).toBe(true);
    expect(isImagePath('a/movie.nfo')).toBe(false);
    expect(isImagePath('a/movie.mkv')).toBe(false);
  });

  it('finds folder and video-stem posters but not fanart', () => {
    expect(findPosterPath(['a/m.mkv', 'a/m-fanart.jpg', 'a/poster.png'])).toBe(
      'a/poster.png',
    );
    expect(findPosterPath(['m-poster.jpg'])).toBe('m-poster.jpg');
    expect(findPosterPath(['a/m.mkv', 'a/m-fanart.jpg'])).toBeUndefined();
  });

  it('labels other files by extension', () => {
    expect(fileKindLabel('a/m.nfo')).toBe('NFO');
    expect(fileKindLabel('a/noext')).toBe('FILE');
  });
});
