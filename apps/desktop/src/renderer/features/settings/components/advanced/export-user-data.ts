import packageJson from '../../../../../../package.json';

import { getLyricsService } from '/@/renderer/features/lyrics/api/lyrics-service';
import { useAuthStore, usePlayerStoreBase } from '/@/renderer/store';
import {
    createUserDataExport,
    USER_DATA_FORMAT,
    UserDataSources,
} from '/@/shared/user-data/user-data-export';

/** Collect the current user data. A storage failure is reported, not exported as empty. */
export async function buildUserDataFile(settings: UserDataSources['settings']): Promise<File> {
    const lyricsBindings = (await getLyricsService()?.listLyricsBindings()) ?? [];
    const { currentServer, serverList } = useAuthStore.getState();
    const { player, queue } = usePlayerStoreBase.getState();
    const data = createUserDataExport({
        appVersion: packageJson.version,
        currentServerId: currentServer?.id ?? null,
        exportedAt: new Date(),
        lyricsBindings,
        player: { index: player.index, repeat: player.repeat, shuffle: player.shuffle },
        queue,
        servers: Object.values(serverList),
        settings,
    });
    return new File([JSON.stringify(data, null, 2)], `${USER_DATA_FORMAT}.json`, {
        type: 'application/json',
    });
}
