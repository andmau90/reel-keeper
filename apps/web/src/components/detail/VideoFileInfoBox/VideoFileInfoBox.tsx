import { Alert } from '../../../design-system/Alert/Alert';
import { Surface } from '../../../design-system/Surface/Surface';
import { videoFileRows } from '../video-file-rows';
import { useVideoFileInfo } from './useVideoFileInfo';
import './VideoFileInfoBox.css';

interface VideoFileInfoBoxProps {
  /** Library video path whose technical details are loaded. */
  videoPath: string;
}

/** Panel with technical details (container, codecs, tracks) of a library video. */
export const VideoFileInfoBox = ({ videoPath }: VideoFileInfoBoxProps) => {
  const { file, error, isLoading } = useVideoFileInfo(videoPath);
  return (
    <Surface as="section" className="video-file-info">
      <span className="page-eyebrow">FILE VIDEO</span>
      <h2>Dettagli tecnici</h2>
      {isLoading && <p className="muted-copy">Lettura del file in corso…</p>}
      {error && <Alert tone="danger">{error}</Alert>}
      {file && (
        <dl className="video-file-rows">
          {videoFileRows(file).map((row) => (
            <div key={row.key} className="video-file-row">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Surface>
  );
};
