import { useTranslation } from 'react-i18next';

import { canRevealInFileManager } from '/@/renderer/features/shared/utils/source-capabilities';
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { useCurrentServer, usePathReplace } from '/@/renderer/store';
import { useResolvedSongPath } from '/@/renderer/utils/resolve-song-path';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { CopyButton } from '/@/shared/components/copy-button/copy-button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

export type SongPathProps = {
    _serverId?: null | string;
    id?: null | string;
    path: null | string;
};

export const SongPath = ({ _serverId, id, path }: SongPathProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const { pathReplace, pathReplaceWith } = usePathReplace();
    const resolvedPath = useResolvedSongPath(path);
    const desktop = isDesktop();
    const util = desktop ? (getDesktopBridge()?.utils ?? null) : null;

    if (!resolvedPath) return null;

    const canReveal =
        Boolean(util) &&
        canRevealInFileManager({
            isDesktopEnv: desktop,
            item: { _serverId, id },
            path,
            pathReplace,
            pathReplaceWith,
            server,
        });

    return (
        <Group>
            <CopyButton timeout={2000} value={resolvedPath}>
                {({ copied, copy }) => (
                    <Tooltip
                        label={t(
                            copied ? 'page.itemDetail.copiedPath' : 'page.itemDetail.copyPath',
                            {},
                        )}
                        withinPortal
                    >
                        <ActionIcon onClick={copy} variant="transparent">
                            {copied ? <Icon icon="check" /> : <Icon icon="clipboardCopy" />}
                        </ActionIcon>
                    </Tooltip>
                )}
            </CopyButton>
            {canReveal && util && (
                <Tooltip label={t('page.itemDetail.openFile')} withinPortal>
                    <ActionIcon
                        icon="externalLink"
                        onClick={() => {
                            util.openItem(resolvedPath).catch((error) => {
                                toast.error({
                                    message: (error as Error).message,
                                    title: t('error.openError'),
                                });
                            });
                        }}
                        variant="transparent"
                    />
                </Tooltip>
            )}
            <Text style={{ userSelect: 'all' }}>{resolvedPath}</Text>
        </Group>
    );
};
