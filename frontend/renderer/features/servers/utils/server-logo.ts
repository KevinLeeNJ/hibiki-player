import JellyfinLogo from '/@/renderer/features/servers/assets/jellyfin.png';
import LocalLogo from '/@/renderer/features/servers/assets/local.svg';
import NavidromeLogo from '/@/renderer/features/servers/assets/navidrome.png';
import OpenSubsonicLogo from '/@/renderer/features/servers/assets/opensubsonic.png';
import { ServerType } from '/@/shared/types/domain-types';

export const getServerLogo = (type?: ServerType): string => {
    switch (type) {
        case ServerType.JELLYFIN:
            return JellyfinLogo;
        case ServerType.LOCAL:
            return LocalLogo;
        case ServerType.NAVIDROME:
            return NavidromeLogo;
        default:
            return OpenSubsonicLogo;
    }
};
