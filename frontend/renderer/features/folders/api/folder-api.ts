import { api } from '/@/renderer/api';
import { endpointOptions, queryKeys } from '/@/renderer/api/query-keys';
import { QueryHookArgs } from '/@/renderer/lib/react-query';
import { FolderQuery } from '/@/shared/types/domain-types';

export const folderQueries = {
    folder: (args: QueryHookArgs<FolderQuery>) =>
        endpointOptions(
            args,
            queryKeys.folders.folder(args.serverId, args.query),
            api.controller.getFolder,
        ),
};
