import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { queryKeys } from '/@/renderer/api/query-keys';
import { PlaySubmenu } from '/@/renderer/features/context-menu/actions/play-action';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useArtistRadioCount, useCurrentServerId } from '/@/renderer/store';
import { Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

type RadioSeed =
    { id: string; kind: 'album' | 'artist' } | { kind: 'track'; queue: boolean; song: Song };

const radioQuery = (kind: RadioSeed['kind'], id: string, count: number, serverId: string) => {
    switch (kind) {
        case 'album':
            return {
                ...songsQueries.albumRadio({ query: { albumId: id, count }, serverId }),
                queryKey: queryKeys.player.fetch({ albumId: id }),
            };
        case 'artist':
            return {
                ...songsQueries.artistRadio({ query: { artistId: id, count }, serverId }),
                queryKey: queryKeys.player.fetch({ artistId: id }),
            };
        case 'track':
            return {
                ...songsQueries.similar({ query: { count, songId: id }, serverId }),
                queryKey: queryKeys.player.fetch({ similarSongs: id }),
            };
    }
};

export const PlayRadioAction = ({ disabled, seed }: { disabled: boolean; seed: RadioSeed }) => {
    const { t } = useTranslation();
    const player = usePlayer();
    const serverId = useCurrentServerId();
    const queryClient = useQueryClient();
    const count = useArtistRadioCount();
    const play = async (mode: Play) => {
        const id = seed.kind === 'track' ? seed.song?.id : seed.id;
        if (!serverId || id == null) return;
        try {
            const songs = await queryClient.fetchQuery(radioQuery(seed.kind, id, count, serverId));
            if (!songs?.length) return;
            // A queued track is already present when appending its radio.
            const includeTrack =
                seed.kind === 'track' &&
                !(seed.queue && (mode === Play.NEXT || mode === Play.LAST));
            player.addToQueueByData(includeTrack ? [seed.song, ...songs] : songs, mode);
        } catch (error) {
            console.error(`Failed to load ${seed.kind} radio:`, error);
        }
    };
    return (
        <PlaySubmenu disabled={disabled} label={t(`player.${seed.kind}Radio`)} play={play} radio />
    );
};
