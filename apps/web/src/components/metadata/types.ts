/** Editable metadata as text: numbers as strings, list fields one entry per line. */
export interface MetadataFormState {
  title: string;
  originalTitle: string;
  year: string;
  releaseDate: string;
  plot: string;
  tagline: string;
  runtime: string;
  genres: string;
  studios: string;
  directors: string;
  actors: string;
}
