import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { useTranslation } from 'react-i18next';

import {
    applyOptimisticUpdates,
    invalidateFavoriteSongs,
    PreviousQueryData,
    restoreQueryData,
} from './optimistic-updates';

import { api } from '/@/renderer/api';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { MutationHookArgs } from '/@/renderer/lib/react-query';
import { toast } from '/@/shared/components/toast/toast';
import { RatingResponse, SetRatingArgs } from '/@/shared/types/domain-types';

const setRatingMutationKey = ['set-rating'];

export const useSetRatingMutation = (args: MutationHookArgs) => {
    const { options } = args || {};
    const queryClient = useQueryClient();
    const { t } = useTranslation();

    return useMutation<RatingResponse, AxiosError, SetRatingArgs, PreviousQueryData[]>({
        mutationFn: (args) => {
            return api.controller.setRating({
                ...args,
                apiClientProps: { serverId: args.apiClientProps.serverId },
            });
        },
        mutationKey: setRatingMutationKey,
        onError: (_error, variables, context) => {
            if (context) {
                restoreQueryData(queryClient, context);
            }

            toast.show({
                message: _error.message,
                title: t('error.genericError') as string,
                type: 'error',
            });

            emitRating(variables);
        },
        onMutate: (variables) => {
            emitRating(variables);

            return applyOptimisticUpdates(queryClient, variables, {
                userRating: variables.query.rating,
            });
        },
        onSuccess: (_data, variables) => invalidateFavoriteSongs(queryClient, variables),
        ...options,
    });
};

export const useIsMutatingRating = () => {
    const mutatingCount = useIsMutating({ mutationKey: setRatingMutationKey });
    return mutatingCount > 0;
};

function emitRating({ apiClientProps, query }: SetRatingArgs) {
    eventEmitter.emit('USER_RATING', {
        id: query.id,
        itemType: query.type,
        rating: query.rating,
        serverId: apiClientProps.serverId,
    });
}
