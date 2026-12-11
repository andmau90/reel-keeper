import type { MovieMetadataValues } from '@reelkeeper/shared';
import { buildMetadataEdits, metadataToForm } from '../metadata-form';

const metadata: MovieMetadataValues = {
  title: 'Amber Coast',
  originalTitle: 'Amber Coast',
  year: 2004,
  releaseDate: '2004-04-03',
  plot: 'A story.',
  tagline: '',
  runtime: 108,
  genres: ['Drama'],
  studios: ['Studio'],
  directors: ['A Director'],
  actors: [{ name: 'Actor One', character: 'Lead' }],
};

describe('metadata form conversion', () => {
  it('round-trips metadata without generating edits', () => {
    const form = metadataToForm(metadata);
    expect(form.year).toBe('2004');
    expect(form.runtime).toBe('108');
    expect(form.actors).toBe('Actor One | Lead');
    expect(buildMetadataEdits(form, metadata)).toEqual({});
  });

  it('represents absent optional values as empty fields', () => {
    const current = {
      ...metadata,
      year: null,
      runtime: null,
      releaseDate: null,
    };
    const form = metadataToForm(current);
    expect(form).toMatchObject({ year: '', runtime: '', releaseDate: '' });
    expect(buildMetadataEdits(form, current)).toEqual({});
  });

  it('emits only changed values, trims lists, and parses actor roles', () => {
    const form = {
      ...metadataToForm(metadata),
      year: '',
      runtime: '',
      releaseDate: ' ',
      title: 'Manual title',
      genres: ' Drama \r\n\r\n Comedy ',
      actors:
        ' Actor One | Lead \n Actor Two \n Actor Three | Supporting | Guest ',
    };
    expect(buildMetadataEdits(form, metadata)).toEqual({
      title: 'Manual title',
      year: null,
      runtime: null,
      releaseDate: null,
      genres: ['Drama', 'Comedy'],
      actors: [
        { name: 'Actor One', character: 'Lead' },
        { name: 'Actor Two', character: '' },
        { name: 'Actor Three', character: 'Supporting | Guest' },
      ],
    });
  });

  it.each([
    ['year', '2004.5', 'Anno deve essere un numero intero.'],
    ['runtime', 'abc', 'Durata deve essere un numero intero.'],
    ['runtime', '0', 'La durata deve essere un numero positivo.'],
    ['runtime', '-1', 'La durata deve essere un numero positivo.'],
  ])('rejects invalid %s input %s', (field, value, message) => {
    const form = { ...metadataToForm(metadata), [field]: value };
    expect(() => buildMetadataEdits(form, metadata)).toThrow(message);
  });
});
