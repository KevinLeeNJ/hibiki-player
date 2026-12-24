import { SimilarSongsList } from '/@/renderer/features/similar-songs/components/similar-songs-list';
import { usePlayerSong } from '/@/renderer/store';

export const FullScreenSimilarSongs = () => {
    const currentSong = usePlayerSong();

    return currentSong?.id ? (
        <div style={{ height: '100%', minHeight: 0, minWidth: 0, width: '100%' }}>
            <SimilarSongsList activeRowId={currentSong.id} fullScreen song={currentSong} />
        </div>
    ) : null;
};
