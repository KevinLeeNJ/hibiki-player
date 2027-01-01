import { QueryClient, useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    applyOptimisticUpdates,
    invalidateFavoriteSongs,
    PreviousQueryData,
    restoreQueryData,
} from '/@/renderer/features/shared/mutations/optimistic-updates';
import { MutationHookArgs } from '/@/renderer/lib/react-query';
import { toast } from '/@/shared/components/toast/toast';
import { FavoriteArgs, FavoriteResponse } from '/@/shared/types/domain-types';

const favoriteMutationKey = (favorite: boolean) => ['set-favorite', favorite];

export const useFavoriteMutation = (args: MutationHookArgs, favorite: boolean) => {
    const { options } = args || {};
    const queryClient = useQueryClient();
    const { t } = useTranslation();

    return useMutation<FavoriteResponse, AxiosError, FavoriteArgs, PreviousQueryData[]>({
        mutationFn: (args) => {
            const mutate = favorite ? api.controller.createFavorite : api.controller.deleteFavorite;
            return mutate({
                ...args,
                apiClientProps: { serverId: args.apiClientProps.serverId },
            });
        },
        mutationKey: favoriteMutationKey(favorite),
        onError: (_error, variables, context) => {
            if (context) {
                restoreQueryData(queryClient, context);
            }

            toast.show({
                message: _error.message,
                title: t('error.genericError') as string,
                type: 'error',
            });

            emitFavorite(variables, !favorite);
        },
        onMutate: (variables) => {
            emitFavorite(variables, favorite);

            return applyOptimisticUpdates(queryClient, variables, { userFavorite: favorite });
        },
        onSuccess: (_data, variables) => {
            invalidateFavoriteSongs(queryClient, variables);
            invalidateFavoriteFilters(queryClient, variables.apiClientProps.serverId);
        },
        ...options,
    });
};

export const useIsMutatingFavorite = (favorite: boolean) => {
    const mutatingCount = useIsMutating({ mutationKey: favoriteMutationKey(favorite) });
    return mutatingCount > 0;
};

function emitFavorite({ apiClientProps, query }: FavoriteArgs, favorite: boolean) {
    eventEmitter.emit('USER_FAVORITE', {
        favorite,
        id: query.id,
        itemType: query.type,
        serverId: apiClientProps.serverId,
    });
}

function invalidateFavoriteFilters(queryClient: QueryClient, serverId: string) {
    const hasFavoriteFilter = (key: readonly unknown[]) =>
        key[0] === serverId &&
        key.some(
            (part) =>
                typeof part === 'object' &&
                part !== null &&
                'favorite' in part &&
                part.favorite === true,
        );
    queryClient.removeQueries({
        predicate: (query) =>
            query.queryKey[1] === 'item-list-infinite-loader' && hasFavoriteFilter(query.queryKey),
    });
    queryClient.invalidateQueries({
        predicate: (query) =>
            query.queryKey[1] !== 'item-list-infinite-loader' && hasFavoriteFilter(query.queryKey),
    });
}
